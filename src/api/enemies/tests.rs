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
            for endpoint in [&SEARCH, &STAGES] {
                assert!(
                    endpoint.params.iter().any(|p| p.name == name),
                    "{name} が {} の引数に無い",
                    endpoint.path
                );
            }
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
async fn find_caps_the_number_of_enemies() {
    // 全部の敵の id に当たる語。
    let (status, body) = get("/api/enemies/find?name=enemy_&limit=50").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["enemies"].as_array().unwrap().len(), 50);
    assert_eq!(
        body["total"].as_u64().unwrap(),
        EnemySearch::embedded().len() as u64
    );

    let (_, body) = get("/api/enemies/find?name=enemy_").await;
    assert_eq!(body["enemies"].as_array().unwrap().len(), 10);

    for limit in ["51", "999999"] {
        let (status, body) = get(&format!("/api/enemies/find?name=enemy_&limit={limit}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{limit}");
        assert_eq!(body["usage"]["path"], "/api/enemies/find", "{limit}");
        assert!(body.get("enemies").is_none(), "{limit}");
    }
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

#[test]
fn repeated_immunities_are_kept_once() {
    let all_keys = format!("{},", IMMUNITY_KEYS.join(","));
    let params = HashMap::from([
        ("affected_by".to_string(), "stun, Sleep,STUN,".repeat(2000)),
        ("immune_to".to_string(), all_keys.repeat(2000)),
    ]);
    let Ok(filter) = parse_filter(&params, &STAGES, 1) else {
        panic!("繰り返しは400にしない");
    };
    assert_eq!(filter.affected_by, ["stun", "sleep"]);
    assert_eq!(filter.immune_to, IMMUNITY_KEYS);
}

#[tokio::test]
async fn repeated_immunities_do_not_change_the_result() {
    for path in ["search", "stages"] {
        for name in ["affected_by", "immune_to"] {
            let once = get(&format!("/api/enemies/{path}?{name}=stun,sleep&limit=5")).await;
            let repeated = get(&format!(
                "/api/enemies/{path}?{name}=stun,sleep,stun,stun,sleep&limit=5"
            ))
            .await;
            assert_eq!(once.0, StatusCode::OK, "{path} {name}: {}", once.1);
            assert_eq!(once, repeated, "{path} {name}");
        }
    }
}

#[tokio::test]
async fn stage_returns_values_in_each_difficulty() {
    let (status, body) = get("/api/enemies/stage?stage=5-10").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let hp: Vec<(&str, i64)> = body["stages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            let mephisto = s["enemies"]
                .as_array()
                .unwrap()
                .iter()
                .find(|e| e["id"] == "enemy_1507_mephi")
                .unwrap();
            (
                s["difficulty"].as_str().unwrap(),
                mephisto["stats"]["max_hp"].as_i64().unwrap(),
            )
        })
        .collect();
    assert_eq!(hp, vec![("normal", 28_000), ("challenge", 126_000)]);
}

#[tokio::test]
async fn stage_detail_adds_talents_and_grades() {
    let first = |body: &Value| body["stages"][0]["enemies"][0].clone();
    let (_, body) = get("/api/enemies/stage?stage=5-10").await;
    assert!(first(&body).get("talents").is_none() && first(&body).get("grades").is_none());
    let (_, body) = get("/api/enemies/stage?stage=5-10&detail=true").await;
    assert!(first(&body)["talents"].is_array() && first(&body)["grades"].is_object());
}

#[tokio::test]
async fn stage_not_found_tells_why() {
    let (status, body) = get("/api/enemies/stage?stage=5-1O").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        !body["did_you_mean"].as_array().unwrap().is_empty(),
        "{body}"
    );
    let (status, body) = get("/api/enemies/stage?stage=5-10&difficulty=six_star").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["hint"].is_string(), "{body}");
}

#[tokio::test]
async fn stages_finds_where_an_enemy_appears() {
    let (status, body) = get(&format!(
        "/api/enemies/stages?{}",
        encode("name=enemy_1507_mephi&hp_min=100000&stage_type=main")
    ))
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let hits = body["hits"].as_array().unwrap();
    assert!(hits.iter().any(|h| h["stage"]["id"] == "main_05-10#f#"));
    for h in hits {
        assert_eq!(h["enemy"]["id"], "enemy_1507_mephi");
        assert_eq!(h["stage"]["stage_type"], "MAIN");
        assert!(h["enemy"]["stats"]["max_hp"].as_i64().unwrap() >= 100_000);
    }
}

#[tokio::test]
async fn stage_queries_reject_bad_input_with_the_right_usage() {
    for (query, path, hint) in [
        ("stage", "/api/enemies/stage", "usage"),
        ("stage?stage=5-10&limit=21", "/api/enemies/stage", "usage"),
        (
            "stage?stage=5-10&difficulty=chalenge",
            "/api/enemies/stage",
            "did_you_mean",
        ),
        ("stages", "/api/enemies/stages", "usage"),
        (
            "stages?difficulty=normal&sort=hp",
            "/api/enemies/stages",
            "usage",
        ),
        ("stages?hp_min=x", "/api/enemies/stages", "usage"),
        (
            "stages?hp_min=1&stage_type=mian",
            "/api/enemies/stages",
            "did_you_mean",
        ),
    ] {
        let (status, body) = get(&format!("/api/enemies/{query}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{query}: {body}");
        assert!(body.get(hint).is_some(), "{query}: {body}");
        assert_eq!(body["usage"]["path"], path, "{query}: {body}");
    }
    let (status, _) = get(&format!(
        "/api/enemies/stages?{}",
        encode("name=存在しない敵xyz")
    ))
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn unknown_path_suggests_endpoint() {
    let (status, body) = get("/api/enemies/serch/x").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["endpoints"].is_array(), "{body}");
}
