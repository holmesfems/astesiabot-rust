//! 攻撃力そのものを変える効果。付与斬撃の参照値にも入る。
use super::*;

pub(super) fn effects(id: &str, num: usize, bb: &Board, module: &str, level: usize) -> Vec<Effect> {
    let k = |key| get(bb, key);
    let atk = k("atk");
    let pct = |cond| effect(AtkPct, atk, cond);
    let stacks = |cond| pct(cond).stacks(k("max_stack_cnt"));
    let mut out = vec![];
    let main = match (id, num) {
        // シージXの本人追加分だけを残す。全体に効く分は buffers.yaml で解決する。
        ("112_siege", 1) if module == "X" && level >= 2 => pct(""),
        ("010_chen" | "103_angel" | "4102_threye", 2)
        | (
            "1039_thorn2" | "1050_chen3" | "118_yuki" | "120_hibisc" | "133_mm" | "172_svrash"
            | "192_falco" | "208_melan" | "210_stward" | "240_wyvern" | "260_durnar" | "281_popka"
            | "4004_pudd" | "4063_quartz" | "4163_rosesa" | "4236_tmslot" | "235_jesica"
            | "4032_provs",
            1,
        ) => pct(""),
        ("4217_makoto", 1) => pct("").gate("skill"),
        ("1049_catap2", 1) => effect(AtkPct, k("catap2_s[atk_equip].atk"), "消費したチャージ数")
            .stacks(3.)
            .gate("skill"),
        ("4009_irene", 2) => effect(AtkPct, atk * 2., "戦場に海の怪物あり").base(atk),
        ("4235_thumpy", 2) => effect(AtkFlat, atk, "侵蝕損傷の爆発回数").stacks(k("max_stack_cnt")),
        ("1028_texas2" | "214_kafka" | "411_tomimi", 1) | ("1032_excu2", 2) => {
            pct("").gate("skill")
        }
        ("1029_yato2", 2) => {
            out.push(pct("スキル終了後の効果時間内").gate("normal").key("after"));
            effect(AtkPct, atk + k("yato2_e_002[atk].atk"), "").gate("skill")
        }
        ("164_nightm", 1) => pct("").gate("s2"),
        ("1048_orchd2", 2) => pct("指定範囲に再配置後、効果時間内"),
        ("109_fmout", 1) => pct("攻撃力上昇を獲得"),
        ("149_scave", 1) | ("2013_cerber", 2) => pct("隣接4マスに味方なし"),
        ("155_tiger", 1) => effect(AtkPct, k("charge_on_evade.atk"), "回避後の次の攻撃"),
        ("173_slchan" | "4170_hdbell" | "493_firwhl", 1) => pct("未ブロック時"),
        ("215_mantic", 1) => pct("ステルス解除時の攻撃"),
        ("219_meteo" | "290_vigna", 1) => pct("会心発動"),
        ("230_savage", 1) => pct("隣接4マスに高台が2マス以上"),
        ("4193_lemuen", 2) if k("interval") == 15. => pct("配置から15秒経過"),
        ("341_sntlla", 1) | ("4193_lemuen", 2) => pct("配置から20秒経過"),
        ("356_broca", 1) => pct("2体以上ブロック中"),
        ("391_rosmon", 2) => pct("配置時に術師あり"),
        ("4011_lessng", 2) => pct("被ダメージ後の効果時間内"),
        ("4025_aprot2", 1) => pct("「ファントムと緋き貴石」内"),
        ("4051_akkord", 1) => pct("範囲内に他のオペレーターあり"),
        ("4062_totter", 1) => pct("範囲内にステルス中の敵あり"),
        ("4078_bdhkgt", 1) => pct("初回配置時"),
        ("4083_chimes", 1) => pct("HP50%以上"),
        ("4131_odda", 1) => pct("物理ダメージ累計30回達成"),
        ("4141_marcil", 1) => pct("魔力あり"),
        ("4226_veen", 1) => pct("転置エネルギーあり"),
        ("4229_aphris", 1) => pct("中継器を配置中"),
        ("4234_pedro", 1) => pct("範囲内に他のオペレーター2名以上"),
        ("430_fartth", 1) => pct("一定時間被ダメージなし"),
        ("437_mizuki", 2) => pct("範囲内にHP50%未満の敵あり"),
        ("472_pasngr", 2) => pct("隣接4マスに敵なし"),
        ("497_ctable", 1) => pct("敵をブロック中"),
        ("499_kaitou", 1) => pct("範囲内に壊死爆発中の敵あり"),
        // 同一素質の二段階強化。上位条件を満たしたときに下位分と足し合わせない。
        ("300_phenxi", 1) => {
            let lo = k("phenxi_t_1[peak_1].peak_performance.atk");
            let hi = k("phenxi_t_1[peak_2].peak_performance.atk");
            out.push(effect(AtkPct, lo, "勇猛（第1段階）").key("vigor"));
            effect(AtkPct, hi, "勇猛（第2段階）").key("vigorHigh")
        }
        ("1012_skadi2", 2) => {
            let prefix = if module == "Y" {
                "skadi2_e_003_t_2"
            } else {
                "skadi2_t_2"
            };
            out.push(
                effect(
                    AtkPct,
                    get(bb, &format!("{prefix}[atk][1].atk")),
                    "範囲内に他の味方",
                )
                .key("ally"),
            );
            effect(
                AtkPct,
                get(bb, &format!("{prefix}[atk][2].atk")),
                "範囲内にアビサル",
            )
            .key("abyssal")
        }
        ("1013_chen2", 2) => {
            effect(AtkPct, k("chen2_t_2[map].atk"), "水場あり").base(k("chen2_t_2[common].atk"))
        }
        ("348_ceylon", 1) => {
            let base = k("ceylon_t_1[common].atk");
            effect(AtkPct, base + k("ceylon_t_1[map].atk"), "水場あり").base(base)
        }
        ("4013_kjera", 1) => {
            effect(AtkPct, k("kjera_t_1[high].atk"), "範囲内に地面マス3つ以上").base(atk)
        }
        ("4187_graceb", 1) => effect(AtkPct, k("atk_bonus"), "神経損傷の爆発中に撃破").base(atk),
        ("431_ashlok", 1) => effect(AtkPct, k("ashlok_t_1.atk"), "隣接4マスがすべて地面").base(atk),
        ("1019_siege2", 1) => pct("範囲内の味方数").stacks(9.),
        ("1026_gvial2", 1) => {
            out.push(pct(""));
            effect(AtkPct, k("atk_add"), "ブロック数")
                .key("blocked")
                .stacks(5.)
        }
        ("1030_noirc2", 2) => pct("連続攻撃で獲得した回数").stacks(3.),
        ("1033_swire2", 1) => stacks("コスト消費回数"),
        ("137_brownb", 1) | ("4117_ray", 2) => stacks("同一対象への攻撃で獲得した回数"),
        ("2015_dusk", 1) => stacks("自身・小自在の撃破数"),
        ("2023_ling", 2) => stacks("召喚物の撃破・吸収・回収数"),
        ("202_demkni", 1) => stacks("配置時間による重複数"),
        ("349_chiave", 1) => pct("配置中のロボット数").stacks(12.),
        ("373_lionhd", 1) => pct("範囲内の敵数").stacks(k("max_valid_stack_cnt")),
        ("394_hadiya", 1) => stacks("コスト消費回数"),
        ("4040_rockr", 1) => stacks("配置時間による重複数"),
        ("4048_doroth", 2) => stacks("罠の発動数"),
        ("4145_ulpia", 2) => effect(AtkFlat, atk, "撃破数").stacks(k("max_stack_cnt")),
        ("4146_nymph", 2) => stacks("壊死損傷の爆発回数"),
        // モジュールで新設される条件（元の特殊強化が有効なスキルでは重ねない）。
        ("017_huang", 2) => {
            effect(AtkPct, k("huang_t_2[e_002_atk].atk"), "配置から30秒経過").gate("noSpecial")
        }
        ("450_necras", 1) if k("atk_duration") > 0. => pct("範囲内で敵撃破後の効果時間内"),
        // モジュールの強化説明にのみ記載された本人の攻撃力上昇。
        ("113_cqbw", 1) if module == "Y" && level >= 2 => effect(
            AtkPct,
            if level == 2 { 0.10 } else { 0.20 },
            "被ダメージなしで最大強化",
        ),
        ("147_shining", 2) if module == "X" && level >= 2 => {
            effect(AtkPct, if level == 2 { 0.15 } else { 0.25 }, "").gate("s2")
        }
        ("250_phatom", 1) if module == "Y" && level >= 2 => {
            effect(AtkPct, 0.10, "鏡映虚影を配置中")
        }
        ("4138_narant", 2) if module == "Y" && level >= 2 => effect(
            AtkPct,
            if level == 2 { 0.10 } else { 0.15 },
            "6秒間被ダメージなし",
        ),
        ("1047_halo2", 1) if module == "Y" && level == 3 => {
            effect(AtkPct, 0.12, "足止めによる強化が最大")
        }
        // 蓄水砲のデータには値がなく、S3特殊強化と同じモジュール記載値を使う。
        ("400_weedy", 2) if module == "X" && level >= 2 => {
            effect(AtkPct, if level == 2 { 0.15 } else { 0.20 }, "蓄水砲が隣接").gate("noSpecial")
        }
        ("1044_hsgma2", 2) | ("154_morgan", 1) => {
            effect(AtkPct, atk + k("min_atk"), "不屈の効果が最大")
        }
        ("136_hsguma", 1) => pct("ダメージ無効化後の効果時間内"),
        ("2014_nian", 2) => pct("消耗シールド数").stacks(3.),
        ("252_bibeak", 1) => stacks("撃破数"),
        ("4116_blkkgt", 2) if level > 0 => pct(""),
        ("4087_ines", 1) => effect(AtkFlat, k("steal_atk"), "奪取している敵数")
            .stacks(k("steal_atk_max") / k("steal_atk").max(1.)),
        ("4138_narant", 1) => {
            let max = k("attack@steal_atk_max") / k("attack@steal_atk").max(1.);
            out.push(
                effect(
                    DefDownFlat,
                    k("attack@steal_def"),
                    "この敵からの防御力奪取回数",
                )
                .stacks(max),
            );
            effect(AtkFlat, k("attack@steal_atk"), "攻撃力の奪取回数").stacks(max)
        }
        ("4164_tecno", 1) => pct("パペットダンサー配置中"),
        ("4177_brigid", 1) => pct("ダメージ累計16回達成"),
        ("421_crow", 1) => pct("撃破による強化が最大"),
        _ => return out,
    };
    out.push(main);
    out
}
