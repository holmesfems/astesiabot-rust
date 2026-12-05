//! MCP サーバー（`POST /mcp`。Streamable HTTP・stateless）。
//!
//! `/api/risei/*`・`/api/operators/*`・`/api/enemies/*`・`/api/recruitment/*` を MCP のツールとして出す。ツールの名前・説明・引数は
//! 各 API の `EndpointSpec` から作り、呼ばれたら同じ API を
//! プロセスの中で GET して、応答の JSON をそのまま返す。引数のチェック・`did_you_mean`・
//! `usage` は REST と同じものになる。
//!
//! REST と同じく認証なしの公開で、読むだけ。Heroku はプロセスに状態を持てない（再起動で消え、
//! 複数台にもなり得る）ので、セッションを持たない stateless で動かす。
//!
//! 使い方の案内ページ（`GET /ArknightsMCP`）もここに置く。状態が要らないので `web_ui_router()` に載る。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{EndpointSpec, ParamKind, ParamSpec};
use crate::api::{enemies, operators, recruit_api, risei};
use crate::engine::recruit::RecruitEngine;
use askama::Template;
use axum::body::Body;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use tower::ServiceExt;

pub const PATH: &str = "/mcp";
pub const GUIDE_PATH: &str = "/ArknightsMCP";

/// `/recruitment/` と同じ上限。ツールの引数は短いので十分。
const MAX_REQUEST_BODY_BYTES: usize = 64 * 1024;

const INSTRUCTIONS: &str = "\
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

/// MCP に出すエンドポイント（ツールの並び順もこの順）。
fn tool_endpoints() -> impl Iterator<Item = &'static EndpointSpec> {
    risei::endpoints()
        .iter()
        .chain(operators::endpoints())
        .chain(enemies::endpoints())
        .chain(recruit_api::endpoints())
        .copied()
}

fn find_endpoint(tool: &str) -> Option<&'static EndpointSpec> {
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

fn input_schema(endpoint: &EndpointSpec) -> JsonObject {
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

fn tool(endpoint: &'static EndpointSpec) -> Tool {
    Tool::new(
        endpoint.mcp_tool,
        endpoint.description,
        input_schema(endpoint),
    )
    .with_annotations(
        ToolAnnotations::new()
            .read_only(true)
            .destructive(false)
            .idempotent(true)
            .open_world(false),
    )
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
fn build_uri(endpoint: &EndpointSpec, args: &JsonObject) -> Result<String, Value> {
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

fn json_result(status: StatusCode, body: String) -> CallToolResult {
    let content = vec![ContentBlock::text(body)];
    if status.is_success() {
        CallToolResult::success(content)
    } else {
        CallToolResult::error(content)
    }
}

#[derive(Clone)]
pub struct AstesiaMcp {
    /// ツールに出す REST API だけを載せたルーター。ツールはこれを GET する。
    api: Router,
}

impl AstesiaMcp {
    pub fn new(risei_state: risei::RiseiApiState, recruit: Arc<RecruitEngine>) -> Self {
        Self {
            api: operators::router(risei_state.external_source.clone())
                .merge(risei::router(risei_state))
                .merge(enemies::router())
                .merge(recruit_api::router(recruit)),
        }
    }

    fn tools() -> Vec<Tool> {
        tool_endpoints().map(tool).collect()
    }

    async fn call(&self, name: &str, args: &JsonObject) -> Result<CallToolResult, McpError> {
        let Some(endpoint) = find_endpoint(name) else {
            return Err(McpError::invalid_params(
                format!("不明なツールです: {name}"),
                None,
            ));
        };
        let uri = match build_uri(endpoint, args) {
            Ok(uri) => uri,
            Err(body) => return Ok(json_result(StatusCode::BAD_REQUEST, body.to_string())),
        };
        let request = Request::get(&uri)
            .body(Body::empty())
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;
        let response = self
            .api
            .clone()
            .oneshot(request)
            .await
            .unwrap_or_else(|infallible| match infallible {});
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .map_err(|e| McpError::internal_error(e.to_string(), None))?;
        // 本文は読み込み直さずにそのまま渡す。serde_json の既定の f64 の読み込みは最後の1桁が
        // ずれることがあり、読んで書き直すと REST と値が変わる。
        let body = match String::from_utf8(bytes.to_vec()) {
            Ok(text) if serde_json::from_str::<serde::de::IgnoredAny>(&text).is_ok() => text,
            _ => json!({ "error": String::from_utf8_lossy(&bytes) }).to_string(),
        };
        Ok(json_result(status, body))
    }
}

impl ServerHandler for AstesiaMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new("astesiabot", env!("CARGO_PKG_VERSION"))
                    .with_title("astesiabot（アークナイツ）"),
            )
            .with_instructions(INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        Ok(ListToolsResult::with_all_items(Self::tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        let args = request.arguments.unwrap_or_default();
        self.call(&request.name, &args).await.map(Into::into)
    }
}

/// `POST /mcp` を受けるルーター。
pub fn router<S>(risei_state: risei::RiseiApiState, recruit: Arc<RecruitEngine>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let handler = AstesiaMcp::new(risei_state, recruit);
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_max_request_body_bytes(MAX_REQUEST_BODY_BYTES)
        // 既定はループバックの Host しか受けない（手元で動かす MCP サーバー向けの DNS リバインディング対策）。
        // ここは公開サーバーで、前の Cloudflare・Heroku が Host を決めるので外す。読むだけ・認証なしなので
        // ブラウザから叩かれても困らない（Origin も見ない）。
        .disable_allowed_hosts();
    let service = StreamableHttpService::new(
        move || Ok(handler.clone()),
        Arc::new(NeverSessionManager::default()),
        config,
    );
    Router::new().route_service(PATH, service)
}

struct GuideTool {
    name: &'static str,
    description: &'static str,
}

#[derive(Template)]
#[template(path = "mcpg_index.html")]
struct GuideTemplate {
    base: String,
    page_path: &'static str,
    mcp_path: &'static str,
    tools: Vec<GuideTool>,
    /// ツール切り替えヘッダー(templates_shared/toolnav.html)用。このページのチップは無い。
    active_tool: &'static str,
    lang: &'static str,
}

async fn guide(headers: HeaderMap) -> Html<String> {
    let page = GuideTemplate {
        base: super::base_url(&headers),
        page_path: GUIDE_PATH,
        mcp_path: PATH,
        tools: tool_endpoints()
            .map(|e| GuideTool {
                name: e.mcp_tool,
                description: e.description,
            })
            .collect(),
        active_tool: "mcp",
        lang: "ja",
    }
    .render()
    .unwrap();
    Html(page)
}

/// 案内ページ（`GET /ArknightsMCP`）のルーター。
pub fn guide_router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new().route(GUIDE_PATH, get(guide))
}
