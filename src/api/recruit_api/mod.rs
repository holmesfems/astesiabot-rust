//! 公開求人のタグ計算の REST API（`GET /api/recruitment/*`）。
//!
//! AI がスクショやゲームの画面からタグを読んで、組み合わせと確定★を調べる用途で、MCP のツール
//! `recruit_calc` / `recruit_guaranteed` もこれを呼ぶ。結果だけを返し、どのタグを押すか・時間を
//! どうするかは呼び出し側が決める。iOS ショートカット向けの `POST /recruitment/`（`recruitment.rs`）とは
//! 応答の形が違うので別に置く（計算は同じ `RecruitData::calculate`）。

#[cfg(test)]
mod tests;

use super::recruitment::normalize_pickup_operators;
use crate::api::rest_common::{
    check_params, endpoint_usage, required, suggest, ApiError, ApiResult, EndpointSpec, ParamKind,
    ParamSpec, Params,
};
use crate::engine::recruit::calc::MAX_TAG_COUNT;
use crate::engine::recruit::format::sort_items;
use crate::engine::recruit::labels::DisplayLang;
use crate::engine::recruit::RecruitEngine;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

const SERVERS: &[&str] = &["global", "mainland"];

/// `tags` の上限（文字数）。タグ8個分には十分で、長い入力で照合を重くさせない。
const MAX_TAGS_CHARS: usize = 300;
/// `pickup` の名前の数の上限。
const MAX_PICKUP: usize = 20;

const CALC: EndpointSpec = EndpointSpec {
    path: "/api/recruitment/calc",
    description: "公開求人のタグから、選べる組み合わせ（1〜3個）と出てくるオペレーター・確定★を返す。\
タグは画面の表示どおりの文字で渡す（翻訳しない。言語で日本版か大陸版かを判別する）。\
tags に受け取った文字をどのタグと読んだか、server に判別したサーバーが入る。\
min_star=4（既定）のときは★1（ロボット）だけの組み合わせも入る。どれを選ぶかは呼び出し側が決める",
    params: &[
        ParamSpec {
            name: "tags",
            required: true,
            description: "画面のタグ（カンマ区切り。1〜8個。例: 狙撃タイプ,範囲攻撃,弱化,遠距離,上級エリート）",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "server",
            required: false,
            description: "global（日本版などグローバル版）か mainland（大陸版）。省略時はタグの言語から判別",
            kind: ParamKind::Choice(SERVERS),
        },
        ParamSpec {
            name: "min_star",
            required: false,
            description: "返す組み合わせの確定★の下限（1〜6）。省略時は4",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "pickup",
            required: false,
            description: "ピックアップのオペレーター名（カンマ区切り）。含む組み合わせは★に関わらず返す",
            kind: ParamKind::Text,
        },
    ],
    path_params: &[],
    mcp_tool: "recruit_calc",

    example: r#"{"tags":"Sniper,AoE,Debuff,Ranged,Top Operator"}"#,
};

const GUARANTEED: EndpointSpec = EndpointSpec {
    path: "/api/recruitment/guaranteed",
    description: "そのタグを含めば指定した★だけが出る（★確定の）タグの組み合わせの一覧。\
エリート・上級エリートは除く。タグとオペレーターは日本語の正式名",
    params: &[
        ParamSpec {
            name: "star",
            required: true,
            description: "確定させたい★（4か5）",
            kind: ParamKind::Integer,
        },
        ParamSpec {
            name: "server",
            required: false,
            description: "global（日本版などグローバル版）か mainland（大陸版）。省略時は global",
            kind: ParamKind::Choice(SERVERS),
        },
    ],
    path_params: &[],
    mcp_tool: "recruit_guaranteed",

    example: r#"{"star":5}"#,
};

static ENDPOINTS: &[&EndpointSpec] = &[&CALC, &GUARANTEED];

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

pub fn router<S>(recruit: Arc<RecruitEngine>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(CALC.path, get(calc))
        .route(GUARANTEED.path, get(guaranteed))
        .with_state(recruit)
}

fn bad_request(endpoint: &EndpointSpec, message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, message).with("usage", endpoint_usage(endpoint))
}

/// カンマ区切り（読点・改行も）を分ける。空の要素は捨てる。
fn split_list(raw: &str) -> Vec<String> {
    raw.split([',', '、', '，', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// `server` の指定。省略時は None。
fn parse_server(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Option<bool>, ApiError> {
    match params
        .get("server")
        .map(|v| v.trim().to_lowercase())
        .as_deref()
    {
        None | Some("") => Ok(None),
        Some("global") => Ok(Some(true)),
        Some("mainland") => Ok(Some(false)),
        Some(other) => Err(bad_request(
            endpoint,
            format!("server は global か mainland です: {other}"),
        )
        .with("did_you_mean", suggest(other, SERVERS.iter().copied()))),
    }
}

fn parse_star(
    params: &HashMap<String, String>,
    name: &str,
    range: std::ops::RangeInclusive<u8>,
    endpoint: &EndpointSpec,
) -> Result<Option<u8>, ApiError> {
    let Some(raw) = params.get(name).map(|v| v.trim()).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    match raw.parse::<u8>() {
        Ok(v) if range.contains(&v) => Ok(Some(v)),
        _ => Err(bad_request(
            endpoint,
            format!(
                "{name} は{}〜{}の整数です: {raw}",
                range.start(),
                range.end()
            ),
        )),
    }
}

fn server_name(is_global: bool) -> &'static str {
    if is_global {
        "global"
    } else {
        "mainland"
    }
}

fn lang_name(lang: DisplayLang) -> &'static str {
    match lang {
        DisplayLang::Ja => "ja",
        DisplayLang::En => "en",
        DisplayLang::Zh => "zh",
    }
}

/// 知らないタグの近い候補。日本語の正式名と画面の表記、英語・中国語の表示名から探す。
fn tag_suggestions(engine: &RecruitEngine, input: &str) -> Vec<String> {
    let data = engine.data();
    let mut names: Vec<String> = Vec::new();
    for tag in data.tag_names() {
        names.push(tag.clone());
        if let Some(label) = engine.matcher.ja_label(tag) {
            names.push(label.to_string());
        }
        names.push(engine.labels.display(tag, DisplayLang::En));
        names.push(engine.labels.display(tag, DisplayLang::Zh));
    }
    suggest(input, names.iter().map(String::as_str))
}

async fn calc(State(engine): State<Arc<RecruitEngine>>, Query(params): Params) -> ApiResult {
    check_params(&params, &CALC)?;
    let raw = required(&params, "tags", &CALC)?;
    if raw.chars().count() > MAX_TAGS_CHARS {
        return Err(bad_request(
            &CALC,
            format!("tags が長すぎます（{MAX_TAGS_CHARS}文字まで）"),
        ));
    }
    let inputs = split_list(raw);
    if inputs.len() > MAX_TAG_COUNT {
        return Err(bad_request(
            &CALC,
            format!("tags は{MAX_TAG_COUNT}個までです: {}個", inputs.len()),
        ));
    }
    let server = parse_server(&params, &CALC)?;
    let min_star = parse_star(&params, "min_star", 1..=6, &CALC)?.unwrap_or(4);
    let pickup = match params.get("pickup").map(|v| split_list(v)) {
        Some(names) if names.len() > MAX_PICKUP => {
            return Err(bad_request(
                &CALC,
                format!("pickup は{MAX_PICKUP}人までです: {}人", names.len()),
            ))
        }
        Some(names) if !names.is_empty() => Some(normalize_pickup_operators(names)),
        _ => None,
    };

    let input = engine.read_tag_list(&inputs);
    let unknown = input.unknown();
    if !unknown.is_empty() {
        let did_you_mean: Vec<Value> = unknown
            .iter()
            .map(|u| json!({ "input": u, "candidates": tag_suggestions(&engine, u) }))
            .collect();
        return Err(bad_request(
            &CALC,
            format!(
                "読めないタグがあります: {}（1つずつカンマで区切り、画面の表示どおりに渡してください）",
                unknown.join(", ")
            ),
        )
        .with("did_you_mean", did_you_mean));
    }

    let is_global = server.unwrap_or(input.is_global);
    // 画面に出ている文字で返す（操作する AI がボタンを探せるように）。日本語の職業は正式名と画面の表記が違う。
    let label = |tag: &str| match input.lang {
        DisplayLang::Ja => engine
            .matcher
            .ja_label(tag)
            .map_or_else(|| tag.to_string(), str::to_string),
        lang => engine.labels.display(tag, lang),
    };
    let tags = input.tags();
    let data = engine.data();
    let mut items = data.calculate(&tags, is_global, min_star, pickup.as_deref());
    sort_items(&mut items);

    let results: Vec<Value> = items
        .iter()
        .map(|item| {
            let mut result = json!({
                "tags": item.combo,
                "labels": item.combo.iter().map(|t| label(t)).collect::<Vec<_>>(),
                "min_star": item.min_star,
                "stars": item.star_set,
                "operators": item
                    .operators
                    .iter()
                    .map(|o| json!({ "name": o.name, "stars": o.stars }))
                    .collect::<Vec<_>>(),
            });
            if pickup.is_some() {
                result["contains_pickup"] = json!(item.contains_pickup);
            }
            result
        })
        .collect();

    let mut body = json!({
        "server": server_name(is_global),
        "read_as": lang_name(input.lang),
        "tags": input
            .readings
            .iter()
            .map(|r| {
                let tag = r.tag.as_deref().unwrap_or_default();
                json!({ "input": r.input, "tag": tag, "label": label(tag) })
            })
            .collect::<Vec<_>>(),
        "min_star": min_star,
        "results": results,
    });
    if body["results"].as_array().is_some_and(Vec::is_empty) {
        body["note"] = json!(format!("★{min_star}以上が確定する組み合わせはありません"));
    }
    Ok(Json(body))
}

async fn guaranteed(State(engine): State<Arc<RecruitEngine>>, Query(params): Params) -> ApiResult {
    check_params(&params, &GUARANTEED)?;
    required(&params, "star", &GUARANTEED)?;
    let star = parse_star(&params, "star", 4..=5, &GUARANTEED)?.unwrap_or(4);
    let is_global = parse_server(&params, &GUARANTEED)?.unwrap_or(true);
    let combos = engine.data().guaranteed_star_tags(star, is_global);
    let mut body = json!({
        "server": server_name(is_global),
        "star": star,
        "combos": combos
            .iter()
            .map(|c| json!({ "tags": c.tags, "operators": c.operators }))
            .collect::<Vec<_>>(),
    });
    if combos.is_empty() {
        body["note"] = json!(format!("★{star}が確定するタグの組み合わせはありません"));
    }
    Ok(Json(body))
}
