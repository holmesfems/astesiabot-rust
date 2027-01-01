//! FK エントリの組み立て（機械データと手動補正のマージ）。

use super::conditional_source;
use super::dto::{DamageType, FkEntry, FkPart, MultiplierCandidate, Special, StoneBoard, Valued};
use super::{OverrideSpecial, OverrideStoneBoard, OverrideVariant};
use crate::engine::external_source::fk_data::FkSheetRow;
use crate::engine::external_source::operator_combat::RawOperatorCombat;
use indexmap::IndexMap;

pub(super) struct EntrySource<'a> {
    pub skill_num: String,
    pub fk: Option<&'a FkSheetRow>,
}

/// `overrides.yaml`の`special`(手動データ)をDTO(`dto::Special`)へ変換する。
/// `mul_multiplier`(素質値テーブル参照)が実データ(`op.talents`)に
/// 解決できない(talent_index範囲外)場合は`None`を返し、呼び出し側が`skipped`に記録する。
pub(super) fn to_special_dto(special: &OverrideSpecial, op: &RawOperatorCombat) -> Option<Special> {
    let mul_multiplier = match &special.mul_multiplier {
        Some(mm) => Some(conditional_source::build_talent_source(
            op, mm.talent, &mm.key,
        )?),
        None => None,
    };
    Some(Special {
        label: special.label.clone(),
        description: special.description.clone(),
        requires_module: special.requires_module.clone(),
        add_self_atk_pct_by_module_level: special.add_self_atk_pct_by_module_level,
        mul_multiplier,
    })
}

/// `overrides.yaml`の`stone_board`をDTOへ変換する。`talent`が範囲外なら`None`
/// (呼び出し側が`skipped`に記録する。`to_special_dto`と同じ方針)。
pub(super) fn to_stone_board_dto(
    board: &OverrideStoneBoard,
    op: &RawOperatorCombat,
) -> Option<StoneBoard> {
    let table = |key: &str| conditional_source::build_talent_source(op, board.talent, key);
    Some(StoneBoard {
        damage_per_stack: table(&board.damage_per_stack_key)?,
        res_pen_per_stack: table(&board.res_pen_per_stack_key)?,
        max_stacks: table(&board.max_stacks_key)?,
    })
}

#[allow(
    clippy::too_many_arguments,
    reason = "シートの1行と上書きの各要素から1エントリを組み立てるので引数が多い"
)]
pub(super) fn build_entry(
    row: &EntrySource<'_>,
    skill_label: String,
    variant_label: Option<String>,
    multiplier: Valued<f64>,
    multiplier_by_level: Vec<f64>,
    multiplier_fixed: bool,
    multiplier_candidates: Vec<MultiplierCandidate>,
    self_atk_pct: Valued<f64>,
    self_atk_pct_by_level: Vec<f64>,
    self_atk_pct_fixed: bool,
    hits: Valued<u32>,
    damage_type: Valued<DamageType>,
    tags: Vec<String>,
    special: Option<Special>,
    note: Option<String>,
) -> FkEntry {
    FkEntry {
        skill: None,
        skill_num: row.skill_num.clone(),
        skill_label,
        variant_label,
        fk_num: row.fk.map(|r| r.fk_num.clone()).unwrap_or_default(),
        fk_err: row.fk.map(|r| r.fk_err.clone()).unwrap_or_default(),
        detail: row.fk.map(|r| r.detail.clone()).unwrap_or_default(),
        last_edited: row.fk.map(|r| r.last_edited.clone()).unwrap_or_default(),
        multiplier,
        multiplier_by_level,
        multiplier_fixed,
        multiplier_candidates,
        self_atk_pct,
        self_atk_pct_by_level,
        self_atk_pct_fixed,
        hits,
        damage_type,
        tags,
        special,
        default_module: None,
        stone_board: None,
        note,
        parts: Vec::new(),
    }
}

/// 同じskill_num内の`combined: true`バリアント群を1つのFkEntryにまとめる。
/// トップレベルのmultiplier/multiplier_by_level/hits/damage_type等 = 先頭バリアント
/// (=パーツ0)。self_atk_pct/special/tags/default_module/noteも先頭バリアントのものを
/// 使う(2番目以降がこれらを持っていないことは`validate_combined_variants`が検証する)。
/// `variant_label`はパーツラベルを"+"で連結する(例: "物理+術")。
#[allow(
    clippy::too_many_arguments,
    reason = "シートの1行と上書きの各要素から1エントリを組み立てるので引数が多い"
)]
pub(super) fn build_combined_entry(
    row: &EntrySource<'_>,
    skill_label: &str,
    variants: &[OverrideVariant],
    default_multiplier_by_level: &[f64],
    default_multiplier: f64,
    blackboard_by_level: Option<&[IndexMap<String, f64>]>,
    num_levels: usize,
    multiplier_candidates: &[MultiplierCandidate],
    default_self_atk_pct_by_level: &[f64],
    default_self_atk_pct: f64,
    default_hits: u32,
    default_damage_type: DamageType,
    entry_tags: &[String],
    combat_op: &RawOperatorCombat,
    skipped: &mut Vec<String>,
    op_id: &str,
) -> FkEntry {
    let parts: Vec<FkPart> = variants
        .iter()
        .map(|variant| {
            let (multiplier, multiplier_by_level, multiplier_fixed) = resolve_variant_multiplier(
                variant,
                default_multiplier_by_level,
                default_multiplier,
                blackboard_by_level,
                num_levels,
            );
            FkPart {
                hit_group: None,
                label: variant.label.clone().unwrap_or_default(),
                multiplier,
                multiplier_by_level,
                multiplier_fixed,
                damage_type: Valued::from_override(variant.damage_type, default_damage_type),
            }
        })
        .collect();

    let head = &variants[0];
    let mut tags_for_head = entry_tags.to_vec();
    if let Some(extra) = &head.tags {
        tags_for_head.extend(extra.iter().cloned());
    }
    let (self_atk_pct, self_atk_pct_by_level, self_atk_pct_fixed) = resolve_variant_self_atk_pct(
        head,
        default_self_atk_pct_by_level,
        default_self_atk_pct,
        blackboard_by_level,
        num_levels,
    );
    let special = head
        .special
        .as_ref()
        .and_then(|s| match to_special_dto(s, combat_op) {
            Some(dto) => Some(dto),
            None => {
                skipped.push(format!("special:{op_id}/{}", row.skill_num));
                None
            }
        });
    let variant_label = Some(
        variants
            .iter()
            .filter_map(|v| v.label.clone())
            .collect::<Vec<_>>()
            .join("+"),
    );
    let head_part = parts[0].clone();

    let mut entry = build_entry(
        row,
        skill_label.to_string(),
        variant_label,
        head_part.multiplier,
        head_part.multiplier_by_level,
        head_part.multiplier_fixed,
        multiplier_candidates.to_vec(),
        self_atk_pct,
        self_atk_pct_by_level,
        self_atk_pct_fixed,
        // Hit数は全パーツ共通(1回の攻撃で全パーツが同時に出る)なので先頭バリアントの値だけを使う。
        Valued::from_override(head.hits, default_hits),
        head_part.damage_type,
        tags_for_head,
        special,
        head.note.clone(),
    );
    entry.default_module = head.default_module.clone();
    entry.parts = parts;
    entry
}

/// `blackboard_by_level`の各レベルから`key`の値を取り出した配列を作る(無ければ0.0で
/// 埋める)。`blackboard_by_level`自体が無ければ`num_levels`個(0なら1個)の0.0配列を返す
/// (「スキルLv別データが無い＝単一値のフォールバック」を1箇所に集約する)。
pub(super) fn values_by_level_for_key(
    blackboard_by_level: Option<&[IndexMap<String, f64>]>,
    key: &str,
    num_levels: usize,
) -> Vec<f64> {
    match blackboard_by_level {
        Some(levels) => levels
            .iter()
            .map(|lv| lv.get(key).copied().unwrap_or(0.0))
            .collect(),
        None => vec![0.0; num_levels.max(1)],
    }
}

/// 小数第4位に丸める(`self_atk_pct_factor`計算時の浮動小数ドリフト対策。
/// 例: `0.8 × 0.89`が`0.7119999999999999`のような値になっても`0.712`に正規化する)。
pub(super) fn round4(v: f64) -> f64 {
    (v * 10000.0).round() / 10000.0
}

/// 同一レベルの係数同士を組み合わせる。倍率や重複数を最大レベルで固定しない。
fn keyed_values(
    levels: Option<&[IndexMap<String, f64>]>,
    key: &str,
    factor_key: Option<&str>,
    num_levels: usize,
) -> Vec<f64> {
    let mut values = values_by_level_for_key(levels, key, num_levels);
    if let (Some(levels), Some(factor_key)) = (levels, factor_key) {
        for (v, level) in values.iter_mut().zip(levels) {
            *v = round4(*v * level.get(factor_key).copied().unwrap_or(1.0));
        }
    }
    values
}

/// バリアントの倍率(Valued値・スキルLv別配列・固定フラグ)を解決する。
/// `multiplier`(固定)/`multiplier_key`(そのスキルのblackboardキー名でスキルLvに追従)は
/// どちらか一方のみが指定されている前提(両方/どちらも無い場合の整合性は
/// `validate_override_level_fields`が検証し、ここではAutoへ安全にフォールバックする)。
pub(super) fn resolve_variant_multiplier(
    variant: &OverrideVariant,
    default_by_level: &[f64],
    default_value: f64,
    blackboard_by_level: Option<&[IndexMap<String, f64>]>,
    num_levels: usize,
) -> (Valued<f64>, Vec<f64>, bool) {
    if let Some(fixed) = variant.multiplier {
        return (Valued::manual(fixed), vec![fixed; num_levels.max(1)], true);
    }
    if let Some(key) = &variant.multiplier_key {
        let by_level = keyed_values(
            blackboard_by_level,
            key,
            variant.multiplier_factor_key.as_deref(),
            num_levels,
        );
        let value = by_level.last().copied().unwrap_or(default_value);
        return (Valued::manual(value), by_level, false);
    }
    (
        Valued::auto(default_value),
        default_by_level.to_vec(),
        false,
    )
}

/// バリアントのセルフATK%(Valued値・スキルLv別配列・固定フラグ)を解決する。
/// 固定・キー参照・係数のいずれか1つのみが指定されている前提。
pub(super) fn resolve_variant_self_atk_pct(
    variant: &OverrideVariant,
    default_by_level: &[f64],
    default_value: f64,
    blackboard_by_level: Option<&[IndexMap<String, f64>]>,
    num_levels: usize,
) -> (Valued<f64>, Vec<f64>, bool) {
    if let Some(fixed) = variant.self_atk_pct {
        return (Valued::manual(fixed), vec![fixed; num_levels.max(1)], true);
    }
    if let Some(key) = &variant.self_atk_pct_key {
        let by_level = keyed_values(
            blackboard_by_level,
            key,
            variant.self_atk_pct_factor_key.as_deref(),
            num_levels,
        );
        let value = by_level.last().copied().unwrap_or(default_value);
        return (Valued::manual(value), by_level, false);
    }
    if let Some(factor) = variant.self_atk_pct_factor {
        let by_level: Vec<f64> = default_by_level
            .iter()
            .map(|v| round4(v * factor))
            .collect();
        let value = by_level
            .last()
            .copied()
            .unwrap_or(round4(default_value * factor));
        return (Valued::manual(value), by_level, false);
    }
    (
        Valued::auto(default_value),
        default_by_level.to_vec(),
        false,
    )
}

/// blackboardから倍率のデフォルト値と候補一覧を作る。
///
/// デフォルト値の選定順序:
///   1. 厳密一致の`atk_scale`キーがあればその値
///   2. 無ければ、キーが`atk_scale`で終わる項目のうち、
///      キー名アルファベット順で最初のもの(例: `damage_by_atk_scale`、
///      `attack@s2.atk_scale`。後者は`attack@s2.magic_atk_scale`より
///      アルファベット順で先に来るため、物理側が選ばれる)
///   3. 段階別・継続ダメージなど既知の攻撃倍率。該当しなければ1.0。
///      脆弱・被ダメ軽減・元素ダメージにも使うdamage_scale系は候補にのみ残す。
///
/// (1敗のBlaze/Hornで実データ調査済み。詳細は`overrides.yaml`のコメント参照)。
///
/// 候補一覧はキーに"scale"を含む項目全部。順序は「選ばれたデフォルトのキーを先頭、残りは
/// キー名のアルファベット順」で、blackboardの挿入順に依存しない(`write_seed_file`がキーを
/// ソートするため、Seed経由と実fetch経由で挿入順が食い違う。テスト: `entry::tests`)。
pub(super) fn resolve_multiplier_defaults(
    blackboard: Option<&IndexMap<String, f64>>,
    blackboard_by_level: Option<&[IndexMap<String, f64>]>,
) -> (f64, Vec<f64>, Vec<MultiplierCandidate>) {
    let num_levels = blackboard_by_level
        .map(|levels| levels.len())
        .unwrap_or(1)
        .max(1);
    let Some(blackboard) = blackboard else {
        return (1.0, vec![1.0; num_levels], Vec::new());
    };
    let mut candidates: Vec<(String, f64)> = blackboard
        .iter()
        .filter(|(k, _)| k.contains("scale"))
        .map(|(k, v)| (k.clone(), *v))
        .collect();
    candidates.sort_by(|(a, _), (b, _)| a.cmp(b));

    let chosen_key: Option<String> = if blackboard.contains_key("atk_scale") {
        Some("atk_scale".to_string())
    } else {
        candidates
            .iter()
            .map(|(k, _)| k.as_str())
            .find(|k| {
                k.ends_with("atk_scale") && !k.ends_with("kill_atk_scale") && blackboard[*k] > 0.0
            })
            .or_else(|| {
                candidates.iter().map(|(k, _)| k.as_str()).find(|k| {
                    let key = k.strip_prefix("attack@").unwrap_or(k);
                    matches!(
                        key,
                        "atk_scale_s1"
                            | "atk_scale_s2"
                            | "atk_scale_s3"
                            | "atk_scale_1"
                            | "atk_scale_3"
                            | "atk_scale_base"
                            | "aoe_scale"
                            | "aoe_damage_scale"
                            | "critical_damage_scale"
                            | "dot_scale"
                    )
                })
            })
            .map(str::to_string)
    };

    let default_multiplier = match &chosen_key {
        Some(key) => blackboard.get(key.as_str()).copied().unwrap_or(1.0),
        None => 1.0,
    };

    if let Some(key) = &chosen_key {
        if let Some(pos) = candidates.iter().position(|(k, _)| k == key) {
            let picked = candidates.remove(pos);
            candidates.insert(0, picked);
        }
    }

    let default_multiplier_by_level = match &chosen_key {
        Some(key) => values_by_level_for_key(blackboard_by_level, key, num_levels),
        None => vec![1.0; num_levels],
    };
    let multiplier_candidates: Vec<MultiplierCandidate> = candidates
        .into_iter()
        .map(|(key, _)| {
            let values_by_level = values_by_level_for_key(blackboard_by_level, &key, num_levels);
            MultiplierCandidate {
                key,
                values_by_level,
            }
        })
        .collect();

    (
        default_multiplier,
        default_multiplier_by_level,
        multiplier_candidates,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bb(pairs: &[(&str, f64)]) -> IndexMap<String, f64> {
        pairs.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    fn keys(c: &[MultiplierCandidate]) -> Vec<&str> {
        c.iter().map(|c| c.key.as_str()).collect()
    }

    #[test]
    fn exact_atk_scale_wins_over_suffix_keys() {
        let b = bb(&[
            ("attack@s2.atk_scale", 2.0),
            ("atk_scale", 1.5),
            ("damage_scale", 3.0),
        ]);
        let (value, by_level, _) = resolve_multiplier_defaults(Some(&b), None);
        assert_eq!(value, 1.5);
        // スキルLv別データが無いときは単一値の0.0配列(`values_by_level_for_key`の約束)。
        assert_eq!(by_level, vec![0.0]);
    }

    #[test]
    fn without_exact_key_alphabetically_first_suffix_key_is_chosen() {
        // 挿入順では magic が先だが、アルファベット順で `attack@...` が先に選ばれる。
        let b = bb(&[
            ("attack@s2.magic_atk_scale", 2.5),
            ("attack@s2.atk_scale", 1.8),
            ("zzz_damage_scale", 9.0),
        ]);
        let (value, _, candidates) = resolve_multiplier_defaults(Some(&b), None);
        assert_eq!(value, 1.8);
        assert_eq!(candidates[0].key, "attack@s2.atk_scale");
    }

    #[test]
    fn no_matching_suffix_defaults_to_one_but_lists_candidates() {
        let b = bb(&[("talent_scale", 2.0), ("atk", 100.0)]);
        let (value, by_level, candidates) = resolve_multiplier_defaults(Some(&b), None);
        assert_eq!(value, 1.0);
        assert_eq!(by_level, vec![1.0]);
        assert_eq!(keys(&candidates), vec!["talent_scale"]);
    }

    #[test]
    fn missing_blackboard_gives_defaults_and_no_candidates() {
        let levels = vec![bb(&[("atk_scale", 1.0)]), bb(&[("atk_scale", 2.0)])];
        let (value, by_level, candidates) = resolve_multiplier_defaults(None, Some(&levels));
        assert_eq!(value, 1.0);
        assert_eq!(by_level, vec![1.0, 1.0]);
        assert!(candidates.is_empty());
    }

    #[test]
    fn candidate_order_is_chosen_first_then_alphabetical_regardless_of_input_order() {
        // `a_scale` は `atk_scale` よりアルファベット順で先。デフォルト(atk_scale)が先頭に来る。
        let forward = bb(&[("a_scale", 1.0), ("atk_scale", 2.0), ("z_scale", 3.0)]);
        let reversed = bb(&[("z_scale", 3.0), ("atk_scale", 2.0), ("a_scale", 1.0)]);
        let (_, _, c1) = resolve_multiplier_defaults(Some(&forward), None);
        let (_, _, c2) = resolve_multiplier_defaults(Some(&reversed), None);
        assert_eq!(keys(&c1), vec!["atk_scale", "a_scale", "z_scale"]);
        assert_eq!(keys(&c1), keys(&c2));
    }

    #[test]
    fn candidate_order_is_alphabetical_when_no_default_is_chosen() {
        let b = bb(&[("z_scale", 1.0), ("b_scale", 1.0), ("a_scale", 1.0)]);
        let (_, _, c) = resolve_multiplier_defaults(Some(&b), None);
        assert_eq!(keys(&c), vec!["a_scale", "b_scale", "z_scale"]);
    }

    #[test]
    fn only_scale_keys_are_candidates_with_zero_filled_by_level_values() {
        let b = bb(&[("atk_scale", 1.0), ("atk", 5.0), ("other_scale", 4.0)]);
        let levels = vec![
            bb(&[("atk_scale", 1.0), ("other_scale", 4.0)]),
            bb(&[("atk_scale", 1.2)]),
            bb(&[("atk_scale", 1.4), ("other_scale", 6.0)]),
        ];
        let (value, by_level, candidates) = resolve_multiplier_defaults(Some(&b), Some(&levels));
        assert_eq!(value, 1.0);
        assert_eq!(by_level, vec![1.0, 1.2, 1.4]);
        assert_eq!(keys(&candidates), vec!["atk_scale", "other_scale"]);
        assert_eq!(candidates[0].values_by_level, vec![1.0, 1.2, 1.4]);
        // 2レベル目に other_scale が無いので 0.0 で埋まる。
        assert_eq!(candidates[1].values_by_level, vec![4.0, 0.0, 6.0]);
    }

    #[test]
    fn self_atk_pct_factor_scales_the_default_value_when_no_levels_exist() {
        let variant = OverrideVariant {
            self_atk_pct_factor: Some(2.0),
            ..Default::default()
        };
        let (value, by_level, fixed) = resolve_variant_self_atk_pct(&variant, &[], 1.5, None, 10);
        assert_eq!(value.value, 3.0);
        assert!(by_level.is_empty());
        assert!(!fixed);
    }
}
