//! 用語の使用例: 用語のタグ（`<$ba.weightless>`）が付いた説明文を、CN と JP の同じ場所から対で取る。

use super::{RawEnemyTable, RawNamed};
use crate::engine::external_source::skill_data::render_template;
use indexmap::IndexMap;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

/// 1つの用語に付ける使用例の数の上限。
const MAX_EXAMPLES: usize = 2;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TermExample {
    /// 出どころ（「アンジェリーナ「秘杖・反重力」」など。日本版に無いものは中国語）。
    pub source: String,
    pub zh: String,
    /// 日本版の同じ文。日本版にまだ無ければ None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ja: Option<String>,
}

/// JP は中身の無い配列が `{}` や null になる。中身のあるオブジェクトは知らない形なのでエラーにする。
fn list_or_nothing<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Raw<T> {
        List(Vec<T>),
        Object(HashMap<String, serde::de::IgnoredAny>),
        Null(()),
    }
    match Raw::deserialize(deserializer)? {
        Raw::List(list) => Ok(list),
        Raw::Object(map) if map.is_empty() => Ok(Vec::new()),
        Raw::Null(()) => Ok(Vec::new()),
        Raw::Object(_) => Err(serde::de::Error::custom(
            "配列でも空のオブジェクトでもありません",
        )),
    }
}

#[derive(Deserialize)]
pub(super) struct RawBlackboard {
    key: String,
    value: Option<f64>,
}

#[derive(Deserialize)]
pub(super) struct RawChar {
    pub(super) name: Option<String>,
    description: Option<String>,
    #[serde(default, deserialize_with = "list_or_nothing")]
    skills: Vec<RawSkillRef>,
    #[serde(default, deserialize_with = "list_or_nothing")]
    talents: Vec<RawTalent>,
}

#[derive(Deserialize)]
struct RawSkillRef {
    #[serde(rename = "skillId")]
    skill_id: Option<String>,
}

#[derive(Deserialize)]
struct RawTalent {
    #[serde(default, deserialize_with = "list_or_nothing")]
    candidates: Vec<RawTalentCandidate>,
}

#[derive(Deserialize)]
struct RawTalentCandidate {
    #[serde(default, rename = "requiredPotentialRank")]
    potential_rank: i64,
    name: Option<String>,
    description: Option<String>,
    #[serde(default, deserialize_with = "list_or_nothing")]
    blackboard: Vec<RawBlackboard>,
}

#[derive(Deserialize)]
pub(super) struct RawSkill {
    #[serde(default, deserialize_with = "list_or_nothing")]
    pub(super) levels: Vec<RawSkillLevel>,
}

#[derive(Deserialize)]
pub(super) struct RawSkillLevel {
    pub(super) name: Option<String>,
    description: Option<String>,
    #[serde(default)]
    duration: f64,
    #[serde(default, deserialize_with = "list_or_nothing")]
    blackboard: Vec<RawBlackboard>,
}

#[derive(Deserialize)]
pub(super) struct RawEnemy {
    #[serde(flatten)]
    pub(super) named: RawNamed,
    #[serde(default, rename = "abilityList", deserialize_with = "list_or_nothing")]
    abilities: Vec<RawAbility>,
}

#[derive(Deserialize)]
struct RawAbility {
    text: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct RawBuilding {
    buffs: HashMap<String, RawBuff>,
}

#[derive(Deserialize)]
struct RawBuff {
    #[serde(rename = "buffName")]
    name: String,
    description: String,
}

/// 説明文の場所（CN と JP で同じ）。
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Place {
    Skill(String),
    Talent(String, usize),
    Trait(String),
    Enemy(String, usize),
    BaseSkill(String),
}

impl Place {
    /// 例に選ぶ優先順。
    fn group(&self) -> u8 {
        match self {
            Place::Skill(_) => 0,
            Place::Talent(..) => 1,
            Place::Trait(_) => 2,
            Place::Enemy(..) => 3,
            Place::BaseSkill(_) => 4,
        }
    }
}

/// 説明文1つ。
pub(super) struct Sentence {
    source: String,
    /// タグ付きの原文（どの用語が出てくるかを見る）。
    tagged: String,
    /// タグを外して数値を埋めた文。
    text: String,
}

pub(super) type Sentences = BTreeMap<Place, Sentence>;

fn sentence(
    source: String,
    tagged: &str,
    blackboard: &[RawBlackboard],
    duration: Option<f64>,
) -> Option<Sentence> {
    if !tagged.contains("<$") {
        return None;
    }
    let values: IndexMap<String, f64> = blackboard
        .iter()
        .filter_map(|b| Some((b.key.clone(), b.value?)))
        .collect();
    let text = render_template(tagged, &values, duration);
    // 埋められない値が残った文は、読めないので例にしない。
    (!text.contains('{')).then(|| Sentence {
        source,
        tagged: tagged.to_string(),
        text,
    })
}

/// 用語のタグが付いた説明文を全部集める。スキル・素質は最大のレベル・段階（潜在なし）のもの。
pub(super) fn sentences(
    chars: &HashMap<String, RawChar>,
    skills: &HashMap<String, RawSkill>,
    enemies: &RawEnemyTable,
    building: &RawBuilding,
) -> Sentences {
    let mut out = Sentences::new();
    let mut add = |place: Place, sentence: Option<Sentence>| {
        if let Some(sentence) = sentence {
            out.insert(place, sentence);
        }
    };
    let operators: BTreeMap<&String, &RawChar> = chars
        .iter()
        .filter(|(id, _)| id.starts_with("char_"))
        .collect();
    for (id, op) in operators {
        let owner = op.name.as_deref().unwrap_or_default();
        for skill_id in op.skills.iter().filter_map(|s| s.skill_id.as_ref()) {
            let Some(level) = skills.get(skill_id).and_then(|s| s.levels.last()) else {
                continue;
            };
            let source = format!("{owner}「{}」", level.name.as_deref().unwrap_or_default());
            let tagged = level.description.as_deref().unwrap_or_default();
            add(
                Place::Skill(skill_id.clone()),
                sentence(source, tagged, &level.blackboard, Some(level.duration)),
            );
        }
        for (i, talent) in op.talents.iter().enumerate() {
            let Some(best) = talent
                .candidates
                .iter()
                .rev()
                .find(|c| c.potential_rank == 0)
            else {
                continue;
            };
            let source = format!("{owner}「{}」", best.name.as_deref().unwrap_or_default());
            let tagged = best.description.as_deref().unwrap_or_default();
            add(
                Place::Talent(id.clone(), i),
                sentence(source, tagged, &best.blackboard, None),
            );
        }
        let tagged = op.description.as_deref().unwrap_or_default();
        add(
            Place::Trait(id.clone()),
            sentence(format!("{owner}（特性）"), tagged, &[], None),
        );
    }
    for (id, enemy) in &enemies.enemies {
        let owner = enemy.named.name.as_deref().unwrap_or_default();
        for (i, ability) in enemy.abilities.iter().enumerate() {
            let tagged = ability.text.as_deref().unwrap_or_default();
            add(
                Place::Enemy(id.clone(), i),
                sentence(owner.to_string(), tagged, &[], None),
            );
        }
    }
    for (id, buff) in &building.buffs {
        add(
            Place::BaseSkill(id.clone()),
            sentence(
                format!("基地スキル「{}」", buff.name),
                &buff.description,
                &[],
                None,
            ),
        );
    }
    out
}

/// 用語 `term_id` の使用例。日中の対がそろうものを先に、短い文から選ぶ。
pub(super) fn examples_for(term_id: &str, cn: &Sentences, jp: &Sentences) -> Vec<TermExample> {
    let tag = format!("<${term_id}>");
    let mut found: Vec<_> = cn
        .iter()
        .filter(|(_, s)| s.tagged.contains(&tag))
        .map(|(place, zh)| {
            let ja = jp.get(place).filter(|s| s.tagged.contains(&tag));
            let key = (ja.is_none(), place.group(), zh.text.chars().count(), place);
            (key, zh, ja)
        })
        .collect();
    found.sort_by(|a, b| a.0.cmp(&b.0));
    // 段階違いの敵などは文が同じなので、同じ文は1つにする。
    let mut seen = HashSet::new();
    found
        .into_iter()
        .filter(|(_, zh, _)| seen.insert(zh.text.as_str()))
        .take(MAX_EXAMPLES)
        .map(|(_, zh, ja)| TermExample {
            source: ja.unwrap_or(zh).source.clone(),
            zh: zh.text.clone(),
            ja: ja.map(|s| s.text.clone()),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn build(chars: serde_json::Value, skills: serde_json::Value) -> Sentences {
        sentences(
            &serde_json::from_value(chars).unwrap(),
            &serde_json::from_value(skills).unwrap(),
            &serde_json::from_value(json!({ "enemyData": {} })).unwrap(),
            &serde_json::from_value(json!({ "buffs": {} })).unwrap(),
        )
    }

    fn skill(name: &str, text: &str) -> serde_json::Value {
        json!({ "levels": [
            { "name": name, "description": "低いレベル<$t>x</>" },
            { "name": name, "description": text, "duration": 5.0,
              "blackboard": [{ "key": "atk", "value": 0.5 }] },
        ] })
    }

    #[test]
    fn pairs_the_same_skill_and_fills_the_values() {
        let cn = build(
            json!({ "char_1": { "name": "甲", "skills": [{ "skillId": "s1" }] } }),
            json!({ "s1": skill("技", "使敌人<$t>失重</>，攻击力<@v>+{atk:0%}</>") }),
        );
        let jp = build(
            json!({ "char_1": { "name": "コウ", "skills": [{ "skillId": "s1" }] } }),
            json!({ "s1": skill("ワザ", "敵を<$t>反重力</>にし、攻撃力<@v>+{atk:0%}</>") }),
        );
        assert_eq!(
            examples_for("t", &cn, &jp),
            [TermExample {
                source: "コウ「ワザ」".into(),
                zh: "使敌人失重，攻击力+50%".into(),
                ja: Some("敵を反重力にし、攻撃力+50%".into()),
            }]
        );
    }

    #[test]
    fn pairs_come_first_then_short_sentences_up_to_the_limit() {
        let chars = json!({ "char_1": { "name": "甲", "skills": [
            { "skillId": "s1" }, { "skillId": "s2" }, { "skillId": "s3" }, { "skillId": "s4" },
        ] } });
        let cn = build(
            chars.clone(),
            json!({
                "s1": skill("一", "<$t>短</>"),
                "s2": skill("二", "<$t>长长长长</>"),
                "s3": skill("三", "<$t>长长</>"),
                "s4": skill("四", "<$t>长长长</>"),
            }),
        );
        let jp = build(
            chars,
            json!({
                "s2": skill("に", "<$t>x</>"),
                "s3": skill("さん", "<$t>x</>"),
                "s4": skill("よん", "<$t>x</>"),
            }),
        );
        let got = examples_for("t", &cn, &jp);
        let zh: Vec<&str> = got.iter().map(|e| e.zh.as_str()).collect();
        assert_eq!(zh, ["长长", "长长长"]);
    }

    #[test]
    fn untranslated_terms_get_chinese_only_examples() {
        let cn = build(
            json!({ "char_1": { "name": "甲", "skills": {}, "talents": [{ "candidates": [
                { "name": "素", "description": "<$t>缚地</>", "requiredPotentialRank": 0 },
                { "name": "素", "description": "<$t>缚地</>（+1）", "requiredPotentialRank": 4 },
            ] }] } }),
            json!({}),
        );
        assert_eq!(
            examples_for("t", &cn, &Sentences::new()),
            [TermExample {
                source: "甲「素」".into(),
                zh: "缚地".into(),
                ja: None,
            }]
        );
    }

    #[test]
    fn sentences_with_unfilled_values_are_not_used() {
        let cn = build(
            json!({ "char_1": { "name": "甲", "skills": [{ "skillId": "s1" }], "talents": null } }),
            json!({ "s1": skill("技", "<$t>失重</>{no_such_value}秒") }),
        );
        assert!(examples_for("t", &cn, &cn).is_empty());
    }
}
