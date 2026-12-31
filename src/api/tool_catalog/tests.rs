use super::*;
use crate::api::{mcp, web_ui_router};
use std::collections::HashSet;

fn input_schema(endpoint: &EndpointSpec) -> Map<String, Value> {
    mcp_input_schema(&tool_def(endpoint))
}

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

/// 変換の形を固定する代表の定義（実際のエンドポイントを使うと、足すたびに snapshot が変わる）。
fn sample_def() -> ToolDef {
    ToolDef {
        name: "sample",
        description: "説明",
        params: vec![
            ParamDef {
                name: "kind",
                description: "パスの引数",
                required: true,
                kind: ParamKind::Choice(&["a", "b"]),
            },
            ParamDef {
                name: "name",
                description: "必須の文字列",
                required: true,
                kind: ParamKind::Text,
            },
            ParamDef {
                name: "limit",
                description: "任意の整数",
                required: false,
                kind: ParamKind::Integer,
            },
            ParamDef {
                name: "min",
                description: "任意の数",
                required: false,
                kind: ParamKind::Number,
            },
            ParamDef {
                name: "flag",
                description: "任意の真偽",
                required: false,
                kind: ParamKind::Boolean,
            },
            ParamDef {
                name: "server",
                description: "任意の選択肢",
                required: false,
                kind: ParamKind::Choice(&["global", "mainland"]),
            },
        ],
    }
}

fn pretty(schema: Map<String, Value>) -> String {
    serde_json::to_string_pretty(&Value::Object(schema)).unwrap()
}

#[test]
fn schemas_for_the_sample_tool() {
    insta::assert_snapshot!("mcp_input_schema", pretty(mcp_input_schema(&sample_def())));
    insta::assert_snapshot!(
        "openai_strict_parameters",
        pretty(openai_strict_parameters(&sample_def()))
    );
}

#[test]
fn schemas_for_a_tool_without_params() {
    let def = ToolDef {
        name: "info",
        description: "引数なし",
        params: vec![],
    };
    assert_eq!(
        Value::Object(mcp_input_schema(&def)),
        json!({ "type": "object", "properties": {}, "additionalProperties": false })
    );
    assert_eq!(
        Value::Object(openai_strict_parameters(&def)),
        json!({ "type": "object", "properties": {}, "required": [], "additionalProperties": false })
    );
}

/// OpenAI の strict の決まり: 全部の引数が required、必須の引数は null 不可、任意の引数は null 可、
/// 選択肢の任意の引数は enum にも null、追加の引数は不可。
#[test]
fn every_tool_follows_the_strict_rules() {
    for def in tool_defs() {
        let schema = Value::Object(openai_strict_parameters(&def));
        let tool = def.name;
        assert_eq!(schema["additionalProperties"], json!(false), "{tool}");
        let required: HashSet<&str> = schema["required"]
            .as_array()
            .unwrap_or_else(|| panic!("{tool}: required が無い"))
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let properties = schema["properties"].as_object().unwrap();
        assert_eq!(
            required,
            properties
                .keys()
                .map(String::as_str)
                .collect::<HashSet<_>>(),
            "{tool}"
        );
        for p in &def.params {
            let prop = &properties[p.name];
            let nullable = prop["type"]
                .as_array()
                .is_some_and(|types| types.contains(&json!("null")));
            assert_eq!(nullable, !p.required, "{tool}.{}", p.name);
            if let Some(values) = prop["enum"].as_array() {
                assert_eq!(
                    values.contains(&Value::Null),
                    !p.required,
                    "{tool}.{}",
                    p.name
                );
            }
        }
    }
}

/// 例の引数が strict の定義に合う（型・選択肢）。配列など strict では来ない形を例に書かない。
#[test]
fn examples_fit_the_strict_schema() {
    for endpoint in tool_endpoints() {
        let def = tool_def(endpoint);
        let example: Map<String, Value> = serde_json::from_str(endpoint.example).unwrap();
        for (key, value) in &example {
            let param = def.params.iter().find(|p| p.name == key).unwrap();
            let fits = match param.kind {
                ParamKind::Text => value.is_string(),
                ParamKind::Integer => value.is_i64() || value.is_u64(),
                ParamKind::Number => value.is_number(),
                ParamKind::Boolean => value.is_boolean(),
                ParamKind::Choice(values) => value.as_str().is_some_and(|v| values.contains(&v)),
            };
            assert!(fits, "{}.{key} = {value}", def.name);
        }
    }
}

/// 使い方の文に書いたツール名・引数名が実在する（改名したのに文が古い、を止める）。
/// `risei_*` のような書き方はその前置きのツールがあればよい。
#[test]
fn names_in_the_tool_guide_exist() {
    let response_fields = ["did_you_mean", "updated_at", "ja_provisional", "ja_status"];
    let defs = tool_defs();
    let known = |word: &str| -> bool {
        if let Some(prefix) = word.strip_suffix('*') {
            return defs.iter().any(|d| d.name.starts_with(prefix));
        }
        response_fields.contains(&word)
            || defs
                .iter()
                .any(|d| d.name == word || d.params.iter().any(|p| p.name == word))
    };
    let text = mcp_instructions();
    let words: Vec<&str> = text
        .split(|c: char| !(c.is_ascii_lowercase() || c == '_' || c == '*'))
        .filter(|w| w.contains('_'))
        .collect();
    assert!(words.contains(&"fk_search"), "{words:?}");
    for word in words {
        assert!(known(word), "使い方の文に知らない名前: {word}");
    }
}
