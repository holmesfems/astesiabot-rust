//! フレームキル計算機の「機械データ + 手動補正(overrides.yaml)」マージ層（★純粋ロジック。
//! bot にも api にも依存しない。`engine::recruit` / `engine::operator_cost_calc` と同じ
//! 位置付け）。
//!
//! 3層構成のうち3層目に相当する:
//! 1. 機械抽出できる生データ → `engine::external_source::operator_combat` +
//!    `engine::external_source::skill_data`(blackboard)
//! 2. 手動補正 → `overrides.rs`(`data/fk_kill_calc/overrides.yaml`)
//! 3. マージ → このモジュールの`build_catalog`

pub mod buffers;
mod conditional_source;
pub mod dto;
mod entry;
mod hit_groups;
mod inspire;
mod overrides;
pub mod passives;
mod skill_attack;
mod summons;
pub mod tags;
mod validate;

#[cfg(test)]
mod tests;

pub use dto::Catalog;
pub use overrides::{
    OverrideSpecial, OverrideStoneBoard, OverrideVariant, Overrides, OverridesMap,
};

use crate::engine::external_source::fk_data::{FkSheetData, FkSheetRow};
use crate::engine::external_source::operator_combat::{OperatorCombat, RawOperatorCombat};
use crate::engine::external_source::operator_data::OperatorData;
use crate::engine::external_source::skill_data::SkillData;
use crate::engine::fk_data_search::search::skill_id_by_num;
use dto::{CatalogModule, CatalogOperator, PhaseAtk, Valued};
use std::collections::HashMap;

use entry::{
    build_combined_entry, build_entry, resolve_multiplier_defaults, resolve_variant_multiplier,
    resolve_variant_self_atk_pct, to_special_dto, to_stone_board_dto,
};
use inspire::build_inspire_sources;
pub use validate::{
    validate_combined_variants, validate_inspire_sources, validate_override_level_fields,
    validate_overrides, validate_special_mul_multiplier, validate_special_requires_module,
    validate_stone_board,
};

/// `operator_combat::RawModuleCombat`一覧をカタログ表示用の`CatalogModule`一覧へ変換する
/// (`CatalogOperator.modules`/`InspireSource.modules`の両方から使う共通ロジック)。
fn to_catalog_modules(
    modules: &[crate::engine::external_source::operator_combat::RawModuleCombat],
) -> Vec<CatalogModule> {
    modules
        .iter()
        .map(|m| CatalogModule {
            id: m.eq_id.clone(),
            type_name: m.eq_type.clone(),
            name: m.name.clone(),
            atk_by_level: m.atk_by_level.clone(),
            cost_by_level: if m.stages.iter().any(|s| s.attributes.contains_key("cost")) {
                m.stages
                    .iter()
                    .map(|s| s.attributes.get("cost").copied().unwrap_or_default())
                    .collect()
            } else {
                Vec::new()
            },
            unlock_phase: m.unlock_phase,
            unlock_level: m.unlock_level,
        })
        .collect()
}

/// potentialRanks[0] は潜在2で解放。潜在1には補正がない。
fn cost_potential_by_rank(op: &RawOperatorCombat) -> [f64; 6] {
    let mut cost = [0.0; 6];
    for (i, rank) in op.detail.potentials.iter().take(5).enumerate() {
        cost[i + 1] = rank
            .modifiers
            .iter()
            .filter(|m| m.attribute == "COST" && m.formula == "ADDITION")
            .map(|m| m.value)
            .sum();
    }
    for i in 1..cost.len() {
        cost[i] += cost[i - 1];
    }
    cost
}

/// `operator_combat::RawPhaseAtk`一覧をDTO(`dto::PhaseAtk`)へ変換する
/// (`CatalogOperator.phases`/`InspireSource.phases`の両方から使う共通ロジック)。
fn to_phase_atk_dtos(
    phases: &[crate::engine::external_source::operator_combat::RawPhaseAtk],
) -> Vec<PhaseAtk> {
    phases
        .iter()
        .map(|p| PhaseAtk {
            max_level: p.max_level,
            atk_min: p.atk_min,
            atk_max: p.atk_max,
        })
        .collect()
}

/// fk_dataシートとゲームデータ側の表記ゆれ（全角/半角括弧、前後の空白）を吸収する。
/// fk_dataシートは「アーミヤ（前衛）」のように全角括弧を使うことがあるが、
/// operator_combat/operator_data側の名前（`operator_data.rs`の`build_patches`が
/// 組み立てる`"{元名}({職名})"`）は半角括弧なので、比較前に必ずこれを通す。
fn normalize_operator_name(name: &str) -> String {
    name.trim().replace('（', "(").replace('）', ")")
}

/// `build_catalog`の戻り値。fk_dataに載っているがoperator_combat/operator_dataで
/// 名前解決できなかったオペレーター名を`skipped`に集約し、カバレッジ確認に使えるようにする
/// (召喚物トークン等、そもそもオペレーターカタログに載らない名前がfk_dataに混ざることがある)。
pub struct CatalogBuild {
    pub catalog: Catalog,
    pub skipped: Vec<String>,
}

// FKシートの掲載有無に関係なく、付与元のS2から直接読む。
fn silverash_slash(ops: &OperatorData, skills: &SkillData) -> Option<Vec<dto::SlashLevel>> {
    let skill = ops.operators.get("char_1045_svash2")?.skills.get(1)?;
    let levels = skills.get_blackboard_by_level(&skill.skill_id)?;
    if levels.is_empty() {
        return None;
    }
    levels
        .iter()
        .map(|bb| {
            let multiplier = *bb.get("atk_scale")?;
            let stacks = *bb.get("max_stack_cnt")?;
            // 時刻が分かっているのは配置後33F・48Fの2撃まで。
            if multiplier <= 0.0 || !matches!(stacks, 1.0 | 2.0) {
                return None;
            }
            Some(dto::SlashLevel {
                multiplier,
                max_stacks: stacks as u32,
            })
        })
        .collect()
}

/// 戦闘データを持つ全員を収録し、FKシートの行をIDごとに元の順序で紐付ける。
pub fn build_catalog(
    fk: &FkSheetData,
    ops: &OperatorData,
    combat: &OperatorCombat,
    skills: &SkillData,
    overrides: &Overrides,
) -> CatalogBuild {
    let mut operators = Vec::new();
    let mut skipped = Vec::new();

    // 全角/半角括弧ゆれを吸収した名前 -> id の索引を先に1回だけ作る
    // (fk_dataの操作対象は100件超あるので、行毎に正規化しなくて済むようにする)。
    let normalized_name_to_id: HashMap<String, &str> = combat
        .name_to_id
        .iter()
        .map(|(n, id)| (normalize_operator_name(n), id.as_str()))
        .collect();

    let mut by_id: HashMap<&str, (&str, Vec<&FkSheetRow>)> = HashMap::new();
    for (name, rows) in &fk.by_operator {
        let Some(op_id) = normalized_name_to_id
            .get(&normalize_operator_name(name))
            .copied()
        else {
            skipped.push(name.clone());
            continue;
        };
        if !combat.operators.contains_key(op_id) || !ops.operators.contains_key(op_id) {
            skipped.push(name.clone());
            continue;
        }
        by_id
            .entry(op_id)
            .or_insert_with(|| (name, Vec::new()))
            .1
            .extend(rows);
    }

    for (op_id, combat_op) in &combat.operators {
        let op_id = op_id.as_str();
        let (name, rows) = by_id.remove(op_id).unwrap_or((&combat_op.name, Vec::new()));
        let skill_ids = ops
            .operators
            .get(op_id)
            .map(skill_id_by_num)
            .unwrap_or_default();
        let mut sources: Vec<_> = rows
            .into_iter()
            .map(|fk| entry::EntrySource {
                skill_num: fk.skill_num.clone(),
                fk: Some(fk),
            })
            .collect();
        for n in 1..=skill_ids.len() {
            let skill_num = n.to_string();
            if !sources.iter().any(|s| s.skill_num == skill_num) {
                sources.push(entry::EntrySource {
                    skill_num,
                    fk: None,
                });
            }
        }
        let operator_tags = tags::operator_tags(combat_op);
        let branch = combat_op.detail.sub_profession_id.as_str();
        let basic_damage_type = match combat_op.detail.damage_type.as_str() {
            // 通常攻撃属性欄が物理でも、非攻撃時は初期Hit数を0にする。
            _ if branch == "librator" || op_id == "char_376_therex" => None,
            "PHYSICAL" => Some(dto::DamageType::Physical),
            "MAGICAL" => Some(dto::DamageType::Arts),
            "HEAL" | "NONE" => None,
            _ => Some(tags::guess_damage_type(&combat_op.profession)),
        };

        let mut fk_entries = Vec::new();
        let mut skill_entries = Vec::new();
        let mut grouped_entries = Vec::new();
        // 特性・素質でスキル中に通常攻撃の属性が変わる職分。明示されたスキルの属性を優先。
        let skill_damage_type = match branch {
            "phalanx" | "artsprotector" => Some(dto::DamageType::Arts),
            "librator" => Some(dto::DamageType::Physical),
            "blessing" => None,
            _ if op_id == "char_411_tomimi" => Some(dto::DamageType::Physical),
            _ => basic_damage_type,
        };
        for row in &sources {
            let mut entries = Vec::new();
            let skill_id = skill_ids.get(row.skill_num.as_str()).copied();
            let item = skill_id.and_then(|id| skills.get(id));
            let info = skill_id
                .zip(item)
                .map(|(id, item)| skill_attack::info(id, item, skill_damage_type));
            let default_damage_type = skill_attack::damage_type(
                item,
                skill_damage_type
                    .or(basic_damage_type)
                    .unwrap_or_else(|| tags::guess_damage_type(&combat_op.profession)),
            );
            let blackboard = skill_id.and_then(|id| skills.get_blackboard(id));
            // スキルLv別blackboard(空Vecなら「無い」扱いに正規化する。levels.rsが
            // deserialize失敗時に空Mapを積むことがあるため、要素はあっても値が全部0の
            // ケースまでは弾かない=`values_by_level_for_key`が0.0フォールバックで処理する)。
            let blackboard_by_level = skill_id
                .and_then(|id| skills.get_blackboard_by_level(id))
                .filter(|v| !v.is_empty())
                .map(Vec::as_slice);
            let skill_label = skill_id
                .map(|id| skills.get_str(id))
                .filter(|s| !s.is_empty() && *s != "Missing")
                .map(str::to_string)
                .unwrap_or_else(|| row.skill_num.clone());

            let (default_multiplier, default_multiplier_by_level, multiplier_candidates) =
                resolve_multiplier_defaults(blackboard, blackboard_by_level);
            let num_levels = default_multiplier_by_level.len();
            let default_self_atk_pct_by_level = skill_attack::self_atk(item, num_levels);
            let default_self_atk_pct = default_self_atk_pct_by_level.last().copied().unwrap_or(0.0);
            let default_hits = info
                .as_ref()
                .and_then(|i| i.hits_by_level.last())
                .copied()
                .unwrap_or(1);

            // このエントリ(スキル単位)のタグ = オペレーター機械タグ + 弾薬スキル機械タグ
            // (`skill_data::is_ammo_skill`。skill_idが解決できないエントリ(素質行等)は
            // 対象外) + overrideの手動tags(加算。variantごとに追加できる)。
            let is_ammo = skill_id.map(|id| skills.is_ammo_skill(id)).unwrap_or(false);
            let mut entry_tags = operator_tags.clone();
            if is_ammo {
                entry_tags.push(tags::AMMO_SKILL_TAG.to_string());
            }
            if item.is_some_and(|s| s.sp_type == "INCREASE_WHEN_ATTACK") {
                entry_tags.push(tags::OFFENSIVE_SKILL_TAG.to_string());
            }
            if skill_id == Some("skchr_orchd2_2") {
                entry_tags.push("離陸可能".into());
            }

            let variants = overrides.variants_for(op_id, &row.skill_num);
            match variants {
                // 同じskill_num内でcombined:trueのバリアント群は「同時発生する
                // 複数ダメージパーツ」として1つのFkEntryにまとめる(選択肢を増やさない)。
                Some(variants) if !variants.is_empty() && variants[0].combined => {
                    entries.push(build_combined_entry(
                        row,
                        &skill_label,
                        variants,
                        &default_multiplier_by_level,
                        default_multiplier,
                        blackboard_by_level,
                        num_levels,
                        &multiplier_candidates,
                        &default_self_atk_pct_by_level,
                        default_self_atk_pct,
                        default_hits,
                        default_damage_type,
                        &entry_tags,
                        combat_op,
                        &mut skipped,
                        op_id,
                    ));
                }
                Some(variants) if !variants.is_empty() => {
                    for variant in variants {
                        let mut tags_for_variant = entry_tags.clone();
                        if let Some(extra) = &variant.tags {
                            tags_for_variant.extend(extra.iter().cloned());
                        }
                        let (multiplier, multiplier_by_level, multiplier_fixed) =
                            resolve_variant_multiplier(
                                variant,
                                &default_multiplier_by_level,
                                default_multiplier,
                                blackboard_by_level,
                                num_levels,
                            );
                        let (self_atk_pct, self_atk_pct_by_level, self_atk_pct_fixed) =
                            resolve_variant_self_atk_pct(
                                variant,
                                &default_self_atk_pct_by_level,
                                default_self_atk_pct,
                                blackboard_by_level,
                                num_levels,
                            );
                        // `mul_multiplier`(素質値テーブル参照)が実データに解決
                        // できない(talent_index範囲外)場合は、fk_dataのskipped/inspireのskippedと
                        // 同じ方針で`skipped`に記録した上でこの特殊強化を静かに落とす(ドリフト自体は
                        // `cargo test`の`validate_special_mul_multiplier`が検知する)。
                        let special = variant.special.as_ref().and_then(|s| {
                            match to_special_dto(s, combat_op) {
                                Some(dto) => Some(dto),
                                None => {
                                    skipped.push(format!("special:{op_id}/{}", row.skill_num));
                                    None
                                }
                            }
                        });
                        let mut entry = build_entry(
                            row,
                            skill_label.clone(),
                            variant.label.clone(),
                            multiplier,
                            multiplier_by_level,
                            multiplier_fixed,
                            multiplier_candidates.clone(),
                            self_atk_pct,
                            self_atk_pct_by_level,
                            self_atk_pct_fixed,
                            Valued::from_override(variant.hits, default_hits),
                            Valued::from_override(variant.damage_type, default_damage_type),
                            tags_for_variant,
                            special,
                            variant.note.clone(),
                        );
                        entry.default_module = variant.default_module.clone();
                        entry.stone_board = variant.stone_board.as_ref().and_then(|b| {
                            match to_stone_board_dto(b, combat_op) {
                                Some(dto) => Some(dto),
                                None => {
                                    skipped.push(format!("stone_board:{op_id}/{}", row.skill_num));
                                    None
                                }
                            }
                        });
                        entries.push(entry);
                    }
                }
                _ => {
                    entries.push(build_entry(
                        row,
                        skill_label.clone(),
                        None,
                        Valued::auto(default_multiplier),
                        default_multiplier_by_level,
                        false,
                        multiplier_candidates,
                        Valued::auto(default_self_atk_pct),
                        default_self_atk_pct_by_level,
                        false,
                        Valued::auto(default_hits),
                        Valued::auto(default_damage_type),
                        entry_tags,
                        None,
                        None,
                    ));
                }
            }
            // 段別選択は新しいスキル行。既存のFK番号と共有URLの派生名を保つ。
            if let Some(info) = &info {
                if let Some(grouped) =
                    hit_groups::build(info, &entries[0], blackboard_by_level, &mut skipped)
                {
                    grouped_entries.push(grouped);
                }
            }
            for (index, mut entry) in entries.into_iter().enumerate() {
                let variant = variants.and_then(|v| v.get(index));
                entry.skill = info.clone();
                if let (Some(skill), Some(v)) = (&mut entry.skill, variant) {
                    if let Some(scope) = v.scope {
                        skill.scope = scope;
                    } else if v.hits.is_some() {
                        skill.scope = if entry.hits.value == 0 {
                            dto::AttackScope::Manual
                        } else {
                            dto::AttackScope::Attack
                        };
                    }
                    if v.hits.is_some() {
                        skill.hits_by_level.clear();
                    }
                }
                if row.fk.is_some() && !variant.is_some_and(|v| v.skill_only) {
                    fk_entries.push(entry);
                } else {
                    entry.fk_num.clear();
                    entry.fk_err.clear();
                    entry.detail.clear();
                    entry.last_edited.clear();
                    skill_entries.push(entry);
                }
            }
        }

        skill_entries.extend(grouped_entries);
        let summons = summons::build(combat, skills, combat_op, &mut skipped);
        operators.push(CatalogOperator {
            summons,
            id: op_id.to_string(),
            name: name.to_owned(),
            basic_damage_type,
            tags: operator_tags,
            atk_base: combat_op.atk_base,
            atk_potential: combat_op.atk_potential,
            atk_potential_by_rank: combat_op.atk_potential_by_rank,
            cost_by_elite: combat_op.detail.phases.iter().map(|p| p.max.cost).collect(),
            cost_potential_by_rank: cost_potential_by_rank(combat_op),
            modules: to_catalog_modules(&combat_op.modules),
            passives: passives::build(combat_op),
            fk_entries,
            skill_entries,
            phases: to_phase_atk_dtos(&combat_op.phases),
            atk_trust_max: combat_op.atk_trust_max,
            skill_unlock_phase: combat_op.skill_unlock_phase.clone(),
        });
    }

    operators.sort_by(|a, b| a.name.cmp(&b.name));
    let silverash_slash = silverash_slash(ops, skills);
    if silverash_slash.is_none() {
        skipped.push("slash:char_1045_svash2/2".into());
    }
    let inspire_sources = build_inspire_sources(combat, ops, skills, &mut skipped);

    // 固定pct/flatのバフ(individual + 一部conditional)に、ゲームデータから動的解決した
    // conditional/individual(`source`付き)を続けて足す。fk_dataのskipped/inspireのskippedと
    // 同じ方針で、実データと不一致なバフは`skipped`に記録した上で静かに落とす
    // (`conditional_source::build_conditional_sourced_buffers`/
    // `build_individual_sourced_buffers`参照)。
    let mut buffers = buffers::global().to_vec();
    buffers.extend(conditional_source::build_conditional_sourced_buffers(
        combat,
        ops,
        skills,
        &mut skipped,
    ));
    buffers.extend(conditional_source::build_individual_sourced_buffers(
        combat,
        ops,
        skills,
        &mut skipped,
    ));

    CatalogBuild {
        catalog: Catalog {
            operators,
            silverash_slash,
            buffers,
            inspire_sources,
        },
        skipped,
    }
}
