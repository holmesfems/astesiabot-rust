// 敵の素の数値と状態は編成で共有する。編成から求めるものは保存せず毎回解決する。
import { findEntry, findOperator, resolveMultiplierAtLevel, valueAtLevel } from "./entry.js";
import { airborne } from "./buff_rules.js";
import { effectiveElite } from "./stats.js";

export function enemyWeight(value) {
  return Number.isFinite(value) ? Math.min(99, Math.round(value)) : null;
}

function weightlessSource(catalog, rows) {
  for (const row of rows) {
    if (row.slashMode === "only" || !["char_1015_aglna2", "char_291_aglina"].includes(row.opId)) continue;
    const op = findOperator(catalog, row.opId);
    const entry = findEntry(op, row.entryIdx);
    if (!entry) continue;
    if (entry.skill?.id === "skchr_aglina_3") return op.name + " S3";
    // 予願の第1素質は昇進1から。対象は攻撃範囲内と仮定し、離陸の手動変更にも従う。
    if (op.id === "char_1015_aglna2" && effectiveElite(op, row) >= 1 && airborne(row, entry)) {
      return op.name + (entry.skill ? " S" + entry.skillNum : "") + "（離陸中）";
    }
  }
  return null;
}

export function resolveEnemy(catalog, rows, enemy) {
  const weight = enemyWeight(enemy.weight);
  const source = weightlessSource(catalog, rows);
  const auto = typeof enemy.weightless !== "boolean";
  const weightless = auto ? !!source : enemy.weightless;
  const flying = enemy.flying === true;
  const levitate = enemy.levitate === true && !enemy.levitateImmune && !flying;
  const frozen = enemy.frozen === true && !enemy.frozenImmune;
  return {
    ...enemy, weight, weightless, weightlessAuto: auto, weightlessSource: source,
    // 重量ランクに下限はない。重量0なら反重力で −1、未設定なら判定を保留する。
    effectiveWeight: weight == null ? null : weight - Number(weightless),
    flying, levitate, inAir: flying || levitate, frozen, cold: !frozen && enemy.cold === true,
  };
}

// 全体バフの選択は発生元（範囲など）の指定。敵側の条件を満たした場合だけ乗せる。
export function buffTarget(id, enemy) {
  if (id === "gnosis_cold") return {field:"cold", label:"寒冷", active:!!enemy.cold};
  if (id === "gnosis_frozen") return {field:"frozen", label:"凍結", active:!!enemy.frozen};
  if (id === "qanipalaat") return {field:"flying", label:"飛行・浮遊", active:!!enemy.inAir};
  return null;
}

// 閾値が両方とも3なので、重量3では「以下」と「以上」の両方が成立する。
// 未設定は普通の重量0と区別し、成立時の追加効果を仮定しない。
export function targetCondition(key, enemy) {
  const weight = enemy?.effectiveWeight;
  switch (key) {
    case "weightAtMost3": return weight != null && weight <= 3;
    case "weightAtLeast3": return weight != null && weight >= 3;
    case "flying": return !!enemy?.inAir;
    case "guaranteedVsFlying": return enemy?.inAir ? true : null;
    default: return null;
  }
}

// 状態で変わる1撃。入力した基準倍率は保存したまま、計算に使う値だけ切り替える。
// カッターの旧「飛行」行も同じ候補表を使い、2倍を二度掛けしない。
export function targetAttack(entry, row, enemy) {
  const id = entry?.skill?.id;
  if (!["skchr_aurora_2", "skchr_gnosis_3", "skchr_cutter_2"].includes(id) || row.slashMode === "only") return null;
  const base = resolveMultiplierAtLevel(entry, row.skillLevel);
  const manual = Math.abs(row.multiplier - base) >= 1e-9;
  if (id === "skchr_cutter_2") {
    const factor = key => valueAtLevel(entry.multiplierCandidates?.find(c => c.key === key)?.valuesByLevel, row.skillLevel);
    const ground = factor("atk_scale");
    const air = factor("cutter_s_2[drone].atk_scale");
    const multiplier = manual || !ground || !air ? row.multiplier : ground * (enemy.inAir ? air : 1);
    return { field:"flying", manual, multiplier, label: enemy.levitate ? "浮遊中・飛行扱い" : enemy.flying ? "飛行" : "地上" };
  }
  const final = id === "skchr_gnosis_3";
  return {
    field:"frozen", manual, multiplier: !final && !enemy.frozen && !manual ? 1 : row.multiplier,
    label: (final ? "終了時の一撃・" : "") + (enemy.frozen ? "凍結中" : "凍結なし"),
    inactive: final && !enemy.frozen ? "終了時の一撃は凍結した敵のみ" : null,
  };
}
