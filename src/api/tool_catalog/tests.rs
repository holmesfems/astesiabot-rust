use super::*;
use crate::api::{mcp, web_ui_router};

async fn invoker() -> ToolInvoker {
    ToolInvoker::new(&test_deps().await)
}

/// run_api と同じ組み合わせで merge しても、同じルートの二重登録で panic しない。
#[tokio::test]
async fn rest_router_merges_with_the_web_ui_and_mcp_routers() {
    let tools = invoker().await;
    let app = web_ui_router::<()>()
        .merge(tools.rest_router())
        .merge(mcp::router::<()>(tools.clone()));
    let response = app
        .oneshot(Request::get("/api/enemies").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn unknown_tool_is_an_error_not_a_body() {
    let err = invoker()
        .await
        .call("nope", &Map::new())
        .await
        .expect_err("知らないツール");
    assert_eq!(err.0, "nope");
}

#[tokio::test]
async fn missing_path_param_is_a_failed_output() {
    let out = invoker()
        .await
        .call("risei_lists", &Map::new())
        .await
        .unwrap();
    assert!(!out.ok);
    assert_eq!(out.body, r#"{"error":"必須引数 kind がありません"}"#);
}
