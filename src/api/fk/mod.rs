//! フレームキル（FK）情報の REST API（`GET /api/fk/search`）。
//!
//! FK の表（Google スプレッドシート。`/fksearch` と同じもの）から、オペレーターのスキルごとの
//! 最短 FK 数・誤差・詳細を返す。MCP のツール `fk_search` と会話のツールもこれを呼ぶ。
//! 名前は `engine::fk_data_search` で照合してから完全一致で引く（部分一致で黙って決めない）。
//! 表の鮮度は `FkDataSearchEngine`（読まれたときに1時間を過ぎていれば取り直す）。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{
    check_params, endpoint_usage, required, suggest, ApiError, ApiResult, EndpointSpec, ParamKind,
    ParamSpec, Params,
};
use crate::engine::external_source::ExternalSourceRegistry;
use crate::engine::fk_data_search::search::autocomplete;
use crate::engine::fk_data_search::{FkDataSearchEngine, FkSearchResult, SkillCandidate};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{json, Value};
use std::sync::Arc;

const SEARCH: EndpointSpec = EndpointSpec {
    path: "/api/fk/search",
    description: "オペレーターのスキルのフレームキル（FK）情報（/fksearch と同じ表）。最短FK数・誤差・詳細。\
status が found なら結果、needs_skill_selection ならスキルが複数あるので choices の skill で呼び直す、\
skill_not_found なら candidates から選んで呼び直す",
    params: &[
        ParamSpec {
            name: "operator",
            required: true,
            description: "オペレーター名（日本語。ひらがな・別名・異格も可）",
            kind: ParamKind::Text,
        },
        ParamSpec {
            name: "skill",
            required: false,
            description: "スキルの指定（表の値。スキルは 1〜3、素質は 素質1 など）。FKのスキルが1つだけなら省略できる",
            kind: ParamKind::Text,
        },
    ],
    path_params: &[],
    mcp_tool: "fk_search",
    example: r#"{"operator":"チェン","skill":"3"}"#,
};

static ENDPOINTS: &[&EndpointSpec] = &[&SEARCH];

/// 返す近い名前の数の上限。
const MAX_DID_YOU_MEAN: usize = 5;

/// エンドポイントの定義（MCP のツールもここから作る）。
pub(crate) fn endpoints() -> &'static [&'static EndpointSpec] {
    ENDPOINTS
}

#[derive(Clone)]
struct FkApiState {
    fk_data_search: Arc<FkDataSearchEngine>,
    external_source: Arc<ExternalSourceRegistry>,
}

pub fn router<S>(
    fk_data_search: Arc<FkDataSearchEngine>,
    external_source: Arc<ExternalSourceRegistry>,
) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(SEARCH.path, get(search))
        .with_state(FkApiState {
            fk_data_search,
            external_source,
        })
}

fn skills_json(skills: &[SkillCandidate]) -> Vec<Value> {
    skills
        .iter()
        .map(|c| json!({ "skill": c.skill_num, "skill_name": c.skill_name }))
        .collect()
}

async fn search(State(state): State<FkApiState>, Query(params): Params) -> ApiResult {
    check_params(&params, &SEARCH)?;
    let query = required(&params, "operator", &SEARCH)?;
    let skill = params.get("skill").map(String::as_str).unwrap_or("");
    let view = state.fk_data_search.view(&state.external_source).await;
    let lookup = view.lookup(query, skill);
    let operator = lookup.operator;
    match lookup.result {
        FkSearchResult::OperatorNotFound => {
            let names = || view.fk_data.by_operator.keys().map(String::as_str);
            let mut did_you_mean = autocomplete(&view.fk_data, query, MAX_DID_YOU_MEAN);
            for name in suggest(query, names()) {
                if did_you_mean.len() < MAX_DID_YOU_MEAN && !did_you_mean.contains(&name) {
                    did_you_mean.push(name);
                }
            }
            Err(ApiError::new(
                StatusCode::NOT_FOUND,
                format!("「{query}」のFK情報は見つかりませんでした"),
            )
            .with("did_you_mean", did_you_mean)
            .with("usage", endpoint_usage(&SEARCH)))
        }
        FkSearchResult::AmbiguousOperator { candidates } => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("「{query}」に当たるオペレーターが複数います。candidates の名前で呼び直してください"),
        )
        .with("candidates", candidates)
        .with("usage", endpoint_usage(&SEARCH))),
        FkSearchResult::NeedsSkillSelection { choices } => Ok(Json(json!({
            "status": "needs_skill_selection",
            "operator": operator,
            "choices": skills_json(&choices),
        }))),
        FkSearchResult::SkillNotFound { candidates } => Ok(Json(json!({
            "status": "skill_not_found",
            "operator": operator,
            "requested_skill": skill,
            "candidates": skills_json(&candidates),
        }))),
        FkSearchResult::Found(found) => Ok(Json(json!({
            "status": "found",
            "operator": operator,
            "skill": found.skill_num,
            "skill_name": found.skill_name,
            "fastest_fk_count": found.fk_num,
            "fk_margin_of_error": found.fk_err,
            "detail": found.detail,
        }))),
    }
}
