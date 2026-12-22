//! 検索結果の DTO。API はこれをそのまま JSON にする。

use crate::engine::external_source::enemy_data::{Blackboard, EnemyServer, EnemyStats};
use crate::engine::external_source::stage_enemies::StageDifficulty;
use serde::Serialize;

/// 図鑑の評価（SS〜E）。数値が評価の範囲のどこにも入らなければ None。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Grades {
    pub max_hp: Option<String>,
    pub atk: Option<String>,
    pub def: Option<String>,
    pub magic_resistance: Option<String>,
    pub move_speed: Option<String>,
    pub attack_speed: Option<String>,
    pub ep_damage_resistance: Option<String>,
    pub ep_resistance: Option<String>,
}

/// 1レベル分の詳細。
#[derive(Debug, Clone, Serialize)]
pub struct EnemyLevelView {
    pub level: u32,
    pub level_type: String,
    pub apply_way: String,
    pub motion: String,
    pub stats: EnemyStats,
    /// 攻撃間隔（秒）＝ base_attack_time × 100 ÷ attack_speed。
    pub attack_interval: f64,
    pub grades: Grades,
    pub immunities: Vec<String>,
    pub talents: Vec<Blackboard>,
}

/// 敵1体の詳細（全レベル）。
#[derive(Debug, Clone, Serialize)]
pub struct EnemyView {
    pub id: String,
    pub name: String,
    pub server: EnemyServer,
    pub index: Option<String>,
    pub in_handbook: bool,
    pub description: String,
    pub abilities: Vec<String>,
    pub damage_types: Vec<String>,
    pub link_enemies: Vec<LinkedEnemy>,
    pub levels: Vec<EnemyLevelView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LinkedEnemy {
    pub id: String,
    pub name: Option<String>,
}

/// 範囲検索の1件（敵×レベル）。詳細は id で引き直す。
#[derive(Debug, Clone, Serialize)]
pub struct EnemyHit {
    pub id: String,
    pub name: String,
    pub server: EnemyServer,
    pub index: Option<String>,
    #[serde(flatten)]
    pub level: EnemyLevelView,
    pub abilities: Vec<String>,
}

/// 範囲検索の結果。`total` は件数の上限で切る前の数。
#[derive(Debug, Clone, Serialize)]
pub struct SearchResult {
    pub total: usize,
    pub hits: Vec<EnemyHit>,
}

/// ステージ（難度込み）の見出し。
#[derive(Debug, Clone, Serialize)]
pub struct StageRef {
    pub id: String,
    pub code: String,
    pub name: String,
    pub difficulty: StageDifficulty,
    pub server: EnemyServer,
    pub zone_id: String,
    pub stage_type: String,
    pub ap_cost: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModifierOp {
    Add,
    Mul,
}

/// 値に入れた補正1つ。計算した順に並ぶ。
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Modifier {
    /// `stats` の項目名。
    pub stat: &'static str,
    pub op: ModifierOp,
    pub value: f64,
}

/// 値に入れていない補正（素質・スキルの倍率など）。ゲームデータの生の値。
#[derive(Debug, Clone, Serialize)]
pub struct Effect {
    pub key: String,
    pub values: Vec<Blackboard>,
}

/// ステージでの敵1種類。`stats` は補正を入れた後の値。
#[derive(Debug, Clone, Serialize)]
pub struct StageEnemyView {
    pub id: String,
    /// ステージ専用の敵が元にしている敵の id。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_id: Option<String>,
    pub name: String,
    pub index: Option<String>,
    /// 必ず出る数。
    pub count: u32,
    /// 抽選・条件・召喚で、`count` より多く出ることがある。
    pub count_varies: bool,
    pub level: u32,
    pub level_type: String,
    pub apply_way: String,
    pub motion: String,
    pub stats: EnemyStats,
    pub attack_interval: f64,
    pub immunities: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grades: Option<Grades>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub talents: Option<Vec<Blackboard>>,
    pub modifiers: Vec<Modifier>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub other_effects: Vec<Effect>,
}

#[derive(Debug, Clone, Serialize)]
pub struct StageView {
    #[serde(flatten)]
    pub stage: StageRef,
    /// 敵の配置のデータがどちらのサーバーのものか（日本版に無ければ大陸版で補う）。
    pub level_data: EnemyServer,
    pub enemies: Vec<StageEnemyView>,
}

/// 逆引きの1件（ステージ×敵）。
#[derive(Debug, Clone, Serialize)]
pub struct StageHit {
    pub stage: StageRef,
    pub enemy: StageEnemyView,
}

/// 逆引きの結果。`total` は件数の上限で切る前の数。
#[derive(Debug, Clone, Serialize)]
pub struct StageSearchResult {
    pub total: usize,
    pub hits: Vec<StageHit>,
}
