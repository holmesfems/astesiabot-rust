//! 敵のステータスの検索（名前・数値の範囲・条件）。計算だけで、整形は呼び出し側に置く。
//!
//! ここの数値は敵の基本値（ゲームデータの enemy_database）。ステージごとの補正
//! （ステージ側の上書き・強襲）を入れた値は [`stages`]。

pub mod dto;
pub mod stage_groups;
pub mod stages;
#[cfg(test)]
mod stages_tests;
#[cfg(test)]
mod tests;
pub mod waves;

use crate::engine::external_source::enemy_data::{
    Enemy, EnemyData, EnemyLevel, EnemyServer, GradeBand, GradeRange,
};
use dto::{EnemyHit, EnemyLevelView, EnemyView, Grades, LinkedEnemy, SearchResult};
use std::collections::HashMap;

/// 範囲検索・並べ替えに使える数値。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stat {
    MaxHp,
    Atk,
    Def,
    MagicResistance,
    EpDamageResistance,
    EpResistance,
    MoveSpeed,
    AttackInterval,
    MassLevel,
    RangeRadius,
    LifePointReduce,
}

impl Stat {
    pub const ALL: [Stat; 11] = [
        Self::MaxHp,
        Self::Atk,
        Self::Def,
        Self::MagicResistance,
        Self::EpDamageResistance,
        Self::EpResistance,
        Self::MoveSpeed,
        Self::AttackInterval,
        Self::MassLevel,
        Self::RangeRadius,
        Self::LifePointReduce,
    ];

    /// API の引数名（`{key}_min` / `{key}_max` / `sort={key}`）。
    pub fn key(self) -> &'static str {
        match self {
            Self::MaxHp => "hp",
            Self::Atk => "atk",
            Self::Def => "def",
            Self::MagicResistance => "res",
            Self::EpDamageResistance => "ep_damage_res",
            Self::EpResistance => "ep_res",
            Self::MoveSpeed => "move_speed",
            Self::AttackInterval => "attack_interval",
            Self::MassLevel => "weight",
            Self::RangeRadius => "range",
            Self::LifePointReduce => "life_point_reduce",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::MaxHp => "HP",
            Self::Atk => "攻撃力",
            Self::Def => "防御力",
            Self::MagicResistance => "術耐性",
            Self::EpDamageResistance => "損傷耐性",
            Self::EpResistance => "元素耐性",
            Self::MoveSpeed => "移動速度",
            Self::AttackInterval => "攻撃間隔(秒)",
            Self::MassLevel => "重量",
            Self::RangeRadius => "攻撃範囲の半径(マス)",
            Self::LifePointReduce => "耐久値の減少量",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.key() == key)
    }

    fn value(self, level: &EnemyLevel) -> f64 {
        let s = &level.stats;
        match self {
            Self::MaxHp => s.max_hp as f64,
            Self::Atk => s.atk as f64,
            Self::Def => s.def as f64,
            Self::MagicResistance => s.magic_resistance,
            Self::EpDamageResistance => s.ep_damage_resistance,
            Self::EpResistance => s.ep_resistance,
            Self::MoveSpeed => s.move_speed,
            Self::AttackInterval => attack_interval(level),
            Self::MassLevel => s.mass_level as f64,
            Self::RangeRadius => s.range_radius,
            Self::LifePointReduce => s.life_point_reduce as f64,
        }
    }
}

/// 状態異常の名前（ゲームデータのキー）。`immunities` に入る値。
pub const IMMUNITY_KEYS: [&str; 9] = [
    "stun",
    "silence",
    "sleep",
    "frozen",
    "levitate",
    "disarmedCombat",
    "feared",
    "palsy",
    "attract",
];

/// 範囲検索の条件。どれも AND。数値の範囲は両端を含む。
#[derive(Debug, Clone, Default)]
pub struct EnemyFilter {
    pub ranges: Vec<(Stat, Option<f64>, Option<f64>)>,
    /// NORMAL / ELITE / BOSS
    pub level_type: Option<String>,
    /// MELEE / RANGED / ALL / NONE
    pub apply_way: Option<String>,
    /// WALK / FLY
    pub motion: Option<String>,
    /// この状態異常がすべて効く（無効でない）。
    pub affected_by: Vec<String>,
    /// この状態異常がすべて効かない。
    pub immune_to: Vec<String>,
    /// 名前・図鑑の「ステータス」欄・説明のどれかに含む語。
    pub text: Option<String>,
    pub server: Option<EnemyServer>,
    /// 図鑑に載らない敵（召喚物・装置など）も含める。
    pub include_hidden: bool,
    /// 並べ替え（数値, 降順なら true）。None なら id 順。
    pub sort: Option<(Stat, bool)>,
    pub limit: Option<usize>,
}

impl EnemyFilter {
    /// 敵を絞る条件が1つでもあるか（並べ替え・件数・サーバー・図鑑に載らない敵を含めるかは数えない）。
    pub fn has_condition(&self) -> bool {
        !self.ranges.is_empty()
            || self.level_type.is_some()
            || self.apply_way.is_some()
            || self.motion.is_some()
            || !self.affected_by.is_empty()
            || !self.immune_to.is_empty()
            || self.text.is_some()
    }
}

pub struct EnemySearch {
    data: &'static EnemyData,
    by_id: HashMap<&'static str, &'static Enemy>,
}

impl EnemySearch {
    /// ビルド時に埋め込んだ Seed を使う。
    pub fn embedded() -> &'static Self {
        static CELL: std::sync::OnceLock<EnemySearch> = std::sync::OnceLock::new();
        CELL.get_or_init(|| Self::new(EnemyData::embedded()))
    }

    pub fn new(data: &'static EnemyData) -> Self {
        let by_id = data.enemies.iter().map(|e| (e.id.as_str(), e)).collect();
        Self { data, by_id }
    }

    pub fn len(&self) -> usize {
        self.data.enemies.len()
    }

    pub fn is_empty(&self) -> bool {
        self.data.enemies.is_empty()
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.data.enemies.iter().map(|e| e.name.as_str())
    }

    pub fn grade_bands(&self) -> &[GradeBand] {
        &self.data.grade_bands
    }

    pub fn get(&self, id: &str) -> Option<EnemyView> {
        self.by_id.get(id).map(|e| self.view(e))
    }

    /// 名前・id・図鑑番号で探す。完全一致があればそれだけ、無ければ部分一致（図鑑に載る敵が先、
    /// 次に名前の短い順）。ひらがな/カタカナ・全角/半角・大文字/小文字・空白の違いは無視する。
    pub fn find_by_name(&self, query: &str) -> Vec<EnemyView> {
        self.matching(query)
            .into_iter()
            .map(|e| self.view(e))
            .collect()
    }

    /// [`Self::find_by_name`] と同じ探し方で、サーバーで絞る。件数で切る前の数と、`limit` 件までの中身を返す。
    pub fn find(
        &self,
        query: &str,
        server: Option<EnemyServer>,
        limit: usize,
    ) -> (usize, Vec<EnemyView>) {
        let mut found = self.matching(query);
        found.retain(|e| server.is_none_or(|s| e.server == s));
        let total = found.len();
        let views = found
            .into_iter()
            .take(limit)
            .map(|e| self.view(e))
            .collect();
        (total, views)
    }

    fn matching(&self, query: &str) -> Vec<&'static Enemy> {
        let q = normalize(query);
        if q.is_empty() {
            return Vec::new();
        }
        let keys = |e: &Enemy| {
            [Some(&e.name), Some(&e.id), e.index.as_ref()]
                .into_iter()
                .flatten()
                .map(|s| normalize(s))
                .collect::<Vec<_>>()
        };
        let exact: Vec<&'static Enemy> = self
            .data
            .enemies
            .iter()
            .filter(|e| keys(e).contains(&q))
            .collect();
        let mut found = if exact.is_empty() {
            self.data
                .enemies
                .iter()
                .filter(|e| keys(e).iter().any(|k| k.contains(&q)))
                .collect()
        } else {
            exact
        };
        found.sort_by_key(|e| (!e.in_handbook, e.name.chars().count(), e.id.as_str()));
        found
    }

    pub fn search(&self, filter: &EnemyFilter) -> SearchResult {
        let text = filter.text.as_deref().map(normalize);
        let mut hits: Vec<(&Enemy, &EnemyLevel)> = self
            .data
            .enemies
            .iter()
            .filter(|e| filter.include_hidden || e.in_handbook)
            .filter(|e| filter.server.is_none_or(|s| e.server == s))
            .filter(|e| text_matches(e, text.as_deref()))
            .flat_map(|e| e.levels.iter().map(move |l| (e, l)))
            .filter(|(_, l)| level_matches(l, filter))
            .collect();
        if let Some((stat, desc)) = filter.sort {
            hits.sort_by(|a, b| {
                let order = stat.value(a.1).total_cmp(&stat.value(b.1));
                (if desc { order.reverse() } else { order })
                    .then_with(|| a.0.id.cmp(&b.0.id))
                    .then_with(|| a.1.level.cmp(&b.1.level))
            });
        }
        let total = hits.len();
        if let Some(limit) = filter.limit {
            hits.truncate(limit);
        }
        SearchResult {
            total,
            hits: hits
                .into_iter()
                .map(|(e, l)| EnemyHit {
                    id: e.id.clone(),
                    name: e.name.clone(),
                    server: e.server,
                    index: e.index.clone(),
                    level: self.level_view(l),
                    abilities: e.abilities.clone(),
                })
                .collect(),
        }
    }

    fn view(&self, e: &Enemy) -> EnemyView {
        EnemyView {
            id: e.id.clone(),
            name: e.name.clone(),
            server: e.server,
            index: e.index.clone(),
            in_handbook: e.in_handbook,
            description: e.description.clone(),
            abilities: e.abilities.clone(),
            damage_types: e.damage_types.clone(),
            link_enemies: e
                .link_enemies
                .iter()
                .map(|id| LinkedEnemy {
                    id: id.clone(),
                    name: self.by_id.get(id.as_str()).map(|l| l.name.clone()),
                })
                .collect(),
            levels: e.levels.iter().map(|l| self.level_view(l)).collect(),
        }
    }

    fn level_view(&self, l: &EnemyLevel) -> EnemyLevelView {
        EnemyLevelView {
            level: l.level,
            level_type: l.level_type.clone(),
            apply_way: l.apply_way.clone(),
            motion: l.motion.clone(),
            stats: l.stats.clone(),
            attack_interval: round3(attack_interval(l)),
            grades: grades(&self.data.grade_bands, l),
            immunities: l.immunities.clone(),
            talents: l.talents.clone(),
        }
    }
}

/// 名前・図鑑の「ステータス」欄・説明のどれかに語（正規化済み）を含むか。
fn text_matches(e: &Enemy, text: Option<&str>) -> bool {
    text.is_none_or(|t| {
        std::iter::once(&e.name)
            .chain(&e.abilities)
            .chain(std::iter::once(&e.description))
            .any(|s| normalize(s).contains(t))
    })
}

fn level_matches(l: &EnemyLevel, f: &EnemyFilter) -> bool {
    let eq = |want: &Option<String>, have: &str| {
        want.as_deref().is_none_or(|w| w.eq_ignore_ascii_case(have))
    };
    f.ranges.iter().all(|&(stat, min, max)| {
        let v = stat.value(l);
        min.is_none_or(|m| v >= m) && max.is_none_or(|m| v <= m)
    }) && eq(&f.level_type, &l.level_type)
        && eq(&f.apply_way, &l.apply_way)
        && eq(&f.motion, &l.motion)
        && f.affected_by.iter().all(|k| !l.immunities.contains(k))
        && f.immune_to.iter().all(|k| l.immunities.contains(k))
}

/// 攻撃間隔（秒）。攻撃速度が0の敵（攻撃しない装置など）は base_attack_time をそのまま使う。
fn attack_interval(l: &EnemyLevel) -> f64 {
    let s = &l.stats;
    if s.attack_speed > 0.0 {
        s.base_attack_time * 100.0 / s.attack_speed
    } else {
        s.base_attack_time
    }
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// 図鑑の評価。ゲームの図鑑はレベル0の値で表示するが、ここではどのレベルにも同じ範囲を当てる。
fn grades(bands: &[GradeBand], l: &EnemyLevel) -> Grades {
    let pick = |range: fn(&GradeBand) -> GradeRange, value: f64| {
        bands
            .iter()
            .find(|b| range(b).contains(value))
            .map(|b| b.grade.clone())
    };
    let s = &l.stats;
    Grades {
        max_hp: pick(|b| b.max_hp, s.max_hp as f64),
        atk: pick(|b| b.atk, s.atk as f64),
        def: pick(|b| b.def, s.def as f64),
        magic_resistance: pick(|b| b.magic_resistance, s.magic_resistance),
        move_speed: pick(|b| b.move_speed, s.move_speed),
        attack_speed: pick(|b| b.attack_interval, attack_interval(l)),
        ep_damage_resistance: pick(|b| b.ep_damage_resistance, s.ep_damage_resistance),
        ep_resistance: pick(|b| b.ep_resistance, s.ep_resistance),
    }
}

/// 表記ゆれを吸収する: 前後と途中の空白を除き、全角英数を半角に、ひらがなをカタカナに、小文字にする。
fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '\u{3041}'..='\u{3096}' => char::from_u32(c as u32 + 0x60).unwrap_or(c),
            _ => c,
        })
        .flat_map(char::to_lowercase)
        .collect()
}
