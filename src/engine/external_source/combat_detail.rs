//! `operator_combat` のうち、オペレーターの性能まとめ（`engine/operator_profile`）だけが使う項目。
//! フレームキル計算機の数値（ATK・素質の値）とは分けて `RawOperatorCombat::detail` に入れる。
//! 説明文はプレースホルダを残した原文のまま持ち、表示するときに blackboard で埋める
//! （Seed には値を埋めた文を持たない。潜在・昇進で値が変わるため）。

use super::operator_combat::phase_to_u8;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

/// ステータス一式（`attributesKeyFrames[].data` / `favorKeyFrames[].data` のうち表示に使うもの）。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct RawStats {
    pub max_hp: f64,
    pub atk: f64,
    pub def: f64,
    pub magic_resistance: f64,
    pub cost: f64,
    pub block_cnt: f64,
    pub attack_speed: f64,
    pub base_attack_time: f64,
    pub respawn_time: f64,
    pub hp_recovery_per_sec: f64,
    pub sp_recovery_per_sec: f64,
    pub move_speed: f64,
    pub taunt_level: f64,
    pub max_deploy_count: f64,
}

impl RawStats {
    /// `attributesKeyFrames[].data` などのキー名（camelCase）と対応するフィールドの組。
    pub const KEYS: [&'static str; 14] = [
        "maxHp",
        "atk",
        "def",
        "magicResistance",
        "cost",
        "blockCnt",
        "attackSpeed",
        "baseAttackTime",
        "respawnTime",
        "hpRecoveryPerSec",
        "spRecoveryPerSec",
        "moveSpeed",
        "tauntLevel",
        "maxDeployCount",
    ];

    pub fn get(&self, key: &str) -> Option<f64> {
        Some(match key {
            "maxHp" => self.max_hp,
            "atk" => self.atk,
            "def" => self.def,
            "magicResistance" => self.magic_resistance,
            "cost" => self.cost,
            "blockCnt" => self.block_cnt,
            "attackSpeed" => self.attack_speed,
            "baseAttackTime" => self.base_attack_time,
            "respawnTime" => self.respawn_time,
            "hpRecoveryPerSec" => self.hp_recovery_per_sec,
            "spRecoveryPerSec" => self.sp_recovery_per_sec,
            "moveSpeed" => self.move_speed,
            "tauntLevel" => self.taunt_level,
            "maxDeployCount" => self.max_deploy_count,
            _ => return None,
        })
    }

    pub fn get_mut(&mut self, key: &str) -> Option<&mut f64> {
        Some(match key {
            "maxHp" => &mut self.max_hp,
            "atk" => &mut self.atk,
            "def" => &mut self.def,
            "magicResistance" => &mut self.magic_resistance,
            "cost" => &mut self.cost,
            "blockCnt" => &mut self.block_cnt,
            "attackSpeed" => &mut self.attack_speed,
            "baseAttackTime" => &mut self.base_attack_time,
            "respawnTime" => &mut self.respawn_time,
            "hpRecoveryPerSec" => &mut self.hp_recovery_per_sec,
            "spRecoveryPerSec" => &mut self.sp_recovery_per_sec,
            "moveSpeed" => &mut self.move_speed,
            "tauntLevel" => &mut self.taunt_level,
            "maxDeployCount" => &mut self.max_deploy_count,
            _ => return None,
        })
    }

    fn parse(data: Option<&Value>) -> Self {
        let mut stats = Self::default();
        let Some(data) = data else {
            return stats;
        };
        for key in Self::KEYS {
            if let (Some(slot), Some(v)) =
                (stats.get_mut(key), data.get(key).and_then(Value::as_f64))
            {
                *slot = v;
            }
        }
        stats
    }
}

/// 昇進段階1つ分（`phases[i]`。キーフレームは Lv1 と最大レベルの2点で、間は線形補間）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawPhaseDetail {
    pub max_level: u32,
    pub range_id: String,
    pub min: RawStats,
    pub max: RawStats,
}

/// 潜在1段分（`potentialRanks[i]`。i=0 が潜在2）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawPotential {
    pub description: String,
    pub modifiers: Vec<RawAttributeModifier>,
}

/// 潜在のステータス補正1件。`attribute` は `attributeType` の生値（"ATK" / "COST" など）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawAttributeModifier {
    pub attribute: String,
    pub formula: String,
    pub value: f64,
}

/// 特性の上書き・追加の候補1件（`trait.candidates[]`）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawTraitCandidate {
    pub phase: u8,
    pub level: u32,
    pub potential_rank: u8,
    pub override_description: String,
    pub additional_description: String,
    pub blackboard: IndexMap<String, f64>,
    pub range_id: String,
}

/// スキル枠1つ分（`skills[i]`）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawSkillSlot {
    pub skill_id: String,
    pub unlock_phase: u8,
    pub unlock_level: u32,
    pub override_token_key: String,
}

/// オペレーター1名分の、性能まとめ用の項目。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawCombatDetail {
    /// 英語表記（`appellation`）。名前の照合に使う。
    pub appellation: String,
    /// ★の数（1〜6）。
    pub rarity: u8,
    pub sub_profession_id: String,
    /// 職分の表示名（uniequip_table の `subProfDict`）。
    pub branch_name: String,
    /// 職分の既定のダメージ属性（gamedata_const の `subProfessionDamageTypePairs`）。
    pub damage_type: String,
    pub tags: Vec<String>,
    /// 特性の原文（`description`）。
    pub trait_description: String,
    pub trait_candidates: Vec<RawTraitCandidate>,
    pub phases: Vec<RawPhaseDetail>,
    /// 信頼度100%（`favorKeyFrames` の最後）の加算値。
    pub trust_max: RawStats,
    pub potentials: Vec<RawPotential>,
    pub skills: Vec<RawSkillSlot>,
    /// 召喚物の id（`OperatorCombat::tokens` のキー）。
    pub token_ids: Vec<String>,
    /// 異格なら元のオペレーターの id（char_meta_table の `spCharGroups`）。
    pub alter_of: String,
    /// 日本版の character_table に無い（大陸版のデータで作った）。
    pub cn_only: bool,
}

/// モジュール1段分の、性能まとめ用の項目（`battle_equip_table` の `phases[i]`）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawModuleStage {
    /// ステータスの実数加算（`attributeBlackboard`）。
    pub attributes: IndexMap<String, f64>,
    /// 装備者とは別に召喚物へ加算する値。キーは token ID。
    #[serde(skip_serializing_if = "IndexMap::is_empty")]
    pub token_attributes: IndexMap<String, IndexMap<String, f64>>,
    pub traits: Vec<RawModuleTrait>,
}

/// モジュールによる特性の追加・上書き1件（`overrideTraitDataBundle.candidates[]`）。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawModuleTrait {
    pub potential_rank: u8,
    pub additional_description: String,
    pub override_description: String,
    pub blackboard: IndexMap<String, f64>,
}

/// 召喚物1体分。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct RawToken {
    pub id: String,
    pub name: String,
    pub description: String,
    pub profession: String,
    pub sub_profession_id: String,
    pub phases: Vec<RawPhaseDetail>,
    pub talents: Vec<super::operator_combat::RawTalent>,
    pub skill_ids: Vec<String>,
}

fn str_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

pub(super) fn parse_rarity(source: &Value) -> u8 {
    match source.get("rarity") {
        Some(Value::String(s)) => s
            .strip_prefix("TIER_")
            .and_then(|n| n.parse().ok())
            .unwrap_or(0),
        // 古い形式は 0 始まりの数値。
        Some(Value::Number(n)) => n.as_u64().map_or(0, |n| n as u8 + 1),
        _ => 0,
    }
}

pub(super) fn parse_phase_details(source: &Value) -> Vec<RawPhaseDetail> {
    let Some(Value::Array(phases)) = source.get("phases") else {
        return Vec::new();
    };
    phases
        .iter()
        .map(|phase| {
            let kfs = phase
                .get("attributesKeyFrames")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default();
            RawPhaseDetail {
                max_level: phase.get("maxLevel").and_then(Value::as_u64).unwrap_or(1) as u32,
                range_id: str_of(phase, "rangeId").to_string(),
                min: RawStats::parse(kfs.first().and_then(|kf| kf.get("data"))),
                max: RawStats::parse(kfs.last().and_then(|kf| kf.get("data"))),
            }
        })
        .collect()
}

fn parse_trust_max(source: &Value) -> RawStats {
    RawStats::parse(
        source
            .get("favorKeyFrames")
            .and_then(Value::as_array)
            .and_then(|kfs| kfs.last())
            .and_then(|kf| kf.get("data")),
    )
}

fn parse_potentials(source: &Value) -> Vec<RawPotential> {
    let Some(Value::Array(ranks)) = source.get("potentialRanks") else {
        return Vec::new();
    };
    ranks
        .iter()
        .map(|rank| {
            let modifiers = rank
                .get("buff")
                .and_then(|b| b.get("attributes"))
                .and_then(|a| a.get("attributeModifiers"))
                .and_then(Value::as_array)
                .map(|mods| {
                    mods.iter()
                        .filter_map(|m| {
                            Some(RawAttributeModifier {
                                attribute: m.get("attributeType")?.as_str()?.to_string(),
                                formula: str_of(m, "formulaItem").to_string(),
                                value: m.get("value")?.as_f64()?,
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            RawPotential {
                description: str_of(rank, "description").to_string(),
                modifiers,
            }
        })
        .collect()
}

fn unlock_of(v: &Value, key: &str) -> (u8, u32) {
    let cond = v.get(key);
    let phase = cond
        .and_then(|c| c.get("phase"))
        .and_then(Value::as_str)
        .map_or(0, phase_to_u8);
    let level = cond
        .and_then(|c| c.get("level"))
        .and_then(Value::as_u64)
        .unwrap_or(1) as u32;
    (phase, level)
}

fn parse_trait_candidates(source: &Value) -> Vec<RawTraitCandidate> {
    let Some(candidates) = source
        .get("trait")
        .and_then(|t| t.get("candidates"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    candidates
        .iter()
        .map(|c| {
            let (phase, level) = unlock_of(c, "unlockCondition");
            RawTraitCandidate {
                phase,
                level,
                potential_rank: c
                    .get("requiredPotentialRank")
                    .and_then(Value::as_u64)
                    .unwrap_or(0) as u8,
                // ゲームデータのキー名の綴りは "overrideDescripton"（i が抜けている）。
                override_description: str_of(c, "overrideDescripton").to_string(),
                additional_description: str_of(c, "additionalDescription").to_string(),
                blackboard: super::operator_combat::parse_blackboard(c.get("blackboard")),
                range_id: str_of(c, "rangeId").to_string(),
            }
        })
        .collect()
}

fn parse_skill_slots(source: &Value) -> Vec<RawSkillSlot> {
    let Some(Value::Array(skills)) = source.get("skills") else {
        return Vec::new();
    };
    skills
        .iter()
        .filter(|s| !str_of(s, "skillId").is_empty())
        .map(|s| {
            let (unlock_phase, unlock_level) = unlock_of(s, "unlockCond");
            RawSkillSlot {
                skill_id: str_of(s, "skillId").to_string(),
                unlock_phase,
                unlock_level,
                override_token_key: str_of(s, "overrideTokenKey").to_string(),
            }
        })
        .collect()
}

/// 召喚物の id（`displayTokenDict`・素質の `tokenKey`・スキルの `overrideTokenKey`）。重複は除く。
fn parse_token_ids(source: &Value) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    let mut push = |id: &str| {
        if !id.is_empty() && !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    };
    if let Some(Value::Object(dict)) = source.get("displayTokenDict") {
        for id in dict.keys() {
            push(id);
        }
    }
    for talent in source
        .get("talents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for c in talent
            .get("candidates")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            push(str_of(c, "tokenKey"));
        }
    }
    for s in source
        .get("skills")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        push(str_of(s, "overrideTokenKey"));
    }
    ids
}

/// 名前以外の表（職分名・ダメージ属性・異格）をまとめたもの。
pub(super) struct DetailTables {
    branch_names: HashMap<String, String>,
    damage_types: HashMap<String, String>,
    alter_of: HashMap<String, String>,
}

impl DetailTables {
    /// uniequip_table の `subProfDict`・gamedata_const の `subProfessionDamageTypePairs` は
    /// JP にあればそちら、char_meta_table は CN（JP 未実装の異格も拾うため）。
    pub(super) fn new(
        cn_uniequip: &Value,
        jp_uniequip: &Value,
        cn_const: &Value,
        jp_const: &Value,
        cn_meta: &Value,
    ) -> Self {
        let mut branch_names = HashMap::new();
        for table in [cn_uniequip, jp_uniequip] {
            if let Some(Value::Object(dict)) = table.get("subProfDict") {
                for (id, v) in dict {
                    let name = str_of(v, "subProfessionName");
                    if !name.is_empty() {
                        branch_names.insert(id.clone(), name.to_string());
                    }
                }
            }
        }
        let mut damage_types = HashMap::new();
        for table in [cn_const, jp_const] {
            if let Some(Value::Object(pairs)) = table.get("subProfessionDamageTypePairs") {
                for (id, v) in pairs {
                    if let Some(t) = v.as_str() {
                        damage_types.insert(id.clone(), t.to_string());
                    }
                }
            }
        }
        let mut alter_of = HashMap::new();
        if let Some(Value::Object(groups)) = cn_meta.get("spCharGroups") {
            for (base, ids) in groups {
                for id in ids
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    if id != base {
                        alter_of.insert(id.to_string(), base.clone());
                    }
                }
            }
        }
        Self {
            branch_names,
            damage_types,
            alter_of,
        }
    }

    pub(super) fn build(&self, id: &str, source: &Value, cn_only: bool) -> RawCombatDetail {
        let sub_profession_id = str_of(source, "subProfessionId").to_string();
        RawCombatDetail {
            appellation: str_of(source, "appellation").trim().to_string(),
            rarity: parse_rarity(source),
            branch_name: self
                .branch_names
                .get(&sub_profession_id)
                .cloned()
                .unwrap_or_default(),
            damage_type: self
                .damage_types
                .get(&sub_profession_id)
                .cloned()
                .unwrap_or_else(|| "PHYSICAL".to_string()),
            sub_profession_id,
            tags: source
                .get("tagList")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect(),
            trait_description: str_of(source, "description").to_string(),
            trait_candidates: parse_trait_candidates(source),
            phases: parse_phase_details(source),
            trust_max: parse_trust_max(source),
            potentials: parse_potentials(source),
            skills: parse_skill_slots(source),
            token_ids: parse_token_ids(source),
            alter_of: self.alter_of.get(id).cloned().unwrap_or_default(),
            cn_only,
        }
    }
}

/// 召喚物を character_table（JP にあればそちら）から作る。
pub(super) fn build_token(
    id: &str,
    cn_table: &Value,
    jp_table: &Value,
    talents: Vec<super::operator_combat::RawTalent>,
) -> Option<RawToken> {
    let cn = cn_table.get(id);
    let jp = jp_table.get(id);
    let source = jp.or(cn)?;
    let name = jp
        .map(|v| str_of(v, "name"))
        .filter(|s| !s.is_empty())
        .or_else(|| cn.map(|v| str_of(v, "name")))
        .unwrap_or_default();
    Some(RawToken {
        id: id.to_string(),
        name: name.to_string(),
        description: str_of(source, "description").to_string(),
        profession: str_of(source, "profession").to_string(),
        sub_profession_id: str_of(source, "subProfessionId").to_string(),
        phases: parse_phase_details(source),
        talents,
        skill_ids: parse_skill_slots(source)
            .into_iter()
            .map(|s| s.skill_id)
            .collect(),
    })
}

/// range_table（JP にあればそちら）を id → マス目（row, col）にする。
pub(super) fn build_ranges(cn_range: &Value, jp_range: &Value) -> HashMap<String, Vec<[i32; 2]>> {
    let mut ranges = HashMap::new();
    for table in [cn_range, jp_range] {
        let Value::Object(map) = table else {
            continue;
        };
        for (id, v) in map {
            let grids = v
                .get("grids")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|g| {
                    Some([
                        g.get("row")?.as_i64()? as i32,
                        g.get("col")?.as_i64()? as i32,
                    ])
                })
                .collect();
            ranges.insert(id.clone(), grids);
        }
    }
    ranges
}

/// battle_equip_table の1モジュール分から、段ごとのステータス加算と特性の追加・上書きを読む。
pub(super) fn parse_module_stages(battle_value: Option<&Value>) -> Vec<RawModuleStage> {
    let Some(phases) = battle_value
        .and_then(|v| v.get("phases"))
        .and_then(Value::as_array)
    else {
        return Vec::new();
    };
    phases
        .iter()
        .map(|phase| {
            let traits = phase
                .get("parts")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .flat_map(|part| {
                    part.get("overrideTraitDataBundle")
                        .and_then(|b| b.get("candidates"))
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
                .map(|c| RawModuleTrait {
                    potential_rank: c
                        .get("requiredPotentialRank")
                        .and_then(Value::as_u64)
                        .unwrap_or(0) as u8,
                    additional_description: str_of(c, "additionalDescription").to_string(),
                    override_description: str_of(c, "overrideDescripton").to_string(),
                    blackboard: super::operator_combat::parse_blackboard(c.get("blackboard")),
                })
                .collect();
            RawModuleStage {
                attributes: super::operator_combat::parse_blackboard(
                    phase.get("attributeBlackboard"),
                ),
                token_attributes: phase
                    .get("tokenAttributeBlackboard")
                    .and_then(Value::as_object)
                    .into_iter()
                    .flatten()
                    .map(|(id, bb)| {
                        (
                            id.clone(),
                            super::operator_combat::parse_blackboard(Some(bb)),
                        )
                    })
                    .filter(|(_, attrs)| !attrs.is_empty())
                    .collect(),
                traits,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn module_stats_are_separate_for_each_token() {
        let src = json!({"phases":[{"attributeBlackboard":[{"key":"atk","value":50}],
            "tokenAttributeBlackboard":{"token_a":[{"key":"atk","value":45}],
                "token_b":[{"key":"cost","value":-5}]}
        },{"tokenAttributeBlackboard":null}]});
        let stages = parse_module_stages(Some(&src));
        assert_eq!(stages[0].attributes["atk"], 50.);
        assert_eq!(stages[0].token_attributes["token_a"]["atk"], 45.);
        assert_eq!(stages[0].token_attributes["token_b"]["cost"], -5.);
        assert!(stages[1].token_attributes.is_empty());
    }

    #[test]
    fn phases_keep_both_key_frames_and_range() {
        let source = json!({ "phases": [{
            "maxLevel": 90, "rangeId": "3-1",
            "attributesKeyFrames": [
                { "level": 1, "data": { "maxHp": 1000, "atk": 400, "baseAttackTime": 1.0 } },
                { "level": 90, "data": { "maxHp": 1673, "atk": 540, "baseAttackTime": 1.0 } },
            ],
        }]});
        let phases = parse_phase_details(&source);
        assert_eq!(phases.len(), 1);
        assert_eq!(phases[0].max_level, 90);
        assert_eq!(phases[0].range_id, "3-1");
        assert_eq!(phases[0].min.atk, 400.0);
        assert_eq!(phases[0].max.max_hp, 1673.0);
        assert_eq!(phases[0].max.base_attack_time, 1.0);
    }

    #[test]
    fn rarity_accepts_tier_string_and_old_zero_based_number() {
        assert_eq!(parse_rarity(&json!({ "rarity": "TIER_6" })), 6);
        assert_eq!(parse_rarity(&json!({ "rarity": 5 })), 6);
        assert_eq!(parse_rarity(&json!({})), 0);
    }

    #[test]
    fn token_ids_come_from_dict_talents_and_skills_without_duplicates() {
        let source = json!({
            "displayTokenDict": { "token_a": true },
            "talents": [{ "candidates": [{ "tokenKey": "token_a" }, { "tokenKey": "token_b" }] }],
            "skills": [{ "skillId": "s1", "overrideTokenKey": "token_c" }, { "skillId": "s2" }],
        });
        assert_eq!(parse_token_ids(&source), ["token_a", "token_b", "token_c"]);
    }

    #[test]
    fn tables_resolve_branch_damage_type_and_alter_base() {
        let uniequip = json!({ "subProfDict": { "fastshot": { "subProfessionName": "速射手" } } });
        let consts = json!({ "subProfessionDamageTypePairs": { "fastshot": "PHYSICAL", "corecaster": "MAGICAL" } });
        let meta =
            json!({ "spCharGroups": { "char_113_cqbw": ["char_113_cqbw", "char_1029_yato2"] } });
        let empty = json!({});
        let tables = DetailTables::new(&uniequip, &empty, &consts, &empty, &meta);
        let detail = tables.build(
            "char_1029_yato2",
            &json!({ "subProfessionId": "fastshot", "appellation": " Kirin X Yato ", "rarity": "TIER_6" }),
            false,
        );
        assert_eq!(detail.branch_name, "速射手");
        assert_eq!(detail.damage_type, "PHYSICAL");
        assert_eq!(detail.alter_of, "char_113_cqbw");
        assert_eq!(detail.appellation, "Kirin X Yato");
        let base = tables.build(
            "char_113_cqbw",
            &json!({ "subProfessionId": "unknown" }),
            true,
        );
        assert_eq!(base.alter_of, "");
        assert_eq!(base.damage_type, "PHYSICAL");
        assert!(base.cn_only && !detail.cn_only);
    }

    #[test]
    fn module_stages_read_attributes_and_trait_texts() {
        let battle = json!({ "phases": [{
            "attributeBlackboard": [{ "key": "atk", "value": 41.0 }],
            "parts": [{ "overrideTraitDataBundle": { "candidates": [{
                "additionalDescription": "飛行ユニットを攻撃時、攻撃力が{atk_scale:0%}まで上昇",
                "requiredPotentialRank": 0,
                "blackboard": [{ "key": "atk_scale", "value": 1.1 }],
                "overrideDescripton": null,
            }]}}],
        }]});
        let stages = parse_module_stages(Some(&battle));
        assert_eq!(stages[0].attributes["atk"], 41.0);
        assert_eq!(stages[0].traits[0].blackboard["atk_scale"], 1.1);
        assert!(stages[0].traits[0].override_description.is_empty());
    }
}
