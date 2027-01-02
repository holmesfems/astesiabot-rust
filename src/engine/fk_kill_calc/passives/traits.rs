use super::{effect, get, Board, Effect, Stat::*, Target};

pub(super) fn effects(branch: &str, bb: &Board, module: &str) -> Vec<Effect> {
    let k = |key| get(bb, key);
    let scale = k("atk_scale");
    let mut out = vec![];
    match branch {
        "sword" => out.push(effect(ExtraHit, 1., "").gate("normal")),
        "lord" => out.push(effect(AttackScale, scale, "遠距離攻撃").gate("ranged")),
        "reaperrange" => out.push(effect(AttackScale, scale, "正面横3マス").gate("front")),
        "instructor" => out.push(effect(AttackScale, scale, "自身がブロックしていない敵")),
        "tactician" => out.push(effect(AttackScale, scale, "援軍がブロック中の敵")),
        "hammer" => out.push(effect(
            AttackScale,
            k("attack@atk_scale_2"),
            "周囲の敵（巻き込み）",
        )),
        "hunter" => out.push(effect(AttackScale, scale, "")),
        "bombarder" => out.push(
            effect(ExtraPhysical, k("attack@append_atk_scale"), "余震が命中")
                .key("aftershock")
                .stacks(1. + k("attack@enable_third_attack")),
        ),
        "mystic" => out.push(effect(Charge, 1., "チャージ済み").stacks(k("times"))),
        "librator" => {
            let seconds = k("max_stack_cnt").max(1.);
            out.push(
                effect(AtkPct, k("atk") / seconds, "待機秒数")
                    .key("wait")
                    .stacks(seconds),
            );
        }
        "chain" => {
            let decay = bb.get("attack@chain.atk_scale").copied().unwrap_or(0.85);
            if decay < 1. {
                out.push(
                    effect(Jump, decay, "跳躍回数")
                        .stacks(k("attack@chain.max_target").max(k("attack@max_target")) - 1.),
                );
            }
        }
        "funnel" => {
            out.push(
                effect(Drone, k("delta_atk_scale"), "浮遊ユニットの先行命中数")
                    .base(k("init_atk_scale"))
                    .cap(k("max_atk_scale"))
                    .stacks(k("max_stack_cnt")),
            );
        }
        _ => {}
    }
    if !module.is_empty() {
        // 上記の特性そのものの強化は同じキーの差し替えで解決済み。追加分だけを扱う。
        for (stat, key) in [
            (DefIgnoreFlat, "def_penetrate_fixed"),
            (ResIgnoreFlat, "magic_resist_penetrate_fixed"),
        ] {
            if k(key) > 0. {
                out.push(effect(
                    stat,
                    k(key),
                    if module == "A" {
                        "統合戦略で効果発動"
                    } else {
                        ""
                    },
                ));
            }
        }
        let dmg = k("damage_scale");
        let atk = k("atk");
        match branch {
            // 吟遊者Xは説明文だけに数値があり、全段階で同じ。
            "bard" if module == "X" => {
                out.push(effect(AtkPct, 0.08, "攻撃範囲内に自身以外の味方2名以上"))
            }
            // 以下の5職分も、特性の数値は説明文だけにあり全段階で同じ。
            "siegesniper" if module == "X" => out
                .push(effect(AttackScale, 1.15, "重量ランク3以上").target(Target::WeightAtLeast3)),
            "merchant" if module == "Y" => {
                out.push(effect(AtkPct, 0.04, "コスト消費回数").stacks(5.))
            }
            "mercenary" if module == "X" => out.push(
                effect(AtkPct, 0.02, "消費したコスト")
                    .gate("skill")
                    .stacks(10.),
            ),
            "incantationmedic" if module == "Y" => {
                out.push(effect(DamageScale, 1.1, "攻撃範囲内に負傷した味方がいる"))
            }
            "skybreaker" if module == "X" => {
                out.push(effect(AttackScale, 1.1, "地上の敵").gate("skill"))
            }
            "lord" => out.push(effect(ExtraArts, k("atk_scale_m"), "")),
            "sword" if dmg > 1. => out.push(effect(DamageScale, dmg, "").gate("skill")),
            "fastshot" => {
                out.push(effect(AttackScale, scale, "飛行ユニット").target(Target::Flying))
            }
            "centurion" | "fearless" | "aoesniper" | "fortress" => {
                out.push(effect(AttackScale, scale, "ブロック中の敵"))
            }
            "crusher" if dmg > 1. => out.push(effect(DamageScale, dmg, "ブロック中の敵")),
            "artsprotector" => out.push(effect(ExtraArts, scale, "").gate("normal")),
            "hammer" => {
                out.push(effect(AttackScale, k("atk_scale_e"), "範囲内に敵3体以上").key("crowd"))
            }
            "executor" | "unyield" => out.push(effect(AtkPct, atk, "隣接4マスに味方なし")),
            "duelist" | "pioneer" => out.push(effect(AtkPct, atk, "敵をブロック中")),
            "dollkeeper" => out.push(effect(AtkPct, atk, "身替り中")),
            "alchemist" => out.push(effect(AttackScale, k("atk_up"), "錬金ユニット投擲時")),
            "primcaster" if dmg > 1. => out.push(effect(DamageScale, dmg, "元素爆発中の敵")),
            "soulcaster" => out.push(effect(AttackScale, scale, "召喚物がブロック中の敵")),
            "closerange" => out.push(effect(AttackScale, scale, "正面の敵")),
            "charger" => out.push(effect(AttackScale, scale, "敵HP40%未満")),
            "loopshooter" => out.push(effect(AttackScale, scale, "周囲8マスの敵")),
            "supportiveranger" => out.push(effect(AtkPct, atk, "範囲内の味方がスキル発動中")),
            "phalanx" if dmg > 0. => out.push(effect(
                DamageScale,
                1. + dmg,
                "範囲内の敵数が最大条件を満たす",
            )),
            "longrange" | "blastcaster" | "siegesniper" if dmg > 0. => {
                out.push(effect(DamageScale, 1. + dmg, "距離による補正が最大"))
            }
            "traper" => out.push(effect(AttackScale, scale, "強化された罠が発動")),
            _ => {}
        }
    }
    out.retain(|e| e.value > 0.);
    out
}
