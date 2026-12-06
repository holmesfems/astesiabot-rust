use super::*;
use crate::engine::external_source::ExternalSourceRegistry;
use crate::engine::risei_calculator_engine::RiseiCalculatorEngine;
use axum::http::header;
use std::collections::HashSet;
use tokio::sync::OnceCell;

/// Seed だけ（ネットワーク無し）で組み立てた状態をテスト間で共有する（初期計算が重いため）。
async fn state() -> risei::RiseiApiState {
    static STATE: OnceCell<risei::RiseiApiState> = OnceCell::const_new();
    STATE
        .get_or_init(|| async {
            let external_source = Arc::new(ExternalSourceRegistry::load(true).await);
            let risei = Arc::new(
                RiseiCalculatorEngine::load(&external_source)
                    .await
                    .expect("seedから理性価値表を計算できる"),
            );
            risei::RiseiApiState {
                risei,
                external_source,
            }
        })
        .await
        .clone()
}

fn recruit() -> Arc<RecruitEngine> {
    static RECRUIT: std::sync::OnceLock<Arc<RecruitEngine>> = std::sync::OnceLock::new();
    RECRUIT
        .get_or_init(|| Arc::new(RecruitEngine::load_from_seed()))
        .clone()
}

fn all_endpoints() -> impl Iterator<Item = &'static EndpointSpec> {
    risei::endpoints()
        .iter()
        .chain(operators::endpoints())
        .chain(enemies::endpoints())
        .chain(recruit_api::endpoints())
        .copied()
}

/// MCP のクライアントと同じく `POST /mcp` に JSON-RPC を1つ送り、応答の JSON を返す。
async fn rpc(method: &str, params: Value) -> (StatusCode, Value) {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    let request = Request::post(PATH)
        .header(header::HOST, "astesiabot.com")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ACCEPT, "application/json, text/event-stream")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = router::<()>(state().await, recruit())
        .oneshot(request)
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let text = String::from_utf8_lossy(&bytes);
    let json = serde_json::from_str(&text).unwrap_or_else(|_| panic!("JSONではない応答: {text}"));
    (status, json)
}

/// ツールを呼び、(isError, 本文の文字列) を返す。
async fn call_tool_text(name: &str, arguments: Value) -> (bool, String) {
    let (status, response) = rpc(
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    let result = &response["result"];
    let text = result["content"][0]["text"]
        .as_str()
        .unwrap_or_else(|| panic!("text の無い応答: {response}"));
    let is_error = result["isError"].as_bool().unwrap_or(false);
    (is_error, text.to_string())
}

/// ツールを呼び、(isError, 本文の JSON) を返す。
async fn call_tool(name: &str, arguments: Value) -> (bool, Value) {
    let (is_error, text) = call_tool_text(name, arguments).await;
    (is_error, serde_json::from_str(&text).unwrap())
}

/// 同じものを REST で GET した本文（読み込まずに文字列のまま）。
async fn rest(uri: &str) -> String {
    let response = AstesiaMcp::new(state().await, recruit())
        .api
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    String::from_utf8(bytes.to_vec()).unwrap()
}

#[test]
fn every_endpoint_is_a_tool_with_a_unique_name() {
    let mut names = HashSet::new();
    for endpoint in all_endpoints() {
        let name = endpoint.mcp_tool;
        assert!(names.insert(name), "ツール名が重複: {name}");
    }
    assert_eq!(names.len(), AstesiaMcp::tools().len());
}

#[test]
fn path_params_match_the_placeholders_in_the_path() {
    for endpoint in all_endpoints() {
        let placeholders: HashSet<&str> = endpoint
            .path
            .split('/')
            .filter_map(|s| s.strip_prefix('{')?.strip_suffix('}'))
            .collect();
        let params: HashSet<&str> = endpoint.path_params.iter().map(|p| p.name).collect();
        assert_eq!(placeholders, params, "{}", endpoint.path);
        assert!(endpoint.path_params.iter().all(|p| p.required));
    }
}

#[test]
fn input_schema_carries_types_enums_and_required() {
    let stages = find_endpoint("risei_stages").unwrap();
    let schema = Value::Object(input_schema(stages));
    assert_eq!(schema["required"], json!(["stage"]));
    assert_eq!(schema["additionalProperties"], json!(false));
    assert_eq!(schema["properties"]["stage"]["type"], "string");
    assert_eq!(schema["properties"]["limit"]["type"], "integer");
    assert_eq!(
        schema["properties"]["server"]["enum"],
        json!(["global", "mainland"])
    );

    let lists = Value::Object(input_schema(find_endpoint("risei_lists").unwrap()));
    assert_eq!(lists["required"], json!(["kind"]));
    assert_eq!(lists["properties"]["upcoming"]["type"], "boolean");
    assert!(lists["properties"]["kind"]["enum"]
        .as_array()
        .unwrap()
        .contains(&json!("kakin")));

    let search = Value::Object(input_schema(find_endpoint("enemy_search").unwrap()));
    assert!(search.get("required").is_none());
    assert_eq!(search["properties"]["def_min"]["type"], "number");
}

#[test]
fn uri_encodes_values_and_fills_path_params() {
    let args = |v: Value| v.as_object().unwrap().clone();
    let find = find_endpoint("enemy_find").unwrap();
    assert_eq!(
        build_uri(find, &args(json!({ "name": "キッコウソウ", "limit": 3 }))).unwrap(),
        "/api/enemies/find?name=%E3%82%AD%E3%83%83%E3%82%B3%E3%82%A6%E3%82%BD%E3%82%A6&limit=3"
    );
    let search = find_endpoint("enemy_search").unwrap();
    assert_eq!(
        build_uri(
            search,
            &args(
                json!({ "affected_by": ["stun", "sleep"], "include_hidden": true, "motion": null })
            )
        )
        .unwrap(),
        "/api/enemies/search?affected_by=stun%2Csleep&include_hidden=true"
    );
    let lists = find_endpoint("operator_cost_lists").unwrap();
    assert_eq!(
        build_uri(lists, &args(json!({ "kind": "mastery", "star": 6 }))).unwrap(),
        "/api/risei/operators/lists/mastery?star=6"
    );
    assert!(build_uri(lists, &args(json!({ "star": 6 }))).is_err());
}

#[tokio::test]
async fn tools_list_over_http_returns_every_tool() {
    let (status, response) = rpc("tools/list", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{response}");
    let tools = response["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), AstesiaMcp::tools().len());
    let stages = tools.iter().find(|t| t["name"] == "risei_stages").unwrap();
    assert_eq!(stages["annotations"]["readOnlyHint"], true);
    assert_eq!(stages["inputSchema"]["required"], json!(["stage"]));
}

#[tokio::test]
async fn initialize_returns_instructions() {
    let (status, response) = rpc(
        "initialize",
        json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": { "name": "test", "version": "0" },
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    let result = &response["result"];
    assert_eq!(result["serverInfo"]["name"], "astesiabot");
    assert!(result["instructions"]
        .as_str()
        .unwrap()
        .contains("risei_info"));
    assert!(result["capabilities"]["tools"].is_object());
}

#[tokio::test]
async fn tools_return_the_same_json_as_rest() {
    let cases = [
        (
            "risei_stages",
            json!({ "stage": "1-7" }),
            "/api/risei/stages?stage=1-7",
        ),
        (
            "risei_lists",
            json!({ "kind": "te2" }),
            "/api/risei/lists/te2",
        ),
        (
            "enemy_find",
            json!({ "name": "キッコウソウ" }),
            "/api/enemies/find?name=%E3%82%AD%E3%83%83%E3%82%B3%E3%82%A6%E3%82%BD%E3%82%A6",
        ),
        (
            "enemy_detail",
            json!({ "id": "enemy_1306_mhtrtl" }),
            "/api/enemies/enemy_1306_mhtrtl",
        ),
        (
            "risei_materials",
            json!({ "target": "砥石" }),
            "/api/risei/materials?target=%E7%A0%A5%E7%9F%B3",
        ),
        ("risei_info", json!({}), "/api/risei"),
        (
            "operator_profile",
            json!({ "name": "エクシア", "skill": 3, "skill_levels": [7, 10] }),
            "/api/operators/profile?name=%E3%82%A8%E3%82%AF%E3%82%B7%E3%82%A2&skill=3&skill_levels=7%2C10",
        ),
        (
            "recruit_calc",
            json!({ "tags": "Sniper,AoE,Debuff,Ranged,Top Operator" }),
            "/api/recruitment/calc?tags=Sniper%2CAoE%2CDebuff%2CRanged%2CTop%20Operator",
        ),
        (
            "recruit_guaranteed",
            json!({ "star": 5 }),
            "/api/recruitment/guaranteed?star=5",
        ),
    ];
    for (tool, args, uri) in cases {
        // 小数の最後の桁まで同じであることを見るため、JSON として読まずに文字列で比べる。
        let (is_error, body) = call_tool_text(tool, args).await;
        assert!(!is_error, "{tool}: {body}");
        assert_eq!(body, rest(uri).await, "{tool}");
    }
}

#[tokio::test]
async fn bad_arguments_come_back_as_tool_errors() {
    let (is_error, body) = call_tool("risei_materials", json!({ "target": "砥岩" })).await;
    assert!(is_error);
    assert!(body["did_you_mean"].as_array().is_some(), "{body}");

    let (is_error, body) =
        call_tool("risei_stages", json!({ "stage": "1-7", "is_global": true })).await;
    assert!(is_error);
    assert!(body["usage"].is_object(), "{body}");

    let (is_error, body) = call_tool("risei_lists", json!({})).await;
    assert!(is_error);
    assert_eq!(body["error"], "必須引数 kind がありません");
}

#[tokio::test]
async fn unknown_tool_is_a_protocol_error() {
    let (_, response) = rpc("tools/call", json!({ "name": "nope", "arguments": {} })).await;
    assert!(response["error"]["message"]
        .as_str()
        .unwrap()
        .contains("nope"));
}

#[tokio::test]
async fn get_is_not_served() {
    let response = router::<()>(state().await, recruit())
        .oneshot(
            Request::get(PATH)
                .header(header::HOST, "astesiabot.com")
                .header(header::ACCEPT, "text/event-stream")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_ne!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn guide_page_shows_the_url_and_every_tool() {
    let response = guide_router::<()>()
        .oneshot(
            Request::get(GUIDE_PATH)
                .header(header::HOST, "astesiabot.com")
                .header("x-forwarded-proto", "https")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let html = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(html.contains(r#"<code id="mcp-url">https://astesiabot.com/mcp</code>"#));
    assert!(html.contains("toolnav-bar"));
    for tool in AstesiaMcp::tools() {
        assert!(
            html.contains(&format!("<code>{}</code>", tool.name)),
            "{}",
            tool.name
        );
    }
}

#[tokio::test]
async fn request_bodies_up_to_the_limit_are_accepted() {
    // ツールの引数に長い文（公開求人の画面の文字など）が来ても受ける。
    let long_text = "あ".repeat(3_000);
    let (status, response) = rpc(
        "tools/call",
        json!({ "name": "risei_stages", "arguments": { "stage": long_text } }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{response}");
    assert!(response["result"].is_object(), "{response}");
}
