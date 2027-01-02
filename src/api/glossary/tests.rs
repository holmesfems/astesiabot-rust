use super::*;
use axum::body::Body;
use axum::http::Request;
use tower::ServiceExt;

async fn get(query: &str) -> (StatusCode, Value) {
    let uri = format!("/api/glossary/search?{query}");
    let response = router::<()>()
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
async fn finds_the_official_translation_from_either_language() {
    for (id, zh, ja) in [
        ("ba.liftoff", "起飞", "離陸"),
        ("ba.weightless", "失重", "反重力"),
        ("ba.levitate", "浮空", "浮遊"),
    ] {
        for word in [zh, ja] {
            let (status, body) = get(&format!("query={}", enc(word))).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            let first = &body["results"][0];
            assert_eq!(first["kind"], "term");
            assert_eq!(first["id"], id);
            assert_eq!(first["zh"], zh);
            assert_eq!(first["ja"], ja);
            assert_eq!(first["ja_status"], "公式訳");
            assert_eq!(first["in_global"], true);
            assert_eq!(first["matched_in"], "name");
            assert!(first["description_ja"].is_string());
            let example = &first["examples"][0];
            assert!(example["zh"].as_str().unwrap().contains(zh), "{example}");
            assert!(example["ja"].as_str().unwrap().contains(ja), "{example}");
        }
    }
}

#[tokio::test]
async fn term_descriptions_are_searched_too() {
    let (_, body) = get(&format!("query={}&kind=term", enc("重量"))).await;
    let hit = body["results"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["ja"] == "反重力")
        .unwrap_or_else(|| panic!("{body}"));
    assert_eq!(hit["matched_in"], "description");
}

/// 実データの未訳の用語は日本版に実装されると公式訳になるので、手で作った1件で見る。
#[test]
fn an_unreleased_entry_says_whether_the_name_is_provisional_or_missing() {
    let mut entry = GlossaryEntry {
        kind: GlossaryKind::Operator,
        id: "char_x".into(),
        zh: Some("珊比".into()),
        ja: None,
        ja_provisional: Some("サンピー".into()),
        description_zh: None,
        description_ja: None,
        examples: Vec::new(),
    };
    let hit = |entry: &GlossaryEntry| {
        hit_json(&GlossaryHit {
            entry,
            by_description: false,
        })
    };
    assert_eq!(
        hit(&entry),
        json!({
            "kind": "operator", "id": "char_x", "zh": "珊比", "ja": null,
            "ja_status": "仮訳", "in_global": false, "matched_in": "name",
            "ja_provisional": "サンピー",
        })
    );
    entry.ja_provisional = None;
    let missing = hit(&entry);
    assert_eq!(missing["ja_status"], "未訳");
    assert_eq!(missing["ja"], Value::Null);
    assert!(missing.get("ja_provisional").is_none());
}

#[tokio::test]
async fn kind_and_limit_narrow_the_results() {
    let (status, body) = get(&format!("query={}&kind=operator&limit=1", enc("アーミヤ"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["results"].as_array().unwrap().len(), 1);
    assert_eq!(body["results"][0]["zh"], "阿米娅");
}

#[tokio::test]
async fn limit_is_capped() {
    let (_, body) = get(&format!("query={}&limit=9999", enc("ー"))).await;
    assert!(body["total"].as_u64().unwrap() > MAX_LIMIT as u64);
    assert_eq!(body["results"].as_array().unwrap().len(), MAX_LIMIT);
}

#[tokio::test]
async fn a_near_miss_suggests_names() {
    let (status, body) = get(&format!("query={}", enc("アーミア"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert!(body["did_you_mean"]
        .as_array()
        .unwrap()
        .contains(&json!("アーミヤ")));
}

#[tokio::test]
async fn bad_arguments_are_explained() {
    let (status, body) = get(&format!("query={}&kind=skil", enc("離陸"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["did_you_mean"][0], "skill");
    assert_eq!(get("").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(get("query=x&foo=1").await.0, StatusCode::BAD_REQUEST);
}

#[test]
fn every_listed_kind_parses() {
    for kind in KINDS {
        assert!(parse_kind(Some(&kind.to_string())).is_ok_and(|k| k.is_some()));
    }
}

#[tokio::test]
async fn too_long_query_is_rejected_before_searching() {
    for (len, expected) in [
        (MAX_QUERY_CHARS, StatusCode::NOT_FOUND),
        (MAX_QUERY_CHARS + 1, StatusCode::BAD_REQUEST),
    ] {
        let (status, body) = get(&format!("query={}", enc(&"あ".repeat(len)))).await;
        assert_eq!(status, expected, "{body}");
        assert!(body["error"].is_string() && body["usage"].is_object());
    }
}
