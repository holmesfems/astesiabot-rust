// フレームキル計算機 — 計算式の表示。

import { FROZEN_RES_DOWN, findEntry, resolveStoneBoardValues } from "../engine.js";
import { escapeHtml, fmtInt, fmtPct, pctFactor, trimNum } from "./dom.js";

// フォーミュラ行: `691 ×(1 + 個別150%) × 400% = 6,910 /hit`。効いていない(0の)項は出さない。
// 鼓舞(flat種バフ + 鼓舞ソースからの加算の合計)は0でない時だけ足す(仕様どおり)。
// 混合スキル: パーツごとに1行ずつ式を組み立て、パーツが2つ以上ある時だけ
// 最後に合計行を足す(パーツを持たない通常行は従来通り1行のまま)。
export function renderFormulaLine(op, row, result) {
  const entry = findEntry(op, row.entryIdx);
  const { rowDamage, breakdown, specialAddPct, specialMulFactor, inspireApplied, parts, slashes, passive } = result;
  if (row.slashMode === "only" && row.slashDisabled) return "本人と斬撃がともにOFFのため、合計は <b>0</b> です。";
  const specialLabel = entry && entry.special ? entry.special.label : "";
  const pctPart = (excluded = 0) => pctFactor([
    ["自身", row.selfPct],
    ["素質・特性", passive.atkPct],
    [specialLabel, specialAddPct],
    ["個別", breakdown.individualPct],
    ["条件", breakdown.conditionalPct - excluded],
    ["その他", row.buffPct],
  ]);
  const flatTotal = breakdown.individualFlat + breakdown.conditionalFlat + (inspireApplied ? inspireApplied.amount : 0);
  const inspirePart = flatTotal !== 0 ? ` + 鼓舞${fmtInt(flatTotal)}` : "";
  const buffFlat = (row.buffFlat || 0) + passive.atkFlat;
  const stoneValues = entry && entry.stoneBoard ? resolveStoneBoardValues(op, entry, row) : null;
  if (!slashes.length && stoneValues && parts.every((d) => d.count === 0)) {
    return "発動する碁石がありません（隣に碁石があり、赤マスから2マス以内の碁石が発動します）";
  }
  const isMulti = parts.length > 1;

  const lines = parts.map((d, i) => {
    if (d.group && !d.group.on) {
      const reason = d.group.locked ? "SLv" + d.group.unlock + "で解放" : "OFF";
      return escapeHtml(d.label) + "（" + reason + "） = <b>0</b>";
    }
    if (d.inactive) return escapeHtml(d.inactive) + " = <b>0</b>";
    const type = { physical: "物理", arts: "術", true: "確定", elemental: "元素" }[d.dmgType];
    const partLabel = d.label ? `${d.label}（${type}） ` : stoneValues
      ? `${d.stacks}スタック: `
      : isMulti && entry && entry.parts && entry.parts[i] ? `${entry.parts[i].label}: ` : "";
    const partMultiplier = i === 0 || stoneValues ? row.multiplier : ((row.extraParts && row.extraParts[i - 1] && row.extraParts[i - 1].multiplier) ?? 0);
    const partHits = d.hits;
    const stackPart = stoneValues ? ` ×(1 + ${d.stacks}×${fmtPct(stoneValues.damagePerStack)}%)` : "";
    const special = specialMulFactor !== 1 ? ` × ${trimNum(specialMulFactor)}(${specialLabel})` : "";
    const passiveScale = passive.attackScale !== 1 ? ` × ${trimNum(passive.attackScale)}(素質・特性)` : "";
    const multiplierPart = d.label && !d.group ? `${fmtPct(d.multiplier, 3)}%` : `${fmtPct(d.baseMultiplier ?? partMultiplier, 3)}%${stackPart}${special}${passiveScale}`;
    // 鼓舞(固定値)は%適用後・倍率の前に足すので、鼓舞がある時は外側を括弧で囲んで
    // 「鼓舞にだけ倍率が掛かる」ように読めないようにする。
    const atkText = buffFlat !== 0 ? `(${fmtInt(d.atk)}${buffFlat > 0 ? "+" : "-"}${fmtInt(Math.abs(buffFlat))})` : fmtInt(d.atk);
    const atkPart = `${atkText}${pctPart(d.flightPct)}`;
    const beforeMultiplier = inspirePart ? `(${atkPart}${inspirePart})` : atkPart;
    const unit = stoneValues ? "個" : "hit";
    const source = d.sourceDef != null ? "敵防御" + trimNum(d.sourceDef)
      : passive.ownerAttack != null ? op.ownerName + "の攻撃力 " + trimNum(passive.ownerAttack)
      : d.referenceAtk != null ? "付与元の攻撃力" + trimNum(d.referenceAtk) : beforeMultiplier;
    const line1 = d.fixed ? `${partLabel}固定 ${fmtInt(d.final)}` : `${partLabel}${source} × ${multiplierPart} = ${fmtInt(d.final)} /${unit}`;
    const floorNote = d.atFloor ? `<span class="floor-note">（${fmtPct(d.floorRate)}%最低保証）</span>` : "";
    const frozen = result.enemy.frozen ? `（凍結 −${FROZEN_RES_DOWN}）` : "";
    const resist = d.dmgType === "physical" ? "実効防御" + trimNum(d.defEff) :
      d.dmgType === "arts" ? "実効術耐性" + trimNum(d.resEff) + frozen : "";
    const after = d.artsTaken ? `(${fmtInt(d.perHit)} + 術被ダメージ${trimNum(d.artsTaken)})` : fmtInt(d.perHit);
    const factor = d.damageFactor !== 1 ? ` × ${trimNum(d.damageFactor)}` : "";
    const line2 = stoneValues
      ? `→ ${resist}で 実ダメ ${after}${factor}/個 × ${d.count}個 = <b>${fmtInt(d.rowDamage)}</b> ${floorNote}`
      : `→ ${resist} 実ダメ ${after}${factor}/hit × ${partHits}Hit = <b>${fmtInt(d.rowDamage)}</b> ${floorNote}`;
    return `${escapeHtml(line1)}<br>${line2}`;
  });
  for (const d of slashes) {
    const reduced = d.atFloor ? " × 5%（最低保証）" : ` − 防御${trimNum(d.defEff)}`;
    const vuln = d.damageFactor !== 1 ? ` × ${trimNum(d.damageFactor)}（敵側補正）` : "";
    lines.push(`斬撃 ${d.frame}F（物理） (${trimNum(d.refAtk)} × ${fmtPct(d.multiplier)}%${reduced})${vuln} = <b>${fmtInt(d.rowDamage)}</b>`);
  }
  const rounded = [...parts, ...slashes].reduce((sum, d) => sum + Math.round(d.rowDamage), 0);
  const roundingHint = rounded === Math.round(rowDamage) ? "" : "（合計は丸め前の値で計算）";
  const totalLine = lines.length > 1 ? `<br>合計 = <b>${fmtInt(rowDamage)}</b>${roundingHint}` : "";
  return lines.join("<br>") + totalLine;
}
