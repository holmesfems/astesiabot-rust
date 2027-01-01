//! 敵欄の「ステージから選ぶ」が読む JSON。補正の計算は [`StageSearch`] がし、ここは画面に要る項目に絞るだけ。
//!
//! 一覧（`/stages.json`）は選択欄を触ったときに1回、敵の値（`/stage.json?id=`）は選んだステージの分だけ読む。

use crate::engine::enemy_search::dto::{Modifier, StageEnemyView};
use crate::engine::enemy_search::stage_groups::{stage_groups, StageGroup};
use crate::engine::enemy_search::stages::StageSearch;
use crate::engine::enemy_search::waves::WaveLast;
use crate::engine::external_source::enemy_data::EnemyServer;
use crate::engine::external_source::stage_enemies::StageDifficulty;
use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::sync::OnceLock;

const CACHE: [(header::HeaderName, &str); 1] = [(header::CACHE_CONTROL, "public, max-age=300")];

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/stages.json", get(stages))
        .route("/enemy-names.json", get(enemy_names))
        .route("/stage.json", get(stage))
}

#[derive(Serialize)]
struct Variant {
    id: &'static str,
    difficulty: StageDifficulty,
}

#[derive(Serialize)]
struct Group {
    code: &'static str,
    name: &'static str,
    #[serde(rename = "type")]
    stage_type: &'static str,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    mainland: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    ambiguous: bool,
    variants: Vec<Variant>,
}

impl From<&'static StageGroup> for Group {
    fn from(g: &'static StageGroup) -> Self {
        Self {
            code: &g.code,
            name: &g.name,
            stage_type: &g.stage_type,
            mainland: g.server == EnemyServer::Mainland,
            ambiguous: g.ambiguous,
            variants: g
                .variants
                .iter()
                .map(|(difficulty, id)| Variant {
                    id,
                    difficulty: *difficulty,
                })
                .collect(),
        }
    }
}

#[derive(Serialize)]
struct StageEnemies {
    id: String,
    #[serde(flatten)]
    group: Group,
    /// 敵が出る Wave の数。
    waves: usize,
    enemies: Vec<StageEnemy>,
}

/// この敵が最後に出る Wave（1から数える）。
#[derive(Serialize)]
struct LastOfWave {
    wave: usize,
    varies: bool,
}

#[derive(Serialize)]
struct StageEnemy {
    id: String,
    name: String,
    level_type: String,
    count: u32,
    count_varies: bool,
    hp: i64,
    def: i64,
    res: f64,
    weight: i64,
    flying: bool,
    frozen_immune: bool,
    levitate_immune: bool,
    /// 敵欄に渡す数値に入れた補正だけ。
    modifiers: Vec<Modifier>,
    /// 計算に入れていない補正（素質・スキルの倍率など）がある。
    other_effects: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    last: Vec<LastOfWave>,
}

impl StageEnemy {
    fn new(e: StageEnemyView, waves: &[Vec<WaveLast>]) -> Self {
        let last = waves
            .iter()
            .enumerate()
            .filter_map(|(i, lasts)| {
                let last = lasts.iter().find(|l| l.enemy == e.id)?;
                Some(LastOfWave {
                    wave: i + 1,
                    varies: last.varies,
                })
            })
            .collect();
        Self {
            last,
            id: e.id,
            name: e.name,
            level_type: e.level_type,
            count: e.count,
            count_varies: e.count_varies,
            hp: e.stats.max_hp,
            def: e.stats.def,
            res: e.stats.magic_resistance,
            weight: e.stats.mass_level,
            flying: e.motion == "FLY",
            frozen_immune: e.immunities.iter().any(|s| s == "frozen"),
            levitate_immune: e.immunities.iter().any(|s| s == "levitate"),
            modifiers: e
                .modifiers
                .into_iter()
                .filter(|m| ["max_hp", "def", "magic_resistance", "mass_level"].contains(&m.stat))
                .collect(),
            other_effects: !e.other_effects.is_empty(),
        }
    }
}

fn groups() -> &'static [StageGroup] {
    static CELL: OnceLock<Vec<StageGroup>> = OnceLock::new();
    CELL.get_or_init(|| stage_groups(StageSearch::embedded()))
}

fn find(id: &str) -> Option<StageEnemies> {
    let group = groups()
        .iter()
        .find(|g| g.variants.iter().any(|(_, v)| v == id))?;
    let search = StageSearch::embedded();
    let waves = search.last_of_waves(id);
    let mut enemies: Vec<StageEnemy> = search
        .view_by_id(id)?
        .enemies
        .into_iter()
        .map(|e| StageEnemy::new(e, &waves))
        .collect();
    // フレームキルの相手になりやすい順。
    let rank = |level_type: &str| match level_type {
        "BOSS" => 0,
        "ELITE" => 1,
        _ => 2,
    };
    enemies.sort_by_key(|e| (rank(&e.level_type), Reverse(e.hp)));
    Some(StageEnemies {
        id: id.to_string(),
        group: group.into(),
        waves: waves.len(),
        enemies,
    })
}

async fn stages() -> Response {
    let list: Vec<Group> = groups().iter().map(Group::from).collect();
    (CACHE, Json(list)).into_response()
}

#[derive(Serialize)]
struct EnemyExample {
    stage: &'static str,
    code: &'static str,
    difficulty: StageDifficulty,
    mainland: bool,
    enemy: String,
    hp: i64,
    def: i64,
    res: f64,
}

#[derive(Serialize)]
struct EnemySuggestion {
    name: String,
    index: Option<String>,
    stages: Vec<EnemyExample>,
}

// 名前を入力した時だけ読む索引。適用時は通常のステージ選択と同じデータを読む。
fn enemy_examples() -> Vec<EnemySuggestion> {
    let search = StageSearch::embedded();
    let mut stages: Vec<_> = groups()
        .iter()
        .flat_map(|g| {
            g.variants
                .iter()
                .map(move |(difficulty, id)| (g, *difficulty, id))
        })
        .collect();
    // ACTIVITY には VEC なども含まれる。通常イベントと恒常の高難度を特殊モードより先に出す。
    stages.sort_by_key(|(g, difficulty, id)| {
        let series = id.split('_').next().unwrap_or_default();
        let kind = series
            .trim_start_matches("act")
            .trim_start_matches(|c: char| c.is_ascii_digit());
        let event = kind == "side"
            || kind
                .strip_prefix('d')
                .is_some_and(|n| n.parse::<u32>().is_ok())
            || series
                .strip_prefix('a')
                .is_some_and(|n| n.parse::<u32>().is_ok());
        let priority = match g.stage_type.as_str() {
            "MAIN" | "SUB" => 0,
            "ACTIVITY" if event => 1,
            "ACTIVITY" if kind == "mini" => 2,
            "DAILY" | "CAMPAIGN" => 2,
            _ => 3,
        };
        (
            g.server == EnemyServer::Mainland,
            priority >= 3,
            *difficulty != StageDifficulty::Normal,
            priority,
            g.code.matches('-').count() > 1,
            id.as_str(),
        )
    });
    let mut groups = BTreeMap::<String, Vec<(bool, String, Option<String>, EnemyExample)>>::new();
    for (g, difficulty, id) in stages {
        let Some(view) = search.view_by_id(id) else {
            continue;
        };
        let code = if g.code.is_empty() { &g.name } else { &g.code };
        for e in view.enemies {
            // DM-EX-5 などで別の図鑑番号の名前に上書きされる。元の敵ごとにまとめ、通常個体を優先。
            let variant = e.base_id.is_some();
            let key = e.base_id.unwrap_or_else(|| e.id.clone());
            groups.entry(key).or_default().push((
                variant,
                e.name,
                e.index,
                EnemyExample {
                    stage: id,
                    code,
                    difficulty,
                    mainland: g.server == EnemyServer::Mainland,
                    enemy: e.id,
                    hp: e.stats.max_hp,
                    def: e.stats.def,
                    res: e.stats.magic_resistance,
                },
            ));
        }
    }
    groups
        .into_values()
        .map(|mut hits| {
            hits.sort_by_key(|(variant, _, _, s)| {
                (s.mainland, s.code.starts_with("VEC-"), *variant)
            });
            let mut result = EnemySuggestion {
                name: hits[0].1.clone(),
                index: hits[0].2.clone(),
                stages: Vec::new(),
            };
            for (_, name, _, s) in hits {
                if name == result.name && !result.stages.iter().any(|item| item.code == s.code) {
                    result.stages.push(s);
                    if result.stages.len() == 3 {
                        break;
                    }
                }
            }
            result
        })
        .collect()
}

async fn enemy_names() -> Response {
    static INDEX: OnceLock<Vec<EnemySuggestion>> = OnceLock::new();
    (CACHE, Json(INDEX.get_or_init(enemy_examples))).into_response()
}

#[derive(Deserialize)]
struct StageQuery {
    id: String,
}

async fn stage(Query(query): Query<StageQuery>) -> Response {
    match find(&query.id) {
        Some(stage) => (CACHE, Json(stage)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "ステージが見つかりません" })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use serde_json::Value;
    use std::collections::HashSet;
    use tower::ServiceExt;

    async fn get_json(uri: &str) -> (StatusCode, Value) {
        let response = router::<()>()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).unwrap())
    }

    #[tokio::test]
    async fn list_puts_the_difficulties_of_a_stage_in_one_item() {
        let (status, list) = get_json("/stages.json").await;
        assert_eq!(status, StatusCode::OK);
        let found: Vec<&Value> = list
            .as_array()
            .unwrap()
            .iter()
            .filter(|g| g["code"] == "5-10")
            .collect();
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0]["variants"],
            serde_json::json!([
                { "id": "main_05-10", "difficulty": "normal" },
                { "id": "main_05-10#f#", "difficulty": "challenge" },
            ])
        );
        assert_eq!(found[0].get("mainland"), None);
    }

    #[tokio::test]
    async fn stage_returns_bosses_first_with_the_values_in_the_stage() {
        let (status, stage) = get_json("/stage.json?id=main_05-10%23f%23").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(stage["code"], "5-10");
        let first = &stage["enemies"][0];
        assert_eq!(first["name"], "メフィスト");
        assert_eq!(first["weight"], 3);
        assert_eq!(first["flying"], false);
        assert_eq!(first["levitate_immune"], false);
        let faust = stage["enemies"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["name"] == "ファウスト")
            .unwrap();
        assert_eq!(faust["weight"], 5);
        assert_eq!(faust["frozen_immune"], true);
        assert_eq!(
            (
                first["hp"].as_i64(),
                first["def"].as_i64(),
                first["res"].as_f64()
            ),
            (Some(126_000), Some(500), Some(60.0))
        );
        // 攻撃力の補正は計算機に関係ないので出さない。
        assert!(first["modifiers"]
            .as_array()
            .unwrap()
            .iter()
            .all(|m| m["stat"] != "atk"));
    }

    #[tokio::test]
    async fn stage_marks_the_last_enemy_of_each_wave() {
        let (_, stage) = get_json("/stage.json?id=main_10-15").await;
        assert_eq!(stage["code"], "10-17");
        assert_eq!(stage["waves"], 2);
        let lasts: Vec<(&str, &Value)> = stage["enemies"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|e| Some((e["name"].as_str()?, e.get("last")?)))
            .collect();
        assert_eq!(lasts.len(), 2);
        let wave_of = |name: &str| lasts.iter().find(|(n, _)| *n == name).unwrap().1.clone();
        assert_eq!(
            wave_of("大君の触手"),
            serde_json::json!([{ "wave": 1, "varies": false }])
        );
        assert_eq!(
            wave_of("サルカズ眷属集恨者"),
            serde_json::json!([{ "wave": 2, "varies": false }])
        );
    }

    #[tokio::test]
    async fn unknown_stage_is_not_found() {
        let (status, body) = get_json("/stage.json?id=nope").await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(body["error"].is_string());
    }

    #[test]
    fn every_listed_stage_opens_and_its_enemies_have_unique_ids() {
        for group in groups() {
            for (_, id) in &group.variants {
                let stage = find(id).unwrap_or_else(|| panic!("{id}"));
                let ids: HashSet<&str> = stage.enemies.iter().map(|e| e.id.as_str()).collect();
                assert_eq!(ids.len(), stage.enemies.len(), "{id}");
            }
        }
    }
}
