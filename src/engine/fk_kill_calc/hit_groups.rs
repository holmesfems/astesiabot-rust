//! 同じ敵への命中を段ごとに決める攻撃。倍率・回数を全Lvで解決できた時だけ追加する。
use super::dto::{AttackScope, DamageType, FkEntry, FkPart, HitGroup, SkillInfo, Valued};
use super::entry::round4;
use indexmap::IndexMap;
use serde::Deserialize;
use std::sync::LazyLock;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Group {
    label: String,
    damage: DamageType,
    scale: String,
    factor: Option<String>,
    hits: Option<u32>,
    hits_key: Option<String>,
    unlock: Option<u32>,
    initial: Option<u32>,
    scope: Option<AttackScope>,
    #[serde(default)]
    off: bool,
    #[serde(default)]
    extra: bool,
    #[serde(default)]
    grounded: bool,
    #[serde(default)]
    skill_ignore_def: bool,
    #[serde(default)]
    exclusive: bool,
    hint: Option<String>,
}

static GROUPS: LazyLock<IndexMap<String, Vec<Group>>> = LazyLock::new(|| {
    serde_saphyr::from_str(include_str!("../../../data/fk_kill_calc/hit_groups.yaml"))
        .expect("hit_groups.yaml の形式を確認してください")
});

type Board = IndexMap<String, f64>;

impl Group {
    fn part(&self, levels: &[Board], info: &SkillInfo) -> Option<FkPart> {
        let unlock = self.unlock.unwrap_or(1);
        if self.label.is_empty()
            || (self.skill_ignore_def && info.ignore_def_by_level.len() != levels.len())
            || (self.hits.is_some() && self.hits_key.is_some())
            || !(1..=levels.len()).contains(&(unlock as usize))
        {
            return None;
        }
        let mut multipliers = Vec::new();
        let mut counts = Vec::new();
        for board in levels {
            let scale = if self.scale == "normal" {
                1.
            } else {
                *board.get(&self.scale)?
            };
            let factor = match &self.factor {
                Some(key) => *board.get(key)?,
                None => 1.,
            };
            let multiplier = round4(scale * factor);
            let hits = match &self.hits_key {
                Some(key) => *board.get(key)?,
                None => f64::from(self.hits.unwrap_or(1)),
            };
            if !multiplier.is_finite()
                || multiplier <= 0.
                || hits.fract() != 0.
                || !(1.0..=100.0).contains(&hits)
                || self.initial.is_some_and(|n| n == 0 || f64::from(n) > hits)
            {
                return None;
            }
            multipliers.push(multiplier);
            counts.push(hits as u32);
        }
        Some(FkPart {
            label: self.label.clone(),
            damage_type: Valued::manual(self.damage),
            multiplier: Valued::manual(*multipliers.last()?),
            multiplier_by_level: multipliers,
            multiplier_fixed: self.scale == "normal" && self.factor.is_none(),
            hit_group: Some(HitGroup {
                max_by_level: counts,
                ignore_def_by_level: if self.skill_ignore_def {
                    info.ignore_def_by_level.clone()
                } else {
                    Vec::new()
                },
                unlock,
                initial: self.initial,
                off: self.off,
                extra: self.extra,
                grounded: self.grounded,
                exclusive: self.exclusive,
                hint: self.hint.clone(),
            }),
        })
    }
}

pub(super) fn build(
    info: &SkillInfo,
    base: &FkEntry,
    levels: Option<&[Board]>,
    skipped: &mut Vec<String>,
) -> Option<FkEntry> {
    let groups = GROUPS.get(&info.id)?;
    let parts: Option<Vec<_>> = groups.iter().map(|g| g.part(levels?, info)).collect();
    let Some(parts) = parts.filter(|p| {
        p.len() >= 2
            && base.stone_board.is_none()
            && groups.iter().skip(1).all(|g| g.scope.is_none())
    }) else {
        skipped.push(format!("hit_groups:{}", info.id));
        return None;
    };
    let first = &parts[0];
    let mut entry = base.clone();
    let mut skill = info.clone();
    // 自動推定の「3連撃」等を個々の段に掛けない。
    skill.hits_by_level.clear();
    // 羅小黒S2など、追加攻撃だけに付く防御無視は共通値から外す。
    if groups.iter().any(|g| g.skill_ignore_def) {
        skill.ignore_def_by_level.clear();
    }
    skill.scope = groups[0].scope.unwrap_or(AttackScope::Attack);
    entry.skill = Some(skill);
    entry.variant_label = Some("段別".into());
    entry.fk_num.clear();
    entry.fk_err.clear();
    entry.detail.clear();
    entry.last_edited.clear();
    entry.note = Some(
        "同じ敵への命中を段ごとに指定できます。記載のない素質・バフの条件は各段共通です。".into(),
    );
    entry.multiplier = first.multiplier.clone();
    entry.multiplier_by_level = first.multiplier_by_level.clone();
    entry.multiplier_fixed = first.multiplier_fixed;
    entry.damage_type = first.damage_type.clone();
    entry.multiplier_candidates.clear();
    entry.hits = Valued::manual(1);
    entry.parts = parts;
    Some(entry)
}

#[cfg(test)]
pub(super) fn ids() -> impl Iterator<Item = &'static str> {
    GROUPS.keys().map(String::as_str)
}
