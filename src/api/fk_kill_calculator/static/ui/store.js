// フレームキル計算機 — 画面の状態（カタログ・state・開閉状態）と保存・共有URL。

import {
  BASIC_ATTACK,
  activeFormation,
  buffRecipients,
  isSummon,
  syncSummons,
  computeEffectiveGlobalBuffLevels,
  defaultInspireSourceCfg,
  dropStaleRows,
  compactBuffSettings,
  effectiveBuffLevels,
  findLinkedRow,
  findLinkedBard,
  matchesBuffSkill,
  findOperator,
} from "../engine.js";
import { showToast } from "./dom.js";
import { loadBook } from "./enemy_book.js";

export let catalog = null;
export let state = null;
// 描画ごとに1回だけ求め、ダメージ・内訳・育成リンクと全体バフ表示で共有する。
export let formation = null;
export let recipientRows = [];
// 罠の攻撃方法と個別バフは、隣り合う設置者1人の設定を直接編集する。
// 表示中のカードは変えず、罠の倍率・Hit数・碁石盤・ON/OFFは罠自身に残す。
export function skillAndBuffIndex(idx) {
  const row = state.rows[idx];
  if (!isSummon(row)) return idx;
  const unit = findOperator(catalog,row.opId);
  return unit?.trap && state.rows[idx-1]?.opId === unit.ownerId ? idx-1 : idx;
}

export function clearSolo() {
  const solo = state.rows.find(r => r.solo);
  if (!solo) return;
  delete solo.solo;
  delete solo.soloWithOwner;
  delete solo.soloPart;
}

export function updateFormation() {
  syncSummons(catalog, state.rows);
  formation = activeFormation(catalog,state);
  recipientRows = buffRecipients(catalog,state.rows,formation.rows);
}
// 敵リストはローカル専用。共有する現在の計算状態とは分ける。
export let enemyBook = null;
export let expandedIdx = null;
// 敵の欄(敵の行のすぐ下に開く)を開いているか。
export let enemyOpen = false;
// 札の下に、選んだオペレーターの代わりに全体バフの欄を出しているか。
export let buffPanelOpen = false;
// 個別バフから鼓舞を開いたときだけ、戻り先の操作と縦位置を覚える。編成・共有URLには含めない。
export let inspireOrigin = null;
// 判定欄(上部固定)の「撃破するには」を開いているか。render()を跨いで保持する。
export let verdictSuggestOpen = false;
// 特殊強化のⓘ説明文が展開されている行のインデックス集合。
// render()は#app丸ごと作り直すため、ここに覚えておいて復元する。
export const specialDescOpenIdx = new Set();
// 行の「スキルの値(自動入力)」<details>を開いている行のインデックス集合(render()を跨いで保持。
// specialDescOpenIdxと同じ考え方で、行の削除・複製によるidxのずれは追従しない)。
export const autoOpenIdx = new Set();
// 鼓舞ソースのⓘ内訳が展開されているソースid集合(specialDescOpenIdxと同じ考え方)。
export const inspireDescOpenIds = new Set();
// 「ステージから選ぶ」の画面だけの状態(保存・共有はしない。選んだ結果は state.enemySource)。
export const stagePicker = {
  index: null, // stages.json。欄を触るまで読まない
  query: "",
  candidatesOpen: false,
  stage: null, // 選んだステージ(stage.json)
  enemiesOpen: false,
  showAll: false,
  error: "",
  draft: null, // 選び直し中のステージ。敵を確定するまでは計算対象を変えない。
  preferredStage: null,
  renameText: "",
  nameQuery: "",
  nameIndex: null,
  nameError: false,
  mode: "",
  loadError: false,
  confirmDelete: null,
};
let saveTimer = null;

// ES モジュールの import は読み取り専用（値の変化は見える）なので、他のモジュールからの代入は setter を通す。
export function setCatalog(v) {
  catalog = v;
}
export function setState(v, shared = false) {
  state = v;
  formation = v;
  if (useEnemyBook) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(saveKey)); } catch { /* 保存不可でも利用できる */ }
    enemyBook = loadBook(state,stored,shared);
  }
}
export function setExpandedIdx(v) {
  expandedIdx = v;
}
export function setEnemyOpen(v) {
  enemyOpen = v;
}
export function setBuffPanelOpen(v, origin = null) {
  buffPanelOpen = v;
  inspireOrigin = origin;
}
export function setVerdictSuggestOpen(v) {
  verdictSuggestOpen = v;
}

/* ---------------- 状態の初期値・保存・URL共有 ---------------- */

export function defaultEnemy() {
  return { hp: 0, def: 0, res: 0, weight: null, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 };
}

export function blankRow() {
  return {
    opId: "",
    entryIdx: 0,
    dmgType: "physical",
    potential: 5, // 潜在ランク(0始まり。既定は潜在6=フル)
    elite: 2, // オペレーター未選択の間は意味を持たない仮値(選択時にmakeDefaultRowが上書きする)
    level: 90,
    trust: 100,
    skillLevel: 10, // スキルLv(1〜10。SLv1〜7+特化1〜3。既定は特化3)
    moduleId: null,
    moduleLv: 3,
    multiplier: 1,
    selfPct: 0,
    hits: 1,
    buffPct: 0,
    buffFlat: 0, // 手入力 基礎攻撃力+
    dmgMult: 1,
    ignoreDef: 0,
    buffIds: [], // 個別バフ(行ごとに選ぶ)
    specialOn: true, // 特殊強化トグル(デフォルトON)
    inspireOn: true, // 鼓舞トグル(デフォルトON)
  };
}

// 鼓舞ソースの現在の設定(state.inspire.sources[id] + 未設定分はデフォルト値)。
export function sourceCfg(source) {
  const stored = state.inspire && state.inspire.sources && state.inspire.sources[source.id];
  return { ...defaultInspireSourceCfg(source), ...(stored || {}) };
}

// source付きバフ(conditional/individual問わず)の現在の軸選択
// (state.globalBuffLevels[id] + 未設定分はb.source.defaults)。dropStaleRowsが起動時に
// 埋めるが、念のためここでもフォールバックする。
// FK行リンク(そのバフのsource.operatorIdと同じオペレーターのFK行があれば、
// 昇進/潜在/モジュール/スキルLvはその行の設定を使う)込みの解決は`engine.js`の
// `effectiveBuffLevels`に一本化した(computeTotal等の計算側と表示側で判定がズレないため)。
export function buffLevels(b) {
  return effectiveBuffLevels(b, formation, catalog);
}

// バフの`source.operatorId`と一致するFK行が無い(=リンクしない)場合`null`。
// リンクしている場合、そのオペレーター(カタログのCatalogOperator)を返す
// (バフカードの「FK行（<name>）の設定を使用」表示に使う)。`effectiveBuffLevels`と同じく
// talent/skill/scaleのいずれも無い(段階のみ)ソースは対象外にする(表示と計算の判定を揃える)。
export function linkedOperatorFor(b) {
  const src = b.source;
  if (!src || !(src.talent || src.skill || src.scale)) return null;
  const row = findLinkedRow(b, formation, catalog);
  const op = row && findOperator(catalog, row.opId);
  if (!op) {
    const linked = findLinkedBard(b, state, catalog);
    return linked ? { name: linked.bard.name, kind: "鼓舞", bardId: linked.bard.id, skillLinked: false } : null;
  }
  const kind = row.entryIdx === BASIC_ATTACK ? "通常攻撃の行" : row.entryIdx < op.fkEntries.length ? "FK行" : "スキル行";
  return { name: op.name, kind, idx: state.rows.indexOf(row), skillLinked: matchesBuffSkill(b, row, catalog) };
}

export function setBuffLevels(buffId, patch) {
  if (!state.globalBuffLevels) state.globalBuffLevels = {};
  state.globalBuffLevels[buffId] = { ...(state.globalBuffLevels[buffId] || {}), ...patch };
}

// computeTotal/findSingleTargetConflicts に渡す鼓舞ソースstate(id→cfg)。
export function inspireStates() {
  return (state.inspire && state.inspire.sources) || {};
}

// computeTotal/computeInspireSource に渡すglobalBuffLevels(buffId→軸選択)。
// FK行リンクを反映した解決済みmap(`computeEffectiveGlobalBuffLevels`)を返す。
export function buffLevelsState() {
  return computeEffectiveGlobalBuffLevels(catalog, formation);
}

export function setSourceCfg(sourceId, patch) {
  if (!state.inspire) state.inspire = { sources: {} };
  if (!state.inspire.sources) state.inspire.sources = {};
  const source = (catalog.inspireSources || []).find((s) => s.id === sourceId);
  const current = state.inspire.sources[sourceId] || (source ? defaultInspireSourceCfg(source) : {});
  state.inspire.sources[sourceId] = { ...current, ...patch };
}

// 状態の保存先。普段はlocalStorageに自動保存し、アドレスバーのURLは書き換えない
// （開いた直後から#state=付きURLになると、ページ自体を共有したいときにそのまま
// 貼れないため）。#state=付きURLは「共有URLをコピー」を押したときだけ組み立てて
// クリップボードへ渡す。「ローカル保存+共有URLコピー」の考え方。
const STORAGE_KEY = "fkc-state-v1";
let saveKey = STORAGE_KEY;
let fallbackKey = null;
let shareQuery = "";
let useEnemyBook = false;

// 本番の編成は従来の保存先を使う。編成例と試作は、開いても本番の作業を上書きしない。
export function useWorkspaceStorage({ preview, quick, example, exampleKey }) {
  useEnemyBook = true;
  if (preview) {
    // 最初に公開したオーキッドの保存先も維持する。
    const suffix = example === "orchid" ? "-example" : "-example-" + exampleKey;
    saveKey = STORAGE_KEY + (example ? suffix : quick ? "-quick" : "-preview");
    fallbackKey = quick || example ? null : STORAGE_KEY;
  } else {
    saveKey = example ? STORAGE_KEY + "-sample-" + exampleKey : STORAGE_KEY;
    fallbackKey = null;
  }
  shareQuery = example ? "?example=" + encodeURIComponent(example) : quick ? "?quick=1" : "";
}

function parseStoredState(json) {
  if (!json) return null;
  const parsed = JSON.parse(json);
  if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.rows) || !parsed.enemy) return null;
  delete parsed.enemyBook;
  const { state: cleaned, dropped } = dropStaleRows(parsed, catalog);
  if (dropped > 0) {
    showToast(`カタログに存在しないオペレーター/スキルが${dropped}件あったため取り除きました`);
  }
  return cleaned;
}

let storageWarning = false;
export function flushState() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const data = compactBuffSettings(state, catalog);
    if (enemyBook) data.enemyBook = enemyBook;
    localStorage.setItem(saveKey, JSON.stringify(data));
    storageWarning = false;
  } catch {
    if (!storageWarning) {
      showToast("ブラウザーに保存できませんでした。このページでは計算を続けられます");
      storageWarning = true;
    }
  }
}

export function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushState, 300);
}

export function loadSavedState() {
  try {
    return parseStoredState(localStorage.getItem(saveKey) ?? (fallbackKey && localStorage.getItem(fallbackKey)));
  } catch {
    return null;
  }
}

export function shareUrlForState() {
  const compressed = window.LZString.compressToEncodedURIComponent(JSON.stringify(compactBuffSettings(state, catalog)));
  return location.origin + location.pathname + shareQuery + "#state=" + compressed;
}

// 共有URLの編成で上書きする前の保存内容。メンバーがいるときだけ、元に戻す処理を返す。
export function previousWorkRestorer() {
  let json;
  try {
    json = localStorage.getItem(saveKey);
    if (!JSON.parse(json)?.rows?.length) return null;
  } catch {
    return null;
  }
  return () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    localStorage.setItem(saveKey, json);
    location.reload();
  };
}

// 共有URL(#state=...)から開いた場合の読み込み。読み込んだらアドレスバーから
// #state=を消す（以後はlocalStorageが正本。手元の前回状態より共有リンクを優先する）。
export function takeStateFromSharedUrl() {
  const m = /^#state=(.+)$/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    return parseStoredState(window.LZString.decompressFromEncodedURIComponent(m[1]));
  } catch {
    return null;
  }
}

/* ---------------- カタログ取得 ---------------- */

export async function fetchCatalog() {
  // 先読みと同じURL・資格情報で取得し、版のずれによる二重通信を避ける。
  const url = document.getElementById("catalog-preload")?.href ?? "/FrameKillCalculator/catalog.json?v=12";
  const res = await fetch(url);
  if (!res.ok) throw new Error("catalog: HTTP " + res.status);
  return res.json();
}

/* ---------------- ステージの取得 ---------------- */

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

export function fetchStageIndex() {
  return fetchJson("/FrameKillCalculator/stages.json");
}

export function fetchEnemyNames() {
  return fetchJson("/FrameKillCalculator/enemy-names.json");
}

export function fetchStage(id) {
  return fetchJson(`/FrameKillCalculator/stage.json?id=${encodeURIComponent(id)}`);
}
