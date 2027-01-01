//! 1体に対する1回分をスキルデータから見積もる。対象数・チャージ数・弾薬数はHit数にしない。
//! 説明文だけでは判別できない派生や複合攻撃はoverrides.yamlを優先する。

use super::dto::{AttackScope, DamageType, SkillInfo};
use crate::engine::external_source::skill_data::{render_template, SkillItem};
use fancy_regex::Regex;
use std::sync::LazyLock;

pub(super) fn damage_type(item: Option<&SkillItem>, basic: DamageType) -> DamageType {
    let Some(item) = item else { return basic };
    let text = item.description.as_str();
    // 被ダメージ軽減だけで属性が切り替わらないよう、攻撃側の表現を調べる。
    let mentions = |words: &[&str]| words.iter().any(|w| text.contains(w));
    let physical = mentions(&[
        "物理ダメージを与",
        "物理ダメージを敵",
        "物理ダメージで",
        "物理範囲ダメージ",
        "範囲物理ダメージ",
        "物理攻撃に",
        "物理伤害",
    ]);
    let arts = mentions(&[
        "術ダメージを与",
        "術ダメージを敵",
        "術ダメージで",
        "術ダメージと",
        "術範囲ダメージ",
        "範囲術ダメージ",
        "術攻撃に",
        "法术伤害",
    ]);
    let pure = mentions(&["確定ダメージを与", "真实伤害"]);
    match (physical, arts, pure) {
        (true, false, false) => DamageType::Physical,
        (false, true, false) => DamageType::Arts,
        (false, false, true) => DamageType::True,
        _ => basic,
    }
}

pub(super) fn self_atk(item: Option<&SkillItem>, num_levels: usize) -> Vec<f64> {
    let Some(item) = item else {
        return vec![0.0; num_levels];
    };
    // 鼓舞比率や敵の攻撃力低下も同じキーを使う。配置斬撃にも効くため自己バフと分ける。
    if item.description.contains("鼓舞") || item.blackboard_by_level.is_empty() {
        return vec![0.0; num_levels];
    }
    let key = item
        .blackboard
        .keys()
        .find(|k| k.ends_with("[self].atk"))
        .map_or("atk", String::as_str);
    item.blackboard_by_level
        .iter()
        .map(|bb| bb.get(key).copied().unwrap_or_default().max(0.0))
        .collect()
}

fn scope(item: &SkillItem, basic: Option<DamageType>) -> AttackScope {
    use AttackScope::*;
    let text = item.description.as_str();
    let mentions = |words: &[&str]| words.iter().any(|w| text.contains(w));
    let scale = item.blackboard.keys().any(|k| {
        k.contains("atk_scale")
            || matches!(k.as_str(), "aoe_scale" | "dot_scale" | "aoe_damage_scale")
    });
    let damage = mentions(&[
        "ダメージを与",
        "ダメージを敵",
        "ダメージ与え",
        "攻撃力の",
        "攻撃力が",
        "連撃",
        "伤害",
    ]);
    if mentions(&["自身の防御力の", "移動距離に応じて確定ダメージ"]) && !text.contains("攻撃力の")
    {
        return Manual;
    }
    if mentions(&["治療行動にな", "治療行動を行い", "治療に変化"]) && !text.contains("ダメージを与")
    {
        return NoDamage;
    }
    if basic.is_none()
        && !mentions(&[
            "敵に",
            "攻撃対象に",
            "ダメージを与",
            "通常攻撃が対象",
            "術攻撃",
            "造成",
        ])
    {
        return NoDamage;
    }
    if scale
        && mentions(&["秒ごとに", "毎秒", "每秒"])
        && mentions(&["ダメージを与", "伤害"])
        && !mentions(&["回連続", "連撃"])
    {
        return Tick;
    }
    if scale && (damage || text.contains("ダメージを"))
        || mentions(&[
            "通常攻撃が確定",
            "攻撃が術",
            "攻撃が物理",
            "範囲物理攻撃",
            "範囲術攻撃",
            "確定ダメージを与",
        ])
    {
        return Attack;
    }
    if mentions(&["攻撃しなくな", "攻撃を停止", "停止攻击"])
        && !mentions(&["敵を攻撃しなく", "反撃を行う"])
    {
        // 回復量に「攻撃力の○%」を使う場合でも敵への攻撃とは限らない。
        return if mentions(&["ダメージを与", "ダメージで", "反撃", "造成"]) {
            Manual
        } else {
            NoDamage
        };
    }
    // 攻撃力や速度だけを強化するスキルは強化後の通常攻撃1回分。
    if (item.blackboard.keys().any(|k| {
        matches!(
            k.as_str(),
            "atk" | "attack_speed" | "base_attack_time" | "attack@max_target"
        )
    }) || mentions(&["通常攻撃が", "通常攻撃時", "連撃", "攻撃速度+", "攻撃力+"]))
        && item.blackboard.get("atk").is_none_or(|&v| v >= 0.0)
    {
        return Attack;
    }
    if mentions(&["ダメージを与", "伤害"]) {
        return Manual;
    }
    NoDamage
}

static MULTI_HIT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"([0-9]+)(?:回連続攻撃|回連続で|連撃|回攻撃(?:にな|し|$)|回与え|回ダメージを与え|回の斬撃を与え)").unwrap()
});

fn hit_counts(item: &SkillItem, scope: AttackScope) -> Vec<u32> {
    if matches!(scope, AttackScope::Manual | AttackScope::NoDamage) {
        return vec![0];
    }
    let Some(caps) = MULTI_HIT.captures(&item.description).ok().flatten() else {
        return Vec::new();
    };
    let Ok(n) = caps[1].parse::<u32>() else {
        return Vec::new();
    };
    // 連撃数がスキルLvで変化する場合（アーミヤS2等）。times単独では回数を判断しない。
    for key in ["attack@times", "times", "attack@s3_max_hit_num"] {
        if item.blackboard.get(key) == Some(&f64::from(n)) {
            let counts: Option<Vec<_>> = item
                .blackboard_by_level
                .iter()
                .map(|bb| {
                    let value = *bb.get(key)?;
                    (value > 0.0 && value.fract() == 0.0).then_some(value as u32)
                })
                .collect();
            if let Some(counts) = counts.filter(|v| !v.is_empty()) {
                return counts;
            }
        }
    }
    vec![n]
}

pub(super) fn info(id: &str, item: &SkillItem, basic: Option<DamageType>) -> SkillInfo {
    let scope = scope(item, basic);
    let passive_key = match id {
        "skchr_yato2_2" | "skchr_qiubai_3" | "skchr_mizuki_1" | "skchr_titi_2"
        | "skchr_blitz_2" => "talent_scale",
        "skchr_lisa_3" | "skchr_vodfox_1" => "scale_delta_to_one",
        "skchr_toledo_2" => "talent@s2_talent_scale",
        "skchr_ebnhlz_3" => "talent_scale_multiplier",
        "skchr_mlynar_3" => "trait_up",
        "skchr_nymph_2" => "element_atk_scale",
        "skchr_gdglow_1" | "skchr_gdglow_2" | "skchr_gdglow_3" | "skchr_kjera_2"
        | "skchr_whitw2_2" | "skchr_tmslot_2" => "attack@cnt",
        "skchr_headb2_3" => "splash_atk_scale_bonus",
        _ => "",
    };
    let ignore_def_by_level = item
        .blackboard
        .keys()
        .find(|k| {
            matches!(
                k.as_str(),
                "def_penetrate_fixed" | "attack@def_penetrate_fixed"
            )
        })
        .map(|k| {
            item.blackboard_by_level
                .iter()
                .map(|bb| bb.get(k).copied().unwrap_or_default())
                .collect()
        })
        .unwrap_or_default();
    SkillInfo {
        id: id.into(),
        // 古いSeedで未解決だった書式も現在のフォーマッタで埋める。
        description: if item.description.contains('{') {
            render_template(
                &item.description,
                &item.blackboard,
                item.levels.last().map(|l| l.duration),
            )
        } else {
            item.description.clone()
        },
        scope,
        hits_by_level: hit_counts(item, scope),
        ignore_def_by_level,
        // チューバイS3は特化前にキー自体がない。レベルを詰めず「補正なし」を残す。
        passive_scale_by_level: if passive_key.is_empty() {
            vec![]
        } else {
            item.blackboard_by_level
                .iter()
                .map(|b| b.get(passive_key).copied().unwrap_or_default())
                .collect()
        },
    }
}
