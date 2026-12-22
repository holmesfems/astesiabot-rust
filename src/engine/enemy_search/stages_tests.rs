use super::dto::{ModifierOp, StageEnemyView, StageView};
use super::stage_groups::stage_groups;
use super::stages::{StageFilter, StageSearch};
use super::tests::search;
use super::{EnemyFilter, Stat};
use crate::engine::external_source::stage_enemies::{StageDifficulty, StageEnemies};
use serde_json::{json, Value};

/// 敵は `tests::search` の a（HP1000/防御100、Lv1 は HP3000）と b（HP2000/防御500）。
/// 通常の「1-1」と強襲の「1-1」が同じファイルを使う。
fn stages(level: Value) -> StageSearch {
    let stage = |id: &str, difficulty: &str| {
        json!({ "id": id, "code": "1-1", "name": "試験", "server": "global", "zone_id": "z",
                "stage_type": "MAIN", "difficulty": difficulty, "ap_cost": 6, "level": "l" })
    };
    let data: StageEnemies = serde_json::from_value(json!({
        "stages": [stage("s", "normal"), stage("s#f#", "challenge")],
        "levels": { "l": level },
    }))
    .unwrap();
    StageSearch::new(Box::leak(Box::new(data)), Box::leak(Box::new(search())))
}

fn rune(mask: u8, key: &str, values: Value) -> Value {
    json!({ "mask": mask, "key": key, "values": values })
}

fn num(key: &str, value: f64) -> Value {
    json!({ "key": key, "value": value })
}

fn word(key: &str, value: &str) -> Value {
    json!({ "key": key, "value": 0.0, "value_str": value })
}

fn get(s: &StageSearch, difficulty: StageDifficulty) -> StageView {
    let filter = StageFilter {
        difficulty: Some(difficulty),
        ..Default::default()
    };
    let (total, mut found) = s.find("1-1", &filter, false, 10);
    assert_eq!(total, 1);
    found.remove(0)
}

fn enemy<'a>(stage: &'a StageView, id: &str) -> &'a StageEnemyView {
    stage.enemies.iter().find(|e| e.id == id).unwrap()
}

fn ids(stage: &StageView) -> Vec<&str> {
    stage.enemies.iter().map(|e| e.id.as_str()).collect()
}

#[test]
fn overrides_come_before_runes_and_multipliers_are_multiplied() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 1, "override": { "stats": { "def": 200.0 } } }, { "id": "b", "level": 0 }],
        "spawns": [{ "enemy": "a", "count": 2 }, { "enemy": "b", "count": 1 }],
        "runes": [
            rune(2, "ebuff_attribute", json!([num("max_hp", 1.5), num("atk", 1.0)])),
            rune(2, "enemy_attribute_mul", json!([word("enemy", "x|a"), num("max_hp", 3.0), num("def", 2.0)])),
            rune(2, "enemy_attribute_add", json!([word("enemy_exclude", "b"), num("def", 50.0)])),
        ],
    }));
    let normal = get(&s, StageDifficulty::Normal);
    let a = enemy(&normal, "a");
    assert_eq!((a.level, a.stats.max_hp, a.stats.def), (1, 3000, 200));
    assert!(a.modifiers.is_empty());

    let challenge = get(&s, StageDifficulty::Challenge);
    let a = enemy(&challenge, "a");
    assert_eq!((a.stats.max_hp, a.stats.def), (13500, 500));
    let ops: Vec<(&str, ModifierOp, f64)> = a
        .modifiers
        .iter()
        .map(|m| (m.stat, m.op, m.value))
        .collect();
    assert_eq!(
        ops,
        vec![
            ("def", ModifierOp::Add, 50.0),
            ("def", ModifierOp::Mul, 2.0),
            ("max_hp", ModifierOp::Mul, 1.5),
            ("max_hp", ModifierOp::Mul, 3.0),
        ]
    );
    let b = enemy(&challenge, "b");
    assert_eq!((b.stats.max_hp, b.stats.def), (3000, 500));
}

#[test]
fn weight_is_added_and_unknown_values_are_reported_without_being_applied() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 0 }],
        "spawns": [{ "enemy": "a", "count": 1 }],
        "runes": [
            rune(1, "ebuff_weight", json!([num("value", 2.0)])),
            rune(1, "enemy_attackradius_mul", json!([num("scale", 1.5)])),
            rune(1, "enemy_attribute_add", json!([num("magic_resistance", 150.0), num("attack_speed", 1.3)])),
            rune(1, "enemy_attribute_mul", json!([num("ATK", 2.0), num("hp_max", 2.0)])),
            rune(1, "enemy_talent_blackb_mul", json!([word("enemy", "b"), num("x", 2.0)])),
        ],
    }));
    let view = get(&s, StageDifficulty::Normal);
    let a = enemy(&view, "a");
    assert_eq!(a.stats.mass_level, 3);
    assert_eq!(a.stats.atk, 600);
    assert_eq!(a.stats.magic_resistance, 100.0);
    assert_eq!((a.stats.max_hp, a.stats.attack_speed), (1000, 100.0));
    assert_eq!(a.stats.range_radius, 0.0);
    assert!(a.modifiers.iter().all(|m| m.stat != "range_radius"));
    let others: Vec<(&str, &str)> = a
        .other_effects
        .iter()
        .flat_map(|e| e.values.iter().map(|v| (e.key.as_str(), v.key.as_str())))
        .collect();
    assert_eq!(
        others,
        vec![
            ("enemy_attribute_add", "attack_speed"),
            ("enemy_attribute_mul", "hp_max")
        ]
    );
}

#[test]
fn replaced_enemies_swap_places_only_in_that_difficulty() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 0 }, { "id": "b", "level": 0 }],
        "spawns": [{ "enemy": "a", "count": 4 }],
        "runes": [rune(2, "level_enemy_replace", json!([word("key", "a"), word("value", "b")]))],
    }));
    let normal = get(&s, StageDifficulty::Normal);
    assert_eq!((ids(&normal), normal.enemies[0].count), (vec!["a"], 4));
    let challenge = get(&s, StageDifficulty::Challenge);
    assert_eq!(
        (ids(&challenge), challenge.enemies[0].count),
        (vec!["b"], 4)
    );
}

#[test]
fn hidden_groups_appear_only_where_enabled() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 0 }, { "id": "b", "level": 0 }],
        "spawns": [
            { "enemy": "a", "count": 1 },
            { "enemy": "a", "count": 2, "group": "raid" },
            { "enemy": "a", "count": 9, "group": "device" },
            { "enemy": "b", "count": 5, "group": "raid" },
        ],
        "runes": [rune(2, "level_hidden_group_enable", json!([word("key", "raid")]))],
    }));
    let normal = get(&s, StageDifficulty::Normal);
    assert_eq!(ids(&normal), vec!["a"]);
    // どの rune も触れないグループ（device）は、数に入れずに「変動あり」にする。
    assert_eq!(
        (normal.enemies[0].count, normal.enemies[0].count_varies),
        (1, true)
    );
    let challenge = get(&s, StageDifficulty::Challenge);
    assert_eq!(
        (enemy(&challenge, "a").count, enemy(&challenge, "b").count),
        (3, 5)
    );
    assert!(!enemy(&challenge, "b").count_varies);
}

#[test]
fn conditional_and_unplaced_enemies_are_marked_as_varying() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 0 }, { "id": "b", "level": 0 }],
        "spawns": [{ "enemy": "a", "count": 3, "conditional": true }],
    }));
    let view = get(&s, StageDifficulty::Normal);
    for id in ["a", "b"] {
        assert_eq!(
            (enemy(&view, id).count, enemy(&view, id).count_varies),
            (0, true)
        );
    }
}

#[test]
fn stage_only_enemy_uses_its_base_and_is_found_by_the_base_name() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a_x", "base_id": "a", "level": 0,
                      "override": { "name": "改", "stats": { "max_hp": 7.0 }, "immunities": { "stun": true } } }],
        "spawns": [{ "enemy": "a_x", "count": 1 }],
    }));
    let result = s.search(
        Some("オリジムシ"),
        &EnemyFilter::default(),
        &StageFilter::default(),
    );
    assert_eq!(result.total, 2);
    let e = &result.hits[0].enemy;
    assert_eq!((e.name.as_str(), e.base_id.as_deref()), ("改", Some("a")));
    assert_eq!((e.stats.max_hp, e.stats.def), (7, 100));
    assert_eq!(e.immunities, vec!["stun"]);
}

#[test]
fn search_judges_the_values_in_the_stage() {
    let s = stages(json!({
        "server": "global",
        "enemies": [{ "id": "a", "level": 0 }, { "id": "b", "level": 0 }],
        "spawns": [{ "enemy": "a", "count": 1 }, { "enemy": "b", "count": 1 }],
        "runes": [rune(2, "ebuff_attribute", json!([num("max_hp", 2.0)]))],
    }));
    let run = |min: f64, sort| {
        let filter = EnemyFilter {
            ranges: vec![(Stat::MaxHp, Some(min), None)],
            sort,
            limit: Some(2),
            ..Default::default()
        };
        let result = s.search(None, &filter, &StageFilter::default());
        let hits: Vec<(String, String)> = result
            .hits
            .into_iter()
            .map(|h| (h.stage.id, h.enemy.id))
            .collect();
        (result.total, hits)
    };
    let pair = |s: &str, e: &str| (s.to_string(), e.to_string());
    assert_eq!(run(4000.0, None), (1, vec![pair("s#f#", "b")]));
    assert_eq!(
        run(1500.0, Some((Stat::MaxHp, true))),
        (3, vec![pair("s#f#", "b"), pair("s", "b")])
    );
}

/// ゲーム内で測った値（最大 HP はバーの減り方、攻撃力は回復量の 550）。
#[test]
fn mephisto_in_the_5_10_challenge_matches_the_measured_values() {
    let filter = StageFilter {
        difficulty: Some(StageDifficulty::Challenge),
        ..Default::default()
    };
    let (_, found) = StageSearch::embedded().find("5-10", &filter, false, 10);
    let mephisto = enemy(&found[0], "enemy_1507_mephi");
    assert_eq!((mephisto.stats.max_hp, mephisto.stats.atk), (126_000, 550));
    assert_eq!(mephisto.stats.def, 500);
    assert_eq!(mephisto.count, 1);
}

/// Seed の全ステージで、敵が落ちずに計算できる（知らない敵・レベルを黙って捨てていない）。
#[test]
fn every_stage_in_the_seed_resolves_its_enemies() {
    let data = StageEnemies::embedded();
    let enemies = super::EnemySearch::embedded();
    for (key, level) in &data.levels {
        for e in &level.enemies {
            let base = e.base_id.as_deref().unwrap_or(&e.id);
            let known = enemies
                .by_id
                .get(base)
                .unwrap_or_else(|| panic!("{key}: enemy_data に無い敵 {base}"));
            assert!(
                known.levels.iter().any(|l| l.level <= e.level),
                "{key}: {base}"
            );
        }
    }
}

/// (id, 番号, 難度, 使うファイル) からステージの一覧を作る。ファイル l1 は敵 a が1体、l2 は2体。
fn listed(entries: &[(&str, &str, &str, &str)]) -> StageSearch {
    let stages: Vec<Value> = entries
        .iter()
        .map(|(id, code, difficulty, level)| {
            json!({ "id": id, "code": code, "name": if code.is_empty() { "" } else { "試験" },
                    "server": if id.starts_with("cn_") { "mainland" } else { "global" },
                    "zone_id": "z", "stage_type": "MAIN", "difficulty": difficulty,
                    "ap_cost": 6, "level": level })
        })
        .collect();
    let level = |count: u32| {
        json!({ "server": "global", "enemies": [{ "id": "a", "level": 0 }],
                "spawns": [{ "enemy": "a", "count": count }] })
    };
    let data: StageEnemies = serde_json::from_value(
        json!({ "stages": stages, "levels": { "l1": level(1), "l2": level(2) } }),
    )
    .unwrap();
    StageSearch::new(Box::leak(Box::new(data)), Box::leak(Box::new(search())))
}

#[test]
fn groups_join_difficulties_and_put_mainland_last() {
    let s = listed(&[
        ("cn_1", "9-9", "normal", "l1"),
        ("tough_1", "1-1", "tough", "l2"),
        ("easy_1", "1-1", "easy", "l1"),
        ("main_1", "1-1", "normal", "l1"),
        ("side#f#", "A-1", "challenge", "l1"),
        ("side", "A-1", "normal", "l1"),
        ("blank", "", "normal", "l1"),
    ]);
    let groups = stage_groups(&s);
    let ids: Vec<Vec<&str>> = groups
        .iter()
        .map(|g| g.variants.iter().map(|(_, id)| id.as_str()).collect())
        .collect();
    assert_eq!(
        ids,
        [
            vec!["main_1", "easy_1", "tough_1"],
            vec!["side", "side#f#"],
            vec!["cn_1"]
        ]
    );
    assert!(groups.iter().all(|g| !g.ambiguous));
}

#[test]
fn groups_drop_copies_and_mark_different_stages_with_the_same_label() {
    let s = listed(&[
        ("x", "1-1", "normal", "l1"),
        ("copy", "1-1", "normal", "l1"),
        ("y", "1-1", "normal", "l2"),
        ("p", "2-2", "normal", "l1"),
        ("p_copy", "2-2", "normal", "l1"),
    ]);
    let groups: Vec<(String, bool)> = stage_groups(&s)
        .into_iter()
        .map(|g| (g.variants[0].1.clone(), g.ambiguous))
        .collect();
    assert_eq!(
        groups,
        [("x".into(), true), ("y".into(), true), ("p".into(), false)]
    );
}
