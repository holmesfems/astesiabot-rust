// 敵自身の設定は敵欄に集約。素質・スキル側は判定結果と、その欄への導線を表示する。
import { escapeHtml, fmtPct, showToast, trimNum } from "./dom.js";
import { catalog, formation, state } from "./store.js";
import { FROZEN_RES_DOWN, buffTarget, resolveEnemy } from "../engine.js";

export function resistanceText(e) {
  const base = trimNum(e.res);
  return e.frozen ? base + " → " + trimNum(Math.max(0, e.res - FROZEN_RES_DOWN)) : String(base);
}

export function weightText(e) {
  if (e.weight == null) return "未設定";
  return e.weight !== e.effectiveWeight ? e.weight + " → " + e.effectiveWeight : String(e.weight);
}

export function enemyReference(field, label, value = "", detail = "") {
  return `<button type="button" class="enemy-ref" data-action="focus-enemy" data-target="${field}"
    aria-label="${escapeHtml([label, value, detail, "敵の設定へ"].filter(Boolean).join("、"))}">
    <span>${escapeHtml(label)}<small>${escapeHtml(detail)}</small></span>${value ? `<b>${escapeHtml(value)}</b>` : ""}
    <span class="ref-arrow" aria-hidden="true">↗</span></button>`;
}

export function renderEnemySummary(e, showWeight = false) {
  const status = [e.weightless && "反重力", e.cold && "寒冷", e.frozen && "凍結", e.levitate ? "浮遊" : e.flying && "飛行"].filter(Boolean);
  const weight = showWeight || e.weight != null || e.weightless || e.weightlessSource ? `<span>重量 <b>${e.weight == null ? "—" : weightText(e)}</b></span>` : "";
  if (!weight && !status.length) return "";
  return `<span class="plate-effects">${weight}<span class="plate-status">${status.join("・")}</span></span>`;
}

export function renderTargetAttack(condition) {
  if (!condition) return "";
  const { field, label, manual, multiplier, inactive } = condition;
  const value = inactive ? "未発動" : (manual ? "手動 " : "倍率 ") + fmtPct(multiplier, 3) + "%";
  return enemyReference(field, label, value, inactive || (field === "frozen" ? "敵の凍結を設定" : "敵の飛行・浮遊を設定"));
}

export function buffRequirement(id) {
  if (!["gnosis_cold", "gnosis_frozen", "qanipalaat"].includes(id)) return null;
  return buffTarget(id, resolveEnemy(catalog, formation.rows, state.enemy));
}

export function renderBuffTarget(target) {
  if (!target) return "";
  return enemyReference(target.field, "敵の" + target.label, target.active ? "条件成立" : "未成立", "敵の状態を設定");
}

export function enemyStatusNote(e) {
  const notes = [];
  if (e.weightlessAuto && e.weightlessSource) notes.push(escapeHtml(e.weightlessSource));
  if (e.weightless) notes.push(e.weight == null ? "重量未設定" : "重量 " + weightText(e));
  if (e.frozen) notes.push("凍結で術耐性 " + resistanceText(e));
  if (e.levitate) {
    notes.push(e.effectiveWeight == null ? "浮遊中は飛行扱い" :
      e.effectiveWeight >= 4 ? "飛行扱い・浮遊時間は半減" : "飛行扱い・浮遊時間は通常");
  }
  return notes.map(note => `<span>${note}</span>`).join(" ");
}

export function renderEnemyStatus(e) {
  const button = (field, label, sub, disabled = "") => `<button type="button" class="status-choice"
    id="enemy-${field}" data-role="status" data-action="toggle-enemy-status" data-field="${field}"
    aria-pressed="${e[field]}"${disabled ? " disabled" : ""}>${label}<small>${disabled || sub}</small></button>`;
  return `<div class="enemy-status">
    <div class="status-head"><strong id="enemy-status-title" tabindex="-1">敵の状態</strong>
      <label><input type="checkbox" data-role="status" data-field="flying" id="enemy-flying" ${e.flying ? "checked" : ""}>飛行する敵</label>
    </div>
    <div class="status-choices">
      ${button("weightless","反重力", (e.weightlessAuto ? "自動" : "手動") + (e.weightless ? " ON" : " OFF"))}
      ${button("cold","寒冷","凍結前")}
      ${button("frozen","凍結","術耐性 −" + FROZEN_RES_DOWN, e.frozenImmune ? "凍結無効" : "")}
      ${button("levitate","浮遊","飛行扱い", e.levitateImmune ? "浮遊無効" : e.flying ? "飛行中" : "")}
    </div>
    <div class="status-foot"><span id="enemy-status-note">${enemyStatusNote(e)}</span>
      ${e.weightlessAuto ? "" : '<button type="button" class="chip" data-action="auto-weightless">反重力を自動に戻す</button>'}
    </div>
  </div>`;
}

let previousAuto;
let previousTarget;
let notice;

export function notifyWeightless(enemy, redraw) {
  const active = enemy.weightlessAuto && enemy.weightless;
  if (!active || previousTarget !== state.enemy) notice?.remove();
  // 復元時や再描画のたびに通知しない。複数の発生元がいても1回だけ。
  if (active && previousAuto === false && previousTarget === state.enemy) {
    notice?.remove();
    const message = enemy.weightlessSource.replace("（離陸中）","") + "で反重力を適用";
    notice = showToast(message, () => {
      state.enemy.weightless = false;
      redraw();
    });
  }
  previousAuto = active;
  previousTarget = state.enemy;
}
