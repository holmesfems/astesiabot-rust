//! 用語・名前の日中対訳（ゲーム内の用語・オペレーター・アイテム・敵・スキル）。
//!
//! Source ではない（実行時は fetch しない）。`regen_seeds` だけが作り直し、実行時は
//! `include_str!` で埋め込んだ Seed を読むだけ。CN と JP の同じ表を id で突き合わせるので、
//! 訳はどれも公式の表記。JP にまだ無いものの仮訳は、公式訳と混ざらないよう別のフィールドに持つ。

mod examples;

pub use examples::TermExample;

use super::base_skills::strip_tags;
use super::cache::write_seed_file;
use super::http::{client, fetch_typed_with_retry};
use super::{BoxFuture, FetchError};
use examples::{examples_for, sentences, RawBuilding, RawChar, RawEnemy, RawSkill};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

const EXCEL_CN: &str =
    "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel";
const EXCEL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel";

pub const SEED_PATH: &str = "data/seed/glossary.json";
const EMBEDDED_JSON: &str = include_str!("../../../../data/seed/glossary.json");

const CUSTOM_OPERATOR_ZH_TO_JA_YAML: &str =
    include_str!("../../../../data/customOperatorZhToJa.yaml");
const CUSTOM_ITEM_ZH_TO_JA_YAML: &str = include_str!("../../../../data/customItemZhToJa.yaml");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GlossaryKind {
    /// 説明文の中で参照される用語（状態異常・「離陸」など）。
    Term,
    Operator,
    Item,
    Enemy,
    Skill,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GlossaryEntry {
    pub kind: GlossaryKind,
    /// ゲームデータの id。名前の組が同じもの（同名のスキルなど）は1件にまとめ、最小の id を代表にする。
    pub id: String,
    /// 日本版にだけあるものは None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zh: Option<String>,
    /// 日本版の公式の表記。日本版にまだ無いものは None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ja: Option<String>,
    /// 日本版にまだ無いものの仮訳（公式ではない）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ja_provisional: Option<String>,
    /// 用語の中身（用語だけ。タグは外してある）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_zh: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description_ja: Option<String>,
    /// 使用例（用語だけ）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<TermExample>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Glossary {
    /// 種類・id の順。
    pub entries: Vec<GlossaryEntry>,
}

impl Glossary {
    /// ビルド時に埋め込んだ Seed。プロセス内で1回だけパースする。
    pub fn embedded() -> &'static Self {
        static CELL: OnceLock<Glossary> = OnceLock::new();
        CELL.get_or_init(|| {
            serde_json::from_str(EMBEDDED_JSON).expect("data/seed/glossary.json should parse")
        })
    }
}

/// 突き合わせる前の1件（片方の言語）。
#[derive(Debug, Clone, Default)]
struct Text {
    name: String,
    description: Option<String>,
}

/// id → 片方の言語の文字。
type Texts = BTreeMap<String, Text>;

#[derive(Deserialize)]
struct RawConst {
    #[serde(rename = "termDescriptionDict")]
    terms: HashMap<String, RawTerm>,
}

#[derive(Deserialize)]
struct RawTerm {
    #[serde(rename = "termName")]
    name: String,
    description: String,
}

#[derive(Deserialize)]
struct RawNamed {
    name: Option<String>,
}

#[derive(Deserialize)]
struct RawItemTable {
    items: HashMap<String, RawNamed>,
}

#[derive(Deserialize)]
struct RawEnemyTable {
    #[serde(rename = "enemyData")]
    enemies: HashMap<String, RawEnemy>,
}

fn names<'a>(raw: impl IntoIterator<Item = (&'a String, &'a Option<String>)>) -> Texts {
    raw.into_iter()
        .filter_map(|(id, name)| {
            let name = name.as_deref()?.trim().to_string();
            let text = Text {
                name,
                description: None,
            };
            (!text.name.is_empty()).then(|| (id.clone(), text))
        })
        .collect()
}

fn term_texts(raw: &RawConst) -> Texts {
    raw.terms
        .iter()
        .map(|(id, term)| {
            let text = Text {
                name: term.name.trim().to_string(),
                description: Some(strip_tags(&term.description).0),
            };
            (id.clone(), text)
        })
        .collect()
}

/// 召喚物・装置（`token_` / `trap_`）も同じ表に載っているので、オペレーターだけ残す。
fn operator_texts(raw: &HashMap<String, RawChar>) -> Texts {
    names(
        raw.iter()
            .filter(|(id, _)| id.starts_with("char_"))
            .map(|(id, c)| (id, &c.name)),
    )
}

fn item_texts(raw: &RawItemTable) -> Texts {
    names(raw.items.iter().map(|(id, i)| (id, &i.name)))
}

fn enemy_texts(raw: &RawEnemyTable) -> Texts {
    names(raw.enemies.iter().map(|(id, e)| (id, &e.named.name)))
}

fn skill_texts(raw: &HashMap<String, RawSkill>) -> Texts {
    names(
        raw.iter()
            .filter_map(|(id, skill)| Some((id, &skill.levels.first()?.name))),
    )
}

pub fn fetch() -> BoxFuture<'static, Result<Glossary, FetchError>> {
    Box::pin(fetch_impl())
}

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

/// 同じ表を CN・JP から取る。
async fn fetch_pair<T: DeserializeOwned>(
    client: &reqwest::Client,
    file: &str,
) -> Result<(T, T), FetchError> {
    let (cn_url, jp_url) = (format!("{EXCEL_CN}/{file}"), format!("{EXCEL_JP}/{file}"));
    tokio::try_join!(
        fetch_typed_with_retry::<T>(client, &cn_url),
        fetch_typed_with_retry::<T>(client, &jp_url),
    )
}

async fn fetch_impl() -> Result<Glossary, FetchError> {
    let client = client();
    let operator_ja: HashMap<String, String> =
        serde_saphyr::from_str(CUSTOM_OPERATOR_ZH_TO_JA_YAML)?;
    let item_ja: HashMap<String, String> = serde_saphyr::from_str(CUSTOM_ITEM_ZH_TO_JA_YAML)?;
    let none = HashMap::new();

    // 数十MB の表があるので、全部を同時に取らずに1組ずつ取る（帯域を食い合うとタイムアウトする）。
    let terms: (RawConst, RawConst) = fetch_pair(&client, "gamedata_const.json").await?;
    let chars: (HashMap<_, RawChar>, HashMap<_, RawChar>) =
        fetch_pair(&client, "character_table.json").await?;
    let items: (RawItemTable, RawItemTable) = fetch_pair(&client, "item_table.json").await?;
    let enemies: (RawEnemyTable, RawEnemyTable) =
        fetch_pair(&client, "enemy_handbook_table.json").await?;
    let skills: (HashMap<_, RawSkill>, HashMap<_, RawSkill>) =
        fetch_pair(&client, "skill_table.json").await?;
    let building: (RawBuilding, RawBuilding) = fetch_pair(&client, "building_data.json").await?;

    let mut entries = Vec::new();
    for (kind, cn, jp, provisional) in [
        (
            GlossaryKind::Term,
            term_texts(&terms.0),
            term_texts(&terms.1),
            &none,
        ),
        (
            GlossaryKind::Operator,
            operator_texts(&chars.0),
            operator_texts(&chars.1),
            &operator_ja,
        ),
        (
            GlossaryKind::Item,
            item_texts(&items.0),
            item_texts(&items.1),
            &item_ja,
        ),
        (
            GlossaryKind::Enemy,
            enemy_texts(&enemies.0),
            enemy_texts(&enemies.1),
            &none,
        ),
        (
            GlossaryKind::Skill,
            skill_texts(&skills.0),
            skill_texts(&skills.1),
            &none,
        ),
    ] {
        entries.extend(pair_up(kind, cn, jp, provisional)?);
    }

    let cn = sentences(&chars.0, &skills.0, &enemies.0, &building.0);
    let jp = sentences(&chars.1, &skills.1, &enemies.1, &building.1);
    for entry in entries.iter_mut().filter(|e| e.kind == GlossaryKind::Term) {
        entry.examples = examples_for(&entry.id, &cn, &jp);
    }
    Ok(Glossary { entries })
}

/// CN と JP を id で突き合わせる。`provisional` は中国語名 → 仮訳。
fn pair_up(
    kind: GlossaryKind,
    cn: Texts,
    mut jp: Texts,
    provisional: &HashMap<String, String>,
) -> Result<Vec<GlossaryEntry>, FetchError> {
    // 片方が空（表の形が変わって読めなかった等）だと、全部が「日本版に無い」になる。黙って進めない。
    if cn.is_empty() || jp.is_empty() {
        return Err(format!(
            "{kind:?} の表が空です（CN {}件・JP {}件）",
            cn.len(),
            jp.len()
        )
        .into());
    }
    let entry = |id: String, cn: Option<Text>, jp: Option<Text>| {
        let cn = cn.unwrap_or_default();
        let ja_provisional = match jp {
            Some(_) => None,
            None => provisional.get(&cn.name).cloned(),
        };
        let jp = jp.unwrap_or_default();
        let some = |name: String| (!name.is_empty()).then_some(name);
        GlossaryEntry {
            kind,
            id,
            zh: some(cn.name),
            ja: some(jp.name),
            ja_provisional,
            description_zh: cn.description,
            description_ja: jp.description,
            examples: Vec::new(),
        }
    };
    let mut entries: Vec<GlossaryEntry> = cn
        .into_iter()
        .map(|(id, text)| {
            let ja = jp.remove(&id);
            entry(id, Some(text), ja)
        })
        .collect();
    entries.extend(jp.into_iter().map(|(id, text)| entry(id, None, Some(text))));
    entries.sort_by(|a, b| a.id.cmp(&b.id));

    // 中身（説明）まで同じものだけまとめる。用語には、名前が同じで中身の違うものがある。
    let mut seen = HashSet::new();
    entries.retain(|e| {
        seen.insert((
            e.zh.clone(),
            e.ja.clone(),
            e.description_zh.clone(),
            e.description_ja.clone(),
        ))
    });
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(rows: &[(&str, &str)]) -> Texts {
        rows.iter()
            .map(|(id, name)| {
                let text = Text {
                    name: name.to_string(),
                    description: None,
                };
                (id.to_string(), text)
            })
            .collect()
    }

    fn row(e: &GlossaryEntry) -> (&str, Option<&str>, Option<&str>, Option<&str>) {
        (
            &e.id,
            e.zh.as_deref(),
            e.ja.as_deref(),
            e.ja_provisional.as_deref(),
        )
    }

    #[test]
    fn embedded_seed_has_every_kind_and_both_languages() {
        let glossary = Glossary::embedded();
        for kind in [
            GlossaryKind::Term,
            GlossaryKind::Operator,
            GlossaryKind::Item,
            GlossaryKind::Enemy,
            GlossaryKind::Skill,
        ] {
            assert!(
                glossary
                    .entries
                    .iter()
                    .any(|e| e.kind == kind && e.zh.is_some() && e.ja.is_some()),
                "{kind:?}"
            );
        }
        assert!(glossary
            .entries
            .iter()
            .all(|e| e.zh.is_some() || e.ja.is_some()));
    }

    #[test]
    fn pairs_by_id_and_keeps_provisional_names_apart() {
        let cn = texts(&[("a", "阿米娅"), ("b", "珊比"), ("c", "未译")]);
        let jp = texts(&[("a", "アーミヤ"), ("d", "日本版だけ")]);
        let provisional = HashMap::from([
            ("珊比".to_string(), "サンピー".to_string()),
            ("阿米娅".to_string(), "使わない".to_string()),
        ]);

        let got = pair_up(GlossaryKind::Operator, cn, jp, &provisional).unwrap();

        assert_eq!(
            got.iter().map(row).collect::<Vec<_>>(),
            [
                ("a", Some("阿米娅"), Some("アーミヤ"), None),
                ("b", Some("珊比"), None, Some("サンピー")),
                ("c", Some("未译"), None, None),
                ("d", None, Some("日本版だけ"), None),
            ]
        );
    }

    #[test]
    fn same_name_pairs_are_merged_but_different_translations_stay() {
        let cn = texts(&[("s1", "强击"), ("s2", "强击"), ("s3", "强击")]);
        let jp = texts(&[("s1", "強撃"), ("s2", "強撃"), ("s3", "パワーストライク")]);

        let got = pair_up(GlossaryKind::Skill, cn, jp, &HashMap::new()).unwrap();

        let ids: Vec<&str> = got.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, ["s1", "s3"]);
    }

    #[test]
    fn terms_with_the_same_name_but_different_descriptions_stay() {
        let raw = |rows: &str| term_texts(&serde_json::from_str(rows).unwrap());
        let cn = raw(r#"{"termDescriptionDict":{
                "x":{"termName":"特殊","description":"<@ba.kw>甲</>"},
                "y":{"termName":"特殊","description":"乙"}}}"#);

        let got = pair_up(GlossaryKind::Term, cn.clone(), cn, &HashMap::new()).unwrap();

        let descriptions: Vec<_> = got.iter().map(|e| e.description_zh.as_deref()).collect();
        assert_eq!(descriptions, [Some("甲"), Some("乙")]);
    }

    #[test]
    fn an_empty_table_is_an_error() {
        let some = texts(&[("a", "甲")]);
        let none = HashMap::new();
        assert!(pair_up(GlossaryKind::Item, some.clone(), Texts::new(), &none).is_err());
        assert!(pair_up(GlossaryKind::Item, Texts::new(), some, &none).is_err());
    }

    #[test]
    fn operators_exclude_summons_and_devices() {
        let raw = serde_json::from_str(
            r#"{"char_1":{"name":"甲"},"token_1":{"name":"乙"},"trap_1":{"name":"丙"},"char_2":{"name":null}}"#,
        )
        .unwrap();
        assert_eq!(
            operator_texts(&raw).into_keys().collect::<Vec<_>>(),
            ["char_1"]
        );
    }
}
