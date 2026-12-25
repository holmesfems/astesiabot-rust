// フレームキル計算機 — ページの組み立て: 敵欄・全体バフ・選んだオペレーターの欄・判定欄・render/renderLive。

import {
  computeInspireSource,
  computeTotal,
  describeSuggestion,
  findEntry,
  findOperator,
  findSingleTargetConflicts,
  suggest,
} from "../engine.js";
import { renderConditionalSourceCard } from "./buff_view.js";
import { renderDeck, renderPlate, rowColor, rowPlainSummary, withDeckScroll } from "./deck_view.js";
import { $, escapeHtml, fmtInt, fmtPct, trimNum, withPreservedFocus } from "./dom.js";
import { renderFormulaLine } from "./formula_view.js";
import { renderInspireResultBlock, renderInspireSourceCard } from "./inspire_view.js";
import {
  fieldBadges,
  operatorDatalist,
  renderAutoSummaryDynamic,
  renderModuleUnusableHint,
  renderRowExpanded,
} from "./row_view.js";
import { renderStagePicked, renderStagePicker } from "./stage_view.js";
import {
  buffLevelsState,
  buffPanelOpen,
  catalog,
  enemyOpen,
  expandedIdx,
  inspireStates,
  saveState,
  sourceCfg,
  state,
  verdictSuggestOpen,
} from "./store.js";

/* ---------------- 描画: 敵セクション ---------------- */

function renderEnemy() {
  const e = state.enemy;
  return `
  <section id="enemy-section" aria-label="敵">
    ${renderStagePicker()}
    <div class="grid3">
      <label>HP<input type="number" id="enemy-hp" data-role="enemy" data-field="hp" data-idx="" value="${e.hp}" min="0"></label>
      <label>防御<input type="number" id="enemy-def" data-role="enemy" data-field="def" data-idx="" value="${e.def}" min="0"></label>
      <label>術耐性<input type="number" id="enemy-res" data-role="enemy" data-field="res" data-idx="" value="${e.res}" min="0" max="100"></label>
    </div>
    <details id="enemy-debuffs">
      <summary>敵へのデバフ（全員に適用）</summary>
      <div class="grid2">
        <label>防御 -固定<input type="number" data-role="enemy" data-field="defFlat" data-idx="" value="${e.defFlat}"></label>
        <label>防御 -%<input type="number" data-role="enemy" data-field="defPct" data-idx="" value="${fmtPct(e.defPct, 3)}"></label>
        <label>術耐性 -固定<input type="number" data-role="enemy" data-field="resFlat" data-idx="" value="${e.resFlat}"></label>
        <label>脆弱 +%<input type="number" data-role="enemy" data-field="vulnPct" data-idx="" value="${fmtPct(e.vulnPct, 3)}"></label>
      </div>
    </details>
  </section>`;
}

/* ---------------- 描画: 札の下の欄 ---------------- */

// 全体バフ(条件付き)と鼓舞。
function renderGlobalBuffs() {
  const conditional = (catalog.buffers || []).filter((b) => b.scope.type === "conditional");
  // 固定値(pct/flat)のconditionalは従来どおりチップ1行に並べ、`source`付き
  // (ゲームデータから動的解決するもの)は選択軸を出せるカード形式にする。
  const fixedConditional = conditional.filter((b) => !b.source);
  const sourcedConditional = conditional.filter((b) => b.source);
  const onIds = state.globalBuffIds || [];
  const chips = fixedConditional
    .map((b) => {
      const on = onIds.includes(b.id);
      const pctLabel = b.kind === "pct" ? `+${fmtPct(b.value)}%` : `+${trimNum(b.value)}`;
      const targetLabel = b.scope.targetTags.join("/");
      return `<button type="button" class="chip" data-action="toggle-global-buff" data-buff-id="${escapeHtml(b.id)}" aria-pressed="${on}">${escapeHtml(b.name)} ${escapeHtml(targetLabel)} ${pctLabel}</button>`;
    })
    .join("");
  const sourcedHtml = sourcedConditional.map((b) => renderConditionalSourceCard(b)).join("");

  const inspireSources = catalog.inspireSources || [];
  const singleConflicts = findSingleTargetConflicts(catalog, state.rows, inspireStates(), buffLevelsState());
  const inspireHtml = inspireSources.length
    ? `<div class="inspire-block"><h3 class="inspire-heading">鼓舞</h3>${inspireSources.map((s) => renderInspireSourceCard(s, singleConflicts)).join("")}</div>`
    : "";

  return `
  <section class="panel" id="global-buffs-section">
    <h2>全体バフ</h2>
    <p class="field-hint">条件に合うオペレーター全員に掛かります。</p>
    <div class="chip-row">${chips}</div>
    ${sourcedHtml}
    ${inspireHtml}
  </section>`;
}

function renderSelectedRow() {
  const row = expandedIdx != null ? state.rows[expandedIdx] : null;
  if (!row) {
    return `<section class="panel" id="empty-panel"><p class="empty-hint">${state.enemy.hp > 0 ? "" : "敵のHPを入れて、"}FKするオペレーターを追加すると、撃破できるかが出ます。</p></section>`;
  }
  const singleConflicts = findSingleTargetConflicts(catalog, state.rows, inspireStates(), buffLevelsState());
  return `<section class="panel row-expanded" data-idx="${expandedIdx}" aria-label="オペレーターの設定">${renderRowExpanded(row, expandedIdx, singleConflicts)}</section>`;
}

/* ---------------- 描画: 判定セクション ---------------- */

// 直近の renderVerdict が作った読み上げ用の平文（computeTotal を増やさないため持ち回る）。
let verdictPlain = "";
let announcedVerdict = "";
let announceTimer = null;
const ANNOUNCE_DEBOUNCE_MS = 600;

// 判定の平文を #verdict-live（#app の外＝差し替わらない）へ反映する。
// 数値欄の打鍵中に1文字ごとに読み上げないよう、最後の変更から 600ms 後に1回だけ。前回と同文なら何もしない。
function scheduleVerdictAnnounce() {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    const live = document.getElementById("verdict-live");
    if (!live || verdictPlain === announcedVerdict) return;
    announcedVerdict = verdictPlain;
    live.textContent = verdictPlain;
  }, ANNOUNCE_DEBOUNCE_MS);
}

function renderVerdict() {
  const { results, total, killed } = computeTotal(catalog, state.rows, state.enemy, state.globalBuffIds, inspireStates(), buffLevelsState());
  const hp = state.enemy.hp;
  const scale = Math.max(total, hp, 1);

  const segments = results
    .map((r, i) => {
      if (!r || r.rowDamage <= 0) return "";
      const widthPct = (r.rowDamage / scale) * 100;
      const color = rowColor(i);
      return `<div class="bar-seg" style="width:${widthPct}%;background:${color}" title="${escapeHtml(rowPlainSummary(r.row))}"></div>`;
    })
    .join("");
  const hpLinePct = Math.min((hp / scale) * 100, 100);

  // 画面用の HTML と、読み上げ用の平文（タグ無し。#verdict-live に出す）を同じ分岐で作る。
  let verdictHtml;
  let verdictClass;
  const pct = hp > 0 ? Math.round((total / hp) * 100) : 0;
  if (hp <= 0) {
    // HP未入力(0)で「撃破できる」と出すと誤解を招くので、入力を促すだけにする。
    verdictClass = "verdict-pending";
    verdictHtml = `<span class="verdict-state">敵のHPを入力してください</span>`;
    verdictPlain = "敵のHPを入力してください";
  } else if (killed) {
    const margin = fmtInt(total - hp);
    verdictClass = "verdict-ok";
    verdictHtml = `<span class="verdict-state">撃破できる</span><span class="verdict-diff">余裕 <b>${margin}</b></span>`;
    verdictPlain = `撃破できる。与ダメ合計 ${fmtInt(total)}、HP ${fmtInt(hp)}、${pct}%、余裕 +${margin}`;
  } else {
    const deficit = fmtInt(hp - total);
    verdictClass = "verdict-ng";
    verdictHtml = `<span class="verdict-state">足りない</span><span class="verdict-diff">あと <b>${deficit}</b></span>`;
    verdictPlain = `あと ${deficit} 足りない。${pct}%`;
  }
  const hpLine = hp > 0 ? `<div class="hp-line" style="left:${hpLinePct}%"></div>` : "";
  const hpText = hp > 0 ? `<span>HP ${fmtInt(hp)} の <b>${pct}%</b></span>` : "";

  let suggestionsHtml = "";
  if (!killed && state.rows.length > 0) {
    const suggestions = suggest(state, catalog);
    if (suggestions.length) {
      // 判定欄は上部に固定しているので、提案は既定で折りたたむ(開くと本文の上に広がる)。
      suggestionsHtml = `<details id="verdict-suggestions"${verdictSuggestOpen ? " open" : ""}><summary class="suggest-title">撃破するには（${suggestions.length}件）</summary><ul>${suggestions
        .map((s) => `<li>${escapeHtml(describeSuggestion(s, catalog, state.rows))}</li>`)
        .join("")}</ul></details>`;
    } else {
      // 上限(バフ+300%/Hit+3/防御・術耐性は敵の現在値まで)を超えないと撃破できない場合。
      // 非現実的な提案(「Hit数を+29増やす」等)を出すよりは、正直に諦めを伝える。
      const deficit = fmtInt(hp - total);
      suggestionsHtml = `<div id="verdict-suggestions"><p class="suggest-title">現実的な補正では届きません（あと ${deficit}）</p></div>`;
    }
  }

  return `
  <section id="verdict-section" class="${verdictClass}" aria-label="判定">
    <div id="verdict-text">${verdictHtml}</div>
    <div id="verdict-bar"><div class="bar-wrap">
      <div class="bar-track">${segments}</div>
      ${hpLine}
    </div></div>
    <div id="verdict-numbers"><span>与ダメ <b>${fmtInt(total)}</b></span>${hpText}</div>
    ${suggestionsHtml}
  </section>`;
}

// 判定に応じて画面の縁を光らせる。OK=緑/NG=赤/HP未入力=光らせない。
// renderVerdictはHTMLを返すだけなので、bodyのクラス切り替えはここで別に行う。
function updateVerdictGlow() {
  const { killed } = computeTotal(catalog, state.rows, state.enemy, state.globalBuffIds, inspireStates(), buffLevelsState());
  const pending = state.enemy.hp <= 0;
  document.body.classList.toggle("verdict-glow-ok", !pending && killed);
  document.body.classList.toggle("verdict-glow-ng", !pending && !killed);
}

// ページ末尾の共有ボタンと対象範囲の注記(判定欄を上部固定にしたので、常に見える必要の
// ないものはここへ分けた)。
function renderPageFooter() {
  return `
  <section id="page-footer-actions">
    <button type="button" id="share-url-btn" data-action="share">共有URLをコピー</button>
    <p class="scope-note">会心・確率発動・継続ダメージ・召喚物・オペ間デバフの順序依存は非対応。</p>
  </section>`;
}

// 上部に固定する部分。敵の欄を開いている間は背が高くなるので固定しない(CSS の .hud-open)。
function renderHud() {
  return `<div id="hud"${enemyOpen ? ' class="hud-open"' : ""}>${renderPlate()}
    <div id="enemy-drawer"${enemyOpen ? "" : " hidden"}>${renderEnemy()}</div>${renderVerdict()}${renderDeck()}</div>`;
}

/* ---------------- 全体再描画 ---------------- */

export function render() {
  withDeckScroll(() => withPreservedFocus(() => {
    $("app").innerHTML =
      operatorDatalist() + renderHud() + (buffPanelOpen ? renderGlobalBuffs() : renderSelectedRow()) + renderPageFooter();
  }));
  updateVerdictGlow();
  scheduleVerdictAnnounce();
  saveState();
}

// 開いているオペレーターの欄のうち、入力欄から導いた表示だけを差し替える。
function renderSelectedRowLive(card, row, idx) {
  const op = findOperator(catalog, row.opId);
  const entry = op ? findEntry(op, row.entryIdx) : null;
  const formula = card.querySelector(".row-formula");
  if (formula) formula.innerHTML = op && entry ? renderFormulaLine(op, row) : "";
  // 行の頭の合計と「スキルの値」summaryの今の値/「変更あり」も打鍵のたびに追従させる
  // (開いたまま値を打って閉じたとき、古い値が見えないように)。
  const total = card.querySelector('[data-role="row-total"]');
  if (total && op) {
    const r = computeTotal(catalog, [row], state.enemy, state.globalBuffIds, inspireStates(), buffLevelsState()).results[0];
    total.textContent = fmtInt(r.rowDamage);
  }
  const autoNow = card.querySelector('[data-role="row-auto-now"]');
  if (autoNow) {
    card.querySelector('[data-role="row-auto-changed"]')?.remove();
    autoNow.outerHTML = renderAutoSummaryDynamic(entry, row, idx);
  }
  card.querySelectorAll(".field-badges").forEach((badges) => {
    const field = badges.dataset.badgesFor;
    // 混合スキル: data-part(1以上)が付いていればrow.extraParts[part-1]から
    // 現在値を読む(0/未指定ならrow自身=パーツ0のまま)。
    const partIndex = badges.dataset.part ? Number(badges.dataset.part) : 0;
    const currentValue = partIndex > 0 ? (row.extraParts && row.extraParts[partIndex - 1] && row.extraParts[partIndex - 1][field]) : row[field];
    badges.outerHTML = fieldBadges(entry, field, currentValue, idx, row.skillLevel, partIndex);
  });
  // レベル入力の打鍵中でもモジュール装備可否ヒントが即座に追従するよう
  // 差し替える(elite/moduleIdの変更は既にrender()で全体を作り直す)。
  const moduleHint = card.querySelector('[data-role="module-hint"]');
  if (moduleHint) moduleHint.innerHTML = op ? renderModuleUnusableHint(op, row) : "";
}

// 数値・テキスト欄の打鍵中の再描画。入力欄は触らず、導出表示だけを差し替える
// （理由はファイル冒頭の「再描画方針」参照）。
export function renderLive() {
  const card = document.querySelector(".row-expanded");
  const row = card && state.rows[expandedIdx];
  if (row) renderSelectedRowLive(card, row, expandedIdx);
  // ONになっている鼓舞ソースの結果行(→ 鼓舞 +N)も打鍵のたびに差し替える
  // (手入力バフ+%はrenderLive経由で更新するため。行の入力欄は他のケースと同じく触らない)。
  (catalog.inspireSources || []).forEach((source) => {
    const wrap = document.querySelector(`.inspire-result-wrap[data-source-id="${source.id}"]`);
    if (!wrap) return;
    const cfg = sourceCfg(source);
    const result = computeInspireSource(source, cfg, catalog, state.globalBuffIds, buffLevelsState());
    wrap.innerHTML = renderInspireResultBlock(source, result);
    // レベル入力の打鍵中でもモジュール装備可否ヒントが即座に追従するようにする。
    const moduleHint = document.querySelector(`[data-role="inspire-module-hint"][data-source-id="${source.id}"]`);
    if (moduleHint) moduleHint.innerHTML = renderModuleUnusableHint(source, cfg);
  });
  $("stage-picked").innerHTML = renderStagePicked();
  $("enemy-plate").outerHTML = renderPlate();
  $("verdict-section").outerHTML = renderVerdict();
  withDeckScroll(() => {
    $("deck").outerHTML = renderDeck();
  });
  updateVerdictGlow();
  scheduleVerdictAnnounce();
  saveState();
}
