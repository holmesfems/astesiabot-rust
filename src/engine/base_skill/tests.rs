use super::*;
use crate::engine::external_source::base_skills::{
    BaseSkill, BaseSkillOperator, BaseSkillTerm, BaseSkills,
};

fn skill(id: &str, room: &str, name: &str, description: &str, terms: &[&str]) -> BaseSkill {
    BaseSkill {
        id: id.into(),
        room: room.into(),
        name: name.into(),
        description: description.into(),
        terms: terms.iter().map(|t| t.to_string()).collect(),
        phase: 2,
        level: 1,
    }
}

fn data() -> BaseSkills {
    let mut base = BaseSkills::default();
    base.operators.insert(
        "char_a".into(),
        BaseSkillOperator {
            in_global: true,
            skills: vec![
                skill("trade", "TRADING", "交渉", "受注効率+30%", &[]),
                skill("dorm", "DORMITORY", "休息", "体力回復+0.7", &[]),
            ],
        },
    );
    base.operators.insert(
        "char_b".into(),
        BaseSkillOperator {
            in_global: true,
            skills: vec![skill(
                "manu",
                "MANUFACTURE",
                "工程",
                "一部の施設の数ごとに製造効率+5%",
                &["cc.room"],
            )],
        },
    );
    base.operators.insert(
        "char_c".into(),
        BaseSkillOperator {
            in_global: false,
            skills: vec![skill("cn", "CONTROL", "指挥", "效率+7%", &[])],
        },
    );
    base.operators.insert(
        "char_d".into(),
        BaseSkillOperator {
            in_global: true,
            skills: vec![skill("work", "WORKSHOP", "加工", "副産物+80%", &[])],
        },
    );
    base.terms.insert(
        "cc.room".into(),
        BaseSkillTerm {
            name: "一部の施設".into(),
            description: "対象施設：発電所".into(),
        },
    );
    base.terms.insert(
        "cc.unused".into(),
        BaseSkillTerm {
            name: "使わない".into(),
            description: "".into(),
        },
    );
    base
}

fn ids(result: &BaseSkillResult) -> Vec<&str> {
    result.operators.iter().map(|o| o.id.as_str()).collect()
}

#[test]
fn default_is_shift_rooms_and_global_only() {
    let result = search(
        &data(),
        &OperatorCombat::default(),
        &BaseSkillQuery::default(),
    );
    assert_eq!(
        ids(&result),
        vec!["char_a", "char_b"],
        "加工所だけ・大陸版だけは入らない"
    );
    assert_eq!(result.operator_count, 2);
    let a = &result.operators[0];
    assert_eq!(a.skills.len(), 1, "宿舎のスキルは落ちる");
    assert_eq!(a.skills[0].room, "貿易所");
    assert_eq!(
        result.rooms,
        vec!["制御中枢", "発電所", "製造所", "貿易所", "応接室", "事務室"]
    );
    assert_eq!(
        result.terms.keys().collect::<Vec<_>>(),
        vec!["cc.room"],
        "出てきた用語だけ"
    );
}

#[test]
fn roster_rooms_mainland_and_keyword_narrow_the_result() {
    let base = data();
    let combat = OperatorCombat::default();
    let roster = search(
        &base,
        &combat,
        &BaseSkillQuery {
            operators: Some(vec!["char_b".into()]),
            ..Default::default()
        },
    );
    assert_eq!(ids(&roster), vec!["char_b"]);

    let workshop = search(
        &base,
        &combat,
        &BaseSkillQuery {
            rooms: vec![Room::Workshop, Room::Dormitory],
            ..Default::default()
        },
    );
    assert_eq!(ids(&workshop), vec!["char_a", "char_d"]);

    let mainland = search(
        &base,
        &combat,
        &BaseSkillQuery {
            include_mainland: true,
            ..Default::default()
        },
    );
    assert_eq!(ids(&mainland), vec!["char_a", "char_b", "char_c"]);
    assert!(!mainland.operators[2].in_global);

    let by_term = search(
        &base,
        &combat,
        &BaseSkillQuery {
            keyword: Some("発電所".into()),
            ..Default::default()
        },
    );
    assert_eq!(ids(&by_term), vec!["char_b"], "用語の中身でも当たる");

    let by_text = search(
        &base,
        &combat,
        &BaseSkillQuery {
            keyword: Some(" 受注 ".into()),
            ..Default::default()
        },
    );
    assert_eq!(ids(&by_text), vec!["char_a"]);
    assert!(by_text.terms.is_empty());
}

#[test]
fn room_parse_accepts_names_aliases_and_keys() {
    assert_eq!(Room::parse("製造所"), Some(Room::Manufacture));
    assert_eq!(Room::parse("電力"), Some(Room::Power));
    assert_eq!(Room::parse("中枢"), Some(Room::Control));
    assert_eq!(Room::parse("trading"), Some(Room::Trading));
    assert_eq!(Room::parse(" 事務室 "), Some(Room::Hire));
    assert_eq!(Room::parse("倉庫"), None);
    for room in Room::ALL {
        assert_eq!(Room::parse(room.name()), Some(room));
        assert_eq!(Room::parse(room.key()), Some(room));
    }
}
