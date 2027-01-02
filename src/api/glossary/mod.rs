//! 用語・名前の日中対訳の REST API（`GET /api/glossary/search`。MCP のツール `term_search`）。
//!
//! 訳は CN と JP のゲームデータを id で突き合わせた公式の表記だけを `ja` に入れ、日本版にまだ無いものの
//! 仮訳は `ja_provisional` に分ける。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{
    check_params, endpoint_usage, parse_limit, required, suggest, ApiError, ApiResult,
    EndpointSpec, ParamKind, ParamSpec, Params,
};
use crate::engine::external_source::glossary::{Glossary, GlossaryEntry, GlossaryKind};
use crate::engine::glossary::{all_names, search, GlossaryHit};
use axum::extract::Query;
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};

const DEFAULT_LIMIT: usize = 10;
const MAX_LIMIT: usize = 50;
/// `query` の上限（文字数）。用語・名前には十分な長さ。
const MAX_QUERY_CHARS: usize = 100;

const KINDS: &[&str] = &["term", "operator", "item", "enemy", "skill"];

const SEARCH: EndpointSpec = EndpointSpec {
    path: "/api/glossary/search",
    description: "アークナイツの用語・名前の日中対訳（大陸版と日本版のゲームデータの突き合わせ）。\
中国語からも日本語からも部分一致で引け、用語（term）は説明文からも引ける（matched_in が description のもの）。\
ja は日本版の公式の表記。ja_status が 公式訳 / 仮訳（公式ではない。ja_provisional に入る）/ 未訳（日本版に未実装で訳が無い）。\
用語には中身の説明と、日中で対になった使用例（examples）が付く。\
同じ名前の組は1件にまとめてあり、id はその代表",
    params: &[
        ParamSpec {
            name: "query",
            required: true,
            description: "探す語（中国語か日本語。例: 起飞、離陸）。文ではなく語で渡す",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "kind",
            required: false,
            description: "種類で絞る: term（状態異常などのゲーム内の用語）・operator・item・enemy・skill。省略で全部",
            kind: ParamKind::Choice(KINDS),
        },
        ParamSpec {
            name: "limit",
            required: false,
            description: "件数の上限（既定10・最大50）",
            kind: ParamKind::Integer,
        },
    ],
    path_params: &[],
    mcp_tool: "term_search",
    example: r#"{"query":"起飞"}"#,
};

static ENDPOINTS: &[&EndpointSpec] = &[&SEARCH];

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new().route(SEARCH.path, get(handle_search))
}

fn parse_kind(value: Option<&String>) -> Result<Option<GlossaryKind>, ApiError> {
    match value.map(|v| v.trim()) {
        None | Some("") => Ok(None),
        Some(v) => serde_json::from_value(json!(v)).map(Some).map_err(|_| {
            ApiError::new(
                StatusCode::BAD_REQUEST,
                format!("kind は {} のどれかです: {v}", KINDS.join(" / ")),
            )
            .with("did_you_mean", suggest(v, KINDS.iter().copied()))
            .with("usage", endpoint_usage(&SEARCH))
        }),
    }
}

/// 日本語の表記がどこから来たか。
fn ja_status(entry: &GlossaryEntry) -> &'static str {
    match (&entry.ja, &entry.ja_provisional) {
        (Some(_), _) => "公式訳",
        (None, Some(_)) => "仮訳",
        (None, None) => "未訳",
    }
}

fn hit_json(hit: &GlossaryHit) -> Value {
    let entry = hit.entry;
    let mut out = json!({
        "kind": entry.kind,
        "id": entry.id,
        "zh": entry.zh,
        "ja": entry.ja,
        "ja_status": ja_status(entry),
        "in_global": entry.ja.is_some(),
        "matched_in": if hit.by_description { "description" } else { "name" },
    });
    for (key, value) in [
        ("ja_provisional", &entry.ja_provisional),
        ("description_zh", &entry.description_zh),
        ("description_ja", &entry.description_ja),
    ] {
        if let Some(value) = value {
            out[key] = json!(value);
        }
    }
    if !entry.examples.is_empty() {
        out["examples"] = json!(entry.examples);
    }
    out
}

async fn handle_search(Query(params): Params) -> ApiResult {
    check_params(&params, &SEARCH)?;
    let query = required(&params, "query", &SEARCH)?;
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!(
                "query が長すぎます（{MAX_QUERY_CHARS}文字まで）。文ではなく語で渡してください"
            ),
        )
        .with("usage", endpoint_usage(&SEARCH)));
    }
    let kind = parse_kind(params.get("kind"))?;
    let limit = parse_limit(&params, &SEARCH)?
        .unwrap_or(DEFAULT_LIMIT)
        .min(MAX_LIMIT);
    let glossary = Glossary::embedded();
    let hits = search(glossary, query, kind, limit);
    if hits.total == 0 {
        return Err(ApiError::new(
            StatusCode::NOT_FOUND,
            format!("「{query}」に当たる用語・名前は見つかりませんでした"),
        )
        .with("did_you_mean", suggest(query, all_names(glossary, kind)))
        .with("usage", endpoint_usage(&SEARCH)));
    }
    Ok(Json(json!({
        "total": hits.total,
        "results": hits.hits.iter().map(hit_json).collect::<Vec<_>>(),
    })))
}
