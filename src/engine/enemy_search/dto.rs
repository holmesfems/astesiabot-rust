//! 検索結果の DTO。API はこれをそのまま JSON にする。

use crate::engine::external_source::enemy_data::{Blackboard, EnemyServer, EnemyStats};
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
