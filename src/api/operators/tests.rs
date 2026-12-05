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
