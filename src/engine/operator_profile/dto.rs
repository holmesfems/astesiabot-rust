//! 性能まとめの応答（JSON にそのまま出す）。

use crate::engine::external_source::operator_combat::RawStats;
use indexmap::IndexMap;
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct OperatorProfile {
    pub operator: OperatorInfo,
    pub conditions: Conditions,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats: Option<StatsView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<RangeView>,
    #[serde(rename = "trait", skip_serializing_if = "Option::is_none")]
    pub trait_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub talents: Option<Vec<TalentView>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skills: Option<Vec<SkillView>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modules: Option<Vec<ModuleView>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tokens: Option<Vec<TokenView>>,
    pub notes: Vec<String>,
}

/// 名前と id は常に出す。それ以外は `include` に basic があるときだけ。
#[derive(Serialize, Debug)]
pub struct OperatorInfo {
    pub id: String,
    pub name: String,
    #[serde(flatten, skip_serializing_if = "Option::is_none")]
    pub basic: Option<BasicInfo>,
}

#[derive(Serialize, Debug)]
pub struct BasicInfo {
    pub cn_name: String,
    pub appellation: String,
    pub rarity: u8,
    pub profession: String,
    pub branch: String,
    pub position: String,
    /// 職分の既定のダメージ属性（特性・スキルで変わることがある）。
    pub damage_type: String,
    pub tags: Vec<String>,
    /// 日本版に未実装（大陸版のデータ。名前は仮訳のことがある）。
    pub mainland_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alter_of: Option<NameRef>,
}

#[derive(Serialize, Debug, Clone)]
pub struct NameRef {
    pub id: String,
    pub name: String,
}

/// 計算に使った前提。
#[derive(Serialize, Debug)]
pub struct Conditions {
    pub phase: u8,
    pub level: u32,
    pub max_level: u32,
    pub trust: u32,
    pub potential: u8,
}

#[derive(Serialize, Debug)]
pub struct StatsView {
    /// 昇進・レベルだけの値。
    pub base: RawStats,
    pub trust_bonus: RawStats,
    pub potential_bonus: RawStats,
    pub total: RawStats,
    /// 実際の攻撃間隔（秒）= 基礎攻撃間隔 ÷ (攻撃速度 / 100)。
    pub attack_interval: f64,
    /// 潜在の内容（指定した潜在までに解放されるもの）。
    pub potentials: Vec<String>,
}

#[derive(Serialize, Debug, Clone)]
pub struct RangeView {
    pub id: String,
    pub cells: usize,
    /// ■=範囲、◎=自分のマス（範囲に含む）、＠=自分のマス（含まない）、・=範囲外。上が前。
    pub grid: String,
}

#[derive(Serialize, Debug)]
pub struct TalentView {
    /// 1始まり（第一素質=1）。
    pub index: usize,
    pub name: String,
    pub description: String,
    pub blackboard: IndexMap<String, f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<RangeView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<NameRef>,
}

#[derive(Serialize, Debug)]
pub struct SkillView {
    /// 1始まり（S1=1）。
    pub slot: usize,
    pub id: String,
    pub name: String,
    pub skill_type: String,
    pub sp_type: String,
    /// 弾数制のスキル。
    pub ammo: bool,
    pub unlock_phase: u8,
    /// 前提の昇進で使えるか。
    pub unlocked: bool,
    pub levels: Vec<SkillLevelView>,
    /// 並べたレベルの隣どうしで変わった数値。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<LevelChange>,
}

#[derive(Serialize, Debug)]
pub struct SkillLevelView {
    /// 1〜10（8〜10が特化1〜3）。
    pub level: usize,
    pub label: String,
    pub sp_cost: i64,
    pub init_sp: i64,
    /// 秒。持続の無いスキルは0以下。
    pub duration: f64,
    pub description: String,
    pub blackboard: IndexMap<String, f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<RangeView>,
}

#[derive(Serialize, Debug)]
pub struct LevelChange {
    pub from: String,
    pub to: String,
    pub diffs: Vec<ValueDiff>,
}

#[derive(Serialize, Debug)]
pub struct ValueDiff {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to: Option<f64>,
}

#[derive(Serialize, Debug)]
pub struct ModuleView {
    pub id: String,
    pub name: String,
    /// "X" / "Y" / "D" / "A" など。
    #[serde(rename = "type")]
    pub module_type: String,
    pub unlock_phase: u8,
    pub unlock_level: u32,
    pub levels: Vec<ModuleLevelView>,
}

#[derive(Serialize, Debug)]
pub struct ModuleLevelView {
    pub level: usize,
    /// ステータスの実数加算（キーは battle_equip_table のまま。atk・max_hp・attack_speed など）。
    pub attributes: IndexMap<String, f64>,
    /// 前提の値にこの段の加算を足したもの（stats がある時だけ）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stats_with_module: Option<RawStats>,
    /// 特性の追加・上書き。
    #[serde(rename = "trait", skip_serializing_if = "Vec::is_empty")]
    pub trait_changes: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub talents: Vec<ModuleTalentView>,
}

#[derive(Serialize, Debug)]
pub struct ModuleTalentView {
    /// 変わる素質（1始まり）。
    pub index: usize,
    pub name: String,
    pub description: String,
    pub blackboard: IndexMap<String, f64>,
}

#[derive(Serialize, Debug)]
pub struct TokenView {
    pub id: String,
    pub name: String,
    pub description: String,
    pub profession: String,
    /// 最終昇進・最大レベルの値。
    pub stats: RawStats,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range: Option<RangeView>,
    pub talents: Vec<TalentView>,
    pub skills: Vec<NameRef>,
}
