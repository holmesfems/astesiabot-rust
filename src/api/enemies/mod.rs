//! 敵のステータスの REST API（`GET /api/enemies/*`）。
//!
//! Claude が「この敵のステータス」「このスキルを見せるのにちょうど良い敵」を調べる用途。
//! 認証なしの公開で、全部 GET＋クエリ（claude.ai の web fetch は GET しか使えないため）。
//! データはビルド時に埋め込んだ Seed（`EnemySearch::embedded`）なので状態を持たず、
//! `web_ui_router()` に載せる（serve_web でも同じものが見える）。
//!
//! risei の API と同じく、エラーは常に JSON で `did_you_mean` / `usage` を添え、未知の
//! クエリ引数は400にする。数値は敵の基本値で、ステージごとの補正は入らないことを応答の
//! `note` に毎回書く（呼び出し側がステージの実際の値と取り違えないように）。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{
    check_params, endpoint_usage, parse_limit, required, skill_zip_response, suggest, ApiError,
    ApiResult, EndpointSpec, ParamKind, ParamSpec, Params,
};
use crate::engine::enemy_search::{EnemyFilter, EnemySearch, Stat, IMMUNITY_KEYS};
use crate::engine::external_source::enemy_data::EnemyServer;
use axum::extract::{OriginalUri, Path, Query};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const PREFIX: &str = "/api/enemies";
pub const SKILL_ZIP_PATH: &str = "/api/enemies/skill.zip";
const SKILL_NAME: &str = "arknights-enemy-api";
const SKILL_MD_PATH: &str = "src/api/enemy_skill/SKILL.md";

const NOTE: &str =
    "数値は敵の基本値。ステージによって使うレベル・上書き・強襲や契約の倍率が違うので、\
                    実際のステージでの値とは違うことがある";

const FIND_DEFAULT_LIMIT: usize = 10;
const SEARCH_DEFAULT_LIMIT: usize = 50;
const SEARCH_MAX_LIMIT: usize = 500;

const LEVEL_TYPES: [&str; 3] = ["NORMAL", "ELITE", "BOSS"];
const APPLY_WAYS: [&str; 4] = ["MELEE", "RANGED", "ALL", "NONE"];
const MOTIONS: [&str; 2] = ["WALK", "FLY"];

const SERVER_PARAM: ParamSpec = ParamSpec {
    name: "server",
    required: false,
    description: "global(日本版にいる敵だけ) / mainland(日本版に未実装で大陸版にだけいる敵。名前は中国語)。省略時は両方",
    kind: ParamKind::Choice(&["global", "mainland"]),
};

const INDEX: EndpointSpec = EndpointSpec {
    path: "/api/enemies",
    description:
        "このAPIの使い方一覧(エンドポイント・引数・数値の名前・状態異常の名前・図鑑の評価の範囲)",
    params: &[],
    path_params: &[],
    mcp_tool: Some("enemy_info"),
};

const FIND: EndpointSpec = EndpointSpec {
    path: "/api/enemies/find",
    description:
        "名前・id・図鑑番号(例: HS07)で敵を探し、全レベルの詳細を返す。完全一致があればそれだけ、\
                  無ければ部分一致。ひらがな/カタカナ・全角/半角・空白の違いは無視する",
    params: &[
        ParamSpec {
            name: "name",
            required: true,
            description: "敵の名前・id・図鑑番号(例: キッコウソウ, enemy_1306_mhtrtl, HS07)",
            kind: ParamKind::Text,
        },
        SERVER_PARAM,
        ParamSpec {
            name: "limit",
            required: false,
            description: "返す敵の数の上限(既定 10)",
            kind: ParamKind::Integer,
        },
    ],
    path_params: &[],
    mcp_tool: Some("enemy_find"),
};

const DETAIL: EndpointSpec = EndpointSpec {
    path: "/api/enemies/{id}",
    description: "id(例: enemy_1306_mhtrtl)で敵1体の全レベルの詳細を返す",
    params: &[],
    path_params: &[ParamSpec {
        name: "id",
        required: true,
        description: "敵の id(例: enemy_1306_mhtrtl)。enemy_find / enemy_search の結果の id",
        kind: ParamKind::Text,
    }],
    mcp_tool: Some("enemy_detail"),
};

/// `{key}_min` / `{key}_max` の組。キーは `Stat::key` と同じ(テストが突き合わせる)。
macro_rules! search_params {
    ($($key:literal => $label:literal),* $(,)?) => {
        &[
            $(
                ParamSpec {
                    name: concat!($key, "_min"),
                    required: false,
                    description: concat!($label, "の下限(この値を含む)"),
                    kind: ParamKind::Number,
                },
                ParamSpec {
                    name: concat!($key, "_max"),
                    required: false,
                    description: concat!($label, "の上限(この値を含む)"),
                    kind: ParamKind::Number,
                },
            )*
            ParamSpec {
                name: "level_type",
                required: false,
                description: "NORMAL(通常) / ELITE(精鋭) / BOSS(ボス)",
                kind: ParamKind::Choice(&LEVEL_TYPES),
            },
            ParamSpec {
                name: "apply_way",
                required: false,
                description: "MELEE(近接攻撃) / RANGED(遠距離攻撃) / ALL / NONE(攻撃しない)",
                kind: ParamKind::Choice(&APPLY_WAYS),
            },
            ParamSpec {
                name: "motion",
                required: false,
                description: "WALK(地上) / FLY(飛行)",
                kind: ParamKind::Choice(&MOTIONS),
            },
            ParamSpec {
                name: "affected_by",
                required: false,
                description: "この状態異常が効く敵だけ(カンマ区切りで複数ならすべて効く)。名前は GET /api/enemies の immunities",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "immune_to",
                required: false,
                description: "この状態異常が効かない敵だけ(カンマ区切りで複数ならすべて効かない)",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "text",
                required: false,
                description: "名前・図鑑の「ステータス」欄・説明のどれかに含む語(例: 軽減, 分裂, 物理ダメージ)",
                kind: ParamKind::Text,
            },
            SERVER_PARAM,
            ParamSpec {
                name: "include_hidden",
                required: false,
                description: "true で図鑑に載らない敵(召喚物・装置など)も含める(既定 false)",
                kind: ParamKind::Boolean,
            },
            ParamSpec {
                name: "sort",
                required: false,
                description: "並べ替える数値の名前(例: hp, def)。省略時は id 順",
                kind: ParamKind::Text,
            },
            ParamSpec {
                name: "order",
                required: false,
                description: "asc(既定。小さい順) / desc(大きい順)",
                kind: ParamKind::Choice(&["asc", "desc"]),
            },
            ParamSpec {
                name: "limit",
                required: false,
                description: "返す件数の上限(既定 50、最大 500)。total は上限で切る前の件数",
                kind: ParamKind::Integer,
            },
        ]
    };
}

const SEARCH: EndpointSpec = EndpointSpec {
    path: "/api/enemies/search",
    description: "数値の範囲・タイプ・状態異常・語で敵を逆引きする。判定は敵×レベルの1組ずつで、当たったレベルを1件として返す",
    params: search_params!(
        "hp" => "HP",
        "atk" => "攻撃力",
        "def" => "防御力",
        "res" => "術耐性",
        "ep_damage_res" => "損傷耐性",
        "ep_res" => "元素耐性",
        "move_speed" => "移動速度",
        "attack_interval" => "攻撃間隔(秒)",
        "weight" => "重量",
        "range" => "攻撃範囲の半径(マス)",
        "life_point_reduce" => "耐久値の減少量",
    ),
    path_params: &[],
    mcp_tool: Some("enemy_search"),
};

const SKILL: EndpointSpec = EndpointSpec {
    path: SKILL_ZIP_PATH,
    description: "このAPIの使い方の Claude 用スキル(zip。展開して .claude/skills/ に置く)",
    params: &[],
    path_params: &[],
    mcp_tool: None,
};

const ENDPOINTS: &[&EndpointSpec] = &[&INDEX, &FIND, &SEARCH, &DETAIL, &SKILL];

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let inner = Router::new()
        .route("/", get(index))
        .route("/find", get(find))
        .route("/search", get(search))
        .route("/skill.zip", get(skill_zip))
        .route("/{id}", get(detail))
        .fallback(not_found);
    Router::new()
        // nest()の内側"/"は末尾スラッシュ無しにしか割り当たらないため、末尾スラッシュ付きも明示する。
        .route("/api/enemies/", get(index))
        .nest(PREFIX, inner)
}

async fn index() -> Json<Value> {
    let engine = EnemySearch::embedded();
    Json(json!({
        "name": "astesiabot 敵ステータス API",
        "description": "アークナイツの敵のステータス(ゲームデータの enemy_database と図鑑)を名前で調べたり、数値の範囲から逆引きしたりする",
        "note": NOTE,
        "notes": [
            "levels はレベルごとの数値。同じ敵でもステージによって使うレベルが違う(多くはレベル0、上位のステージでレベル1以上)",
            "grades は図鑑の評価(SS〜E)。範囲は grade_bands(min 以上 max 未満、max=null は上限なし)。attack_speed の評価は攻撃間隔(秒)で判定する",
            "attack_interval は攻撃間隔(秒) = base_attack_time × 100 ÷ attack_speed",
            "magic_resistance(術耐性)・ep_damage_resistance(損傷耐性)・ep_resistance(元素耐性)は 0〜100 の値。mass_level は重量",
            "immunities は効かない状態異常。talents は素質の生の値(例: Weakness.damage_resistance=0.8 は背面からのダメージ80%軽減)",
            "server=mainland の敵は日本版に未実装で、名前・説明が中国語",
            "エラー時は {error, did_you_mean?, usage?} を返す。did_you_mean は近い候補",
        ],
        "endpoints": ENDPOINTS.iter().map(|e| endpoint_usage(e)).collect::<Vec<_>>(),
        "skill": SKILL_ZIP_PATH,
        "stats": Stat::ALL.iter().map(|s| json!({ "key": s.key(), "label": s.label() })).collect::<Vec<_>>(),
        "immunities": IMMUNITY_KEYS,
        "level_types": LEVEL_TYPES,
        "apply_ways": APPLY_WAYS,
        "motions": MOTIONS,
        "grade_bands": engine.grade_bands(),
        "enemy_count": engine.len(),
    }))
}

async fn find(Query(params): Params) -> ApiResult {
    check_params(&params, &FIND)?;
    let name = required(&params, "name", &FIND)?;
    let server = parse_server(&params, &FIND)?;
    let limit = parse_limit(&params, &FIND)?.unwrap_or(FIND_DEFAULT_LIMIT);
    let engine = EnemySearch::embedded();
    let mut found = engine.find_by_name(name);
    found.retain(|e| server.is_none_or(|s| e.server == s));
    if found.is_empty() {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            format!("「{name}」という敵は見つかりませんでした"),
        )
        .with("did_you_mean", suggest(name, engine.names()))
        .with("usage", endpoint_usage(&FIND)));
    }
    let total = found.len();
    found.truncate(limit);
    Ok(Json(json!({
        "note": NOTE,
        "total": total,
        "enemies": found,
    })))
}

async fn detail(Path(id): Path<String>) -> ApiResult {
    let engine = EnemySearch::embedded();
    match engine.get(&id) {
        Some(enemy) => Ok(Json(json!({ "note": NOTE, "enemy": enemy }))),
        None => {
            // 名前を渡された場合も多いので、名前で引けるならそちらを案内する。
            let by_name: Vec<String> = engine
                .find_by_name(&id)
                .into_iter()
                .take(5)
                .map(|e| e.id)
                .collect();
            let mut error =
                ApiError::new(StatusCode::NOT_FOUND, format!("id「{id}」の敵はいません"))
                    .with("usage", endpoint_usage(&DETAIL));
            if !by_name.is_empty() {
                error = error
                    .with("did_you_mean", by_name)
                    .with("hint", format!("名前で探すなら {}?name={id}", FIND.path));
            }
            Err(error)
        }
    }
}

async fn search(Query(params): Params) -> ApiResult {
    check_params(&params, &SEARCH)?;
    let filter = parse_filter(&params)?;
    let result = EnemySearch::embedded().search(&filter);
    Ok(Json(json!({
        "note": NOTE,
        "total": result.total,
        "returned": result.hits.len(),
        "hits": result.hits,
    })))
}

async fn skill_zip() -> Response {
    skill_zip_response(SKILL_NAME, SKILL_MD_PATH)
}

async fn not_found(OriginalUri(uri): OriginalUri) -> ApiError {
    let path = uri.path();
    let paths = ENDPOINTS.iter().map(|e| e.path);
    ApiError::new(
        StatusCode::NOT_FOUND,
        format!("存在しないエンドポイントです: {path}"),
    )
    .with("did_you_mean", suggest(path, paths))
    .with(
        "endpoints",
        ENDPOINTS
            .iter()
            .map(|e| endpoint_usage(e))
            .collect::<Vec<_>>(),
    )
}

fn bad_request(message: String) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message).with("usage", endpoint_usage(&SEARCH))
}

fn param<'a>(params: &'a HashMap<String, String>, name: &str) -> Option<&'a str> {
    params.get(name).map(|v| v.trim()).filter(|v| !v.is_empty())
}

fn parse_server(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Option<EnemyServer>, ApiError> {
    match param(params, "server")
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None => Ok(None),
        Some("global") => Ok(Some(EnemyServer::Global)),
        Some("mainland") => Ok(Some(EnemyServer::Mainland)),
        Some(other) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("server は global か mainland です: {other}"),
        )
        .with("did_you_mean", suggest(other, ["global", "mainland"]))
        .with("usage", endpoint_usage(endpoint))),
    }
}

/// 決まった値の中から1つ(大文字小文字は問わない)。
fn parse_choice(
    params: &HashMap<String, String>,
    name: &str,
    choices: &[&str],
) -> Result<Option<String>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(None);
    };
    match choices.iter().find(|c| c.eq_ignore_ascii_case(value)) {
        Some(c) => Ok(Some(c.to_string())),
        None => Err(bad_request(format!(
            "{name} は {} のどれかです: {value}",
            choices.join(" / ")
        ))
        .with("did_you_mean", suggest(value, choices.iter().copied()))),
    }
}

fn parse_immunities(params: &HashMap<String, String>, name: &str) -> Result<Vec<String>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(Vec::new());
    };
    value
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|item| {
            IMMUNITY_KEYS
                .iter()
                .find(|k| k.eq_ignore_ascii_case(item))
                .map(|k| k.to_string())
                .ok_or_else(|| {
                    bad_request(format!("知らない状態異常です: {item}"))
                        .with("did_you_mean", suggest(item, IMMUNITY_KEYS))
                        .with("immunities", IMMUNITY_KEYS)
                })
        })
        .collect()
}

fn parse_number(params: &HashMap<String, String>, name: &str) -> Result<Option<f64>, ApiError> {
    let Some(value) = param(params, name) else {
        return Ok(None);
    };
    match value.parse::<f64>() {
        Ok(v) if v.is_finite() => Ok(Some(v)),
        _ => Err(bad_request(format!("{name} は数値です: {value}"))),
    }
}

fn parse_bool(params: &HashMap<String, String>, name: &str) -> Result<bool, ApiError> {
    match param(params, name).map(str::to_ascii_lowercase).as_deref() {
        None | Some("false") => Ok(false),
        Some("true") => Ok(true),
        Some(other) => Err(bad_request(format!(
            "{name} は true か false です: {other}"
        ))),
    }
}

fn parse_filter(params: &HashMap<String, String>) -> Result<EnemyFilter, ApiError> {
    let mut ranges = Vec::new();
    for stat in Stat::ALL {
        let min = parse_number(params, &format!("{}_min", stat.key()))?;
        let max = parse_number(params, &format!("{}_max", stat.key()))?;
        if let (Some(lo), Some(hi)) = (min, max) {
            if lo > hi {
                return Err(bad_request(format!(
                    "{key}_min({lo}) が {key}_max({hi}) より大きいです",
                    key = stat.key()
                )));
            }
        }
        if min.is_some() || max.is_some() {
            ranges.push((stat, min, max));
        }
    }
    let stat_keys = || Stat::ALL.iter().map(|s| s.key());
    let sort = match param(params, "sort") {
        None => None,
        Some(key) => Some(Stat::from_key(key).ok_or_else(|| {
            bad_request(format!("sort に使えない名前です: {key}"))
                .with("did_you_mean", suggest(key, stat_keys()))
        })?),
    };
    let desc = parse_choice(params, "order", &["asc", "desc"])?.as_deref() == Some("desc");
    let limit = match parse_limit(params, &SEARCH)? {
        Some(n) if n > SEARCH_MAX_LIMIT => {
            return Err(bad_request(format!(
                "limit は {SEARCH_MAX_LIMIT} までです: {n}"
            )))
        }
        Some(n) => n,
        None => SEARCH_DEFAULT_LIMIT,
    };
    Ok(EnemyFilter {
        ranges,
        level_type: parse_choice(params, "level_type", &LEVEL_TYPES)?,
        apply_way: parse_choice(params, "apply_way", &APPLY_WAYS)?,
        motion: parse_choice(params, "motion", &MOTIONS)?,
        affected_by: parse_immunities(params, "affected_by")?,
        immune_to: parse_immunities(params, "immune_to")?,
        text: param(params, "text").map(str::to_string),
        server: parse_server(params, &SEARCH)?,
        include_hidden: parse_bool(params, "include_hidden")?,
        sort: sort.map(|s| (s, desc)),
        limit: Some(limit),
    })
}
