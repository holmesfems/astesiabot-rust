//! 単発ダメージ用の特性・素質。解放条件と値は戦闘データから取得する。
//! blackboard の同じキーが味方・敵・召喚物にも使われるため、
//! 本人の攻撃に作用する項目と適用段階だけを職分・素質単位で指定する。

mod talents;
mod traits;

use crate::engine::external_source::{
    operator_combat::RawOperatorCombat, skill_data::render_template,
};
use indexmap::IndexMap;
use serde::Serialize;

type Board = IndexMap<String, f64>;

#[derive(Debug, Clone, Serialize)]
pub struct PassiveGroup {
    pub id: String,
    pub choices: Vec<Choice>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub phase: u8,
    pub level: u32,
    pub potential: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub module_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub module_lv: Option<usize>,
    pub name: String,
    pub description: String,
    pub effects: Vec<Effect>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stat {
    AtkPct,
    AtkFlat,
    AttackScale,
    DamageScale,
    PhysicalScale,
    ArtsScale,
    DefIgnorePct,
    DefIgnoreFlat,
    ResIgnoreFlat,
    DefDownPct,
    DefDownFlat,
    ResDownPct,
    ResDownFlat,
    ArtsTakenFlat,
    Floor,
    ExtraPhysical,
    ExtraArts,
    ExtraTrue,
    ExtraElemental,
    ArtsFromDef,
    FlatArts,
    FlatTrue,
    FlatElemental,
    Followup,
    ExtraHit,
    Charge,
    ChargeScale,
    Drone,
    DroneCap,
    DroneUnit,
    Jump,
    Global,
}

/// 敵側の入力で決まる条件。表示用の日本語やオペレーター名を計算のキーにしない。
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    WeightAtMost3,
    WeightAtLeast3,
    Flying,
    /// 空中なら確定、地上では確率発動を手動で指定。
    GuaranteedVsFlying,
}

/// 空の condition は常時。base は条件不成立時にも残る値（通常倍率など）。
/// key は同じ種類の条件を複数持つ場合の区別に使い、育成状態が変わっても維持する。
/// default_on は、条件を表示したまま初期ONにする。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effect {
    pub stat: Stat,
    pub value: f64,
    pub condition: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<Target>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cap: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gate: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<&'static str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub default_on: bool,
}

fn effect(stat: Stat, value: f64, condition: &'static str) -> Effect {
    Effect {
        stat,
        value,
        condition,
        target: None,
        base: None,
        cap: None,
        limit: None,
        gate: None,
        key: None,
        default_on: false,
    }
}

impl Effect {
    fn target(mut self, value: Target) -> Self {
        self.target = Some(value);
        self
    }
    fn base(mut self, value: f64) -> Self {
        self.base = Some(value);
        self
    }
    fn stacks(mut self, limit: f64) -> Self {
        self.limit = Some((limit as u32).max(1));
        self
    }
    fn cap(mut self, value: f64) -> Self {
        self.cap = Some(value);
        self
    }
    fn gate(mut self, gate: &'static str) -> Self {
        self.gate = Some(gate);
        self
    }
    fn key(mut self, key: &'static str) -> Self {
        self.key = Some(key);
        self
    }
    fn default_on(mut self) -> Self {
        self.default_on = true;
        self
    }
}

fn get(bb: &Board, key: &str) -> f64 {
    bb.get(key).copied().unwrap_or(0.0)
}

fn describe(main: &str, fallback: &str, additional: &str, bb: &Board) -> String {
    let text = if main.is_empty() { fallback } else { main };
    [text, additional]
        .into_iter()
        .filter(|s| !s.is_empty())
        .map(|s| render_template(s, bb, None))
        .collect::<Vec<_>>()
        .join("\n")
}

fn build_trait(op: &RawOperatorCombat) -> PassiveGroup {
    let detail = &op.detail;
    let branch = &detail.sub_profession_id;
    let mut group = PassiveGroup {
        id: "trait".into(),
        choices: vec![],
    };
    let fallback = Default::default();
    let candidates = if detail.trait_candidates.is_empty() {
        std::slice::from_ref(&fallback)
    } else {
        &detail.trait_candidates[..]
    };
    for c in candidates {
        let bb = &c.blackboard;
        group.choices.push(Choice {
            name: detail.branch_name.clone(),
            phase: c.phase,
            level: c.level,
            potential: c.potential_rank,
            module_id: None,
            module_lv: None,
            description: describe(
                &c.override_description,
                &detail.trait_description,
                &c.additional_description,
                bb,
            ),
            effects: traits::effects(branch, bb, ""),
        });
    }
    for m in &op.modules {
        // 特性はモジュールの装備時から置換。段階ごとに異なる場合だけ新しい候補を足す。
        for (i, stage) in m.stages.iter().enumerate() {
            let mut patches = std::collections::BTreeMap::<u8, Vec<_>>::new();
            for t in &stage.traits {
                patches.entry(t.potential_rank).or_default().push(t);
            }
            for (rank, patch) in patches {
                let base = candidates
                    .iter()
                    .rev()
                    .find(|c| c.potential_rank <= rank)
                    .unwrap_or(&fallback);
                let mut bb = base.blackboard.clone();
                for t in &patch {
                    bb.extend(t.blackboard.clone());
                }
                let replacement = patch
                    .iter()
                    .map(|t| t.override_description.as_str())
                    .find(|s| !s.is_empty())
                    .unwrap_or_default();
                let addition = patch
                    .iter()
                    .map(|t| t.additional_description.as_str())
                    .find(|s| !s.is_empty())
                    .unwrap_or_default();
                let raw = if base.override_description.is_empty() {
                    &detail.trait_description
                } else {
                    &base.override_description
                };
                let description = describe(replacement, raw, addition, &bb);
                let mut effects = traits::effects(branch, &bb, &m.eq_type);
                for buff in super::buffers::raw_conditional_sourced() {
                    if buff
                        .source
                        .as_ref()
                        .and_then(|src| src.trait_module.as_ref())
                        == Some(&m.eq_id)
                    {
                        effects.push(effect(Stat::Global, 1., "").key(&buff.id));
                    }
                }
                if i > 0
                    && group
                        .choices
                        .iter()
                        .rev()
                        .find(|c| c.module_id.as_ref() == Some(&m.eq_id) && c.potential == rank)
                        .is_some_and(|c| c.description == description && c.effects == effects)
                {
                    continue;
                }
                group.choices.push(Choice {
                    name: detail.branch_name.clone(),
                    phase: m.unlock_phase,
                    level: m.unlock_level,
                    potential: rank,
                    module_id: Some(m.eq_id.clone()),
                    module_lv: Some(i + 1),
                    description,
                    effects,
                });
            }
        }
    }
    group
}

pub(super) fn build(op: &RawOperatorCombat) -> Vec<PassiveGroup> {
    let mut groups = vec![build_trait(op)];
    let id = op.id.trim_start_matches("char_");
    let count = op
        .modules
        .iter()
        .flat_map(|m| m.talent_overrides_by_level.iter().flatten())
        .map(|t| t.talent_index + 1)
        .max()
        .unwrap_or_default()
        .max(op.talents.len());
    for idx in 0..count {
        let mut choices = vec![];
        let base = op
            .talents
            .get(idx)
            .map(|t| t.candidates.as_slice())
            .unwrap_or_default();
        for t in base.iter().filter(|t| {
            !t.is_hide && !t.name.is_empty() && t.name != "-" && !t.description.is_empty()
        }) {
            let mut bb = t.blackboard.clone();
            // ブレークリビルドは固定値が原文にのみある。括弧内の潜在増分は足さない。
            if (id, idx) == ("003_kalts", 1) {
                bb.insert(
                    "value".into(),
                    if t.potential_rank == 0 { 1200. } else { 1400. },
                );
            }
            // 弱点速記の通常値は説明にだけあり、モジュールXの強化値は別レコードにある。
            if (id, idx) == ("4055_bgsnow", 1) {
                let (normal, near) = if t.potential_rank >= 4 {
                    (-0.20, -0.25)
                } else {
                    (-0.18, -0.23)
                };
                bb.entry("bgsnow_token[def_down]_1.def".into())
                    .or_insert(normal);
                bb.entry("bgsnow_token[def_down]_2.def".into())
                    .or_insert(near);
            }
            choices.push(Choice {
                phase: t.phase,
                level: t.level,
                potential: t.potential_rank,
                module_id: None,
                module_lv: None,
                name: t.name.clone(),
                description: render_template(&t.description, &t.blackboard, None),
                effects: talents::effects(id, idx + 1, &bb, "", 0),
            });
        }
        for m in &op.modules {
            for (i, level) in m.talent_overrides_by_level.iter().enumerate() {
                // 同じ素質・潜在で複数のパッチに分割される場合もある（帰溟スペクターX等）。
                // 同じ段階の全キーをまとめ、表示には強化説明を持つ候補を優先。
                let mut patches = std::collections::BTreeMap::<u8, Vec<_>>::new();
                for t in level.iter().filter(|t| t.talent_index == idx) {
                    patches.entry(t.potential_rank).or_default().push(t);
                }
                // 潜在差がある素質への潜在共通パッチ（チューバイY等）。
                // パッチ側に上位潜在がなくても、元の素質の上昇分は維持する。
                for b in base.iter().filter(|b| !b.is_hide && b.potential_rank > 0) {
                    if let Some((_, shared)) = patches.range(..b.potential_rank).next_back() {
                        let shared = shared.clone();
                        patches.entry(b.potential_rank).or_insert(shared);
                    }
                }
                for (rank, patch) in patches {
                    let t = patch
                        .iter()
                        .max_by_key(|t| {
                            (
                                !t.upgrade_description.is_empty(),
                                t.upgrade_description.len(),
                                t.description.len(),
                            )
                        })
                        .unwrap();
                    let b = base
                        .iter()
                        .rev()
                        .find(|b| b.potential_rank <= rank && !b.is_hide);
                    let name = if t.name.is_empty() {
                        b.map_or("", |b| &b.name)
                    } else {
                        &t.name
                    };
                    let desc = if t.upgrade_description.is_empty() {
                        &t.description
                    } else {
                        &t.upgrade_description
                    };
                    if name.is_empty() || name == "-" || (desc.is_empty() && b.is_none()) {
                        continue;
                    }
                    let mut bb = b.map(|b| b.blackboard.clone()).unwrap_or_default();
                    // 潜在共通の補助レコードが、潜在ごとの本体パッチと別にある場合
                    // （百錬ガヴィルYの対物理脆弱等）にも全潜在に引き継ぐ。
                    if rank > 0 {
                        for shared in level.iter().filter(|s| {
                            s.talent_index == idx && s.potential_rank == 0 && s.name.is_empty()
                        }) {
                            bb.extend(shared.blackboard.clone());
                        }
                    }
                    for part in &patch {
                        // 特性の倍率が、名前も説明もない補助レコードとして第一素質の欄に
                        // 入っていることがある（トギフォンスX、シュヴァルツY）。素質の倍率を残す。
                        let auxiliary = part.name.is_empty()
                            && part.description.is_empty()
                            && part.upgrade_description.is_empty();
                        for (key, value) in &part.blackboard {
                            if auxiliary && key == "atk_scale" && bb.contains_key(key) {
                                continue;
                            }
                            bb.insert(key.clone(), *value);
                        }
                    }
                    for key in [
                        "text:ba.magicarcane",
                        "text:ba.magicfragile",
                        "text:ba.physicfragile",
                    ] {
                        if let Some(value) = super::conditional_source::module_text_value(key, desc)
                        {
                            bb.insert(key.to_owned(), value);
                        }
                    }
                    choices.push(Choice {
                        phase: m.unlock_phase,
                        level: m.unlock_level,
                        potential: rank,
                        module_id: Some(m.eq_id.clone()),
                        module_lv: Some(i + 1),
                        name: name.into(),
                        description: describe(desc, b.map_or("", |b| &b.description), "", &bb),
                        effects: talents::effects(id, idx + 1, &bb, &m.eq_type, i + 1),
                    });
                }
            }
        }
        if !choices.is_empty() {
            groups.push(PassiveGroup {
                id: format!("talent{}", idx + 1),
                choices,
            });
        }
    }
    groups
}
