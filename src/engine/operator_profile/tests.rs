use super::*;
use crate::engine::external_source::operator_combat::{self, OperatorCombat};
use crate::engine::external_source::skill_data;
use std::sync::OnceLock;

fn data() -> &'static (OperatorCombat, SkillData) {
    static DATA: OnceLock<(OperatorCombat, SkillData)> = OnceLock::new();
    DATA.get_or_init(|| {
        let read = |path: &str| std::fs::read_to_string(path).unwrap();
        (
            serde_json::from_str(&read(operator_combat::SEED_PATH)).unwrap(),
            serde_json::from_str(&read(skill_data::SEED_PATH)).unwrap(),
        )
    })
}

fn profile(id: &str, query: &ProfileQuery) -> OperatorProfile {
    let (combat, skills) = data();
    build_profile(combat, skills, id, query).unwrap()
}

fn phase(min_atk: f64, max_atk: f64, max_level: u32) -> RawPhaseDetail {
    RawPhaseDetail {
        max_level,
        range_id: String::new(),
        min: RawStats {
            atk: min_atk,
            attack_speed: 100.0,
            ..Default::default()
        },
        max: RawStats {
            atk: max_atk,
            attack_speed: 100.0,
            ..Default::default()
        },
    }
}

#[test]
fn stats_interpolate_between_key_frames_and_round_hp_atk_def() {
    let p = phase(100.0, 200.0, 3);
    assert_eq!(stats_at(&p, 1).atk, 100.0);
    assert_eq!(stats_at(&p, 2).atk, 150.0);
    assert_eq!(stats_at(&p, 3).atk, 200.0);
    assert_eq!(stats_at(&phase(100.0, 201.0, 3), 2).atk, 151.0);
    assert_eq!(stats_at(&phase(100.0, 200.0, 1), 1).atk, 200.0);
}

#[test]
fn attack_interval_divides_by_attack_speed() {
    let stats = RawStats {
        base_attack_time: 1.0,
        attack_speed: 130.0,
        ..Default::default()
    };
    assert_eq!(attack_interval(&stats), 0.769);
}

#[test]
fn range_grid_puts_front_on_top_and_marks_own_cell() {
    let mut combat = OperatorCombat::default();
    combat
        .ranges
        .insert("t".to_string(), vec![[0, 1], [1, 1], [0, 0]]);
    let r = render_range(&combat, "t").unwrap();
    assert_eq!(r.cells, 3);
    assert_eq!(r.grid, "・■\n◎■");
    combat.ranges.insert("u".to_string(), vec![[0, 1]]);
    assert_eq!(render_range(&combat, "u").unwrap().grid, "＠■");
    assert!(render_range(&combat, "").is_none());
}

#[test]
fn changes_list_only_values_that_differ_between_neighbouring_levels() {
    let lv = |level: usize, sp: i64, scale: f64| SkillLevelView {
        level,
        label: skill_level_label(level),
        sp_cost: sp,
        init_sp: 10,
        duration: 15.0,
        description: String::new(),
        blackboard: IndexMap::from([("atk_scale".to_string(), scale), ("times".to_string(), 5.0)]),
        range: None,
    };
    let changes = level_changes(&[lv(7, 35, 1.0), lv(10, 30, 1.1)]);
    assert_eq!(changes.len(), 1);
    assert_eq!(
        (changes[0].from.as_str(), changes[0].to.as_str()),
        ("Lv7", "特化3")
    );
    let keys: Vec<&str> = changes[0].diffs.iter().map(|d| d.key.as_str()).collect();
    assert_eq!(keys, ["sp_cost", "atk_scale"]);
    assert!(level_changes(&[lv(10, 30, 1.1), lv(10, 30, 1.1)]).is_empty());
}

#[test]
fn exusiai_at_default_conditions_matches_game_values() {
    let p = profile("char_103_angel", &ProfileQuery::default());
    let c = &p.conditions;
    assert_eq!((c.phase, c.level, c.trust, c.potential), (2, 90, 100, 1));
    let stats = p.stats.as_ref().unwrap();
    assert_eq!(stats.total.atk, 540.0 + 90.0);
    assert_eq!(stats.total.max_hp, 1673.0);
    assert_eq!(stats.attack_interval, 1.0);
    let s3 = &p.skills.as_ref().unwrap()[2];
    assert_eq!(s3.name, "オーバーロード");
    assert_eq!(s3.levels.len(), 1);
    assert_eq!(s3.levels[0].label, "特化3");
    assert_eq!(s3.levels[0].sp_cost, 30);
    assert!(
        s3.levels[0].description.contains("5回"),
        "{}",
        s3.levels[0].description
    );
    let basic = p.operator.basic.as_ref().unwrap();
    assert_eq!(basic.branch, "速射手");
    assert_eq!(basic.rarity, 6);
    assert!(p.range.as_ref().unwrap().grid.contains('■'));
}

#[test]
fn potential_and_trust_change_the_total() {
    let q = ProfileQuery {
        potential: 6,
        trust: 0,
        ..Default::default()
    };
    let p = profile("char_103_angel", &q);
    let stats = p.stats.unwrap();
    assert_eq!(stats.trust_bonus.atk, 0.0);
    assert_eq!(stats.potential_bonus.cost, -2.0);
    assert_eq!(stats.potential_bonus.atk, 27.0);
    assert_eq!(stats.potentials.len(), 5);
}

#[test]
fn partial_query_returns_only_the_asked_sections_and_levels() {
    let q = ProfileQuery {
        sections: vec![Section::Skills],
        skill: Some(3),
        skill_levels: Levels::Only(vec![7, 10]),
        ..Default::default()
    };
    let p = profile("char_103_angel", &q);
    assert!(p.stats.is_none() && p.modules.is_none() && p.operator.basic.is_none());
    let skills = p.skills.unwrap();
    assert_eq!(skills.len(), 1);
    assert_eq!(skills[0].levels.len(), 2);
    assert_eq!(skills[0].changes.len(), 1);
}

#[test]
fn modules_add_attributes_and_rewrite_talents() {
    let q = ProfileQuery {
        module: Some("x".to_string()),
        module_levels: Levels::All,
        ..Default::default()
    };
    let p = profile("char_103_angel", &q);
    let modules = p.modules.unwrap();
    assert_eq!(modules.len(), 1);
    let lv3 = &modules[0].levels[2];
    assert_eq!(lv3.attributes["atk"], 41.0);
    assert_eq!(lv3.stats_with_module.as_ref().unwrap().atk, 630.0 + 41.0);
    assert!(!lv3.trait_changes.is_empty());
    assert_eq!(lv3.talents[0].index, 2);
}

#[test]
fn out_of_range_conditions_are_errors() {
    let (combat, skills) = data();
    let err = |q: ProfileQuery| build_profile(combat, skills, "char_103_angel", &q).unwrap_err();
    assert_eq!(
        err(ProfileQuery {
            phase: Some(3),
            ..Default::default()
        }),
        ProfileError::Phase { max: 2 }
    );
    assert_eq!(
        err(ProfileQuery {
            phase: Some(0),
            level: Some(60),
            ..Default::default()
        }),
        ProfileError::Level { max: 50 }
    );
    assert_eq!(
        err(ProfileQuery {
            skill: Some(4),
            ..Default::default()
        }),
        ProfileError::Skill { count: 3 }
    );
    assert!(matches!(
        err(ProfileQuery {
            module: Some("Z".to_string()),
            ..Default::default()
        }),
        ProfileError::Module { .. }
    ));
}

#[test]
fn tokens_and_mainland_only_operators_are_covered() {
    let (combat, _) = data();
    let with_token = combat
        .operators
        .values()
        .find(|op| !op.detail.token_ids.is_empty())
        .unwrap();
    let p = profile(&with_token.id, &ProfileQuery::default());
    assert!(!p.tokens.unwrap().is_empty());
    if let Some(cn) = combat.operators.values().find(|op| op.detail.cn_only) {
        let p = profile(&cn.id, &ProfileQuery::default());
        assert!(p.operator.basic.unwrap().mainland_only);
        assert!(p.notes.iter().any(|n| n.contains("未実装")));
    }
}

#[test]
fn module_talent_keeps_text_when_a_later_candidate_only_changes_values() {
    let q = ProfileQuery {
        sections: vec![Section::Modules],
        ..Default::default()
    };
    let p = profile("char_136_hsguma", &q);
    for m in p.modules.unwrap() {
        for lv in &m.levels {
            for t in &lv.talents {
                assert!(
                    !t.description.is_empty(),
                    "{} Lv{} 素質{}",
                    m.id,
                    lv.level,
                    t.index
                );
            }
        }
    }
}

#[test]
fn every_operator_builds_with_default_conditions() {
    let (combat, skills) = data();
    for id in combat.operators.keys() {
        build_profile(combat, skills, id, &ProfileQuery::default())
            .unwrap_or_else(|e| panic!("{id}: {e}"));
    }
}
