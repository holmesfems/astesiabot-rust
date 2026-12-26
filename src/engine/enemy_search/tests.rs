use super::*;
use crate::engine::external_source::enemy_data::{Blackboard, EnemyStats, GradeRange};

fn stats(max_hp: i64, def: i64, res: f64) -> EnemyStats {
    EnemyStats {
        max_hp,
        atk: 300,
        def,
        magic_resistance: res,
        ep_damage_resistance: 0.0,
        ep_resistance: 0.0,
        move_speed: 1.0,
        attack_speed: 100.0,
        base_attack_time: 2.0,
        mass_level: 1,
        range_radius: 0.0,
        hp_recovery_per_sec: 0.0,
        life_point_reduce: 1,
    }
}

fn level(level: u32, level_type: &str, stats: EnemyStats, immunities: &[&str]) -> EnemyLevel {
    EnemyLevel {
        level,
        level_type: level_type.into(),
        apply_way: "MELEE".into(),
        motion: "WALK".into(),
        stats,
        immunities: immunities.iter().map(|s| s.to_string()).collect(),
        talents: vec![Blackboard {
            key: "k".into(),
            value: 1.0,
            value_str: None,
        }],
    }
}

fn enemy(id: &str, name: &str, in_handbook: bool, levels: Vec<EnemyLevel>) -> Enemy {
    Enemy {
        id: id.into(),
        name: name.into(),
        server: EnemyServer::Global,
        index: in_handbook.then(|| format!("X{id}")),
        in_handbook,
        description: String::new(),
        abilities: vec![format!("{name}の能力")],
        damage_types: vec!["PHYSIC".into()],
        link_enemies: vec!["b".into(), "missing".into()],
        levels,
    }
}

fn band(grade: &str, min: f64, max: Option<f64>) -> GradeBand {
    let r = GradeRange { min, max };
    GradeBand {
        grade: grade.into(),
        max_hp: r,
        atk: r,
        def: r,
        magic_resistance: r,
        move_speed: r,
        attack_interval: r,
        ep_damage_resistance: r,
        ep_resistance: r,
    }
}

/// a: HP1000/防御100（Lv1 は HP3000・精鋭）、b: HP2000/防御500・スタン無効、c: 図鑑に載らない。
pub(super) fn search() -> EnemySearch {
    let data = Box::leak(Box::new(EnemyData {
        grade_bands: vec![band("A", 1000.0, None), band("B", 0.0, Some(1000.0))],
        enemies: vec![
            enemy(
                "a",
                "オリジムシ",
                true,
                vec![
                    level(0, "NORMAL", stats(1000, 100, 0.0), &[]),
                    level(1, "ELITE", stats(3000, 100, 0.0), &[]),
                ],
            ),
            enemy(
                "b",
                "重装オリジムシ",
                true,
                vec![level(0, "NORMAL", stats(2000, 500, 20.0), &["stun"])],
            ),
            enemy(
                "c",
                "装置",
                false,
                vec![level(0, "NORMAL", stats(500, 0, 0.0), &[])],
            ),
        ],
    }));
    EnemySearch::new(data)
}

fn ids(result: &SearchResult) -> Vec<(String, u32)> {
    result
        .hits
        .iter()
        .map(|h| (h.id.clone(), h.level.level))
        .collect()
}

fn pair(id: &str, level: u32) -> (String, u32) {
    (id.to_string(), level)
}

#[test]
fn range_is_inclusive_and_judged_per_level() {
    let s = search();
    let f = EnemyFilter {
        ranges: vec![(Stat::MaxHp, Some(2000.0), Some(3000.0))],
        ..Default::default()
    };
    assert_eq!(ids(&s.search(&f)), vec![pair("a", 1), pair("b", 0)]);
}

#[test]
fn hidden_enemies_are_excluded_unless_asked() {
    let s = search();
    let all = EnemyFilter::default();
    assert!(!ids(&s.search(&all)).contains(&pair("c", 0)));
    let hidden = EnemyFilter {
        include_hidden: true,
        ..Default::default()
    };
    assert!(ids(&s.search(&hidden)).contains(&pair("c", 0)));
}

#[test]
fn immunity_filters_check_every_listed_effect() {
    let s = search();
    let affected = EnemyFilter {
        affected_by: vec!["stun".into()],
        ..Default::default()
    };
    assert_eq!(ids(&s.search(&affected)), vec![pair("a", 0), pair("a", 1)]);
    let immune = EnemyFilter {
        immune_to: vec!["stun".into()],
        ..Default::default()
    };
    assert_eq!(ids(&s.search(&immune)), vec![pair("b", 0)]);
}

#[test]
fn level_type_matches_case_insensitively() {
    let s = search();
    let f = EnemyFilter {
        level_type: Some("elite".into()),
        ..Default::default()
    };
    assert_eq!(ids(&s.search(&f)), vec![pair("a", 1)]);
}

#[test]
fn sort_then_limit_keeps_total_before_limit() {
    let s = search();
    let f = EnemyFilter {
        sort: Some((Stat::MaxHp, true)),
        limit: Some(2),
        ..Default::default()
    };
    let result = s.search(&f);
    assert_eq!(result.total, 3);
    assert_eq!(ids(&result), vec![pair("a", 1), pair("b", 0)]);
}

#[test]
fn text_matches_name_and_abilities_ignoring_kana_and_spaces() {
    let s = search();
    let text = |t: &str| EnemyFilter {
        text: Some(t.into()),
        ..Default::default()
    };
    assert_eq!(ids(&s.search(&text("重\u{3000}装"))), vec![pair("b", 0)]);
    assert_eq!(
        ids(&s.search(&text("おりじむしの能力"))),
        vec![pair("a", 0), pair("a", 1), pair("b", 0)]
    );
}

#[test]
fn find_by_name_prefers_exact_match_over_partial() {
    let s = search();
    let exact: Vec<String> = s
        .find_by_name("おりじむし")
        .into_iter()
        .map(|v| v.id)
        .collect();
    assert_eq!(exact, vec!["a"]);
    let partial: Vec<String> = s.find_by_name("ジム").into_iter().map(|v| v.id).collect();
    assert_eq!(partial, vec!["a", "b"]);
    assert_eq!(s.find_by_name("Xb")[0].id, "b");
    assert!(s.find_by_name("  ").is_empty());
}

#[test]
fn find_reports_total_before_the_limit_and_filters_by_server() {
    let s = search();
    let find = |server, limit| {
        let (total, views) = s.find("ジム", server, limit);
        (total, views.into_iter().map(|v| v.id).collect::<Vec<_>>())
    };
    assert_eq!(find(None, 10), (2, vec!["a".to_string(), "b".to_string()]));
    assert_eq!(find(None, 1), (2, vec!["a".to_string()]));
    assert_eq!(find(Some(EnemyServer::Global), 1).0, 2);
    assert_eq!(find(Some(EnemyServer::Mainland), 10), (0, vec![]));
}

#[test]
fn view_resolves_linked_enemy_names() {
    let s = search();
    let view = s.get("a").unwrap();
    let links: Vec<(String, Option<String>)> = view
        .link_enemies
        .into_iter()
        .map(|l| (l.id, l.name))
        .collect();
    assert_eq!(
        links,
        vec![
            ("b".to_string(), Some("重装オリジムシ".to_string())),
            ("missing".to_string(), None)
        ]
    );
}

#[test]
fn attack_interval_scales_with_attack_speed() {
    let mut l = level(0, "NORMAL", stats(1, 0, 0.0), &[]);
    l.stats.attack_speed = 200.0;
    assert_eq!(attack_interval(&l), 1.0);
    l.stats.attack_speed = 0.0;
    assert_eq!(attack_interval(&l), 2.0);
}

/// ゲーム内の図鑑（キッコウソウ HS07）の表示と、Seed の数値から出した評価が一致する。
#[test]
fn grades_match_in_game_handbook_for_kikkousou() {
    let view = EnemySearch::embedded()
        .get("enemy_1306_mhtrtl")
        .expect("キッコウソウが Seed にある");
    assert_eq!(view.name, "キッコウソウ");
    let g = &view.levels[0].grades;
    let actual = [
        &g.max_hp,
        &g.atk,
        &g.def,
        &g.magic_resistance,
        &g.move_speed,
        &g.attack_speed,
        &g.ep_resistance,
        &g.ep_damage_resistance,
    ]
    .map(|g| g.as_deref().unwrap_or("-"));
    assert_eq!(actual, ["A", "B", "D", "E", "B", "C", "E", "E"]);
}
