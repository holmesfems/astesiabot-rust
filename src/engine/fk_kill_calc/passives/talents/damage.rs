//! 攻撃時の倍率、防御・術耐性への作用、軽減後倍率、独立した追加攻撃。
use super::super::Target;
use super::*;

pub(super) fn effects(id: &str, num: usize, bb: &Board, module: &str, level: usize) -> Vec<Effect> {
    let k = |key| get(bb, key);
    let scale = k("atk_scale");
    let dmg = k("damage_scale");
    let attack = |cond| effect(AttackScale, scale, cond);
    let damage = |cond| effect(DamageScale, dmg, cond);
    let pen = |cond| effect(DefIgnorePct, k("def_penetrate"), cond);
    let fixed = |cond| effect(DefIgnoreFlat, k("def_penetrate_fixed"), cond);
    let mut out = vec![];
    let main = match (id, num) {
        (
            "1021_kroos2" | "124_kroos" | "145_prove" | "196_sunbr" | "222_bpipe" | "243_waaifu"
            | "264_f12yin" | "283_midn" | "367_swllow" | "4023_rfalcn" | "4054_malist"
            | "4100_caper" | "4116_blkkgt",
            1,
        ) => attack("会心発動").gate("crit"),
        ("157_dagda", 1) => {
            let step = k("atk_up_each_time");
            if step > 0. {
                out.push(
                    effect(AttackScale, step, "グラスゴー隣接マスでの撃破数")
                        .key("criticalBonus")
                        .stacks(((k("atk_up_max_value") - scale) / step).ceil()),
                );
            }
            attack("会心発動")
        }
        ("340_shwaz", 1) => {
            out.push(effect(DefDownPct, -k("def"), "防御力低下中"));
            attack("素質発動").gate("crit")
        }
        ("225_haak", 1) => attack("攻撃力上昇を引いた時"),
        ("4123_ela", 2) => attack("素質発動・マイン効果中"),
        ("1043_leizi2", 1) => {
            out.push(effect(ExtraArts, k("atk_scale_t"), "落雷が命中").key("once"));
            effect(AttackScale, k("atk_scale[skill_up]"), "").gate("skill")
        }
        ("1043_leizi2", 2) => {
            effect(ExtraArts, k("atk_scale_t2"), "スキル発動時の落雷").key("once")
        }
        // 日本語の説明文は「通常攻撃時」だが、スキルの連射・着地・竜の一矢にも乗る。
        ("1048_orchd2", 1) => effect(
            AttackScale,
            k("power_attack_scale"),
            "初回スキル発動後の強化攻撃（50回）",
        )
        .default_on(),
        ("126_shotst" | "4027_heyak" | "503_rang", 1) => {
            attack("飛行ユニット").target(Target::Flying)
        }
        ("271_spikes" | "326_glacus", 1) => attack("ドローン"),
        ("158_milu", 1) => attack("遠距離攻撃ユニット").gate("noSpecial"),
        ("172_svrash", 1) if module == "X" && level >= 2 => {
            // 攻撃倍率はモジュールの説明文にのみ記載（blackboard は加算分だけ）。
            effect(
                AttackScale,
                if level == 2 { 1.10 } else { 1.15 },
                "エリート・ボス",
            )
        }
        ("2012_typhon", 2) => attack(if k("max_stack_cnt") > 1. {
            "対象への最初の2撃以内"
        } else {
            "対象への初撃"
        })
        .gate("skill"),
        ("4121_zuole", 2) => attack("素質発動"),
        ("204_platnm", 1) => effect(
            AttackScale,
            k("attack@max_atk_scale"),
            "攻撃間隔による強化が最大",
        ),
        ("272_strong", 1) => attack("感染生物"),
        ("306_leizi", 1) => attack("未ブロックの敵"),
        ("363_toddi", 1) => attack("サルカズ"),
        ("4017_puzzle", 1) => attack("敵のHP最大"),
        ("4104_coldst" | "455_nothin", 1) => attack("待機後の次の通常攻撃"),
        ("4110_delphn", 2) => {
            out.push(
                effect(Charge, k("times_2"), "悪兆渦流のサルカズ用チャージ").key("extraCharge"),
            );
            attack("悪兆渦流のサルカズ")
        }
        ("4165_ctrail", 1) => attack("離陸中"),
        ("423_blemsh", 2) => attack("睡眠中の敵"),
        ("4231_clemnt", 1) => effect(AttackScale, k("t1_atk_scale"), "物理攻撃で発動"),
        ("446_aroma", 1) => effect(AttackScale, dmg, "同じ敵への初回発動"),
        ("450_necras", 2) => effect(AttackScale, dmg, "敵HPがしきい値未満"),
        ("457_blitz", 1) => attack("スタン中の敵"),
        ("474_glady", 2) => attack("重量ランク3以下").target(Target::WeightAtMost3),
        ("4064_mlynar", 1) => effect(AttackScale, k("atk_scale_up"), "範囲内に敵3体以上")
            .base(k("atk_scale_base"))
            .gate("direct"),
        ("4088_hodrer", 1) => attack("スタン・バインド中の敵").base(k("atk_scale_2")),
        ("1035_wisdel", 1) => {
            out.push(effect(ExtraPhysical, k("attack@bomb_atk_scale"), "残影が爆発").key("once"));
            effect(AttackScale, k("attack@main_atk_scale"), "攻撃の主対象").gate("direct")
        }
        // 防御無視・術耐性無視・最低保証
        ("017_huang", 1) if module == "Y" && level >= 2 => effect(DefIgnoreFlat, 150., "HP50%以上"),
        ("458_rfrost", 1) if module == "Y" && level >= 2 => {
            effect(DefIgnoreFlat, if level == 2 { 80. } else { 120. }, "")
        }
        ("4055_bgsnow", 2) => {
            out.push(
                effect(
                    DefDownPct,
                    -k("bgsnow_token[def_down]_1.def"),
                    "タイプライターの防御低下中",
                )
                .key("typewriter"),
            );
            effect(
                DefDownPct,
                -k("bgsnow_token[def_down]_2.def"),
                if module == "X" && level >= 2 {
                    "防御低下中・本人が周囲8マス"
                } else {
                    "防御低下中・本人が隣接4マス"
                },
            )
            .key("typewriterNear")
        }
        ("1014_nearl2", 2) => pen(""),
        ("197_poca", 1) => {
            out.push(
                effect(ExtraPhysical, k("extra_atk_scale"), "重量ランク3以上")
                    .target(Target::WeightAtLeast3)
                    .key("defIgnorePct"),
            );
            pen("重量ランク3以上").target(Target::WeightAtLeast3)
        }
        ("2012_typhon", 1) => pen("連続攻撃の重複数").stacks(k("max_stack_cnt")),
        ("4009_irene", 1) => pen("防御無視発動").target(Target::GuaranteedVsFlying),
        ("4015_spuria", 1) => {
            out.push(attack("いずれかの素質効果が発動"));
            out.push(effect(ExtraHit, 1., "2回攻撃が発動"));
            pen("防御無視発動")
        }
        ("4043_erato", 1) => pen("睡眠中の敵"),
        ("4116_blkkgt", 2) => pen("戦慄中の敵"),
        ("4142_laios", 1) => pen("同名の敵を撃破済み"),
        ("106_franka", 1) => effect(DefIgnorePct, 1., "防御無視発動"),
        ("279_excu" | "391_rosmon" | "4125_rdoc", 1) => fixed(""),
        ("103_angel", 1) => fixed("防御無視の重複数").stacks(k("max_stack_cnt")),
        ("4036_forcer", 1) => fixed("重量ランク3以上").target(Target::WeightAtLeast3),
        ("427_vigil", 2) => fixed("狼の群れがブロック中の敵"),
        ("350_surtr", 1) | ("377_gdglow", 2) => {
            effect(ResIgnoreFlat, k("magic_resist_penetrate_fixed"), "")
        }
        ("134_ifrit", 1) => effect(ResDownPct, -k("magic_resistance"), ""),
        ("141_nights" | "4227_gallus", 1) => {
            effect(ResDownPct, -k("magic_resistance"), "術耐性低下中")
        }
        ("4025_aprot2", 2) => effect(ResDownPct, -k("magic_resistance"), "術耐性低下中"),
        ("4133_logos", 2) => {
            out.push(
                effect(
                    ArtsTakenFlat,
                    k("atk_addition"),
                    "術耐性低下・術被ダメージ増加中",
                )
                .key("mark"),
            );
            effect(
                ResDownFlat,
                -k("magic_resistance"),
                "術耐性低下・術被ダメージ増加中",
            )
            .key("mark")
        }
        ("144_red", 1) => effect(Floor, scale, ""),
        ("366_acdrop", 1) => effect(Floor, k("atk_scale_2"), "前方直線2マス").base(scale),
        // 軽減後に作用する効果。汎用脆弱は手入力の脆弱と最大値を採用する。
        ("4140_lasher", 1) => damage("機械の敵"),
        ("4151_tinman", 2) => effect(
            DamageScale,
            k("skill@damage_scale"),
            "錬金ユニットの範囲内の地上敵",
        )
        .gate("skill"),
        ("1019_siege2", 2) if module == "Y" && level >= 2 => effect(
            DamageScale,
            if level == 2 { 1.10 } else { 1.15 },
            "戦慄中の敵",
        ),
        ("1502_crosly", 2) => effect(PhysicalScale, dmg, "自身にダメージを与えていない地上の敵"),
        ("1051_headb2", 1) => {
            out.push(effect(
                ExtraPhysical,
                k("attack@splash_atk_scale"),
                "対象に高台が隣接",
            ));
            damage("特性の範囲物理攻撃")
        }
        ("2024_chyue", 1) => damage("第一素質の効果中"),
        ("297_hamoni", 1) => effect(DamageScale, scale, "ブロック中の敵"),
        ("4006_melnte", 1) => damage("2回目以降の発動").gate("skill"),
        ("4031_liesel", 1) => damage("ダメージ範囲内に敵3体以上"),
        ("4037_demetr", 1) => {
            out.push(
                effect(DefDownPct, -k("attack@def"), "防御力低下の重複数")
                    .stacks(k("attack@limited_stack_cnt"))
                    .gate("exceptS2"),
            );
            out.push(
                effect(DefDownPct, -k("attack@def"), "防御力低下の重複数")
                    .stacks(k("attack@s2_limited_stack_cnt"))
                    .gate("s2"),
            );
            effect(
                DamageScale,
                1. + k("max_add_on_scale"),
                "敵HP低下による強化が最大",
            )
        }
        ("405_absin", 1) => damage("敵HPがしきい値未満"),
        ("102_texas", 1) => damage("").gate("skill"),
        ("1027_greyy2", 1) => damage("足止め状態の敵"),
        ("311_mudrok", 2) => damage("サルカズ以外の敵"),
        ("4088_hodrer", 2) => effect(PhysicalScale, dmg, ""),
        ("4221_ju", 1) => damage("敵HP50%未満"),
        ("456_ash", 1) => effect(PhysicalScale, dmg, "閃光弾の効果中"),
        ("4098_vvana", 1) => effect(
            ArtsScale,
            1. + k("damage_scale_m") * k("super_scale"),
            "範囲内にエリート・ボスあり",
        )
        .base(1. + k("damage_scale_m")),
        ("4110_delphn", 1) => damage("敵HP80%以上"),
        ("4117_ray", 1) => effect(PhysicalScale, 1. + dmg, "サンドビーストの範囲内"),
        ("4155_talr" | "415_flint", 1) => damage("自身がブロックしていない敵"),
        ("416_zumama", 1) => effect(DamageScale, scale, "HP50%超"),
        ("4203_kichi", 1) => damage("撃破した敵の種類数").stacks(k("max_stack_cnt")),
        ("4218_aigis", 2) => effect(PhysicalScale, dmg, ""),
        ("4241_renatu", 1) => damage("範囲内に10秒超滞在"),
        ("4247_oxi", 1) => effect(ArtsScale, 1. + k("arcane_max"), "待機による強化が最大"),
        ("472_pasngr", 1) => effect(
            DamageScale,
            k("pasngr_t_1[enhance].damage_scale"),
            "敵HP80%以上で効果発動",
        ),
        // 追加ダメージは元の攻撃と別々に防御・術耐性を計算する。
        ("1038_whitw2", 1) => {
            out.push(effect(DroneCap, k("scale") - 1., "第1段階の上限上昇を獲得"));
            effect(DroneUnit, 1., "第3段階のユニット追加を獲得")
        }
        ("4047_pianst", 1) => effect(ExtraArts, scale, "被術攻撃時の反撃").key("counter"),
        ("4077_palico", 1) => effect(
            ExtraPhysical,
            k("attack@bomb_scale"),
            "爆弾の物理ダメージが発動",
        )
        .key("once"),
        ("4240_roland", 1) => effect(ExtraPhysical, scale, "マリー・アンを配置中"),
        ("4217_makoto", 2) => effect(ExtraTrue, scale, "身替り終了時の総攻撃1回分")
            .key("once")
            .gate("normal"),
        ("2015_dusk", 2) if module == "A" && level >= 2 => {
            effect(ExtraArts, 1., "統合戦略で小自在の追加術1回分").key("once")
        }
        ("003_kalts", 2) => effect(FlatTrue, k("value"), "Mon3tr撃破時").key("once"),
        ("1014_nearl2", 1) => effect(ExtraTrue, scale, "配置時の確定ダメージ")
            .key("deploy")
            .stacks(2.),
        ("1015_aglna2", 1) => effect(ExtraArts, k("atk_scale_hi"), "重量ランク3以下")
            .target(Target::WeightAtMost3)
            .base(k("atk_scale_lo")),
        ("1029_yato2", 1) => {
            if module == "Y" && level >= 2 {
                out.push(
                    effect(ArtsScale, 0.05, "術増幅の重複数")
                        .key("artsAmp")
                        .stacks(if level == 2 { 7. } else { 10. }),
                );
            }
            effect(ExtraArts, k("attack@atk_scale_1"), "")
        }
        ("1032_excu2", 1) if k("def_penetrate_fixed") > 0. => {
            effect(Followup, k("def_penetrate_fixed"), "追加攻撃発動").key("extraHit")
        }
        ("1032_excu2" | "185_frncat", 1) => effect(ExtraHit, 1., "追加攻撃発動"),
        ("1041_angel2", 1) => {
            effect(ExtraPhysical, k("aoe_atk_scale"), "弾薬消費による爆撃").key("once")
        }
        ("1040_blaze2" | "4081_warmy", 1) => {
            effect(ExtraElemental, k("ep_damage_scale"), "灼熱損傷の爆発").key("once")
        }
        ("1046_sbell2", 1) => {
            effect(ExtraArts, k("talent_magic_scale"), "積雪マス進入時").key("once")
        }
        ("2013_cerber", 1) if k("delta_atk_scale") > 0. => {
            let base = k("basic_atk_scale");
            let delta = k("delta_atk_scale");
            effect(ArtsFromDef, delta, "同一対象への連続攻撃")
                .base(base)
                .stacks(((k("max_atk_scale") - base) / delta).round())
        }
        ("2013_cerber", 1) => effect(ArtsFromDef, scale, ""),
        ("338_iris" | "4046_ebnhlz", 1) => {
            out.push(effect(Charge, k("times_2"), "エリート・ボス用チャージ").key("extraCharge"));
            effect(ChargeScale, scale, "")
        }
        ("376_therex", 1) => {
            effect(ExtraPhysical, k("damage_by_atk_scale"), "配置後の起爆").key("deploy")
        }
        ("377_gdglow", 1) => effect(ExtraArts, k("attack@atk_scale_2"), "浮遊ユニットの自爆")
            .key("once")
            .gate("skill"),
        ("4016_kazema", 1) => effect(ExtraArts, dmg, "身替り出現時").key("once"),
        ("4026_vulpis", 1) => effect(ExtraArts, scale, "追加術の効果時間内"),
        ("4046_ebnhlz", 2) => {
            out.push(effect(
                ExtraElemental,
                k("element_atk_scale"),
                "壊死損傷の爆発中",
            ));
            out.push(effect(ExtraArts, k("atk_scale_2"), "チャージ時の範囲攻撃").key("splash"));
            effect(ExtraArts, scale, "対象の周囲に他の敵なし")
        }
        ("4056_titi", 1) => effect(ExtraArts, k("extra_atk_scale"), "停止している敵"),
        ("4064_mlynar", 2) => {
            effect(ExtraTrue, scale, "カジミエーシュへの攻撃に反撃").key("counter")
        }
        ("4065_judge", 2) => effect(ExtraArts, scale, "バリア中の反撃").key("counter"),
        ("4080_lin", 1) => effect(ExtraArts, scale, "浄瑠壁破壊時").key("once"),
        ("4082_qiubai", 1) => {
            let value = bb.get("atk_scale_t").copied().unwrap_or(scale);
            out.push(effect(ExtraArts, value * k("value"), "足止めとバインド両方").key("both"));
            effect(ExtraArts, value, "足止め・バインド中の敵")
        }
        ("4133_logos", 1) => {
            out.push(effect(
                ExtraElemental,
                k("element_atk_scale"),
                "壊死損傷爆発中に追加攻撃が命中",
            ));
            effect(ExtraArts, scale, "追加の術攻撃が命中")
        }
        ("4152_morphs", 2) => {
            out.push(effect(ExtraArts, dmg, "カールトンの衝突1回分").key("tick"));
            effect(ResIgnoreFlat, k("pen_per_stack"), "術耐性無視の重複数")
                .stacks(k("morphs_t_2[penetrate].max_stack_cnt"))
        }
        ("4198_christ" | "4204_mantra", 1) => effect(ExtraElemental, scale, "麻痺発動").key("once"),
        ("420_flamtl", 1) => {
            out.push(
                effect(
                    AttackScale,
                    k("attack@atkscale_t1+.atk_scale"),
                    "回避後の次の通常攻撃",
                )
                .key("extraHit"),
            );
            effect(ExtraHit, 1., "回避後の次の通常攻撃")
        }
        ("4211_snhunt", 1) => effect(ExtraPhysical, scale, "発動時の裂雲獣の攻撃")
            .gate("skill")
            .key("once"),
        ("4220_kormr", 1) => {
            out.push(
                effect(ExtraArts, scale, "配置時の斬撃（1〜5撃目）")
                    .key("deploy")
                    .stacks(5.),
            );
            effect(ExtraArts, k("final_atk_scale"), "配置時の最終撃").key("once")
        }
        ("4246_dminon", 2) => effect(ExtraArts, scale, "撤退時の攻撃").key("once"),
        ("437_mizuki", 1) => effect(
            ExtraArts,
            k("attack@mizuki_t_1.atk_scale"),
            "追加攻撃の対象",
        ),
        ("445_wscoot", 1) => effect(ExtraPhysical, scale, "最大強化でスキル発動").gate("skill"),
        ("486_takila", 1) => effect(ExtraArts, scale, "被攻撃時の反撃")
            .key("counter")
            .gate("normal"),
        // 継続ダメージは単発計算に合わせて1回分だけ選べる。
        ("4010_etlchi", 1) => effect(FlatArts, k("magic_value"), "継続術1回分").key("tick"),
        ("291_aglina", 1) if module == "A" => {
            effect(ExtraArts, scale, "統合戦略で強制移動・浮遊中の1回分").key("tick")
        }
        ("1023_ghost2", 1) => effect(ExtraArts, scale, "身替り中の継続術1回分").key("tick"),
        ("2026_yu", 1) => effect(
            ExtraArts,
            k("yu_t_1[enemy].atk_scale"),
            "ブロック中の継続術1回分",
        )
        .key("tick"),
        ("4146_nymph", 1) => effect(
            ExtraElemental,
            k("element_atk_scale"),
            "壊死損傷爆発中の1回分",
        )
        .key("tick"),
        ("129_bluep", 1) => effect(FlatArts, k("poison_damage"), "毒1回分").key("tick"),
        ("245_cello", 2) => {
            effect(FlatElemental, k("damage_value"), "壊死損傷爆発中の1回分").key("tick")
        }
        ("346_aosta", 1) => effect(ExtraArts, scale, "未ブロックの敵に流血1回分").key("tick"),
        ("4244_tocka", 2) => {
            effect(ExtraArts, k("attack@t2_magic_atk_scale"), "継続術1回分").key("tick")
        }
        ("4246_dminon", 1) => effect(ExtraArts, scale, "領域内の継続術1回分").key("tick"),
        ("4247_oxi", 2) => effect(ExtraArts, k("field_atk_scale"), "足跡の継続術1回分").key("tick"),
        ("293_thorns", 1) => {
            out.push(
                effect(FlatArts, k("damage[normal]"), "毒1回分")
                    .key("tick")
                    .stacks(k("max_cnt")),
            );
            effect(FlatArts, k("damage[ranged]"), "毒1回分（遠距離攻撃の敵）")
                .key("tickHigh")
                .stacks(k("max_cnt"))
        }
        ("4132_ascln", 1) => effect(ExtraArts, k("atk_ratio"), "継続術1回分の重複数")
            .key("tick")
            .stacks(k("max_stack_cnt")),
        ("4137_udflow", 1) => {
            out.push(effect(FlatArts, k("damage"), "継続術1回分").key("tick"));
            effect(FlatArts, k("damage_seamonster"), "継続術1回分（海の怪物）").key("tickHigh")
        }
        ("4226_veen", 2) => effect(FlatArts, k("attack@value"), "継続術1回分の重複数")
            .key("tick")
            .stacks(k("attack@max_stack_cnt")),
        _ => return out,
    };
    out.push(main);
    out
}
