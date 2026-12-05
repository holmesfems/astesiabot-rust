//! オペレーターの性能まとめ（ステータス・攻撃範囲・特性・素質・スキル・モジュール・召喚物）。
//! 昇進・レベル・信頼度・潜在・スキルのレベル・モジュールの段を指定して、その時の値を返す。
//! DPS などの計算はしない（素質・特性の条件をどう当てるかは読む側が決めるため）。

pub mod dto;
#[cfg(test)]
mod tests;

use crate::engine::external_source::operator_combat::{
    OperatorCombat, RawOperatorCombat, RawPhaseDetail, RawStats, RawTalent,
};
use crate::engine::external_source::skill_data::{render_template, SkillData, SkillItem};
use dto::*;
use indexmap::IndexMap;

/// 返す項目。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    Basic,
    Stats,
    Range,
    Trait,
    Talents,
    Skills,
    Modules,
    Tokens,
}

impl Section {
    pub const ALL: [Section; 8] = [
        Section::Basic,
        Section::Stats,
        Section::Range,
        Section::Trait,
        Section::Talents,
        Section::Skills,
        Section::Modules,
        Section::Tokens,
    ];
    pub const KEYS: [&'static str; 8] = [
        "basic", "stats", "range", "trait", "talents", "skills", "modules", "tokens",
    ];

    pub fn from_key(key: &str) -> Option<Self> {
        Self::KEYS
            .iter()
            .position(|k| *k == key)
            .map(|i| Self::ALL[i])
    }
}

/// スキル・モジュールのどのレベルを返すか。
#[derive(Clone, Debug, PartialEq)]
pub enum Levels {
    All,
    Only(Vec<usize>),
}

#[derive(Clone, Debug)]
pub struct ProfileQuery {
    pub sections: Vec<Section>,
    /// 1始まりのスキル枠。`None` は全部。
    pub skill: Option<usize>,
    pub skill_levels: Levels,
    /// モジュールの種類（"X" など）か id。`None` は全部。
    pub module: Option<String>,
    pub module_levels: Levels,
    /// `None` は最終昇進。
    pub phase: Option<u8>,
    /// `None` はその昇進の最大レベル。
    pub level: Option<u32>,
    pub trust: u32,
    /// 1〜6。
    pub potential: u8,
}

impl Default for ProfileQuery {
    fn default() -> Self {
        Self {
            sections: Section::ALL.to_vec(),
            skill: None,
            skill_levels: Levels::Only(vec![10]),
            module: None,
            module_levels: Levels::Only(vec![3]),
            phase: None,
            level: None,
            trust: 100,
            potential: 1,
        }
    }
}

/// 指定の誤り（呼び出し側で400にする）。
#[derive(Debug, PartialEq)]
pub enum ProfileError {
    UnknownOperator(String),
    Phase { max: u8 },
    Level { max: u32 },
    Skill { count: usize },
    Module { available: Vec<String> },
}

impl std::fmt::Display for ProfileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnknownOperator(id) => write!(f, "id「{id}」のオペレーターはいません"),
            Self::Phase { max } => write!(f, "phase は0〜{max}です（このオペレーターの最終昇進）"),
            Self::Level { max } => write!(f, "level は1〜{max}です（この昇進の最大レベル）"),
            Self::Skill { count } if *count == 0 => {
                write!(f, "このオペレーターはスキルを持ちません")
            }
            Self::Skill { count } => write!(f, "skill は1〜{count}です"),
            Self::Module { available } if available.is_empty() => {
                write!(f, "このオペレーターはモジュールを持ちません")
            }
            Self::Module { available } => {
                write!(
                    f,
                    "モジュールが見つかりません（あるもの: {}）",
                    available.join(", ")
                )
            }
        }
    }
}

const PROFESSIONS: &[(&str, &str)] = &[
    ("PIONEER", "先鋒"),
    ("WARRIOR", "前衛"),
    ("TANK", "重装"),
    ("SNIPER", "狙撃"),
    ("CASTER", "術師"),
    ("MEDIC", "医療"),
    ("SUPPORT", "補助"),
    ("SPECIAL", "特殊"),
    ("TOKEN", "召喚物"),
    ("TRAP", "装置"),
];

fn label<'a>(table: &[(&str, &'a str)], key: &'a str) -> &'a str {
    table
        .iter()
        .find(|(k, _)| *k == key)
        .map_or(key, |(_, v)| v)
}

fn position_label(position: &str) -> &str {
    label(
        &[
            ("MELEE", "近距離"),
            ("RANGED", "遠距離"),
            ("ALL", "近遠両用"),
        ],
        position,
    )
}

fn damage_type_label(damage_type: &str) -> &str {
    label(
        &[
            ("PHYSICAL", "物理"),
            ("MAGICAL", "術"),
            ("HEAL", "治療"),
            ("NONE", "なし"),
        ],
        damage_type,
    )
}

fn skill_type_label(skill_type: &str) -> &str {
    label(
        &[
            ("AUTO", "自動発動"),
            ("MANUAL", "手動発動"),
            ("PASSIVE", "パッシブ"),
        ],
        skill_type,
    )
}

fn sp_type_label(sp_type: &str) -> &str {
    label(
        &[
            ("INCREASE_WITH_TIME", "自然回復"),
            ("INCREASE_WHEN_ATTACK", "攻撃回復"),
            ("INCREASE_WHEN_TAKEN_DAMAGE", "被撃回復"),
            ("8", "なし"),
        ],
        sp_type,
    )
}

fn skill_level_label(level: usize) -> String {
    if level > 7 {
        format!("特化{}", level - 7)
    } else {
        format!("Lv{level}")
    }
}

/// 潜在の `attributeType` → `RawStats` のキー。
fn potential_stat_key(attribute: &str) -> Option<&'static str> {
    Some(match attribute {
        "MAX_HP" => "maxHp",
        "ATK" => "atk",
        "DEF" => "def",
        "MAGIC_RESISTANCE" => "magicResistance",
        "COST" => "cost",
        "BLOCK_CNT" => "blockCnt",
        "ATTACK_SPEED" => "attackSpeed",
        "BASE_ATTACK_TIME" => "baseAttackTime",
        "RESPAWN_TIME" => "respawnTime",
        "HP_RECOVERY_PER_SEC" => "hpRecoveryPerSec",
        "SP_RECOVERY_PER_SEC" => "spRecoveryPerSec",
        _ => return None,
    })
}

/// モジュールの `attributeBlackboard` のキー → `RawStats` のキー。
fn module_stat_key(key: &str) -> Option<&'static str> {
    Some(match key {
        "max_hp" => "maxHp",
        "atk" => "atk",
        "def" => "def",
        "magic_resistance" => "magicResistance",
        "cost" => "cost",
        "block_cnt" => "blockCnt",
        "attack_speed" => "attackSpeed",
        "base_attack_time" => "baseAttackTime",
        "respawn_time" => "respawnTime",
        "hp_recovery_per_sec" => "hpRecoveryPerSec",
        "sp_recovery_per_sec" => "spRecoveryPerSec",
        "max_deploy_count" => "maxDeployCount",
        _ => return None,
    })
}

/// HP・攻撃・防御はゲーム内の表示と同じく整数に丸める（フレームキル計算機と同じ丸め方）。
const ROUNDED_KEYS: [&str; 3] = ["maxHp", "atk", "def"];

fn stats_at(phase: &RawPhaseDetail, level: u32) -> RawStats {
    let mut stats = RawStats::default();
    let t = if phase.max_level <= 1 {
        1.0
    } else {
        f64::from(level.clamp(1, phase.max_level) - 1) / f64::from(phase.max_level - 1)
    };
    for key in RawStats::KEYS {
        let (Some(lo), Some(hi)) = (phase.min.get(key), phase.max.get(key)) else {
            continue;
        };
        let mut v = lo + (hi - lo) * t;
        if ROUNDED_KEYS.contains(&key) {
            v = v.round();
        }
        if let Some(slot) = stats.get_mut(key) {
            *slot = v;
        }
    }
    stats
}

fn add_stats(a: &RawStats, b: &RawStats) -> RawStats {
    let mut out = a.clone();
    for key in RawStats::KEYS {
        if let (Some(slot), Some(v)) = (out.get_mut(key), b.get(key)) {
            *slot += v;
        }
    }
    out
}

fn attack_interval(stats: &RawStats) -> f64 {
    let speed = stats.attack_speed.max(1.0);
    ((stats.base_attack_time / (speed / 100.0)) * 1000.0).round() / 1000.0
}

/// 範囲を文字の図にする（上が前）。
pub fn render_range(combat: &OperatorCombat, range_id: &str) -> Option<RangeView> {
    if range_id.is_empty() {
        return None;
    }
    let grids = combat.ranges.get(range_id)?;
    let has = |r: i32, c: i32| grids.iter().any(|g| g[0] == r && g[1] == c);
    let rows = grids.iter().map(|g| g[0]).chain([0]);
    let cols = grids.iter().map(|g| g[1]).chain([0]);
    let (rmin, rmax) = (rows.clone().min()?, rows.max()?);
    let (cmin, cmax) = (cols.clone().min()?, cols.max()?);
    let mut lines = Vec::new();
    for r in (rmin..=rmax).rev() {
        let line: String = (cmin..=cmax)
            .map(|c| match (r, c, has(r, c)) {
                (0, 0, true) => '◎',
                (0, 0, false) => '＠',
                (_, _, true) => '■',
                _ => '・',
            })
            .collect();
        lines.push(line);
    }
    Some(RangeView {
        id: range_id.to_string(),
        cells: grids.len(),
        grid: lines.join("\n"),
    })
}

/// 候補が前提（昇進, レベル, 0始まりの潜在）で解放済みか。候補は後ろほど強化されているので、
/// 呼び出し側は解放済みのうち最後のものを使う。
fn unlocked(phase: u8, level: u32, potential_rank: u8, at: (u8, u32, u8)) -> bool {
    let (p, l, pr) = at;
    (phase < p || (phase == p && level <= l)) && potential_rank <= pr
}

fn talent_views(
    combat: &OperatorCombat,
    talents: &[RawTalent],
    at: (u8, u32, u8),
) -> Vec<TalentView> {
    talents
        .iter()
        .enumerate()
        .filter_map(|(i, talent)| {
            let c = talent
                .candidates
                .iter()
                .rfind(|c| unlocked(c.phase, c.level, c.potential_rank, at))?;
            if c.name.is_empty() || c.name == "-" || c.name.contains("？？？") {
                return None;
            }
            Some(TalentView {
                index: i + 1,
                name: c.name.clone(),
                description: render_template(&c.description, &c.blackboard, None),
                blackboard: c.blackboard.clone(),
                range: render_range(combat, &c.range_id),
                token: combat.tokens.get(&c.token_key).map(|t| NameRef {
                    id: t.id.clone(),
                    name: t.name.clone(),
                }),
            })
        })
        .collect()
}

fn trait_text(op: &RawOperatorCombat, at: (u8, u32, u8)) -> String {
    let detail = &op.detail;
    let empty = IndexMap::new();
    let mut text = render_template(&detail.trait_description, &empty, None);
    if let Some(c) = detail
        .trait_candidates
        .iter()
        .rfind(|c| unlocked(c.phase, c.level, c.potential_rank, at))
    {
        if !c.override_description.is_empty() {
            text = render_template(&c.override_description, &c.blackboard, None);
        } else if !c.additional_description.is_empty() {
            text = format!(
                "{text} / {}",
                render_template(&c.additional_description, &c.blackboard, None)
            );
        }
    }
    text
}

fn wanted_levels(levels: &Levels, available: usize) -> Vec<usize> {
    match levels {
        Levels::All => (1..=available).collect(),
        Levels::Only(list) => {
            let mut out: Vec<usize> = list
                .iter()
                .map(|l| (*l).clamp(1, available.max(1)))
                .collect();
            out.dedup();
            out
        }
    }
}

fn skill_level_view(combat: &OperatorCombat, item: &SkillItem, level: usize) -> SkillLevelView {
    let i = level - 1;
    let info = item.levels.get(i).cloned().unwrap_or_default();
    let blackboard = item.blackboard_by_level.get(i).cloned().unwrap_or_default();
    let template = item
        .templates
        .get(info.template)
        .map(String::as_str)
        .unwrap_or_default();
    SkillLevelView {
        level,
        label: skill_level_label(level),
        sp_cost: info.sp_cost,
        init_sp: info.init_sp,
        duration: info.duration,
        description: render_template(template, &blackboard, Some(info.duration)),
        range: render_range(combat, &info.range_id),
        blackboard,
    }
}

fn level_changes(levels: &[SkillLevelView]) -> Vec<LevelChange> {
    levels
        .windows(2)
        .filter_map(|pair| {
            let (a, b) = (&pair[0], &pair[1]);
            let mut diffs = Vec::new();
            let mut push = |key: &str, from: Option<f64>, to: Option<f64>| {
                if from != to {
                    diffs.push(ValueDiff {
                        key: key.to_string(),
                        from,
                        to,
                    });
                }
            };
            push("sp_cost", Some(a.sp_cost as f64), Some(b.sp_cost as f64));
            push("init_sp", Some(a.init_sp as f64), Some(b.init_sp as f64));
            push("duration", Some(a.duration), Some(b.duration));
            let mut keys: Vec<&String> = a.blackboard.keys().collect();
            keys.extend(
                b.blackboard
                    .keys()
                    .filter(|k| !a.blackboard.contains_key(*k)),
            );
            for key in keys {
                push(
                    key,
                    a.blackboard.get(key).copied(),
                    b.blackboard.get(key).copied(),
                );
            }
            (!diffs.is_empty()).then(|| LevelChange {
                from: a.label.clone(),
                to: b.label.clone(),
                diffs,
            })
        })
        .collect()
}

pub fn build_profile(
    combat: &OperatorCombat,
    skills: &SkillData,
    id: &str,
    query: &ProfileQuery,
) -> Result<OperatorProfile, ProfileError> {
    let op = combat
        .operators
        .get(id)
        .ok_or_else(|| ProfileError::UnknownOperator(id.to_string()))?;
    let detail = &op.detail;
    let has = |s: Section| query.sections.contains(&s);
    let mut notes = Vec::new();

    let max_phase = detail.phases.len().saturating_sub(1) as u8;
    let phase = query.phase.unwrap_or(max_phase);
    if phase > max_phase {
        return Err(ProfileError::Phase { max: max_phase });
    }
    let phase_detail = detail
        .phases
        .get(usize::from(phase))
        .cloned()
        .unwrap_or_default();
    let max_level = phase_detail.max_level.max(1);
    let level = query.level.unwrap_or(max_level);
    if level == 0 || level > max_level {
        return Err(ProfileError::Level { max: max_level });
    }
    let potential = query.potential.clamp(1, 6);
    let trust = query.trust.min(200);
    let at = (phase, level, potential - 1);

    let total = {
        let base = stats_at(&phase_detail, level);
        let ratio = f64::from(trust.min(100)) / 100.0;
        let mut trust_bonus = RawStats::default();
        for key in RawStats::KEYS {
            if let (Some(slot), Some(v)) = (trust_bonus.get_mut(key), detail.trust_max.get(key)) {
                *slot = (v * ratio).round();
            }
        }
        let mut potential_bonus = RawStats::default();
        let mut potential_texts = Vec::new();
        for (i, rank) in detail.potentials.iter().enumerate() {
            if i + 2 > usize::from(potential) {
                break;
            }
            potential_texts.push(format!("潜在{}: {}", i + 2, rank.description));
            for m in &rank.modifiers {
                if m.formula != "ADDITION" {
                    continue;
                }
                if let Some(slot) =
                    potential_stat_key(&m.attribute).and_then(|key| potential_bonus.get_mut(key))
                {
                    *slot += m.value;
                }
            }
        }
        let total = add_stats(&add_stats(&base, &trust_bonus), &potential_bonus);
        StatsView {
            attack_interval: attack_interval(&total),
            base,
            trust_bonus,
            potential_bonus,
            total,
            potentials: potential_texts,
        }
    };

    let skill_views = if has(Section::Skills) {
        let count = detail.skills.len();
        if let Some(slot) = query.skill {
            if slot == 0 || slot > count {
                return Err(ProfileError::Skill { count });
            }
        }
        let mut views = Vec::new();
        for (i, slot) in detail.skills.iter().enumerate() {
            if query.skill.is_some_and(|s| s != i + 1) {
                continue;
            }
            let Some(item) = skills.get(&slot.skill_id) else {
                continue;
            };
            let levels: Vec<SkillLevelView> = wanted_levels(&query.skill_levels, item.levels.len())
                .into_iter()
                .filter(|l| *l <= item.levels.len())
                .map(|l| skill_level_view(combat, item, l))
                .collect();
            if let Levels::Only(list) = &query.skill_levels {
                if list.iter().any(|l| *l > item.levels.len()) {
                    notes.push(format!(
                        "S{} はLv{}まで（{}）なので、それより上のレベルは最大レベルで出した",
                        i + 1,
                        item.levels.len(),
                        skill_level_label(item.levels.len())
                    ));
                }
            }
            views.push(SkillView {
                slot: i + 1,
                id: slot.skill_id.clone(),
                name: item.name.clone(),
                skill_type: skill_type_label(&item.skill_type).to_string(),
                sp_type: sp_type_label(&item.sp_type).to_string(),
                ammo: item.is_ammo_skill,
                unlock_phase: slot.unlock_phase,
                unlocked: slot.unlock_phase <= phase,
                changes: level_changes(&levels),
                levels,
            });
        }
        Some(views)
    } else {
        None
    };

    let module_views = if has(Section::Modules) {
        let selected: Vec<_> = match &query.module {
            None => op.modules.iter().collect(),
            Some(m) => {
                let found: Vec<_> = op
                    .modules
                    .iter()
                    .filter(|x| x.eq_id == *m || x.eq_type.eq_ignore_ascii_case(m))
                    .collect();
                if found.is_empty() {
                    return Err(ProfileError::Module {
                        available: op
                            .modules
                            .iter()
                            .map(|x| format!("{}（{}）", x.eq_type, x.name))
                            .collect(),
                    });
                }
                found
            }
        };
        let views = selected
            .into_iter()
            .map(|m| {
                let available = m.stages.len();
                let levels = wanted_levels(&query.module_levels, available)
                    .into_iter()
                    .filter(|l| *l <= available)
                    .map(|l| {
                        let stage = &m.stages[l - 1];
                        let mut with = total.total.clone();
                        for (key, v) in &stage.attributes {
                            if let Some(slot) = module_stat_key(key).and_then(|k| with.get_mut(k)) {
                                *slot += v;
                            }
                        }
                        let trait_changes = stage
                            .traits
                            .iter()
                            .rfind(|t| t.potential_rank < potential)
                            .map(|t| {
                                if t.override_description.is_empty() {
                                    format!(
                                        "追加: {}",
                                        render_template(
                                            &t.additional_description,
                                            &t.blackboard,
                                            None
                                        )
                                    )
                                } else {
                                    format!(
                                        "上書き: {}",
                                        render_template(
                                            &t.override_description,
                                            &t.blackboard,
                                            None
                                        )
                                    )
                                }
                            })
                            .into_iter()
                            .collect();
                        let overrides = m
                            .talent_overrides_by_level
                            .get(l - 1)
                            .map(Vec::as_slice)
                            .unwrap_or_default();
                        let mut talents: Vec<ModuleTalentView> = Vec::new();
                        for o in overrides.iter().filter(|o| o.potential_rank < potential) {
                            let text = if o.upgrade_description.is_empty() {
                                &o.description
                            } else {
                                &o.upgrade_description
                            };
                            let view = ModuleTalentView {
                                index: o.talent_index + 1,
                                name: o.name.clone(),
                                description: render_template(text, &o.blackboard, None),
                                blackboard: o.blackboard.clone(),
                            };
                            // 同じ素質の候補が複数あると、後ろの候補は値だけで文が空のことがある。
                            match talents.iter_mut().find(|t| t.index == view.index) {
                                Some(slot) => {
                                    if !view.name.is_empty() {
                                        slot.name = view.name;
                                    }
                                    if !view.description.is_empty() {
                                        slot.description = view.description;
                                    }
                                    slot.blackboard = view.blackboard;
                                }
                                None => talents.push(view),
                            }
                        }
                        ModuleLevelView {
                            level: l,
                            attributes: stage.attributes.clone(),
                            stats_with_module: has(Section::Stats).then_some(with),
                            trait_changes,
                            talents,
                        }
                    })
                    .collect();
                ModuleView {
                    id: m.eq_id.clone(),
                    name: m.name.clone(),
                    module_type: m.eq_type.clone(),
                    unlock_phase: m.unlock_phase,
                    unlock_level: m.unlock_level,
                    levels,
                }
            })
            .collect();
        Some(views)
    } else {
        None
    };

    let token_views = has(Section::Tokens).then(|| {
        detail
            .token_ids
            .iter()
            .filter_map(|tid| combat.tokens.get(tid))
            .map(|t| {
                let last = t.phases.last().cloned().unwrap_or_default();
                TokenView {
                    id: t.id.clone(),
                    name: t.name.clone(),
                    description: render_template(&t.description, &IndexMap::new(), None),
                    profession: label(PROFESSIONS, &t.profession).to_string(),
                    stats: stats_at(&last, last.max_level),
                    range: render_range(combat, &last.range_id),
                    talents: talent_views(combat, &t.talents, at),
                    skills: t
                        .skill_ids
                        .iter()
                        .map(|sid| NameRef {
                            id: sid.clone(),
                            name: skills.get_str(sid).to_string(),
                        })
                        .collect(),
                }
            })
            .collect()
    });

    if has(Section::Basic) && detail.cn_only {
        notes.push(
            "日本版に未実装のオペレーター（大陸版のデータ。名前・文は仮訳や中国語のことがある）"
                .to_string(),
        );
    }
    if has(Section::Modules) && !op.modules.is_empty() {
        notes.push(
            "trait・talents はモジュールなしの値。モジュールでの変化は modules の各段に書いた"
                .to_string(),
        );
    }

    Ok(OperatorProfile {
        operator: OperatorInfo {
            id: op.id.clone(),
            name: op.name.clone(),
            basic: has(Section::Basic).then(|| BasicInfo {
                cn_name: op.cn_name.clone(),
                appellation: detail.appellation.clone(),
                rarity: detail.rarity,
                profession: label(PROFESSIONS, &op.profession).to_string(),
                branch: detail.branch_name.clone(),
                position: position_label(&op.position).to_string(),
                damage_type: damage_type_label(&detail.damage_type).to_string(),
                tags: detail.tags.clone(),
                mainland_only: detail.cn_only,
                alter_of: combat.operators.get(&detail.alter_of).map(|b| NameRef {
                    id: b.id.clone(),
                    name: b.name.clone(),
                }),
            }),
        },
        conditions: Conditions {
            phase,
            level,
            max_level,
            trust,
            potential,
        },
        range: has(Section::Range)
            .then(|| render_range(combat, &phase_detail.range_id))
            .flatten(),
        trait_text: has(Section::Trait).then(|| trait_text(op, at)),
        talents: has(Section::Talents).then(|| talent_views(combat, &op.talents, at)),
        stats: has(Section::Stats).then_some(total),
        skills: skill_views,
        modules: module_views,
        tokens: token_views,
        notes,
    })
}
