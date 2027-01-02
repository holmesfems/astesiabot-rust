import { buffEligible, computeTotal, findEntry } from "../engine.js";
import { escapeHtml as esc, fmtInt, fmtPct } from "../ui/dom.js";
import { buffLevelsState, catalog, formation, inspireStates, state } from "../ui/store.js";
import { buff, effect } from "./cards.js";

export function calculate(ids = formation.globalBuffIds) {
  return computeTotal(catalog, state.rows, state.enemy, ids, inspireStates(), buffLevelsState());
}

function chip(name, value, dim = false) {
  return `<span class="applied${dim ? " skipped" : ""}">${esc(name)} <b>${esc(value)}</b></span>`;
}

// 「計算式」を開いた本人だけ、式の「個別」「条件」などに含まれるバフを名前で示す。
export function buffBreakdown(i, calc = calculate()) {
  const r = calc.results[i];
  // 碁石・起爆・周囲術は本人のバフ込み攻撃力を使用。差分は実際に命中する子のダメージで比較する。
  const source = r.passive.ownerAttack != null ? calc.results[i-1] ?? r : r;
  const {row, op, breakdown, inspireApplied, specialAddPct, passive} = source;
  const entry = findEntry(op,row.entryIdx);
  const pieces = [];
  const inactive = [];
  const notes = new Set();
  if (row.selfPct) pieces.push(chip("自身の攻撃力", fmtPct(row.selfPct, 3) + "%"));
  if (row.buffPct) pieces.push(chip("追加の攻撃力", fmtPct(row.buffPct, 3) + "%"));
  if (row.buffFlat) pieces.push(chip("基礎攻撃力", row.buffFlat));
  if (specialAddPct) pieces.push(chip(entry.special?.label || "特殊強化", fmtPct(specialAddPct,3) + "%"));
  if (passive.atkPct) pieces.push(chip("素質・特性等の合計（勇猛込み）", fmtPct(passive.atkPct,3) + "%"));
  if (passive.atkFlat) pieces.push(chip("基礎攻撃力への固定補正", fmtInt(passive.atkFlat)));
  if (inspireApplied) pieces.push(chip(inspireApplied.sourceName, "鼓舞 +" + fmtInt(inspireApplied.amount)));
  for (const id of row.buffIds ?? []) {
    const b = buff(id);
    if (!b) continue;
    if (buffEligible(b, row, entry)) pieces.push(chip(b.name, effect(b)));
    else inactive.push(chip(b.name, "対象外", true));
  }
  for (const id of formation.globalBuffIds) {
    const b = buff(id);
    if (!b) continue;
    const applied = breakdown.appliedConditional.find(item => item.id === id);
    // 鼓舞などを通じた間接効果も、そのバフだけを外した場合と比べる。
    const without = calculate(formation.globalBuffIds.filter(x => x !== id));
    const delta = Math.round(r.rowDamage) - Math.round(without.results[i].rowDamage);
    if (!applied && delta) {
      pieces.push(chip(b.name, "間接効果"));
      notes.add("間接効果は鼓舞や他のメンバーを通じた変化です。");
    } else if (!applied) {
      inactive.push(chip(b.name, buffEligible(b,row,entry) ? "条件不成立" : "対象外", true));
    } else if (!applied.value) {
      inactive.push(chip(b.name, "未発動", true));
    } else if (!delta) {
      inactive.push(chip(b.name, effect(b,applied.value) + "（変化なし）", true));
      notes.add("「変化なし」は、そのバフだけを外しても表示ダメージが同じ場合です。");
    } else pieces.push(chip(b.name,effect(b,applied.value)));
  }
  return [pieces,inactive].filter(group => group.length)
    .map(group => `<div class="applied-line">${group.join("")}</div>`).join("") +
    [...notes].map(text => `<p class="footnote">${esc(text)}</p>`).join("");
}
