use super::*;
use axum::body::Body;
use axum::http::Request;
use serde_json::Value;
use tokio::sync::OnceCell;
use tower::ServiceExt;

async fn registry() -> Arc<ExternalSourceRegistry> {
    static REGISTRY: OnceCell<Arc<ExternalSourceRegistry>> = OnceCell::const_new();
    REGISTRY
        .get_or_init(|| async { Arc::new(ExternalSourceRegistry::load(true).await) })
        .await
        .clone()
}

async fn get(uri: &str) -> (StatusCode, Value) {
    let response = router::<()>(registry().await)
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

fn uri(query: &str) -> String {
    format!("/api/operators/profile?{query}")
}

fn enc(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

#[tokio::test]
async fn profile_by_hiragana_name_returns_every_section_by_default() {
    let (status, body) = get(&uri(&format!("name={}", enc("えくしあ")))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["operator"]["id"], "char_103_angel");
    for key in [
        "stats",
        "range",
        "trait",
        "talents",
        "skills",
        "modules",
        "tokens",
        "conditions",
    ] {
        assert!(body.get(key).is_some(), "{key}: {body}");
    }
    assert_eq!(body["stats"]["total"]["atk"], 630.0);
}

#[tokio::test]
async fn include_and_levels_narrow_the_response() {
    let (status, body) = get(&uri(&format!(
        "name={}&include=skills&skill=3&skill_levels=7,10",
        enc("エクシア")
    )))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.get("stats").is_none() && body.get("modules").is_none());
    assert!(body["operator"].get("rarity").is_none());
    let skills = body["skills"].as_array().unwrap();
    assert_eq!(skills.len(), 1);
    assert_eq!(skills[0]["levels"].as_array().unwrap().len(), 2);
    assert_eq!(skills[0]["changes"][0]["from"], "Lv7");
}

#[tokio::test]
async fn ambiguous_and_unknown_names_explain_how_to_retry() {
    let (status, body) = get(&uri(&format!("name={}", enc("アーミヤ")))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["candidates"].as_array().unwrap().len() >= 2, "{body}");

    let (status, body) = get(&uri(&format!("name={}", enc("エクシャ")))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["did_you_mean"]
        .as_array()
        .unwrap()
        .contains(&json!("エクシア")));
}

#[tokio::test]
async fn bad_arguments_are_400_with_usage() {
    for query in [
        "name=char_103_angel&include=stat",
        "name=char_103_angel&skill_levels=11",
        "name=char_103_angel&potential=7",
        "name=char_103_angel&phase=0&level=60",
        "name=char_103_angel&module=Z",
        "name=char_103_angel&is_global=true",
    ] {
        let (status, body) = get(&uri(query)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        assert!(body["error"].is_string(), "{query}: {body}");
    }
    let (_, body) = get(&uri("name=char_103_angel&include=stat")).await;
    assert_eq!(body["did_you_mean"], json!(["stats"]));
}

fn base_uri(query: &str) -> String {
    format!("/api/operators/base_skills?{query}")
}

#[tokio::test]
async fn base_skills_default_to_shift_rooms_of_global_operators() {
    let (status, body) = get(&base_uri("")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["rooms"],
        json!(["制御中枢", "発電所", "製造所", "貿易所", "応接室", "事務室"])
    );
    let operators = body["operators"].as_array().unwrap();
    assert_eq!(body["operator_count"], operators.len());
    assert!(operators.iter().all(|o| o["in_global"] == true));
    let rooms: Vec<&str> = operators
        .iter()
        .flat_map(|o| o["skills"].as_array().unwrap())
        .map(|s| s["room"].as_str().unwrap())
        .collect();
    assert!(!rooms.contains(&"宿舎") && !rooms.contains(&"訓練室") && !rooms.contains(&"加工所"));
    assert!(body["note"].is_string());
}

#[tokio::test]
async fn base_skills_for_a_roster_resolve_names_and_terms() {
    let (status, body) = get(&base_uri(&format!(
        "operators={}",
        enc("えくしあ,ムリナール")
    )))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let operators = body["operators"].as_array().unwrap();
    let names: Vec<&str> = operators
        .iter()
        .map(|o| o["name"].as_str().unwrap())
        .collect();
    assert_eq!(names.len(), 2, "{names:?}");
    let exusia = operators
        .iter()
        .find(|o| o["id"] == "char_103_angel")
        .unwrap();
    assert_eq!(exusia["rarity"], 6);
    assert!(exusia["skills"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["room"] == "貿易所"));
    // 説明文に出てくる用語は terms で引ける。
    let mlynar = operators
        .iter()
        .find(|o| o["id"] == "char_4064_mlynar")
        .unwrap();
    for skill in mlynar["skills"].as_array().unwrap() {
        assert!(
            !skill["description"].as_str().unwrap().contains('<'),
            "{skill}"
        );
        for term in skill["terms"].as_array().unwrap() {
            assert!(body["terms"][term.as_str().unwrap()]["description"].is_string());
        }
    }
}

#[tokio::test]
async fn base_skills_rooms_keyword_and_ambiguous_names() {
    let (status, body) = get(&base_uri(&format!(
        "operators={}&rooms={}",
        enc("アーミヤ"),
        enc("中枢,宿舎")
    )))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["rooms"], json!(["制御中枢", "宿舎"]));
    assert_eq!(body["ambiguous"][0]["input"], "アーミヤ");
    assert!(body["operators"]
        .as_array()
        .unwrap()
        .iter()
        .any(|o| o["id"] == "char_002_amiya"));

    let (status, body) = get(&base_uri(&format!("keyword={}", enc("受注効率")))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["operator_count"].as_u64().unwrap() > 0);
}

#[tokio::test]
async fn base_skills_bad_arguments_are_400() {
    let (status, body) = get(&base_uri(&format!(
        "operators={}",
        enc("エクシア,エクシアア,だれでもない人")
    )))
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let unknown = body["unknown"].as_array().unwrap();
    assert_eq!(unknown.len(), 2, "見つからない名前はまとめて返す: {body}");
    assert!(unknown[0]["did_you_mean"]
        .as_array()
        .unwrap()
        .contains(&json!("エクシア")));

    let (status, body) = get(&base_uri(&format!("rooms={}", enc("倉庫")))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(body["usage"].is_object() || body["usage"].is_array());

    let (status, _) = get(&base_uri("server=cn")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = get(&base_uri("room=x")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn base_skills_accept_a_roster_of_every_operator() {
    let combat = registry().await.operator_combat.get().await;
    let ids: Vec<&str> = combat.operators.keys().map(String::as_str).collect();
    let (status, body) = get(&base_uri(&format!("operators={}", ids.join(",")))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["operator_count"].as_u64().unwrap() > 0);
}

#[tokio::test]
async fn base_skills_reject_more_names_than_there_are_operators() {
    let count = registry().await.operator_combat.get().await.operators.len();
    let names: Vec<String> = (0..=count).map(|i| format!("zz{i}")).collect();
    let (status, body) = get(&base_uri(&format!("operators={}", names.join(",")))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert!(body.get("unknown").is_none(), "{body}");
    assert!(body["usage"].is_object(), "{body}");
}

#[tokio::test]
async fn base_skills_look_up_a_repeated_name_once() {
    let repeated = vec![enc("エクシアア"); 1000].join(",");
    let (status, body) = get(&base_uri(&format!("operators={repeated}"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["unknown"].as_array().unwrap().len(), 1, "{body}");

    let repeated = vec![enc("アーミヤ"); 1000].join(",");
    let (status, body) = get(&base_uri(&format!("operators={repeated}"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["ambiguous"].as_array().unwrap().len(), 1, "{body}");
}

#[tokio::test]
async fn base_skills_suggest_only_for_the_first_unknown_names() {
    for (count, suggested) in [
        (MAX_SUGGESTED_NAMES, MAX_SUGGESTED_NAMES),
        (MAX_SUGGESTED_NAMES + 2, MAX_SUGGESTED_NAMES),
    ] {
        let names: Vec<String> = (0..count).map(|i| format!("zz{i}")).collect();
        let (status, body) = get(&base_uri(&format!("operators={}", names.join(",")))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        let unknown = body["unknown"].as_array().unwrap();
        let inputs: Vec<&str> = unknown
            .iter()
            .map(|u| u["input"].as_str().unwrap())
            .collect();
        assert_eq!(inputs, names, "見つからない名前は全部返す");
        for (i, u) in unknown.iter().enumerate() {
            assert_eq!(u.get("did_you_mean").is_some(), i < suggested, "{u}");
        }
    }
}
