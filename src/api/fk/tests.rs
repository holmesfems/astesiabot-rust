use super::*;
use axum::body::Body;
use axum::http::Request;
use tower::ServiceExt;

async fn get(uri: &str) -> (StatusCode, Value) {
    let deps = crate::api::tool_catalog::test_deps().await;
    let response = router::<()>(deps.fk_data_search, deps.external_source)
        .oneshot(Request::get(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

fn enc(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

#[tokio::test]
async fn found_returns_the_resolved_skill() {
    let (status, body) = get(&format!(
        "/api/fk/search?operator={}&skill=3",
        enc("チェン")
    ))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "found");
    assert_eq!(body["operator"], "チェン");
    assert_eq!(body["skill"], "3");
    assert_eq!(body["fastest_fk_count"], "1");
}

#[tokio::test]
async fn omitted_skill_is_filled_when_there_is_only_one() {
    let (status, body) = get(&format!("/api/fk/search?operator={}", enc("前衛アーミヤ"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "found");
    assert_eq!(body["operator"], "アーミヤ（前衛）");
    assert_eq!(body["skill"], "2");
    assert_ne!(body["skill_name"], "", "スキル名はゲームデータの名前で引く");
}

#[tokio::test]
async fn several_skills_ask_for_a_choice() {
    let (status, body) = get(&format!("/api/fk/search?operator={}", enc("チェン"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "needs_skill_selection");
    let skills: Vec<&str> = body["choices"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["skill"].as_str().unwrap())
        .collect();
    assert_eq!(skills, ["2", "3"]);
}

#[tokio::test]
async fn unknown_skill_lists_candidates_in_the_same_shape() {
    let (status, body) = get(&format!(
        "/api/fk/search?operator={}&skill=1",
        enc("チェン")
    ))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "skill_not_found");
    assert_eq!(body["requested_skill"], "1");
    assert_eq!(body["candidates"][0]["skill"], "2");
    assert!(body["candidates"][0]["skill_name"].is_string());
}

#[tokio::test]
async fn a_substring_is_not_taken_as_a_name() {
    let (status, body) = get(&format!("/api/fk/search?operator={}", enc("遊龍"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert!(
        body["did_you_mean"]
            .as_array()
            .unwrap()
            .contains(&json!("遊龍チェン")),
        "{body}"
    );
}

#[tokio::test]
async fn bad_arguments_are_json_errors() {
    let (status, body) = get("/api/fk/search").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "必須引数 operator がありません");
    let (status, body) = get("/api/fk/search?operator=a&skillnum=1").await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["did_you_mean"].as_array().is_some(), "{body}");
}
