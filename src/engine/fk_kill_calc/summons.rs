//! 召喚物の成長曲線と、指令を出す本人のスキルを結ぶ。
//! 攻撃効果の割り当ては確認済みの組だけ。職分だけで新規オペレーターを推測しない。
use super::{
    dto::CatalogSummon, to_catalog_modules, OperatorCombat, PhaseAtk, RawOperatorCombat, SkillData,
};

pub(super) fn build(
    combat: &OperatorCombat,
    skills: &SkillData,
    owner: &RawOperatorCombat,
    skipped: &mut Vec<String>,
) -> Vec<CatalogSummon> {
    match owner.id.as_str() {
        "char_003_kalts" | "char_110_deepcl" | "char_2023_ling" | "char_242_otter"
        | "char_248_mgllan" | "char_336_folivo" | "char_4140_lasher" | "char_4195_radian"
        | "char_2027_wang" | "char_4048_doroth" | "char_4171_wulfen" | "char_451_robin"
        | "char_458_rfrost" => {}
        // Elaのマインはダメージを与えないので、従来通り本人の攻撃を選ぶ。
        _ => return vec![],
    }
    if owner.detail.token_ids.is_empty() {
        skipped.push(format!("summon:{}", owner.id));
    }
    owner
        .detail
        .token_ids
        .iter()
        .filter_map(|id| {
            let unit = unit(combat, skills, owner, id);
            if unit.is_none() {
                skipped.push(format!("summon:{}:{id}", owner.id));
            }
            unit
        })
        .collect()
}

fn unit(
    combat: &OperatorCombat,
    skills: &SkillData,
    owner: &RawOperatorCombat,
    id: &str,
) -> Option<CatalogSummon> {
    let token = combat.tokens.get(id)?;
    if token.phases.is_empty() {
        return None;
    }
    let mut skill_atk_by_level = std::collections::BTreeMap::new();
    let mut trap_scale_by_level = vec![];
    for slot in &owner.detail.skills {
        if !slot.override_token_key.is_empty() && slot.override_token_key != id {
            continue;
        }
        let skill = slot.skill_id.as_str();
        let levels = skills.get_blackboard_by_level(skill)?;
        if levels.is_empty() {
            return None;
        }
        let values = |key: &str| {
            levels
                .iter()
                .map(|bb| bb.get(key).copied())
                .collect::<Option<Vec<_>>>()
        };
        if skill == "skchr_rfrost_2" {
            trap_scale_by_level = values("trap_atk_scale")?;
        }
        let atk = match skill {
            "skchr_kalts_2" | "skchr_kalts_3" => values("attack@atk")?,
            "skchr_ling_1" | "skchr_ling_3" | "skchr_mgllan_3" | "skchr_deepcl_1"
            | "skchr_folivo_1" | "skchr_folivo_2" | "skchr_lasher_2" | "skchr_radian_2"
            | "skchr_radian_3" => values("atk")?,
            _ => vec![0.; levels.len()],
        };
        skill_atk_by_level.insert(skill.to_owned(), atk);
    }
    if skill_atk_by_level.is_empty() {
        return None;
    }
    let mut modules = to_catalog_modules(&owner.modules);
    for (module, raw) in modules.iter_mut().zip(&owner.modules) {
        // 装備可否は本人と同じ。ステータス加算には召喚物の欄だけを使う。
        let bonus = |key: &str| {
            raw.stages
                .iter()
                .map(|s| {
                    s.token_attributes
                        .get(id)
                        .and_then(|attrs| attrs.get(key))
                        .copied()
                        .unwrap_or_default()
                })
                .collect()
        };
        module.atk_by_level = bonus("atk");
        module.cost_by_level = bonus("cost");
    }
    let is_atk_by_module_level = owner
        .modules
        .iter()
        .find(|m| owner.id == "char_003_kalts" && m.eq_type == "A")
        .map(|m| {
            m.talent_overrides_by_level
                .iter()
                .map(|overrides| {
                    overrides
                        .iter()
                        .find_map(|v| v.blackboard.get("atk").copied())
                        .unwrap_or_default()
                })
                .collect()
        })
        .unwrap_or_default();
    let advanced_atk = if id == "token_10020_ling_soul3" {
        Some(
            *skills
                .get_blackboard_by_level("sktok_ling_soul3")?
                .first()?
                .get("2.atk")?,
        )
    } else {
        None
    };
    let inspire_by_potential = if owner.id == "char_4195_radian" {
        let talent = owner.talents.get(1)?;
        (0..6)
            .map(|rank| {
                talent
                    .candidates
                    .iter()
                    .filter(|c| c.phase == 2 && c.potential_rank <= rank)
                    .max_by_key(|c| c.potential_rank)?
                    .blackboard
                    .get("atk")
                    .copied()
            })
            .collect::<Option<Vec<_>>>()?
    } else {
        vec![]
    };
    Some(CatalogSummon {
        id: token.id.clone(),
        name: token.name.clone(),
        phases: token
            .phases
            .iter()
            .map(|p| PhaseAtk {
                max_level: p.max_level,
                atk_min: p.min.atk,
                atk_max: p.max.atk,
            })
            .collect(),
        cost_by_elite: token.phases.iter().map(|p| p.max.cost).collect(),
        trap: owner.detail.sub_profession_id == "traper",
        skill_atk_by_level,
        modules,
        is_atk_by_module_level,
        advanced_atk,
        trap_scale_by_level,
        inspire_by_potential,
    })
}
