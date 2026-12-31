use super::*;

fn entry(kind: GlossaryKind, id: &str, zh: &str, ja: &str) -> GlossaryEntry {
    let some = |s: &str| (!s.is_empty()).then(|| s.to_string());
    GlossaryEntry {
        kind,
        id: id.to_string(),
        zh: some(zh),
        ja: some(ja),
        ja_provisional: None,
        description_zh: None,
        description_ja: None,
        examples: Vec::new(),
    }
}

fn sample() -> Glossary {
    let mut provisional = entry(GlossaryKind::Operator, "o1", "珊比", "");
    provisional.ja_provisional = Some("サンピー".to_string());
    Glossary {
        entries: vec![
            entry(GlossaryKind::Skill, "s1", "准备起飞", "離陸準備"),
            entry(GlossaryKind::Skill, "s2", "起飞准备完毕", "離陸準備完了"),
            entry(GlossaryKind::Skill, "s3", "起飞点", "離陸点"),
            entry(GlossaryKind::Skill, "s4", "起飞", "テイクオフ"),
            entry(GlossaryKind::Term, "t1", "起飞", "離陸"),
            provisional,
        ],
    }
}

fn ids(query: &str, kind: Option<GlossaryKind>) -> Vec<String> {
    search(&sample(), query, kind, 10)
        .hits
        .iter()
        .map(|h| h.entry.id.clone())
        .collect()
}

#[test]
fn exact_then_prefix_then_substring() {
    assert_eq!(ids("起飞", None), ["t1", "s4", "s3", "s2", "s1"]);
}

#[test]
fn finds_from_japanese_and_provisional_names() {
    assert_eq!(ids("離陸", None), ["t1", "s3", "s1", "s2"]);
    assert_eq!(ids("さんぴー", None), ["o1"]);
}

#[test]
fn term_descriptions_match_after_every_name() {
    let mut term = entry(GlossaryKind::Term, "t1", "失重", "反重力");
    term.description_ja = Some("重量が1ランクダウン".to_string());
    let mut skill = entry(GlossaryKind::Skill, "s2", "技", "ワザ");
    skill.description_ja = Some("重量".to_string());
    let glossary = Glossary {
        entries: vec![
            term,
            entry(GlossaryKind::Skill, "s1", "超重量", "超重量"),
            skill,
        ],
    };
    let got: Vec<_> = search(&glossary, "重量", None, 10)
        .hits
        .iter()
        .map(|h| (h.entry.id.as_str(), h.by_description))
        .collect();
    assert_eq!(got, [("s1", false), ("t1", true)]);
}

#[test]
fn kind_narrows_the_search() {
    assert_eq!(ids("起飞", Some(GlossaryKind::Term)), ["t1"]);
    assert!(ids("起飞", Some(GlossaryKind::Item)).is_empty());
}

#[test]
fn limit_keeps_the_total() {
    let glossary = sample();
    let hits = search(&glossary, "起飞", None, 2);
    assert_eq!((hits.total, hits.hits.len()), (5, 2));
}

#[test]
fn a_query_of_symbols_only_matches_nothing() {
    assert!(ids("・ ", None).is_empty());
}

#[test]
fn all_names_covers_both_languages_within_the_kind() {
    let glossary = sample();
    let names: Vec<&str> = all_names(&glossary, Some(GlossaryKind::Operator)).collect();
    assert_eq!(names, ["珊比", "サンピー"]);
}
