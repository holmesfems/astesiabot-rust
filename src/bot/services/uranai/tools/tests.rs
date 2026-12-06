use super::*;
use crate::api::tool_catalog::{test_deps, tool_endpoints};
use serde_json::Map;
use std::collections::HashSet;

async fn invoker() -> ToolInvoker {
    ToolInvoker::new(&test_deps().await)
}

fn function_names(tools: &[Value]) -> Vec<&str> {
    tools
        .iter()
        .filter(|t| t["type"] == "function")
        .map(|t| t["name"].as_str().unwrap())
        .collect()
}

#[test]
fn every_catalog_tool_is_offered_once_with_the_builtins_last() {
    let tools = chat_tool_definitions();
    let names = function_names(&tools);
    let unique: HashSet<&str> = names.iter().copied().collect();
    assert_eq!(unique.len(), names.len(), "ツール名が重複: {names:?}");
    for def in tool_defs() {
        assert!(unique.contains(def.name), "{} が会話に無い", def.name);
    }
    let builtins: Vec<&str> = tools
        .iter()
        .filter(|t| t["type"] != "function")
        .map(|t| t["type"].as_str().unwrap())
        .collect();
    assert_eq!(builtins, ["web_search", IMAGE_GENERATION]);
    assert_eq!(tools.last().unwrap()["type"], IMAGE_GENERATION);
    for tool in tools.iter().filter(|t| t["type"] == "function") {
        assert_eq!(tool["strict"], true, "{tool}");
    }
}

/// strict の AI は省略した任意の引数を null で送ってくる。例の引数をその形にして呼び、
/// 省略して呼んだときと本文が1文字も違わない（＝MCP・REST と同じ）こと、上限に収まることを見る。
#[tokio::test]
async fn every_tool_answers_its_example_sent_in_the_strict_form() {
    let tools = invoker().await;
    for (endpoint, def) in tool_endpoints().zip(tool_defs()) {
        let example: Map<String, Value> = serde_json::from_str(endpoint.example).unwrap();
        let mut strict = example.clone();
        for p in &def.params {
            strict.entry(p.name).or_insert(Value::Null);
        }
        let expected = tools.call(def.name, &example).await.unwrap();
        assert!(expected.ok, "{}: {}", def.name, expected.body);
        let body = dispatch(def.name, &Value::Object(strict).to_string(), &tools).await;
        assert_eq!(body, expected.body, "{}", def.name);
        assert!(
            body.chars().count() <= MAX_TOOL_OUTPUT_CHARS,
            "{} の例の応答が上限を超える（{}字）",
            def.name,
            body.chars().count()
        );
    }
}

#[tokio::test]
async fn broken_arguments_and_unknown_tools_come_back_as_errors() {
    let tools = invoker().await;
    for args in ["{", "[]", "\"stage\"", ""] {
        let body: Value =
            serde_json::from_str(&dispatch("risei_stages", args, &tools).await).unwrap();
        assert_eq!(
            body["error"], "引数が JSON のオブジェクトではありません",
            "{args:?}"
        );
    }
    let body: Value = serde_json::from_str(&dispatch("nope", "{}", &tools).await).unwrap();
    assert_eq!(body["error"], "不明なツールです: nope");
}

#[tokio::test]
async fn failed_calls_pass_the_rest_body_through() {
    let tools = invoker().await;
    let args = json!({ "target": "砥岩", "server": null, "limit": null });
    let expected = tools
        .call("risei_materials", args.as_object().unwrap())
        .await
        .unwrap();
    assert!(!expected.ok);
    let body = dispatch("risei_materials", &args.to_string(), &tools).await;
    assert_eq!(body, expected.body);
    let parsed: Value = serde_json::from_str(&body).unwrap();
    assert!(parsed["did_you_mean"].is_array(), "{body}");

    let body: Value = serde_json::from_str(
        &dispatch(
            "risei_lists",
            r#"{"kind":"  ","server":null,"upcoming":null}"#,
            &tools,
        )
        .await,
    )
    .unwrap();
    assert_eq!(body["error"], "必須引数 kind がありません");
}

#[test]
fn outputs_over_the_limit_ask_to_narrow_with_the_tools_own_params() {
    let at_limit = "あ".repeat(MAX_TOOL_OUTPUT_CHARS);
    assert_eq!(limit_size("enemy_search", at_limit.clone()), at_limit);

    let over: Value = serde_json::from_str(&limit_size(
        "enemy_search",
        "あ".repeat(MAX_TOOL_OUTPUT_CHARS + 1),
    ))
    .unwrap();
    assert!(
        over["error"].as_str().unwrap().contains("20001字"),
        "{over}"
    );
    assert_eq!(over["usage"]["tool"], "enemy_search");
    let params: Vec<&str> = over["usage"]["params"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert!(params.contains(&"limit"), "{params:?}");

    let info: Value = serde_json::from_str(&limit_size(
        "risei_info",
        "x".repeat(MAX_TOOL_OUTPUT_CHARS + 1),
    ))
    .unwrap();
    assert_eq!(info["usage"]["params"], json!([]));
}
