use super::*;
use axum::body::Body;
use axum::http::Request;
use tower::ServiceExt;

async fn get(uri: &str) -> (StatusCode, Value) {
    let response = router::<()>()
        .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let body = serde_json::from_slice(&bytes).unwrap_or_else(|_| panic!("{uri}: JSONではない応答"));
    (status, body)
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'=' | b'&' | b',' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[test]
fn every_stat_has_min_and_max_params() {
    for stat in Stat::ALL {
        for suffix in ["_min", "_max"] {
            let name = format!("{}{suffix}", stat.key());
            assert!(
                SEARCH.params.iter().any(|p| p.name == name),
                "{name} が SEARCH の引数に無い"
            );
        }
    }
}

#[tokio::test]
async fn index_lists_endpoints_with_and_without_trailing_slash() {
    for path in ["/api/enemies", "/api/enemies/"] {
        let (status, body) = get(path).await;
        assert_eq!(status, StatusCode::OK, "{path}");
        let paths: Vec<&str> = body["endpoints"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths, ENDPOINTS.iter().map(|e| e.path).collect::<Vec<_>>());
        assert!(body["enemy_count"].as_u64().unwrap() > 1000);
        assert!(!body["grade_bands"].as_array().unwrap().is_empty());
    }
}

#[tokio::test]
async fn find_returns_levels_and_grades() {
    let (status, body) = get(&format!(
        "/api/enemies/find?{}",
        encode("name=きっこうそう")
    ))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let enemy = &body["enemies"][0];
    assert_eq!(enemy["id"], "enemy_1306_mhtrtl");
    assert_eq!(enemy["levels"][0]["grades"]["max_hp"], "A");
    assert!(body["note"].as_str().unwrap().contains("基本値"));
}

#[tokio::test]
async fn find_unknown_name_is_404_with_usage() {
    let (status, body) = get(&format!(
        "/api/enemies/find?{}",
        encode("name=存在しない敵xyz")
    ))
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["usage"].is_object(), "{body}");
}

#[tokio::test]
async fn detail_by_id_and_name_hint() {
    let (status, body) = get("/api/enemies/enemy_1306_mhtrtl").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["enemy"]["index"], "HS07");

    let (status, body) = get(&format!("/api/enemies/{}", encode("キッコウソウ"))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["did_you_mean"][0], "enemy_1306_mhtrtl", "{body}");
}

#[tokio::test]
async fn search_filters_sorts_and_reports_total() {
    let (status, body) = get(
        "/api/enemies/search?def_min=1000&res_max=20&motion=walk&affected_by=stun&sort=hp&order=desc&limit=5",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let hits = body["hits"].as_array().unwrap();
    assert!(!hits.is_empty() && hits.len() <= 5);
    assert!(body["total"].as_u64().unwrap() >= hits.len() as u64);
    let hp: Vec<i64> = hits
        .iter()
        .map(|h| {
            assert!(h["stats"]["def"].as_i64().unwrap() >= 1000);
            assert!(h["stats"]["magic_resistance"].as_f64().unwrap() <= 20.0);
            assert_eq!(h["motion"], "WALK");
            assert!(!h["immunities"].as_array().unwrap().contains(&json!("stun")));
            h["stats"]["max_hp"].as_i64().unwrap()
        })
        .collect();
    assert!(hp.windows(2).all(|w| w[0] >= w[1]), "{hp:?}");
}

#[tokio::test]
async fn search_rejects_bad_input_with_hints() {
    for (query, hint) in [
        ("hp_mn=1", "did_you_mean"),
        ("hp_min=abc", "usage"),
        ("hp_min=10&hp_max=1", "usage"),
        ("affected_by=stunn", "did_you_mean"),
        ("level_type=boss2", "did_you_mean"),
        ("sort=hpp", "did_you_mean"),
        ("limit=501", "usage"),
        ("include_hidden=yes", "usage"),
    ] {
        let (status, body) = get(&format!("/api/enemies/search?{query}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        assert!(body.get(hint).is_some(), "{query}: {body}");
    }
}

#[tokio::test]
async fn unknown_path_suggests_endpoint() {
    let (status, body) = get("/api/enemies/serch/x").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["endpoints"].is_array(), "{body}");
}

#[tokio::test]
async fn skill_zip_contains_skill_md() {
    let response = router::<()>()
        .oneshot(
            Request::builder()
                .uri(SKILL_ZIP_PATH)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).unwrap();
    let mut file = zip
        .by_name(&format!("{SKILL_NAME}/SKILL.md"))
        .expect("SKILL.md が zip にある");
    let mut text = String::new();
    std::io::Read::read_to_string(&mut file, &mut text).unwrap();
    assert_eq!(text, std::fs::read_to_string(SKILL_MD_PATH).unwrap());
}
