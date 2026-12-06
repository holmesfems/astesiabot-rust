use super::*;
use crate::api::{mcp, web_ui_router};
use std::collections::HashSet;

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

#[test]
fn path_params_match_the_placeholders_in_the_path() {
    for endpoint in tool_endpoints() {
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

#[test]
fn examples_name_only_known_params_and_fill_the_required_ones() {
    for endpoint in tool_endpoints() {
        let tool = endpoint.mcp_tool;
        let example: Map<String, Value> = serde_json::from_str(endpoint.example)
            .unwrap_or_else(|e| panic!("{tool} の example が JSON のオブジェクトでない: {e}"));
        let params: Vec<&ParamSpec> = endpoint.path_params.iter().chain(endpoint.params).collect();
        for key in example.keys() {
            assert!(
                params.iter().any(|p| p.name == key),
                "{tool}: 知らない引数 {key}"
            );
        }
        for p in params.iter().filter(|p| p.required) {
            assert!(
                example.contains_key(p.name),
                "{tool}: 必須の {} が無い",
                p.name
            );
        }
    }
}
