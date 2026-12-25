//! ステージに出る敵の、補正を入れた後の値。ステージ → 敵と、敵や値の範囲 → ステージの両方を引く。
//!
//! 値は「敵のレベルの値 → ステージの上書き → 加算の rune → 乗算の rune」の順に重ねる。
//! 乗算が複数あれば全部掛け合わせる（5-10 強襲のメフィストの HP は 1.5 倍と 3 倍で 4.5 倍。
//! ゲーム内の実測と合う）。加算と乗算の順番だけは実測しておらず、推定。

use super::dto::{
    Effect, Modifier, ModifierOp, StageEnemyView, StageHit, StageRef, StageSearchResult, StageView,
};
use super::waves::{last_of_waves, WaveLast};
use super::{attack_interval, grades, level_matches, normalize, round3, EnemyFilter, EnemySearch};
use crate::engine::external_source::enemy_data::{Enemy, EnemyLevel, EnemyServer};
use crate::engine::external_source::stage_enemies::{
    EnemyRune, Stage, StageDifficulty, StageEnemies, StageEnemy, StageLevel,
};
use std::cmp::Reverse;
use std::collections::HashSet;

/// ステージの絞り込み。どれも AND。
#[derive(Debug, Clone, Default)]
pub struct StageFilter {
    pub difficulty: Option<StageDifficulty>,
    pub server: Option<EnemyServer>,
    /// MAIN / SUB / ACTIVITY など
    pub stage_type: Option<String>,
}

impl StageFilter {
    fn matches(&self, stage: &Stage) -> bool {
        self.difficulty.is_none_or(|d| stage.difficulty == d)
            && self.server.is_none_or(|s| stage.server == s)
            && self
                .stage_type
                .as_ref()
                .is_none_or(|t| t.eq_ignore_ascii_case(&stage.stage_type))
    }
}

pub struct StageSearch {
    data: &'static StageEnemies,
    enemies: &'static EnemySearch,
}

/// 1つのステージ（難度込み）での敵1種類。
struct Resolved {
    id: &'static str,
    name: &'static str,
    enemy: &'static Enemy,
    level: EnemyLevel,
    placement: Placement,
    modifiers: Vec<Modifier>,
    other_effects: Vec<Effect>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
struct Placement {
    /// 必ず出る数。
    count: u32,
    /// 抽選や条件で、これより多く出ることがある。
    count_varies: bool,
}

impl StageSearch {
    /// ビルド時に埋め込んだ Seed を使う。
    pub fn embedded() -> &'static Self {
        static CELL: std::sync::OnceLock<StageSearch> = std::sync::OnceLock::new();
        CELL.get_or_init(|| Self::new(StageEnemies::embedded(), EnemySearch::embedded()))
    }

    pub fn new(data: &'static StageEnemies, enemies: &'static EnemySearch) -> Self {
        Self { data, enemies }
    }

    pub fn len(&self) -> usize {
        self.data.stages.len()
    }

    pub fn is_empty(&self) -> bool {
        self.data.stages.is_empty()
    }

    /// 入力間違いの候補に使う、ステージの番号・名前・id。
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.data
            .stages
            .iter()
            .flat_map(|s| [s.code.as_str(), s.name.as_str(), s.id.as_str()])
    }

    /// ステージの種類（MAIN / ACTIVITY など。重複なし）。
    pub fn stage_types(&self) -> Vec<&str> {
        let mut types: Vec<&str> = self
            .data
            .stages
            .iter()
            .map(|s| s.stage_type.as_str())
            .collect();
        types.sort_unstable();
        types.dedup();
        types
    }

    /// 番号（5-10）・名前・id のどれかが一致するステージ（表記ゆれは無視）。難度違いは別の1件になる。
    /// 件数で切る前の数と、`limit` 件までの中身を返す。`detail` なら素質と図鑑の評価も付ける。
    pub fn find(
        &self,
        query: &str,
        filter: &StageFilter,
        detail: bool,
        limit: usize,
    ) -> (usize, Vec<StageView>) {
        let q = normalize(query);
        if q.is_empty() {
            return (0, Vec::new());
        }
        let mut found: Vec<&Stage> = self
            .data
            .stages
            .iter()
            .filter(|s| [&s.code, &s.name, &s.id].iter().any(|k| normalize(k) == q))
            .filter(|s| filter.matches(s))
            .collect();
        found.sort_by_key(|s| (s.server == EnemyServer::Mainland, s.id.as_str()));
        let total = found.len();
        let views = found
            .into_iter()
            .take(limit)
            .map(|stage| self.stage_view(stage, detail))
            .collect();
        (total, views)
    }

    pub fn stages(&self) -> impl Iterator<Item = &'static Stage> {
        self.data.stages.iter()
    }

    /// id がちょうど一致するステージ。
    pub fn view_by_id(&self, id: &str) -> Option<StageView> {
        let stage = self.stages().find(|s| s.id == id)?;
        Some(self.stage_view(stage, false))
    }

    /// Wave ごとの、最後に出る敵（id がちょうど一致するステージ）。
    pub fn last_of_waves(&self, id: &str) -> Vec<Vec<WaveLast>> {
        self.stages()
            .find(|s| s.id == id)
            .map(|stage| last_of_waves(self.level(stage), stage.difficulty.mask()))
            .unwrap_or_default()
    }

    fn stage_view(&self, stage: &Stage, detail: bool) -> StageView {
        StageView {
            stage: stage_ref(stage),
            level_data: self.level(stage).server,
            enemies: self
                .resolve(stage, |_| true)
                .into_iter()
                .map(|r| self.view(r, detail))
                .collect(),
        }
    }

    /// 敵（`name` は名前・id・図鑑番号）と補正後の値から、出るステージを逆引きする。
    pub fn search(
        &self,
        name: Option<&str>,
        enemy_filter: &EnemyFilter,
        stage_filter: &StageFilter,
    ) -> StageSearchResult {
        let named: Option<HashSet<&str>> = name.map(|n| {
            self.enemies
                .matching(n)
                .into_iter()
                .map(|e| e.id.as_str())
                .collect()
        });
        let text = enemy_filter.text.as_deref().map(normalize);
        let candidates: HashSet<&str> = self
            .enemies
            .data
            .enemies
            .iter()
            .filter(|e| named.as_ref().is_none_or(|ids| ids.contains(e.id.as_str())))
            // 名指しされた敵は、図鑑に載らなくても出す。
            .filter(|e| named.is_some() || enemy_filter.include_hidden || e.in_handbook)
            .filter(|e| super::text_matches(e, text.as_deref()))
            .map(|e| e.id.as_str())
            .collect();

        let mut hits: Vec<(&Stage, Resolved)> = self
            .data
            .stages
            .iter()
            .filter(|s| stage_filter.matches(s))
            .flat_map(|s| {
                self.resolve(s, |e| candidates.contains(e.id.as_str()))
                    .into_iter()
                    .map(move |r| (s, r))
            })
            .filter(|(_, r)| level_matches(&r.level, enemy_filter))
            .collect();
        if let Some((stat, desc)) = enemy_filter.sort {
            hits.sort_by(|a, b| {
                let order = stat.value(&a.1.level).total_cmp(&stat.value(&b.1.level));
                if desc {
                    order.reverse()
                } else {
                    order
                }
            });
        } else {
            // 確実に出るステージを先に。
            hits.sort_by_key(|(s, r)| {
                (
                    s.server == EnemyServer::Mainland,
                    Reverse(r.placement.count > 0),
                )
            });
        }
        let total = hits.len();
        let limit = enemy_filter.limit.unwrap_or(usize::MAX);
        StageSearchResult {
            total,
            hits: hits
                .into_iter()
                .take(limit)
                .map(|(stage, r)| StageHit {
                    stage: stage_ref(stage),
                    enemy: self.view(r, false),
                })
                .collect(),
        }
    }

    fn level(&self, stage: &Stage) -> &'static StageLevel {
        &self.data.levels[&stage.level]
    }

    fn resolve(&self, stage: &Stage, want: impl Fn(&Enemy) -> bool) -> Vec<Resolved> {
        let level = self.level(stage);
        let runes: Vec<&'static EnemyRune> = level
            .runes
            .iter()
            .filter(|r| r.mask & stage.difficulty.mask() != 0)
            .collect();
        level
            .enemies
            .iter()
            .filter_map(|entry| {
                let base_id = entry.base_id.as_deref().unwrap_or(&entry.id);
                let enemy = *self.enemies.by_id.get(base_id)?;
                if !want(enemy) {
                    return None;
                }
                let placement = placement(level, &runes, &entry.id)?;
                let base = base_level(enemy, entry.level)?;
                let mut resolved = apply_runes(base.with_override(&entry.overrides), entry, &runes);
                resolved.level.level = entry.level;
                Some(Resolved {
                    id: &entry.id,
                    name: entry.overrides.name.as_deref().unwrap_or(&enemy.name),
                    enemy,
                    level: resolved.level,
                    placement,
                    modifiers: resolved.modifiers,
                    other_effects: resolved.other_effects,
                })
            })
            .collect()
    }

    fn view(&self, r: Resolved, detail: bool) -> StageEnemyView {
        StageEnemyView {
            id: r.id.to_string(),
            base_id: (r.id != r.enemy.id).then(|| r.enemy.id.clone()),
            name: r.name.to_string(),
            index: r.enemy.index.clone(),
            count: r.placement.count,
            count_varies: r.placement.count_varies,
            level: r.level.level,
            level_type: r.level.level_type.clone(),
            apply_way: r.level.apply_way.clone(),
            motion: r.level.motion.clone(),
            attack_interval: round3(attack_interval(&r.level)),
            grades: detail.then(|| grades(self.enemies.grade_bands(), &r.level)),
            immunities: r.level.immunities,
            talents: detail.then_some(r.level.talents),
            stats: r.level.stats,
            modifiers: r.modifiers,
            other_effects: r.other_effects,
        }
    }
}

fn stage_ref(stage: &Stage) -> StageRef {
    StageRef {
        id: stage.id.clone(),
        code: stage.code.clone(),
        name: stage.name.clone(),
        difficulty: stage.difficulty,
        server: stage.server,
        zone_id: stage.zone_id.clone(),
        stage_type: stage.stage_type.clone(),
        ap_cost: stage.ap_cost,
    }
}

/// 使うレベルの値。データベースに無いレベルなら、それより下で一番近いレベル。
fn base_level(enemy: &Enemy, level: u32) -> Option<&EnemyLevel> {
    enemy.levels.iter().rev().find(|l| l.level <= level)
}

fn text<'a>(rune: &'a EnemyRune, key: &str) -> Option<&'a str> {
    rune.values
        .iter()
        .find(|v| v.key == key)?
        .value_str
        .as_deref()
}

/// 敵を入れ替える rune の (元の敵, 代わりに出る敵)。
fn replaced(rune: &EnemyRune) -> Option<(&str, &str)> {
    (rune.key == "level_enemy_replace").then(|| Some((text(rune, "key")?, text(rune, "value")?)))?
}

pub(super) fn swaps<'a>(active: &[&'a EnemyRune]) -> Vec<(&'a str, &'a str)> {
    active.iter().filter_map(|r| replaced(r)).collect()
}

pub(super) fn swapped<'a>(swaps: &[(&'a str, &'a str)], enemy: &'a str) -> &'a str {
    swaps
        .iter()
        .find(|(from, _)| *from == enemy)
        .map_or(enemy, |(_, to)| to)
}

/// その難度での出現が、抽選や条件で変わるか。その難度では出ないなら None。
pub(super) fn varies(
    level: &StageLevel,
    active: &[&EnemyRune],
    group: Option<&str>,
    conditional: bool,
) -> Option<bool> {
    let Some(group) = group else {
        return Some(conditional);
    };
    let enables = |rune: &EnemyRune| {
        rune.key == "level_hidden_group_enable" && text(rune, "key") == Some(group)
    };
    if active.iter().any(|r| enables(r)) {
        return Some(conditional);
    }
    // ほかの難度だけで有効になるグループは、この難度では出ない。
    // どの rune も触れないグループは、ステージの仕掛けが途中で有効にする。
    (!level.runes.iter().any(enables)).then_some(true)
}

/// その難度での出現数。この難度では出ない敵なら None。
///
/// 出現の一覧に無い敵は、ほかの敵や装置が呼び出すものとして残し、数は0・変動ありにする。
fn placement(level: &StageLevel, active: &[&EnemyRune], id: &str) -> Option<Placement> {
    let swaps = swaps(active);
    let mut result: Option<Placement> = None;
    for spawn in &level.spawns {
        if swapped(&swaps, &spawn.enemy) != id {
            continue;
        }
        let Some(varies) = varies(level, active, spawn.group.as_deref(), spawn.conditional) else {
            continue;
        };
        let p = result.get_or_insert_with(Placement::default);
        if varies {
            p.count_varies = true;
        } else {
            p.count += spawn.count;
        }
    }
    if result.is_some() {
        return result;
    }
    let known_elsewhere = level.spawns.iter().any(|s| s.enemy == id)
        || level
            .runes
            .iter()
            .filter_map(replaced)
            .any(|(_, to)| to == id);
    (!known_elsewhere).then_some(Placement {
        count: 0,
        count_varies: true,
    })
}

struct Applied {
    level: EnemyLevel,
    modifiers: Vec<Modifier>,
    other_effects: Vec<Effect>,
}

/// 計算に入れる rune の値を (加算か乗算か, 項目名) にする。計算に入れないものは None。
fn stat_change(rune_key: &str, value_key: &str) -> Option<(ModifierOp, &'static str)> {
    use ModifierOp::{Add, Mul};
    let value_key = value_key.to_ascii_lowercase();
    let pick = |allowed: &[&'static str]| allowed.iter().copied().find(|k| *k == value_key);
    match rune_key {
        "ebuff_attribute" | "enemy_attribute_mul" => pick(&[
            "max_hp",
            "atk",
            "def",
            "magic_resistance",
            "move_speed",
            "attack_speed",
            "mass_level",
        ])
        .map(|k| (Mul, k)),
        // 攻撃速度の加算は 1.3 のような倍率らしい値が入っていて、単位を決められないので計算しない。
        "enemy_attribute_add" => pick(&[
            "max_hp",
            "atk",
            "def",
            "magic_resistance",
            "move_speed",
            "mass_level",
        ])
        .map(|k| (Add, k)),
        // 名前は倍率のようでも、値は重量への加算。
        "ebuff_weight" | "enemy_weight_add" => {
            (value_key == "value").then_some((Add, "mass_level"))
        }
        "ebuff_attack_radius" => (value_key == "range_scale").then_some((Mul, "range_radius")),
        "enemy_attackradius_mul" => (value_key == "scale").then_some((Mul, "range_radius")),
        _ => None,
    }
}

fn targets(rune: &EnemyRune, id: &str) -> bool {
    let has = |key: &str| text(rune, key).map(|list| list.split('|').any(|e| e == id));
    has("enemy").unwrap_or(true) && !has("enemy_exclude").unwrap_or(false)
}

fn apply_runes(mut level: EnemyLevel, entry: &StageEnemy, runes: &[&EnemyRune]) -> Applied {
    let mut modifiers = Vec::new();
    let mut other_effects = Vec::new();
    for rune in runes {
        if rune.key.starts_with("level_") || !targets(rune, &entry.id) {
            continue;
        }
        let mut rest = Vec::new();
        for value in &rune.values {
            if ["enemy", "enemy_exclude", "rune_alias"].contains(&value.key.as_str()) {
                continue;
            }
            match stat_change(&rune.key, &value.key) {
                Some((op, stat)) => {
                    let neutral = if op == ModifierOp::Mul { 1.0 } else { 0.0 };
                    if value.value != neutral {
                        modifiers.push(Modifier {
                            stat,
                            op,
                            value: value.value,
                        });
                    }
                }
                None => rest.push(value.clone()),
            }
        }
        if !rest.is_empty() {
            other_effects.push(Effect {
                key: rune.key.clone(),
                values: rest,
            });
        }
    }
    // 近接の敵の攻撃範囲は -1 などの目印で、倍率の対象になる半径が無い。
    if level.stats.range_radius <= 0.0 {
        modifiers.retain(|m| m.stat != "range_radius");
    }
    modifiers.sort_by_key(|m| (m.op, m.stat));
    let mut stats: Vec<&'static str> = modifiers.iter().map(|m| m.stat).collect();
    stats.sort_unstable();
    stats.dedup();
    for stat in stats {
        let base = level.stats.get(stat).unwrap_or_default();
        // 途中で丸めないよう、項目ごとに最後まで計算してから入れる（加算が先に並んでいる）。
        let value = modifiers
            .iter()
            .filter(|m| m.stat == stat)
            .fold(base, |v, m| match m.op {
                ModifierOp::Add => v + m.value,
                ModifierOp::Mul => v * m.value,
            })
            .max(0.0);
        let value = if stat == "magic_resistance" {
            value.min(100.0)
        } else {
            value
        };
        level.stats.set(stat, round3(value));
    }
    Applied {
        level,
        modifiers,
        other_effects,
    }
}
