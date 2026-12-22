// フレームキル計算機 — 敵欄の「ステージから選ぶ」の操作。

import { findStageEnemy } from "../engine.js";
import { $, showToast } from "./dom.js";
import { render } from "./page_view.js";
import { renderStageCandidates } from "./stage_view.js";
import { fetchStage, fetchStageIndex, stagePicker, state } from "./store.js";

let indexRequest = null;
// 続けて選んだとき、遅れて届いた前の応答で上書きしないための番号。
let stageRequest = 0;

// 入力欄は作り直さず、候補だけを差し替える(打鍵中のカーソルと変換を壊さない)。
function refreshCandidates() {
  const el = $("stage-candidates");
  if (el) el.innerHTML = renderStageCandidates();
}

function loadIndex() {
  if (stagePicker.index || indexRequest) return;
  stagePicker.error = "";
  indexRequest = fetchStageIndex()
    .then((index) => {
      stagePicker.index = index;
    })
    .catch(() => {
      stagePicker.error = "ステージの一覧を読み込めませんでした。もう一度入力すると読み直します";
    })
    .finally(() => {
      indexRequest = null;
      refreshCandidates();
    });
}

export function onStageFocusIn(ev) {
  if (ev.target.dataset?.role === "stage") loadIndex();
}

export function onStageQueryInput(el) {
  stagePicker.query = el.value;
  stagePicker.candidatesOpen = true;
  loadIndex();
  refreshCandidates();
}

/** Enter で先頭の候補を選び、Escape で候補を閉じる。 */
export function onStageKeydown(ev) {
  if (ev.target.dataset?.role !== "stage" || ev.isComposing) return;
  if (ev.key === "Enter") {
    const first = document.querySelector("#stage-candidates [data-action='pick-stage']");
    if (first) pickStage(first.dataset.stageId);
  } else if (ev.key === "Escape") {
    stagePicker.candidatesOpen = false;
    refreshCandidates();
  }
}

/** 読めたステージを返す。失敗したか、その間に別の操作があれば null。 */
async function loadStage(id) {
  const request = ++stageRequest;
  try {
    const stage = await fetchStage(id);
    return request === stageRequest ? stage : null;
  } catch {
    if (request === stageRequest) showToast("ステージの敵を読み込めませんでした");
    return null;
  }
}

export async function pickStage(id) {
  const stage = await loadStage(id);
  if (!stage) return;
  Object.assign(stagePicker, { stage, query: "", candidatesOpen: false, enemiesOpen: true, showAll: false });
  state.enemySource = null;
  render();
}

/** 難度だけを変える。選んでいた敵が新しい難度にも出るなら、その値に入れ替える。 */
export async function changeStageDifficulty(id) {
  if (id === stagePicker.stage?.id) return;
  const stage = await loadStage(id);
  if (!stage) return;
  stagePicker.stage = stage;
  const source = state.enemySource;
  if (source && findStageEnemy(stage, source.enemyId)) {
    applyEnemy(source.enemyId);
  } else if (source) {
    state.enemySource = null;
    stagePicker.enemiesOpen = true;
    showToast("選んでいた敵は、この難度には出ません");
  }
  render();
}

function applyEnemy(enemyId) {
  const e = findStageEnemy(stagePicker.stage, enemyId);
  if (!e) return;
  // デバフ欄は敵が変わっても使うので残す。
  Object.assign(state.enemy, { hp: e.hp, def: e.def, res: e.res });
  state.enemySource = { stageId: stagePicker.stage.id, enemyId };
}

export function pickEnemy(enemyId) {
  applyEnemy(enemyId);
  stagePicker.enemiesOpen = false;
  render();
}

export function resetEnemyToSource() {
  if (state.enemySource) applyEnemy(state.enemySource.enemyId);
  render();
}

export function openStageEnemies() {
  stagePicker.enemiesOpen = true;
  render();
}

export function showAllEnemies() {
  stagePicker.showAll = true;
  render();
}

export function clearStage() {
  stageRequest++;
  Object.assign(stagePicker, { stage: null, enemiesOpen: false, showAll: false });
  state.enemySource = null;
  render();
}

/** 保存・共有された状態の「元にした敵」の名前を出し直す。値は状態に入っているので、読めなくても計算は変わらない。 */
export async function restoreStage() {
  const source = state.enemySource;
  if (!source) return;
  const request = ++stageRequest;
  const stage = await fetchStage(source.stageId).catch(() => null);
  if (request !== stageRequest || !stage || !findStageEnemy(stage, source.enemyId)) return;
  stagePicker.stage = stage;
  render();
}
