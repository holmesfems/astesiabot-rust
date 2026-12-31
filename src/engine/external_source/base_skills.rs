//! オペレーターの基地スキル（`building_data.json` の `chars` と `buffs`）。
//!
//! - `buffChar` の1要素が基地スキルの枠1つで、`buffData` はその枠が昇進で上書きされていく段
//!   （解放条件の昇順）。ここでは最大育成の段（各枠の最後）だけを持つ。
//! - 説明文の色タグ（`<@cc.vup>…</>`）は外す。用語のタグ（`<$cc.xxx>…</>`。ゲームでは押すと
//!   対象の施設・スキル・オペレーターの一覧が出る）は文字だけ残し、id を `terms` に持つ。
//!   用語の中身は `gamedata_const.json` の `termDescriptionDict`。
//! - JP にいるオペレーターは JP の文、JP にいないものは CN の文（`in_global` が false）。
//! - 1人も読めない・`buffId` が `buffs` に無い・用語が辞書に無いときは fetch 失敗にする
//!   （黙って欠けると、シフトの候補から気づかれずに消えるため）。

use super::cache::write_seed_file;
use super::http::{client, fetch_typed_with_retry};
use super::{BoxFuture, FetchError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

const BUILDING_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/building_data.json";
const BUILDING_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/building_data.json";
const CONST_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/gamedata_const.json";
const CONST_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/gamedata_const.json";

pub const SEED_PATH: &str = "data/seed/base_skills.json";

/// 基地スキルの一覧。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct BaseSkills {
    /// char_id → そのオペレーターの基地スキル。
    pub operators: BTreeMap<String, BaseSkillOperator>,
    /// 用語の id（`cc.c.room1` など）→ 中身。
    pub terms: BTreeMap<String, BaseSkillTerm>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct BaseSkillOperator {
    /// 日本版のデータにいるか（false なら説明文は中国語）。
    pub in_global: bool,
    /// 枠の順。各枠の最大育成の段だけ。
    pub skills: Vec<BaseSkill>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct BaseSkill {
    /// `buffId`。同じ id なら同じ効果。
    pub id: String,
    /// 施設（`CONTROL` / `POWER` / `MANUFACTURE` / `TRADING` / `MEETING` / `HIRE` /
    /// `DORMITORY` / `TRAINING` / `WORKSHOP`）。
    pub room: String,
    pub name: String,
    /// タグを外した説明文。
    pub description: String,
    /// 説明文に出てくる用語の id（出てくる順・重複なし）。
    pub terms: Vec<String>,
    /// 解放条件の昇進（0〜2）とレベル。
    pub phase: u8,
    pub level: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct BaseSkillTerm {
    pub name: String,
    /// タグを外した中身。
    pub description: String,
}

pub fn fetch() -> BoxFuture<'static, Result<BaseSkills, FetchError>> {
    Box::pin(fetch_impl())
}

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch_impl().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

/// building_data.json のうち、ここで使う部分だけ。
#[derive(Deserialize)]
struct RawBuilding {
    chars: HashMap<String, RawChar>,
    buffs: HashMap<String, RawBuff>,
}

#[derive(Deserialize)]
struct RawChar {
    #[serde(default, rename = "buffChar")]
    buff_char: Vec<RawBuffSlot>,
}

#[derive(Deserialize)]
struct RawBuffSlot {
    #[serde(
        default,
        rename = "buffData",
        deserialize_with = "list_or_empty_object"
    )]
    buff_data: Vec<RawBuffData>,
}

/// JP は空の枠が `[]` でなく `{}` になる。中身のあるオブジェクトは知らない形なのでエラーにする。
fn list_or_empty_object<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Raw<T> {
        List(Vec<T>),
        Object(HashMap<String, serde::de::IgnoredAny>),
    }
    match Raw::deserialize(deserializer)? {
        Raw::List(list) => Ok(list),
        Raw::Object(map) if map.is_empty() => Ok(Vec::new()),
        Raw::Object(_) => Err(serde::de::Error::custom(
            "buffData が配列でも空のオブジェクトでもありません",
        )),
    }
}

#[derive(Deserialize)]
struct RawBuffData {
    #[serde(rename = "buffId")]
    buff_id: String,
    cond: RawCond,
}

#[derive(Deserialize)]
struct RawCond {
    phase: String,
    level: u32,
}

#[derive(Deserialize)]
struct RawBuff {
    #[serde(rename = "buffName")]
    buff_name: String,
    #[serde(rename = "roomType")]
    room_type: String,
    description: String,
}

#[derive(Deserialize)]
struct RawConst {
    #[serde(rename = "termDescriptionDict")]
    term_description_dict: HashMap<String, RawTerm>,
}

#[derive(Deserialize)]
struct RawTerm {
    #[serde(rename = "termName")]
    term_name: String,
    description: String,
}

async fn fetch_impl() -> Result<BaseSkills, FetchError> {
    let client = client();
    let (jp, cn, jp_const, cn_const) = tokio::try_join!(
        fetch_typed_with_retry::<RawBuilding>(&client, BUILDING_URL_JP),
        fetch_typed_with_retry::<RawBuilding>(&client, BUILDING_URL_CN),
        fetch_typed_with_retry::<RawConst>(&client, CONST_URL_JP),
        fetch_typed_with_retry::<RawConst>(&client, CONST_URL_CN),
    )?;
    build(&jp, &cn, &jp_const, &cn_const)
}

/// 色・用語のタグを外した文と、出てきた用語の id（出てくる順・重複なし）。
/// タグは `<@…>` / `<$…>` で始まり `</>` で閉じる（入れ子あり）。
pub(super) fn strip_tags(text: &str) -> (String, Vec<String>) {
    let mut out = String::with_capacity(text.len());
    let mut terms: Vec<String> = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let tag = &rest[start..];
        let Some(end) = tag.find('>') else {
            out.push_str(tag);
            rest = "";
            break;
        };
        let inner = &tag[1..end];
        if let Some(id) = inner.strip_prefix('$') {
            if !terms.iter().any(|t| t == id) {
                terms.push(id.to_string());
            }
        } else if !(inner.starts_with('@') || inner == "/") {
            // タグでない `<`（説明文の不等号など）はそのまま残す。
            out.push_str(&tag[..=end]);
        }
        rest = &tag[end + 1..];
    }
    out.push_str(rest);
    (out, terms)
}

fn parse_phase(phase: &str) -> Result<u8, FetchError> {
    match phase {
        "PHASE_0" => Ok(0),
        "PHASE_1" => Ok(1),
        "PHASE_2" => Ok(2),
        other => Err(format!("知らない昇進段階です: {other}").into()),
    }
}

fn skills_of(raw: &RawChar, building: &RawBuilding) -> Result<Vec<BaseSkill>, FetchError> {
    let mut skills = Vec::new();
    for slot in &raw.buff_char {
        // 段は解放条件の昇順に並んでいる。
        let Some(top) = slot.buff_data.last() else {
            continue;
        };
        let buff = building
            .buffs
            .get(&top.buff_id)
            .ok_or_else(|| FetchError::from(format!("buffs に {} がありません", top.buff_id)))?;
        let (description, terms) = strip_tags(&buff.description);
        skills.push(BaseSkill {
            id: top.buff_id.clone(),
            room: buff.room_type.clone(),
            name: buff.buff_name.clone(),
            description,
            terms,
            phase: parse_phase(&top.cond.phase)?,
            level: top.cond.level,
        });
    }
    Ok(skills)
}

fn build(
    jp: &RawBuilding,
    cn: &RawBuilding,
    jp_const: &RawConst,
    cn_const: &RawConst,
) -> Result<BaseSkills, FetchError> {
    let mut operators = BTreeMap::new();
    let mut terms = BTreeMap::new();
    for (in_global, building, consts, others) in
        [(true, jp, jp_const, None), (false, cn, cn_const, Some(jp))]
    {
        for (char_id, raw) in &building.chars {
            if !char_id.starts_with("char_") {
                continue;
            }
            if others.is_some_and(|jp| jp.chars.contains_key(char_id)) {
                continue;
            }
            let skills = skills_of(raw, building)?;
            for id in skills.iter().flat_map(|s| &s.terms) {
                if terms.contains_key(id) {
                    continue;
                }
                let term = consts.term_description_dict.get(id).ok_or_else(|| {
                    FetchError::from(format!("termDescriptionDict に {id} がありません"))
                })?;
                terms.insert(
                    id.clone(),
                    BaseSkillTerm {
                        name: term.term_name.clone(),
                        description: strip_tags(&term.description).0,
                    },
                );
            }
            operators.insert(char_id.clone(), BaseSkillOperator { in_global, skills });
        }
    }
    if !operators
        .values()
        .any(|o| o.in_global && !o.skills.is_empty())
    {
        return Err("日本版の基地スキルを1件も読めませんでした".into());
    }
    Ok(BaseSkills { operators, terms })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_tags_keeps_text_and_collects_terms_once() {
        let (text, terms) = strip_tags(
            "<$cc.c.room1><@cc.kw>一部の施設</></>で<@cc.vup>+0.1</>、<$cc.c.room1>一部の施設</>と<$cc.c.skill>スキル</>",
        );
        assert_eq!(text, "一部の施設で+0.1、一部の施設とスキル");
        assert_eq!(terms, vec!["cc.c.room1", "cc.c.skill"]);
    }

    #[test]
    fn strip_tags_leaves_a_bare_angle_bracket() {
        assert_eq!(strip_tags("体力<12のとき").0, "体力<12のとき");
        assert_eq!(strip_tags("a < b > c").0, "a < b > c");
    }

    fn building(json: &str) -> RawBuilding {
        serde_json::from_str(json).unwrap()
    }

    fn consts(json: &str) -> RawConst {
        serde_json::from_str(json).unwrap()
    }

    const JP: &str = r#"{
        "chars": {
            "char_002_amiya": {"buffChar": [
                {"buffData": [{"buffId": "a0", "cond": {"phase": "PHASE_0", "level": 1}}]},
                {"buffData": [
                    {"buffId": "b0", "cond": {"phase": "PHASE_0", "level": 1}},
                    {"buffId": "b1", "cond": {"phase": "PHASE_2", "level": 1}}
                ]},
                {"buffData": []},
                {"buffData": {}}
            ]},
            "token_x": {"buffChar": []}
        },
        "buffs": {
            "a0": {"buffName": "指揮", "roomType": "CONTROL", "description": "<$cc.t1>対象</>の効率<@cc.vup>+7%</>"},
            "b0": {"buffName": "旧", "roomType": "DORMITORY", "description": "回復+0.1"},
            "b1": {"buffName": "新", "roomType": "DORMITORY", "description": "回復<@cc.vup>+0.15</>"}
        }
    }"#;

    const CN: &str = r#"{
        "chars": {
            "char_002_amiya": {"buffChar": [{"buffData": [{"buffId": "c0", "cond": {"phase": "PHASE_0", "level": 1}}]}]},
            "char_9_cnonly": {"buffChar": [{"buffData": [{"buffId": "c1", "cond": {"phase": "PHASE_1", "level": 30}}]}]}
        },
        "buffs": {
            "c0": {"buffName": "中", "roomType": "CONTROL", "description": "中"},
            "c1": {"buffName": "制造", "roomType": "MANUFACTURE", "description": "<$cc.t2>某些</>效率+10%"}
        }
    }"#;

    const JP_CONST: &str = r#"{"termDescriptionDict": {
        "cc.t1": {"termName": "対象", "description": "対象施設：\n<@cc.kw>製造所</>"}
    }}"#;
    const CN_CONST: &str = r#"{"termDescriptionDict": {
        "cc.t2": {"termName": "某些", "description": "设施"}
    }}"#;

    #[test]
    fn keeps_the_top_stage_of_each_slot_and_falls_back_to_cn() {
        let data = build(
            &building(JP),
            &building(CN),
            &consts(JP_CONST),
            &consts(CN_CONST),
        )
        .unwrap();
        assert_eq!(data.operators.len(), 2, "token は入らない");
        let amiya = &data.operators["char_002_amiya"];
        assert!(amiya.in_global);
        let ids: Vec<&str> = amiya.skills.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["a0", "b1"],
            "JP があれば CN は使わない・各枠は最後の段"
        );
        assert_eq!(amiya.skills[0].description, "対象の効率+7%");
        assert_eq!(amiya.skills[0].terms, vec!["cc.t1"]);
        assert_eq!((amiya.skills[1].phase, amiya.skills[1].level), (2, 1));

        let cn_only = &data.operators["char_9_cnonly"];
        assert!(!cn_only.in_global);
        assert_eq!((cn_only.skills[0].phase, cn_only.skills[0].level), (1, 30));

        assert_eq!(data.terms["cc.t1"].description, "対象施設：\n製造所");
        assert_eq!(data.terms["cc.t2"].name, "某些");
    }

    #[test]
    fn a_non_empty_object_as_buff_data_is_rejected() {
        let odd = r#"{"chars": {"char_1": {"buffChar": [{"buffData": {"x": 1}}]}}, "buffs": {}}"#;
        assert!(serde_json::from_str::<RawBuilding>(odd).is_err());
    }

    #[test]
    fn missing_buff_or_term_is_a_fetch_error() {
        let no_buff = JP.replace("\"b1\": {", "\"zz\": {");
        assert!(build(
            &building(&no_buff),
            &building(CN),
            &consts(JP_CONST),
            &consts(CN_CONST)
        )
        .is_err());
        assert!(build(
            &building(JP),
            &building(CN),
            &consts(r#"{"termDescriptionDict": {}}"#),
            &consts(CN_CONST)
        )
        .is_err());
    }

    #[test]
    fn no_global_skill_is_a_fetch_error() {
        let empty = r#"{"chars": {}, "buffs": {}}"#;
        assert!(build(
            &building(empty),
            &building(CN),
            &consts(JP_CONST),
            &consts(CN_CONST)
        )
        .is_err());
    }
}
