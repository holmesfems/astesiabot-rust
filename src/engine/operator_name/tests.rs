use super::*;
use crate::engine::external_source::operator_combat::{self, OperatorCombat};
use std::sync::OnceLock;

fn index() -> &'static OperatorNameIndex {
    static INDEX: OnceLock<OperatorNameIndex> = OnceLock::new();
    INDEX.get_or_init(|| {
        let text = std::fs::read_to_string(operator_combat::SEED_PATH).unwrap();
        let combat: OperatorCombat = serde_json::from_str(&text).unwrap();
        OperatorNameIndex::from_combat(&combat)
    })
}

fn found(query: &str) -> String {
    match index().resolve(query) {
        NameMatch::Found(id) => id,
        other => panic!("{query}: {other:?}"),
    }
}

#[test]
fn normalize_absorbs_width_kana_case_spaces_and_brackets() {
    assert_eq!(normalize("ｴｸｼｱ"), "ｴｸｼｱ");
    assert_eq!(normalize("えくしあ"), "エクシア");
    assert_eq!(normalize("ＥＸＵＳＩＡＩ"), "exusiai");
    assert_eq!(normalize(" アーミヤ（前衛） "), "アーミヤ前衛");
    assert_eq!(normalize("Ch'en・the Holungday"), "chentheholungday");
}

#[test]
fn finds_by_japanese_chinese_id_and_english_names() {
    assert_eq!(found("エクシア"), "char_103_angel");
    assert_eq!(found("えくしあ"), "char_103_angel");
    assert_eq!(found("能天使"), "char_103_angel");
    assert_eq!(found("char_103_angel"), "char_103_angel");
    assert_eq!(found("exusiai"), "char_103_angel");
}

#[test]
fn finds_amiya_forms_by_profession_and_plain_name_is_ambiguous() {
    for q in [
        "アーミヤ(前衛)",
        "アーミヤ（前衛）",
        "前衛アーミヤ",
        "ガードアーミヤ",
        "guard amiya",
    ] {
        assert_eq!(found(q), "char_1001_amiya2", "{q}");
    }
    assert_eq!(found("医療アーミヤ"), "char_1037_amiya3");
    assert_eq!(found("術師アーミヤ"), "char_002_amiya");
    let NameMatch::Ambiguous(candidates) = index().resolve("アーミヤ") else {
        panic!("アーミヤ は候補を返す");
    };
    let ids: Vec<&str> = candidates.iter().map(|c| c.id.as_str()).collect();
    assert!(
        ids.contains(&"char_002_amiya") && ids.contains(&"char_1001_amiya2"),
        "{ids:?}"
    );
}

#[test]
fn finds_alter_forms_by_prefix_suffix_and_brackets() {
    for q in [
        "異格スカジ",
        "スカジ(異格)",
        "スカジオルタ",
        "异格斯卡蒂",
        "skadi alter",
    ] {
        assert_eq!(found(q), "char_1012_skadi2", "{q}");
    }
    assert_eq!(found("スカジ"), "char_263_skadi");
}

#[test]
fn unknown_name_is_not_found() {
    assert_eq!(
        index().resolve("存在しないオペレーター"),
        NameMatch::NotFound
    );
    assert_eq!(index().resolve(""), NameMatch::NotFound);
}
