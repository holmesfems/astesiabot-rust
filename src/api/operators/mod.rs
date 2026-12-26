//! オペレーターの性能まとめ（`GET /api/operators/profile`）と基地スキル
//! （`GET /api/operators/base_skills`）の REST API。
//!
//! Claude が「このオペレーターの性能」「特化した方がいい？」「モジュールどれ？」を調べる用途で、
//! MCP のツール `operator_profile` もこれを呼ぶ。データは Seed（operator_combat・skill_data）だけ。
//! 応答が大きくなりやすいので、`include` で項目を、`skill` / `skill_levels` / `module` /
//! `module_levels` で範囲を絞れる。エラーの形・未知の引数を400にするのは risei・enemies と同じ。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{
    check_params, endpoint_usage, required, suggest, ApiError, ApiResult, EndpointSpec, ParamKind,
    ParamSpec, Params,
};
use crate::engine::base_skill::{self, BaseSkillQuery, Room};
use crate::engine::external_source::ExternalSourceRegistry;
use crate::engine::operator_name::{NameMatch, OperatorNameIndex};
use crate::engine::operator_profile::{build_profile, Levels, ProfileQuery, Section};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

const PROFILE: EndpointSpec = EndpointSpec {
    path: "/api/operators/profile",
    description: "オペレーターの性能（ステータス・攻撃範囲・特性・素質・スキル・モジュール・召喚物）。\
既定は昇進2最大レベル・信頼度100%・潜在1・スキル特化3・モジュールLv3。\
特化前後の比較は skill_levels=7,10 のようにレベルを並べると、changes に変わった数値が出る。\
数値は素の値で、DPS は計算しない（素質・特性の条件は説明文を読んで判断する）",
    params: &[
        ParamSpec {
            name: "name",
            required: true,
            description: "オペレーター名（日本語・中国語・英語・id。ひらがな可。異格は「異格スカジ」、アーミヤは「前衛アーミヤ」など）",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "include",
            required: false,
            description: "返す項目（カンマ区切り）: basic, stats, range, trait, talents, skills, modules, tokens。省略時は全部",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "skill",
            required: false,
            description: "スキル番号（1〜3）。省略時は全スキル",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "skill_levels",
            required: false,
            description: "スキルのレベル（カンマ区切り。1〜7=Lv1〜7、8〜10=特化1〜3）か all。省略時は10（特化3）",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "module",
            required: false,
            description: "モジュールの種類（X / Y / D / A）か id。省略時は全モジュール",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "module_levels",
            required: false,
            description: "モジュールの段（カンマ区切り。1〜3）か all。省略時は3",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "phase",
            required: false,
            description: "昇進（0〜2）。省略時は最終昇進",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "level",
            required: false,
            description: "レベル。省略時はその昇進の最大レベル",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "trust",
            required: false,
            description: "信頼度（0〜200、%）。ステータスが伸びるのは100まで。省略時は100",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "potential",
            required: false,
            description: "潜在（1〜6。1=無凸）。省略時は1",
            kind: ParamKind::Integer,
        },
    ],
    path_params: &[],
    mcp_tool: "operator_profile",

    example: r#"{"name":"エクシア","skill":3,"skill_levels":"7,10","include":"skills"}"#,
};

const BASE_SKILLS: EndpointSpec = EndpointSpec {
    path: "/api/operators/base_skills",
    description: "オペレーターの基地スキル（最大育成で使えるもの。★4〜6は昇進2、★3は昇進1）。\
既定は交代で回す施設（制御中枢・発電所・製造所・貿易所・応接室・事務室）だけ。\
シフトを組むときは operators に手持ちを並べる。説明文の用語（「一部の施設」など）の中身は terms。\
効率の計算やシフトの組み立てはしない（スキルの条件は説明文を読んで判断する）",
    params: &[
        ParamSpec {
            name: "operators",
            required: false,
            description: "手持ちのオペレーター名（カンマ区切り。日本語・中国語・英語・id）。省略時は全員",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "rooms",
            required: false,
            description: "施設（カンマ区切り）: 制御中枢, 発電所, 製造所, 貿易所, 応接室, 事務室, 宿舎, 訓練室, 加工所 か all。省略時は宿舎・訓練室・加工所以外",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "keyword",
            required: false,
            description: "スキル名・説明文・用語に含まれる文字（例: 感知情報、思念、純金）",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "server",
            required: false,
            description: "global(日本版にいるオペレーターだけ) / mainland(日本版に未実装のオペレーターも入れる。説明文は中国語)。省略時は global",
            kind: ParamKind::Choice(&["global", "mainland"]),
        },
    ],
    path_params: &[],
    mcp_tool: "base_skills",

    example: r#"{"operators":"エクシア,テキサス,ラップランド","rooms":"貿易所"}"#,
};

const BASE_SKILLS_NOTE: &str = "最大育成で使えるスキルだけ（昇進で上位版に変わるものは上位版だけ）。同じ id のスキルは同じ効果。説明文の用語の中身は terms。";

/// 見つからない名前のうち `did_you_mean` を付ける数の上限。近い名前は全オペレーターとの編集距離で
/// 探すので、認証なしの1リクエストでワーカースレッドを長く占有させない。
const MAX_SUGGESTED_NAMES: usize = 30;

static ENDPOINTS: &[&EndpointSpec] = &[&PROFILE, &BASE_SKILLS];

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

pub fn router<S>(external_source: Arc<ExternalSourceRegistry>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(PROFILE.path, get(profile))
        .route(BASE_SKILLS.path, get(base_skills))
        .with_state(external_source)
}

fn bad_request(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message).with("usage", endpoint_usage(&PROFILE))
}

fn parse_number<T>(
    params: &HashMap<String, String>,
    name: &str,
    range: std::ops::RangeInclusive<T>,
) -> Result<Option<T>, ApiError>
where
    T: std::str::FromStr + PartialOrd + std::fmt::Display + Copy,
{
    let Some(raw) = params.get(name).map(|v| v.trim()).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    match raw.parse::<T>() {
        Ok(v) if range.contains(&v) => Ok(Some(v)),
        _ => Err(bad_request(format!(
            "{name} は{}〜{}の整数です: {raw}",
            range.start(),
            range.end()
        ))),
    }
}

fn parse_levels(
    params: &HashMap<String, String>,
    name: &str,
    max: usize,
    default: Levels,
) -> Result<Levels, ApiError> {
    let Some(raw) = params.get(name).map(|v| v.trim()).filter(|v| !v.is_empty()) else {
        return Ok(default);
    };
    if raw.eq_ignore_ascii_case("all") {
        return Ok(Levels::All);
    }
    let mut levels = Vec::new();
    for part in raw.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        match part.parse::<usize>() {
            Ok(v) if (1..=max).contains(&v) => levels.push(v),
            _ => {
                return Err(bad_request(format!(
                    "{name} は1〜{max}の整数をカンマ区切りで並べるか all です: {part}"
                )))
            }
        }
    }
    levels.sort_unstable();
    levels.dedup();
    if levels.is_empty() {
        return Ok(default);
    }
    Ok(Levels::Only(levels))
}

fn parse_sections(params: &HashMap<String, String>) -> Result<Vec<Section>, ApiError> {
    let Some(raw) = params
        .get("include")
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
    else {
        return Ok(Section::ALL.to_vec());
    };
    let mut sections = Vec::new();
    for part in raw
        .split(',')
        .map(|p| p.trim().to_lowercase())
        .filter(|p| !p.is_empty())
    {
        match Section::from_key(&part) {
            Some(s) if !sections.contains(&s) => sections.push(s),
            Some(_) => {}
            None => {
                return Err(
                    bad_request(format!("include に知らない項目があります: {part}"))
                        .with("did_you_mean", suggest(&part, Section::KEYS)),
                )
            }
        }
    }
    Ok(sections)
}

fn parse_query(params: &HashMap<String, String>) -> Result<ProfileQuery, ApiError> {
    let defaults = ProfileQuery::default();
    Ok(ProfileQuery {
        sections: parse_sections(params)?,
        skill: parse_number(params, "skill", 1..=3)?,
        skill_levels: parse_levels(params, "skill_levels", 10, defaults.skill_levels)?,
        module: params
            .get("module")
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty()),
        module_levels: parse_levels(params, "module_levels", 3, defaults.module_levels)?,
        phase: parse_number(params, "phase", 0..=2)?,
        level: parse_number(params, "level", 1..=90)?,
        trust: parse_number(params, "trust", 0..=200)?.unwrap_or(defaults.trust),
        potential: parse_number(params, "potential", 1..=6)?.unwrap_or(defaults.potential),
    })
}

async fn profile(
    State(external_source): State<Arc<ExternalSourceRegistry>>,
    Query(params): Params,
) -> ApiResult {
    check_params(&params, &PROFILE)?;
    let name = required(&params, "name", &PROFILE)?;
    let query = parse_query(&params)?;
    let combat = external_source.operator_combat.get().await;
    let skills = external_source.skill_data.get().await;
    let index = OperatorNameIndex::from_combat(&combat);
    let id = match index.resolve(name) {
        NameMatch::Found(id) => id,
        NameMatch::Ambiguous(candidates) => {
            return Err(bad_request(format!(
                "「{name}」に当たるオペレーターが複数います。candidates の name か id で呼び直してください"
            ))
            .with("candidates", candidates.iter().map(|c| json!({ "id": c.id, "name": c.name })).collect::<Vec<_>>()))
        }
        NameMatch::NotFound => {
            return Err(ApiError::new(
                StatusCode::NOT_FOUND,
                format!("「{name}」というオペレーターは見つかりませんでした"),
            )
            .with("did_you_mean", suggest(name, index.names()))
            .with("usage", endpoint_usage(&PROFILE)))
        }
    };
    match build_profile(&combat, &skills, &id, &query) {
        Ok(profile) => Ok(Json(json!(profile))),
        Err(e) => Err(bad_request(e.to_string())),
    }
}

fn base_skills_bad_request(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message).with("usage", endpoint_usage(&BASE_SKILLS))
}

fn parse_rooms(params: &HashMap<String, String>) -> Result<Vec<Room>, ApiError> {
    let Some(raw) = params
        .get("rooms")
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
    else {
        return Ok(Room::SHIFT.to_vec());
    };
    if raw.eq_ignore_ascii_case("all") {
        return Ok(Room::ALL.to_vec());
    }
    let mut rooms = Vec::new();
    for part in raw.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        match Room::parse(part) {
            Some(room) if !rooms.contains(&room) => rooms.push(room),
            Some(_) => {}
            None => {
                return Err(base_skills_bad_request(format!(
                    "rooms に知らない施設があります: {part}"
                ))
                .with("did_you_mean", suggest(part, Room::names())))
            }
        }
    }
    Ok(rooms)
}

async fn base_skills(
    State(external_source): State<Arc<ExternalSourceRegistry>>,
    Query(params): Params,
) -> ApiResult {
    check_params(&params, &BASE_SKILLS)?;
    let rooms = parse_rooms(&params)?;
    let include_mainland = match params
        .get("server")
        .map(|v| v.trim().to_ascii_lowercase())
        .as_deref()
    {
        None | Some("") | Some("global") => false,
        Some("mainland") => true,
        Some(other) => {
            return Err(base_skills_bad_request(format!(
                "server は global か mainland です: {other}"
            ))
            .with("did_you_mean", suggest(other, ["global", "mainland"])))
        }
    };
    let combat = external_source.operator_combat.get().await;
    let base = external_source.base_skills.get().await;

    // 手持ちは名前が引けないものを全部まとめて400にする（1人ずつ呼び直させない）。
    // 書き方で決まらない名前（「アーミヤ」など）は候補を全員入れ、応答の ambiguous で知らせる。
    let mut ambiguous = Vec::new();
    let operators = match params
        .get("operators")
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
    {
        None => None,
        Some(raw) => {
            let index = OperatorNameIndex::from_combat(&combat);
            let mut seen = HashSet::new();
            let names: Vec<&str> = raw
                .split(',')
                .map(str::trim)
                .filter(|n| !n.is_empty() && seen.insert(*n))
                .collect();
            // 手持ちが全オペレーターの数を超えることはない。固定の数にすると、実装が増えたときに
            // 全員を並べた手持ちまで断ってしまう。
            let max_names = index.names().count();
            if names.len() > max_names {
                return Err(base_skills_bad_request(format!(
                    "operators の名前が多すぎます（{max_names}人まで）: {}人",
                    names.len()
                )));
            }
            let mut ids = Vec::new();
            let mut unknown = Vec::new();
            for name in names {
                match index.resolve(name) {
                    NameMatch::Found(id) => ids.push(id),
                    NameMatch::Ambiguous(candidates) => {
                        ids.extend(candidates.iter().map(|c| c.id.clone()));
                        ambiguous.push(json!({
                            "input": name,
                            "candidates": candidates.iter().map(|c| json!({ "id": c.id, "name": c.name })).collect::<Vec<_>>(),
                        }));
                    }
                    NameMatch::NotFound if unknown.len() < MAX_SUGGESTED_NAMES => {
                        unknown.push(json!({
                            "input": name,
                            "did_you_mean": suggest(name, index.names()),
                        }))
                    }
                    NameMatch::NotFound => unknown.push(json!({ "input": name })),
                }
            }
            if !unknown.is_empty() {
                let mut message = format!(
                    "見つからないオペレーターがいます（{}人）。unknown の did_you_mean で直して呼び直してください",
                    unknown.len()
                );
                if unknown.len() > MAX_SUGGESTED_NAMES {
                    message.push_str(&format!(
                        "（did_you_mean は先頭の{MAX_SUGGESTED_NAMES}人だけに付く）"
                    ));
                }
                return Err(base_skills_bad_request(message).with("unknown", unknown));
            }
            Some(ids)
        }
    };
    let query = BaseSkillQuery {
        operators,
        rooms,
        keyword: params.get("keyword").cloned(),
        include_mainland,
    };
    let result = base_skill::search(&base, &combat, &query);
    let mut body = json!(result);
    body["note"] = json!(BASE_SKILLS_NOTE);
    if !ambiguous.is_empty() {
        body["ambiguous"] = json!(ambiguous);
    }
    Ok(Json(body))
}
