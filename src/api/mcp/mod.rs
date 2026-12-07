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

#[cfg(test)]
use crate::api::tool_catalog::build_uri;
use crate::api::tool_catalog::{
    mcp_input_schema, mcp_instructions, tool_defs, tool_endpoints, ToolDef, ToolInvoker,
    UnknownTool,
};
use askama::Template;
#[cfg(test)]
use axum::body::Body;
use axum::http::HeaderMap;
#[cfg(test)]
use axum::http::{Request, StatusCode};
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData as McpError, RoleServer, ServerHandler};
#[cfg(test)]
use serde_json::{json, Value};
use std::sync::Arc;
#[cfg(test)]
use tower::ServiceExt;

pub const PATH: &str = "/mcp";
pub const GUIDE_PATH: &str = "/ArknightsMCP";

/// `/recruitment/` と同じ上限。ツールの引数は短いので十分。
const MAX_REQUEST_BODY_BYTES: usize = 64 * 1024;

fn tool(def: &ToolDef) -> Tool {
    Tool::new(def.name, def.description, mcp_input_schema(def)).with_annotations(
        ToolAnnotations::new()
            .read_only(true)
            .destructive(false)
            .idempotent(true)
            .open_world(false),
    )
}

#[derive(Clone)]
pub struct AstesiaMcp {
    tools: ToolInvoker,
}

impl AstesiaMcp {
    pub fn new(tools: ToolInvoker) -> Self {
        Self { tools }
    }

    fn tools() -> Vec<Tool> {
        tool_defs().iter().map(tool).collect()
    }

    async fn call(&self, name: &str, args: &JsonObject) -> Result<CallToolResult, McpError> {
        let output = self
            .tools
            .call(name, args)
            .await
            .map_err(|UnknownTool(name)| {
                McpError::invalid_params(format!("不明なツールです: {name}"), None)
            })?;
        let content = vec![ContentBlock::text(output.body)];
        Ok(if output.ok {
            CallToolResult::success(content)
        } else {
            CallToolResult::error(content)
        })
    }
}

impl ServerHandler for AstesiaMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new("astesiabot", env!("CARGO_PKG_VERSION"))
                    .with_title("astesiabot（アークナイツ）"),
            )
            .with_instructions(mcp_instructions())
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
        let started = std::time::Instant::now();
        let result = self.call(&request.name, &args).await;
        // どのツールがどれだけ使われているかを Heroku のログで数えるため。引数は出さない（利用者の入力を残さない）。
        let outcome = match &result {
            Ok(r) if r.is_error == Some(true) => "error",
            Ok(_) => "ok",
            Err(_) => "unknown_tool",
        };
        eprintln!(
            "mcp tool={} result={outcome} ms={}",
            request.name,
            started.elapsed().as_millis()
        );
        result.map(Into::into)
    }
}

/// `POST /mcp` を受けるルーター。
pub fn router<S>(tools: ToolInvoker) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let handler = AstesiaMcp::new(tools);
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
    example: &'static str,
}

#[derive(Template)]
#[template(path = "mcpg_index.html")]
struct GuideTemplate {
    base: String,
    page_path: &'static str,
    mcp_path: &'static str,
    tools: Vec<GuideTool>,
    /// MCP と一緒に使うスキルの zip の URL（パス）。
    base_shift_skill_zip: String,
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
                example: e.example,
            })
            .collect(),
        base_shift_skill_zip: super::skills::zip_path("arknights-base-shift"),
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
