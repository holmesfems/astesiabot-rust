// フレームキル計算機 — 上部に固定する「敵の行」と「編成の札」。どちらも押すと設定欄が開く。

import { computeTotal, findEntry, findOperator, findStageEnemy } from "../engine.js";
import { skillLevelOptionLabel } from "./buff_view.js";
import { BAR_COLORS, escapeHtml, fmtInt, trimNum } from "./dom.js";
import {
  buffLevelsState,
  buffPanelOpen,
  catalog,
  enemyOpen,
  expandedIdx,
  inspireStates,
  sourceCfg,
  stagePicker,
  state,
} from "./store.js";

// 棒グラフのセグメントと札の上端で同じ色を使う(札が棒グラフの凡例を兼ねる)。
export function rowColor(idx) {
  return BAR_COLORS[idx % BAR_COLORS.length];
}

function rowResult(row) {
  return computeTotal(catalog, [row], state.enemy, state.globalBuffIds, inspireStates(), buffLevelsState()).results[0];
}

// "S3/400%"のような短いスキル参照。素質行(skill_numが数値でない)はそのまま出す。
function shortSkillRef(entry) {
  if (!entry) return "";
  const prefix = /^\d+$/.test(entry.skillNum) ? `S${entry.skillNum}` : entry.skillNum;
  return entry.variantLabel ? `${prefix}/${entry.variantLabel}` : prefix;
}

// "E2 Lv90"(信頼度100%は省略。それ以外は"信頼60%"のように付け足す)。
// スキルLvが既定(特化3=10)でない場合だけ末尾に付け足す(例: "E2 Lv90 SLv7")。
function eliteLevelLabel(row) {
  let s = `E${row.elite} Lv${row.level}`;
  if (row.trust !== 100) s += ` 信頼${row.trust}%`;
  if ((row.skillLevel ?? 10) !== 10) s += ` ${skillLevelOptionLabel(row.skillLevel)}`;
  return s;
}

/** 札と棒グラフの title に使う平文（title に入れるので HTML タグは含めない）。 */
export function rowPlainSummary(row) {
  const op = findOperator(catalog, row.opId);
  if (!op) return "オペレーター未選択";
  const entry = findEntry(op, row.entryIdx);
  const r = rowResult(row);
  const buffCount = (r.row.buffIds || []).length + (r.breakdown ? r.breakdown.appliedConditional.length : 0);
  const head = [op.name, eliteLevelLabel(row), shortSkillRef(entry), buffCount ? `バフ${buffCount}` : "", r.inspireApplied ? "鼓舞" : ""]
    .filter(Boolean)
    .join(" ");
  // 混合スキルはパーツの内訳(例: "物理 1200 + 術 300")を出す。
  if (entry && entry.parts && entry.parts.length > 1) {
    const partsText = entry.parts.map((p, i) => `${p.label} ${fmtInt(r.parts[i].rowDamage)}`).join(" + ");
    return `${head}: ${partsText} → 実ダメ ${fmtInt(r.rowDamage)}`;
  }
  if (entry && entry.stoneBoard) {
    const fired = r.parts.reduce((sum, d) => sum + d.count, 0);
    return `${head}: 碁石${fired}個発動 → 実ダメ ${fmtInt(r.rowDamage)}`;
  }
  return `${head}: ${fmtInt(r.perHit)}×${row.hits}Hit → 実ダメ ${fmtInt(r.rowDamage)}`;
}

/** 敵の行。押すとすぐ下に敵の欄が開く。閉じていても、選んだ敵と値が見える。 */
export function renderPlate() {
  const e = state.enemy;
  const picked = stagePicker.stage && state.enemySource && findStageEnemy(stagePicker.stage, state.enemySource.enemyId);
  const name = picked ? `<span class="plate-name">${escapeHtml(`${stagePicker.stage.code} ${picked.name}`)}</span>` : "";
  return `<button type="button" id="enemy-plate" data-action="toggle-enemy" data-role="deck" data-field="enemy" aria-expanded="${enemyOpen}" aria-controls="enemy-drawer">
    <span class="plate-label">敵</span>${name}
    <span>HP <b>${fmtInt(e.hp)}</b></span><span>防御 <b>${fmtInt(e.def)}</b></span><span>術耐性 <b>${trimNum(e.res)}</b></span>
    <span class="plate-open">${enemyOpen ? "閉じる" : "変更"}</span>
  </button>`;
}

function renderOperatorTile(row, idx) {
  const op = findOperator(catalog, row.opId);
  const on = !buffPanelOpen && idx === expandedIdx;
  const body = op
    ? `<span class="tile-name">${escapeHtml(op.name)}</span><span class="tile-skill">${escapeHtml(shortSkillRef(findEntry(op, row.entryIdx)))}</span><b class="tile-value">${fmtInt(rowResult(row).rowDamage)}</b>`
    : `<span class="tile-name tile-empty">未選択</span>`;
  return `<button type="button" class="tile op-tile" data-action="edit-row" data-role="deck" data-field="row" data-idx="${idx}" aria-pressed="${on}" style="--tile-color:${rowColor(idx)}" title="${escapeHtml(rowPlainSummary(row))}">${body}</button>`;
}

function renderBuffTile() {
  const conditional = (catalog.buffers || []).filter((b) => b.scope.type === "conditional" && (state.globalBuffIds || []).includes(b.id));
  const inspire = (catalog.inspireSources || []).filter((s) => sourceCfg(s).on);
  return `<button type="button" class="tile" id="buff-tile" data-action="open-buffs" data-role="deck" data-field="buffs" aria-pressed="${buffPanelOpen}">
    <span class="tile-name">全体バフ</span>${inspire.length ? `<span class="tile-skill">鼓舞あり</span>` : ""}<b class="tile-value">${conditional.length + inspire.length}件</b></button>`;
}

export function renderDeck() {
  return `<div id="deck">
    <div id="deck-tiles">${state.rows.map(renderOperatorTile).join("")}<button type="button" class="tile" id="add-row-btn" data-action="add-row" aria-label="オペレーターを追加">＋${state.rows.length ? "" : " オペレーターを追加"}</button></div>
    ${renderBuffTile()}
  </div>`;
}

/** 札の横スクロールを保ったまま `fn` で作り直し、選択中の札が隠れていれば見える所まで動かす。 */
export function withDeckScroll(fn) {
  const left = document.getElementById("deck-tiles")?.scrollLeft ?? 0;
  fn();
  const tiles = document.getElementById("deck-tiles");
  tiles.scrollLeft = left;
  const active = tiles.querySelector('.tile[aria-pressed="true"]');
  if (!active) return;
  const start = active.offsetLeft - tiles.offsetLeft;
  if (start < tiles.scrollLeft) tiles.scrollLeft = start;
  else if (start + active.offsetWidth > tiles.scrollLeft + tiles.clientWidth) tiles.scrollLeft = start + active.offsetWidth - tiles.clientWidth;
}
