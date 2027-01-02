// フレームキル計算機 — ページの組み立て: 敵欄・全体バフ・選んだオペレーターの欄・判定欄・render/renderLive。

import {
  computeInspireSource,
  computeTotal,
  describeSuggestion,
  findEntry,
  findOperator,
  findSingleTargetConflicts,
  resolveStoneBoardValues,
  suggest,
} from "../engine.js";
import { buffEffectName, renderConditionalSourceCard, renderRowPotentialSelect } from "./buff_view.js";
import { renderDeck, renderPlate, rowColor, rowPlainSummary, withDeckScroll } from "./deck_view.js";
import { $, escapeHtml, fmtInt, fmtPct, trimNum, withPreservedFocus } from "./dom.js";
import { renderFormulaLine } from "./formula_view.js";
import { renderHitGroups } from "./hit_group_view.js";
import { enemyStatusNote, notifyWeightless, renderEnemyStatus, renderTargetAttack } from "./enemy_view.js";
import { renderPassives, withPassiveDetails } from "./passive_view.js";
import { renderInspireResultBlock, renderInspireSourceCard } from "./inspire_view.js";
import {
  fieldBadges,
  operatorDatalist,
  renderAutoSummaryDynamic,
  renderInspireChoice,
  renderModuleUnusableHint,
  renderRowExpanded,
  renderSlashSummary,
  stoneTalentNote,
} from "./row_view.js";
import { renderStagePicked, renderStagePicker } from "./stage_view.js";
import {
  buffLevelsState,
  buffPanelOpen,
  catalog,
  enemyOpen,
  expandedIdx,
  formation,
  recipientRows,
  inspireOrigin,
  inspireStates,
  saveState,
  sourceCfg,
  state,
  updateFormation,
  verdictSuggestOpen,
} from "./store.js";

/* ---------------- 描画: 敵セクション ---------------- */

function renderEnemy(e) {
  return `
  <section id="enemy-section" aria-label="敵">
    ${renderStagePicker()}
    <div class="enemy-stats">
      <label>HP<input type="number" id="enemy-hp" data-role="enemy" data-field="hp" data-idx="" value="${e.hp}" min="0"></label>
      <label>防御<input type="number" id="enemy-def" data-role="enemy" data-field="def" data-idx="" value="${e.def}" min="0"></label>
      <label>術耐性<input type="number" id="enemy-res" data-role="enemy" data-field="res" data-idx="" value="${e.res}" min="0" max="100"></label>
      <label>重量ランク<input type="number" id="enemy-weight" data-role="enemy" data-field="weight" data-idx="" value="${e.weight ?? ""}" max="99" step="1" placeholder="未設定"></label>
    </div>
    ${renderEnemyStatus(e)}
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

// 絞り込みは表示だけに使い、編成や共有URLには入れない。
function searchText(text) {
  return text.normalize("NFKC").toLowerCase().replace(/[ぁ-ゖ]/g, (s) =>
    String.fromCharCode(s.charCodeAt(0) + 96)).replace(/\s+/g, "");
}

export function filterBuffs(input) {
  const query = searchText(input.value);
  const panel = $("global-buffs-section");
  // 名前や条件で探すときは、今の編成で効果がない候補も検索対象にする。
  panel.toggleAttribute("data-searching", !!query);
  const fold = !query && panel.hasAttribute("data-fold-unchanged");
  let count = 0;
  for (const group of panel.querySelectorAll(".buff-family")) {
    let hits = 0;
    for (const item of group.querySelectorAll("[data-buff-search]")) {
      item.hidden = !item.dataset.buffSearch.includes(query) || (fold && item.hasAttribute("data-unchanged"));
      if (!item.hidden) hits++;
    }
    group.hidden = hits === 0;
    count += hits;
  }
  $("buff-search-result").textContent = query ? count ? count + "件" : "該当なし" : "";
}

function buffFamily(title, items, renderCard, extraClass = "", detail = "") {
  if (!items.length) return "";
  const cards = items.map((b) => {
    const op = findOperator(catalog, b.source?.operatorId || b.operatorId);
    const tags = [...(b.scope?.targetTags || []), ...(b.bonus?.targetTags || [])];
    const effect = title === "鼓舞" ? title : buffEffectName(b);
    const index = [b.name, op?.name, ...tags, b.note, b.bonus?.note, b.toggle?.label, b.rules?.recipient, b.rules?.stacks, effect].join(" ");
    return `<div class="buff-choice" data-buff-search="${escapeHtml(searchText(index))}">${renderCard(b)}</div>`;
  }).join("");
  const hint = title === "敵の状態" ? "付与斬撃にも適用。脆弱は種類ごとに手入力を含む最大値のみ有効です。" :
    title === "鼓舞" ? (detail ? "下のカードのON/OFFは編成共通。自動では攻撃力が最も上がる1件を適用します。" :
      "初期設定は攻撃力が最も上がる1件。個別バフで受け取る鼓舞を指定できます。") : "";
  return `<div class="buff-family ${extraClass}"><h3 class="inspire-heading">${title}${detail}</h3>${hint ? `<p class="field-hint">${hint}</p>` : ""}${cards}</div>`;
}

function inspireSummary(result) {
  const applied = result.inspireApplied;
  if (applied) return `<b><span>${escapeHtml(applied.sourceName)}</span>　攻撃力 +${fmtInt(applied.amount)}</b>`;
  if (result.row.inspireOn === false) return "受け取りOFF";
  const chosen = catalog.inspireSources.find(s => s.id === result.row.inspireSourceId);
  if (chosen) return escapeHtml(chosen.name) + (sourceCfg(chosen).on ? "　効果なし" : "　発生元OFF");
  return catalog.inspireSources.some(s => sourceCfg(s).on) ? "適用できる鼓舞なし" : "未選択";
}

// 個別バフからは、全体バフのうち鼓舞だけを同じカードと設定で表示する。
function renderGlobalBuffs(results) {
  const inspireSources = catalog.inspireSources || [];
  const singleConflicts = findSingleTargetConflicts(catalog, recipientRows, inspireStates(), buffLevelsState());
  const recipient = inspireOrigin && results[expandedIdx];
  const detail = recipient ? `<span id="inspire-current" role="status">${inspireSummary(recipient)}</span>` : "";
  const inspireHtml = buffFamily("鼓舞", inspireSources, (s) => renderInspireSourceCard(s, singleConflicts), "inspire-block", detail);
  if (recipient) {
    return `<section class="panel inspire-only" id="global-buffs-section" aria-label="全体バフの鼓舞">
      <div class="inspire-head">
        <button type="button" class="inspire-link" data-action="back-from-inspire">← 個別バフに戻る</button>
        <span class="inspire-owner">${escapeHtml(recipient.op.name)}</span>
        ${renderInspireChoice(recipient.row, expandedIdx,recipient.ownerInspire)}
      </div>
      ${inspireHtml}
    </section>`;
  }
  const conditional = (catalog.buffers || []).filter((b) => b.scope.type === "conditional");
  const general = new Set(["全員", "近距離", "遠距離", "先鋒", "前衛", "重装", "狙撃", "術師", "医療", "補助", "特殊"]);
  const category = (b) => b.rules?.effect?.startsWith("enemy") ? "敵の状態" : b.rules?.recipient ? "範囲・離陸など" :
    b.scope.targetTags.some((t) => general.has(t)) ? "全員・職業・配置" : "所属・レアリティ・スキル";
  const query = $("buff-search")?.value || "";
  const onIds = formation.globalBuffIds || [];
  const card = (b) => {
    if (b.source) return renderConditionalSourceCard(b);
    const pctLabel = b.kind === "pct" ? `+${fmtPct(b.value)}%` : `+${trimNum(b.value)}`;
    const targetLabel = b.scope.targetTags.join("/");
    return `<button type="button" class="chip" data-action="toggle-global-buff" data-buff-id="${escapeHtml(b.id)}" aria-pressed="${onIds.includes(b.id)}">${escapeHtml(b.name)} ${escapeHtml(targetLabel)} ${pctLabel}</button>`;
  };
  const groups = ["全員・職業・配置", "所属・レアリティ・スキル", "範囲・離陸など", "敵の状態"]
    .map((title) => buffFamily(title, conditional.filter((b) => category(b) === title), card)).join("");

  return `
  <section class="panel" id="global-buffs-section">
    <h2>全体バフ</h2>
    <p class="field-hint">対象の味方にまとめて適用します。離陸や範囲内などの条件は各オペレーターの欄で変更できます。</p>
    <label class="buff-search">絞り込み
      <input type="search" id="buff-search" data-role="buff-search" placeholder="名前・対象・条件（例 ロドス）" value="${escapeHtml(query)}">
      <span id="buff-search-result" role="status"></span>
    </label>
    ${groups}
    ${inspireHtml}
  </section>`;
}

function renderSelectedRow(results) {
  const row = expandedIdx != null ? state.rows[expandedIdx] : null;
  if (!row) {
    return `<section class="panel" id="empty-panel"><p class="empty-hint">オペレーターを追加すると、単発ダメージや凛御シルバーアッシュS2の斬撃を計算できます。</p></section>`;
  }
  const singleConflicts = findSingleTargetConflicts(catalog, recipientRows, inspireStates(), buffLevelsState());
  return `<section class="panel row-expanded" data-idx="${expandedIdx}" aria-label="オペレーターの設定">${renderRowExpanded(row, expandedIdx, singleConflicts, results, !enhance)}</section>`;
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

function battle() {
  // 敵に付く効果は編成全体で決まる。札・式・素質・合計は同じ結果を使う。
  updateFormation();
  return computeTotal(catalog, state.rows, state.enemy, formation.globalBuffIds, inspireStates(), buffLevelsState());
}

function renderVerdict({ results, total, killed }) {
  const hp = state.enemy.hp;
  const scale = Math.max(total, hp, 1);

  const segments = results
    .map((r, i) => {
      if (!r || r.excluded || r.rowDamage <= 0) return "";
      const widthPct = (r.rowDamage / scale) * 100;
      const color = rowColor(i);
      return `<div class="bar-seg" style="width:${widthPct}%;background:${color}" title="${escapeHtml(rowPlainSummary(r.row, r))}"></div>`;
    })
    .join("");
  const hpLinePct = Math.min((hp / scale) * 100, 100);

  // 画面用の HTML と、読み上げ用の平文（タグ無し。#verdict-live に出す）を同じ分岐で作る。
  let verdictHtml;
  let verdictClass;
  const pct = hp > 0 ? Math.round((total / hp) * 100) : 0;
  const damageOnly = hp <= 0 && results.some(Boolean);
  if (damageOnly) {
    verdictClass = "verdict-pending";
    verdictHtml = `<span class="verdict-state">ダメージ合計</span><span class="verdict-diff"><b>${fmtInt(total)}</b></span>`;
    verdictPlain = `ダメージ合計 ${fmtInt(total)}`;
  } else if (hp <= 0) {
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
  if (suggestionsEnabled && !killed && hp > 0 && results.some((r) => r && !r.excluded && ((r.groupHits ?? r.row.hits) > 0 || r.slashes.length))) {
    const suggestions = suggest(formation, catalog);
    if (suggestions.length) {
      // 判定欄は上部に固定しているので、提案は既定で折りたたむ(開くと本文の上に広がる)。
      suggestionsHtml = `<details id="verdict-suggestions"${verdictSuggestOpen ? " open" : ""}><summary class="suggest-title">撃破するには（${suggestions.length}件）</summary><ul>${suggestions
        .map((s) => `<li>${escapeHtml(describeSuggestion(s, catalog, formation.rows))}</li>`)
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
    <div id="verdict-numbers">${damageOnly ? "撃破判定には敵のHPを入力してください" : `<span>与ダメ <b>${fmtInt(total)}</b></span>${hpText}`}</div>
    ${suggestionsHtml}
  </section>`;
}

// 判定に応じて画面の縁を光らせる。OK=緑/NG=赤/HP未入力=光らせない。
// renderVerdictはHTMLを返すだけなので、bodyのクラス切り替えはここで別に行う。
function updateVerdictGlow({ killed }) {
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
    <p class="scope-note">敵1体への単発ダメージの目安です。継続効果は原則1回分。会心・確率発動・召喚物・デバフの適用順や一部の素質は手動調整が必要です。日本語データがないスキルは原文で表示します。</p>
  </section>`;
}

// 上部に固定する部分。敵の欄を開いている間は背が高くなるので固定しない(CSS の .hud-open)。
function renderHud(calc) {
  return `<div id="hud"${enemyOpen ? ' class="hud-open"' : ""}>${renderPlate(calc.enemy)}
    <div id="enemy-drawer"${enemyOpen ? "" : " hidden"}>${renderEnemy(calc.enemy)}</div>${renderVerdict(calc)}${renderDeck(calc.results)}</div>`;
}

/* ---------------- 全体再描画 ---------------- */

let enhance = null;
let suggestionsEnabled = true;
export function setPageEnhancer(callback, { suggestions = true } = {}) {
  enhance = callback;
  suggestionsEnabled = suggestions;
}

export function render() {
  const calc = battle();
  const expandedGroups = document.querySelector(".hit-groups:has(.hit-many[open])");
  withDeckScroll(() => withPreservedFocus(() => withPassiveDetails($("app"), () => {
    $("app").innerHTML =
      operatorDatalist() + renderHud(calc) + (buffPanelOpen ? renderGlobalBuffs(calc.results) : renderSelectedRow(calc.results)) + renderPageFooter();
    if ($("buff-search")) filterBuffs($("buff-search"));
    enhance?.(false, calc);
    const groups = $("app").querySelector(".hit-groups");
    if (expandedGroups && groups && expandedGroups.dataset.idx === groups.dataset.idx && expandedGroups.dataset.op === groups.dataset.op) {
      const details = groups.querySelector(".hit-many");
      if (details) details.open = true;
    }
  })));
  updateVerdictGlow(calc);
  notifyWeightless(calc.enemy, render);
  scheduleVerdictAnnounce();
  saveState();
}

// 開いているオペレーターの欄のうち、入力欄から導いた表示だけを差し替える。
function renderSelectedRowLive(card, row, idx, result) {
  const op = findOperator(catalog, row.opId);
  const entry = op ? findEntry(op, row.entryIdx) : null;
  const formula = card.querySelector(".row-formula");
  if (formula && entry) {
    formula.innerHTML = renderFormulaLine(op, row, result);
    const target = card.querySelector(".target-attack");
    if (target) target.innerHTML = renderTargetAttack(result.condition);
    const legend = card.querySelector(".stone-talent");
    if (legend) legend.textContent = stoneTalentNote(resolveStoneBoardValues(op, entry, row));
    const groups = card.querySelector(".hit-groups");
    if (groups) {
      const open = groups.querySelector(".hit-many")?.open;
      groups.innerHTML = renderHitGroups(idx,result);
      if (open) groups.querySelector(".hit-many").open = true;
    }
    const panel = card.querySelector('[data-role="passive-panel"]');
    if (panel) withPassiveDetails(panel, () => { panel.innerHTML = renderPassives(row, idx, result); });
    const grid = card.querySelector('[data-role="module-grid"]');
    if (grid) {
      const selection = renderRowPotentialSelect(op, entry, row, idx);
      grid.querySelector('[data-field="potential"]')?.closest("label")?.remove();
      grid.className = selection ? "row-grid3" : "row-grid2";
      if (selection) grid.insertAdjacentHTML("afterbegin", selection);
    }
    const summary = card.querySelector(".slash-result");
    if (summary) summary.innerHTML = renderSlashSummary(result);
  }
  // 「スキルの値」summaryの今の値/「変更あり」も打鍵のたびに追従させる
  // (開いたまま値を打って閉じたとき、古い値が見えないように)。
  const autoNow = card.querySelector('[data-role="row-auto-now"]');
  if (autoNow) {
    card.querySelector('[data-role="row-auto-changed"]')?.remove();
    autoNow.outerHTML = renderAutoSummaryDynamic(entry, row, idx, result?.condition, result?.passive);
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
  const calc = battle();
  const card = document.querySelector(".row-expanded");
  const row = card && state.rows[expandedIdx];
  if (row) renderSelectedRowLive(card, row, expandedIdx, calc.results[expandedIdx]);
  if ($("inspire-current")) {
    const recipient = calc.results[expandedIdx];
    $("inspire-current").innerHTML = inspireSummary(recipient);
    const choice = document.querySelector(".inspire-head .inspire-choice");
    if (choice) choice.outerHTML = renderInspireChoice(recipient.row, expandedIdx,recipient.ownerInspire);
  }
  // ONになっている鼓舞ソースの結果行(→ 鼓舞 +N)も打鍵のたびに差し替える
  // (手入力バフ+%はrenderLive経由で更新するため。行の入力欄は他のケースと同じく触らない)。
  (catalog.inspireSources || []).forEach((source) => {
    const wrap = document.querySelector(`.inspire-result-wrap[data-source-id="${source.id}"]`);
    if (!wrap) return;
    const cfg = sourceCfg(source);
    const result = computeInspireSource(source, cfg, catalog, formation.globalBuffIds, buffLevelsState());
    wrap.innerHTML = renderInspireResultBlock(source, result);
    // レベル入力の打鍵中でもモジュール装備可否ヒントが即座に追従するようにする。
    const moduleHint = document.querySelector(`[data-role="inspire-module-hint"][data-source-id="${source.id}"]`);
    if (moduleHint) moduleHint.innerHTML = renderModuleUnusableHint(source, cfg);
  });
  $("stage-picked").innerHTML = renderStagePicked();
  $("enemy-status-note").innerHTML = enemyStatusNote(calc.enemy);
  $("enemy-plate").outerHTML = renderPlate(calc.enemy);
  $("verdict-section").outerHTML = renderVerdict(calc);
  withDeckScroll(() => {
    $("deck").outerHTML = renderDeck(calc.results);
    enhance?.(true, calc);
  });
  updateVerdictGlow(calc);
  notifyWeightless(calc.enemy, render);
  scheduleVerdictAnnounce();
  saveState();
}
