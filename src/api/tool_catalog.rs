//! ツールにする REST API の一覧と、ツールの引数から同じ REST をプロセス内で呼ぶ部品。
//!
//! ツールの名前・説明・引数は各 API の `EndpointSpec` から作る。呼ばれたら同じ API を
//! プロセスの中で GET して、応答の JSON をそのまま返す。引数のチェック・`did_you_mean`・
//! `usage` は REST と同じものになる。

use crate::api::rest_common::{EndpointSpec, ParamKind, ParamSpec};
use crate::api::{enemies, operators, recruit_api, risei};
use crate::engine::recruit::RecruitEngine;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use tower::ServiceExt;

pub(crate) const INSTRUCTIONS: &str = "\
アークナイツ（明日方舟 / Arknights）の理性効率・理性価値・オペレーターの育成コスト（risei_* / operator_*）、\
オペレーターの性能（operator_profile）、敵のステータス（enemy_*）、公開求人のタグ計算（recruit_*）を返す。Discord bot astesiabot と同じ計算結果。
- アークナイツの効率・素材・敵の数値は、記憶や Wiki の知識で答えず、必ずこのツールで調べる。
- 名前の引数は日本語名（オペレーター・素材カテゴリ・敵）。素材カテゴリ名や効率表の種類が分からなければ、\
推測せず risei_info を、敵の数値や状態異常の名前は enemy_info を見る。
- オペレーターの性能・スキル・素質・モジュールの数値も記憶で答えず operator_profile で調べる。\
特化やモジュールの比較は skill_levels / module_levels にレベルを並べ、必要な項目だけ include で絞る。
- 公開求人のタグは、画面の表示どおりの文字で recruit_calc に渡す（翻訳しない。言語で日本版か大陸版かを判別する）。応答の tags で読み方を確かめる。結果だけを返すので、どれを選ぶかは自分で決める。
- 間違った引数には {error, did_you_mean?, usage?} が返る。did_you_mean の候補で呼び直す。
- 効率・ドロップ率などの比率は 1.0 = 100%。理性価値は penguin-stats のドロップデータから120分ごとに再計算され、\
updated_at（UTC）が計算時刻。数値を引用するときはこの日時も添える。
- server=global は日本版（グローバル版）基準、mainland は大陸版基準（新ステージ・新素材込み）。
- 敵の数値は基本値で、ステージごとのレベル・上書き・強襲や契約の倍率は入らない（応答の note）。";

/// ツールに出すエンドポイント（ツールの並び順もこの順）。
pub(crate) fn tool_endpoints() -> impl Iterator<Item = &'static EndpointSpec> {
    risei::endpoints()
        .iter()
        .chain(operators::endpoints())
        .chain(enemies::endpoints())
        .chain(recruit_api::endpoints())
        .copied()
}

pub(crate) fn find_endpoint(tool: &str) -> Option<&'static EndpointSpec> {
    tool_endpoints().find(|e| e.mcp_tool == tool)
}

fn param_schema(param: &ParamSpec) -> Value {
    let mut schema = match param.kind {
        ParamKind::Text => json!({ "type": "string" }),
        ParamKind::Integer => json!({ "type": "integer" }),
        ParamKind::Number => json!({ "type": "number" }),
        ParamKind::Boolean => json!({ "type": "boolean" }),
        ParamKind::Choice(values) => json!({ "type": "string", "enum": values }),
    };
    schema["description"] = json!(param.description);
    schema
}

pub(crate) fn input_schema(endpoint: &EndpointSpec) -> Map<String, Value> {
    let params = || endpoint.path_params.iter().chain(endpoint.params);
    let properties: Map<String, Value> = params()
        .map(|p| (p.name.to_string(), param_schema(p)))
        .collect();
    let required: Vec<&str> = params().filter(|p| p.required).map(|p| p.name).collect();
    let mut schema = Map::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), Value::Object(properties));
    if !required.is_empty() {
        schema.insert("required".into(), json!(required));
    }
    schema.insert("additionalProperties".into(), json!(false));
    schema
}

/// 引数の値を REST のクエリの文字列にする。配列はカンマ区切り（`affected_by` などがその形）。
fn arg_to_string(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        Value::Array(items) => Some(
            items
                .iter()
                .filter_map(arg_to_string)
                .collect::<Vec<_>>()
                .join(","),
        ),
        other => Some(other.to_string()),
    }
}

/// RFC 3986 の unreserved（英数字と `-` `.` `_` `~`）以外を符号化する。
const QUERY_VALUE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

fn encode(s: &str) -> String {
    utf8_percent_encode(s, QUERY_VALUE).to_string()
}

/// ツールの引数から REST の URI（パス＋クエリ）を組み立てる。
///
/// パスの `{name}` に入らなかった引数は全部クエリに回す。知らない引数も捨てずに渡し、
/// REST 側の「未知の引数は400＋did_you_mean」に任せる。
pub(crate) fn build_uri(
    endpoint: &EndpointSpec,
    args: &Map<String, Value>,
) -> Result<String, Value> {
    let mut path = endpoint.path.to_string();
    for param in endpoint.path_params {
        let value = args
            .get(param.name)
            .and_then(arg_to_string)
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| json!({ "error": format!("必須引数 {} がありません", param.name) }))?;
        path = path.replace(&format!("{{{}}}", param.name), &encode(value.trim()));
    }
    let query: Vec<String> = args
        .iter()
        .filter(|(key, _)| !endpoint.path_params.iter().any(|p| p.name == key.as_str()))
        .filter_map(|(key, value)| {
            arg_to_string(value).map(|v| format!("{}={}", encode(key), encode(&v)))
        })
        .collect();
    if !query.is_empty() {
        path.push('?');
        path.push_str(&query.join("&"));
    }
    Ok(path)
}

/// ツールに出す REST API だけを載せたルーター。ツールはこれを GET する。
pub(crate) fn rest_router(
    risei_state: risei::RiseiApiState,
    recruit: Arc<RecruitEngine>,
) -> Router {
    operators::router(risei_state.external_source.clone())
        .merge(risei::router(risei_state))
        .merge(enemies::router())
        .merge(recruit_api::router(recruit))
}

/// `api` に GET して (状態, 本文) を返す。失敗は内部エラーの文。
pub(crate) async fn get(api: &Router, uri: &str) -> Result<(StatusCode, String), String> {
    let request = Request::get(uri)
        .body(Body::empty())
        .map_err(|e| e.to_string())?;
    let response = api
        .clone()
        .oneshot(request)
        .await
        .unwrap_or_else(|infallible| match infallible {});
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .map_err(|e| e.to_string())?;
    // 本文は読み込み直さずにそのまま渡す。serde_json の既定の f64 の読み込みは最後の1桁が
    // ずれることがあり、読んで書き直すと REST と値が変わる。
    let body = match String::from_utf8(bytes.to_vec()) {
        Ok(text) if serde_json::from_str::<serde::de::IgnoredAny>(&text).is_ok() => text,
        _ => json!({ "error": String::from_utf8_lossy(&bytes) }).to_string(),
    };
    Ok((status, body))
}
