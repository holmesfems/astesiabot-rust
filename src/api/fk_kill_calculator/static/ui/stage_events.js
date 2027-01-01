// フレームキル計算機 — 敵欄の「ステージから選ぶ」の操作。

import { findStageEnemy } from "../engine.js";
import { $, showToast } from "./dom.js";
import { render } from "./page_view.js";
import { renderEnemySuggestions, renderStageCandidates } from "./stage_view.js";
import { enemyTitle, switchEnemy, uniqueEnemyName } from "./enemy_book.js";
import { defaultEnemy, enemyBook, fetchEnemyNames, fetchStage, fetchStageIndex, stagePicker, state } from "./store.js";

let indexRequest = null;
let nameRequest = null;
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

function refreshEnemySuggestions() {
  const list = $("enemy-suggestions");
  if (!list) return;
  list.innerHTML = renderEnemySuggestions();
  list.scrollTop = 0;
}

export function onEnemyNameInput(value) {
  stageRequest++;
  stagePicker.renameText = value;
  stagePicker.nameQuery = value.trim();
  if (stagePicker.nameQuery && !stagePicker.nameIndex && !nameRequest) {
    stagePicker.nameError = false;
    nameRequest = fetchEnemyNames()
      .then(index => { stagePicker.nameIndex = index; })
      .catch(() => { stagePicker.nameError = true; })
      .finally(() => {
        nameRequest = null;
        refreshEnemySuggestions();
      });
  }
  refreshEnemySuggestions();
}

export function onStageQueryInput(el) {
  if (enemyBook) stageRequest++;
  stagePicker.query = el.value;
  stagePicker.candidatesOpen = true;
  loadIndex();
  refreshCandidates();
}

/** Enter で先頭の候補を選び、Escape で候補を閉じる。 */
export function onStageKeydown(ev) {
  if (!ev.isComposing && ev.key === "ArrowDown" && ev.target.id === "enemy-name") {
    const first = $("enemy-suggestions")?.querySelector("button");
    if (first) {
      ev.preventDefault();
      first.focus();
    }
    return;
  }
  if (enemyBook && ev.key === "Escape" && !ev.isComposing && stagePicker.mode &&
      $("enemy-section").contains(ev.target)) {
    ev.stopPropagation();
    openEnemyPanel("");
    return;
  }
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
  if (enemyBook) {
    openEnemyPanel("pick",stage);
    return;
  }
  Object.assign(stagePicker, { stage, query: "", candidatesOpen: false, enemiesOpen: true, showAll: false });
  state.enemySource = null;
  render();
}

/** 難度だけを変える。選んでいた敵が新しい難度にも出るなら、その値に入れ替える。 */
export async function changeStageDifficulty(id) {
  if (id === (stagePicker.draft ?? stagePicker.stage)?.id) {
    stageRequest++;
    return;
  }
  const stage = await loadStage(id);
  if (!stage) return;
  if (enemyBook) {
    if (stagePicker.draft || !findStageEnemy(stage,state.enemySource?.enemyId)) {
      openEnemyPanel("pick",stage);
    } else {
      selectTarget(stage,state.enemySource.enemyId);
    }
    return;
  }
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

function traits(e) {
  return {
    weight: e.weight, flying: e.flying,
    frozenImmune: e.frozen_immune, levitateImmune: e.levitate_immune,
  };
}

function reference(stage, e) {
  return {
    stageId:stage.id, enemyId:e.id, code:stage.code, name:stage.name, enemyName:e.name,
    difficulty:stage.variants.find(v => v.id === stage.id)?.difficulty,
  };
}

// リストや検索は同じ設定欄の中で切り替える。ステージ選択中も計算中の敵はそのまま。
export function openEnemyPanel(mode, draft = null) {
  if (!enemyBook) return;
  stageRequest++;
  const from = stagePicker.draft ?? state.enemySource;
  const query = mode === "search" ? from?.code || from?.name || "" : "";
  stagePicker.preferredStage = from?.id ?? from?.stageId;
  stagePicker.renameText = mode === "rename" ? enemyTitle(state) : "";
  stagePicker.nameQuery = "";
  Object.assign(stagePicker,{ mode, draft, query, candidatesOpen: !!query, showAll:false, confirmDelete:null });
  if (draft) enemyBook.pendingStageId = draft.id;
  else delete enemyBook.pendingStageId;
  render();
  const box = $("enemy-drawer").parentElement;
  box.scrollTop = 0;
  const field = mode === "rename" ? $("enemy-name") : mode === "search" ? $("stage-query") : null;
  const focus = field ?? $("stage-picker").querySelector(mode === "pick" ? '[data-action="pick-enemy"]' : "button") ??
    $("stage-picker").querySelector("button");
  focus?.focus({preventScroll:true});
  field?.select();
}

function selectTarget(stage,enemyId) {
  const e = findStageEnemy(stage,enemyId);
  if (!e) return;
  // 選択中の敵をもう一度押しても手動の値は消さない。初期化は「元の値に戻す」。
  if (stage.id !== state.enemySource?.stageId || enemyId !== state.enemySource?.enemyId) {
    const enemy = { ...state.enemy, hp:e.hp, def:e.def, res:e.res, ...traits(e) };
    switchEnemy(enemyBook,state,{enemy,enemySource:reference(stage,e)});
  }
  Object.assign(stagePicker,{stage,loadError:false});
  openEnemyPanel("");
}

function loadProfile(next) {
  if (!next) return;
  switchEnemy(enemyBook,state,next,true);
  Object.assign(stagePicker,{ stage:null,loadError:false });
  openEnemyPanel("");
  restoreStage();
}

export function renameEnemy(input) {
  const name = input.value.trim();
  if (!name) {
    input.setCustomValidity("名前を入力してください");
    input.reportValidity();
    return;
  }
  state.enemyName = name === state.enemySource?.enemyName ? "" : name;
  openEnemyPanel("");
}

export function onEnemyAction(btn) {
  if (!enemyBook) return;
  const index = Number(btn.dataset.index);
  switch (btn.dataset.action) {
    case "enemy-list": openEnemyPanel("list"); break;
    case "enemy-back": openEnemyPanel(""); break;
    case "change-stage": openEnemyPanel("search"); break;
    case "retry-stage": restoreStage(); break;
    case "rename-enemy": openEnemyPanel("rename"); break;
    case "suggest-enemy":
      loadStage(btn.dataset.stageId).then(stage => {
        if (!stage || stagePicker.mode !== "rename") return;
        if (!findStageEnemy(stage,btn.dataset.enemyId)) {
          showToast("このステージに敵が見つかりませんでした");
          return;
        }
        selectTarget(stage,btn.dataset.enemyId);
      });
      break;
    case "pin-enemy":
      enemyBook.pinned = !enemyBook.pinned;
      render();
      break;
    case "new-enemy": loadProfile({enemy:defaultEnemy(),enemyName:uniqueEnemyName(enemyBook,state)}); break;
    case "copy-enemy":
      loadProfile({ enemy:state.enemy,enemySource:state.enemySource,enemyName:uniqueEnemyName(enemyBook,state,enemyTitle(state)) });
      break;
    case "switch-enemy": loadProfile(enemyBook.others[index]); break;
    case "confirm-delete":
      stagePicker.confirmDelete = index;
      render();
      $("stage-picker").querySelector('[data-action="delete-enemy"]')?.focus({preventScroll:true});
      break;
    case "delete-enemy":
      if (stagePicker.confirmDelete !== index) return;
      enemyBook.others.splice(index,1);
      stagePicker.confirmDelete = null;
      render();
      break;
    case "cancel-delete":
      stagePicker.confirmDelete = null;
      render();
      break;
  }
}

function applyEnemy(enemyId) {
  const e = findStageEnemy(stagePicker.stage, enemyId);
  if (!e) return;
  // デバフ欄は敵が変わっても使うので残す。
  Object.assign(state.enemy, { hp: e.hp, def: e.def, res: e.res }, traits(e));
  state.enemySource = enemyBook ? reference(stagePicker.stage,e) : { stageId: stagePicker.stage.id, enemyId };
}

export function pickEnemy(enemyId) {
  if (enemyBook) return selectTarget(stagePicker.draft,enemyId);
  applyEnemy(enemyId);
  stagePicker.enemiesOpen = false;
  render();
}

export function resetEnemyToSource() {
  if (state.enemySource) applyEnemy(state.enemySource.enemyId);
  render();
}

export function openStageEnemies() {
  if (enemyBook) return openEnemyPanel("pick",stagePicker.stage);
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
  if (enemyBook) {
    state.enemyName = enemyTitle(state);
    state.enemySource = null;
    stagePicker.loadError = false;
    openEnemyPanel("");
    return;
  }
  state.enemySource = null;
  render();
}

/** 保存・共有された状態の「元にした敵」の名前を出し直す。値は状態に入っているので、読めなくても計算は変わらない。 */
export async function restoreStage() {
  const source = state.enemySource;
  const pending = enemyBook?.pendingStageId;
  if (pending && source?.stageId !== pending) pickStage(pending);
  if (!source) return;
  const request = enemyBook ? stageRequest : ++stageRequest;
  const stage = await fetchStage(source.stageId).catch(() => null);
  if (state.enemySource !== source || (!enemyBook && request !== stageRequest)) return;
  const picked = findStageEnemy(stage, source.enemyId);
  if (!picked) {
    if (enemyBook) {
      stagePicker.loadError = true;
      render();
    }
    return;
  }
  stagePicker.stage = stage;
  stagePicker.loadError = false;
  if (enemyBook) state.enemySource = reference(stage,picked);
  // 重量・耐性を持たない旧URLも補完する。読込中の編集や保存済みの手動値は優先する。
  for (const [key, value] of Object.entries(traits(picked))) {
    if (!Object.hasOwn(state.enemy, key)) state.enemy[key] = value;
  }
  if (pending === stage.id && stageRequest === request && enemyBook?.pendingStageId === pending) openEnemyPanel("pick",stage);
  else render();
}
