use super::*;
use axum::body::Body;
use axum::http::Request;
use std::collections::BTreeSet;
use std::sync::OnceLock;
use tower::ServiceExt;

fn engine() -> Arc<RecruitEngine> {
    static ENGINE: OnceLock<Arc<RecruitEngine>> = OnceLock::new();
    ENGINE
        .get_or_init(|| Arc::new(RecruitEngine::load_from_seed()))
        .clone()
}

async fn get(uri: &str) -> (StatusCode, Value) {
    let response = router::<()>(engine())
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

fn calc_uri(tags: &[&str], extra: &str) -> String {
    format!("/api/recruitment/calc?tags={}{extra}", enc(&tags.join(",")))
}

const JA_TAGS: &[&str] = &["狙撃タイプ", "範囲攻撃", "弱化", "遠距離", "上級エリート"];

#[tokio::test]
async fn calc_reports_how_each_tag_was_read_and_the_server() {
    let (status, body) = get(&calc_uri(JA_TAGS, "")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["server"], "global");
    assert_eq!(body["read_as"], "ja");
    assert_eq!(body["min_star"], 4);
    assert_eq!(body["tags"][0]["input"], "狙撃タイプ");
    assert_eq!(body["tags"][0]["tag"], "狙撃");
    assert_eq!(body["tags"][0]["label"], "狙撃タイプ");
    let results = body["results"].as_array().unwrap();
    assert!(!results.is_empty(), "{body}");
    // 上級エリートを含む組み合わせは★6確定。並びは確定★の高い順なので先頭に来る。
    assert_eq!(results[0]["min_star"], 6, "{body}");
    assert!(body.get("note").is_none());
    assert!(results[0].get("contains_pickup").is_none());
}

/// ショートカット（OCR の全文を読む）と同じタグなら、同じ組み合わせ・同じ確定★になる。
#[tokio::test]
async fn calc_matches_the_shortcut_path() {
    let engine = engine();
    let matched = engine.matcher.match_tag(&JA_TAGS.join("\n"));
    let tags: Vec<String> = matched.matches.into_iter().collect();
    let expected: BTreeSet<(Vec<String>, u8)> = engine
        .data()
        .calculate(&tags, matched.is_global, 4, None)
        .into_iter()
        .map(|item| (item.combo, item.min_star))
        .collect();

    let (_, body) = get(&calc_uri(JA_TAGS, "")).await;
    let actual: BTreeSet<(Vec<String>, u8)> = body["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            let combo = serde_json::from_value(r["tags"].clone()).unwrap();
            (combo, r["min_star"].as_u64().unwrap() as u8)
        })
        .collect();
    assert_eq!(actual, expected);
}

#[tokio::test]
async fn chinese_tags_are_mainland_and_labelled_in_chinese() {
    let tags = ["狙击干员", "群攻", "削弱", "远程位", "高级资深干员"];
    let (status, body) = get(&calc_uri(&tags, "")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["server"], "mainland");
    assert_eq!(body["read_as"], "zh");
    assert_eq!(body["tags"][0]["tag"], "狙撃");
    assert_eq!(body["tags"][0]["label"], "狙击干员");
    let first = &body["results"][0];
    let shown: Vec<String> = serde_json::from_value(first["labels"].clone()).unwrap();
    let official: Vec<String> = serde_json::from_value(first["tags"].clone()).unwrap();
    assert!(shown.iter().all(|l| tags.contains(&l.as_str())), "{body}");
    assert_ne!(shown, official);

    // server を指定すれば言語より優先する。
    let (_, body) = get(&calc_uri(&tags, "&server=global")).await;
    assert_eq!(body["server"], "global");
}

#[tokio::test]
async fn unknown_tags_are_rejected_with_candidates() {
    let (status, body) = get(&calc_uri(&["狙撃タイブ", "範囲攻撃", "まほう"], "")).await;
    // 「狙撃タイブ」は OCR の読み違いの補正で読める。読めないのは「まほう」だけ。
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let did_you_mean = body["did_you_mean"].as_array().unwrap();
    assert_eq!(did_you_mean.len(), 1, "{body}");
    assert_eq!(did_you_mean[0]["input"], "まほう");
    assert!(body["usage"].is_object());

    let (status, body) = get(&calc_uri(&["Snipr"], "")).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let candidates = &body["did_you_mean"][0]["candidates"];
    assert!(
        candidates.as_array().unwrap().iter().any(|c| c == "Sniper"),
        "{body}"
    );
}

#[tokio::test]
async fn no_result_has_a_note_and_min_star_is_respected() {
    let (status, body) = get(&calc_uri(&["初期", "前衛タイプ"], "&min_star=5")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["results"], json!([]));
    assert!(body["note"].as_str().unwrap().contains("★5"), "{body}");
}

#[tokio::test]
async fn pickup_adds_contains_pickup() {
    let (status, body) = get(&calc_uri(JA_TAGS, &format!("&pickup={}", enc("エクシア")))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        body["results"][0].get("contains_pickup").is_some(),
        "{body}"
    );
}

#[tokio::test]
async fn bad_arguments_are_rejected() {
    let nine = ["初期"; 9];
    for uri in [
        "/api/recruitment/calc".to_string(),
        calc_uri(&nine, ""),
        calc_uri(JA_TAGS, "&min_star=7"),
        calc_uri(JA_TAGS, "&server=cn"),
        calc_uri(JA_TAGS, "&star=4"),
        format!(
            "/api/recruitment/calc?tags={}",
            "a".repeat(MAX_TAGS_CHARS + 1)
        ),
        "/api/recruitment/guaranteed".to_string(),
        "/api/recruitment/guaranteed?star=6".to_string(),
    ] {
        let (status, body) = get(&uri).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}: {body}");
        assert!(body["error"].is_string(), "{uri}: {body}");
    }
}

#[tokio::test]
async fn guaranteed_lists_combos_for_the_star() {
    let (status, body) = get("/api/recruitment/guaranteed?star=5").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["server"], "global");
    assert_eq!(body["star"], 5);
    let combos = body["combos"].as_array().unwrap();
    assert!(!combos.is_empty(), "{body}");
    assert!(combos[0]["tags"].is_array() && combos[0]["operators"].is_array());

    let expected = engine().data().guaranteed_star_tags(5, false).len();
    let (_, body) = get("/api/recruitment/guaranteed?star=5&server=mainland").await;
    assert_eq!(body["combos"].as_array().unwrap().len(), expected);
}
