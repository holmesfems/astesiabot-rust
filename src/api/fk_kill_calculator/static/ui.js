/* ============================================================
   フレームキル計算機 — 表現層（DOM描画・イベント配線・URL共有）

   計算そのものは ./engine.js（DOM非依存）に任せ、ここでは
   カタログ取得(fetch)・状態管理(localStorage保存)・DOM描画・共有URL(#state=...)の
   組み立て/読み込みだけを担当する。日本語専用ページなので文言はここに直書きする
   （lod_chest_solverのような多言語ページではないため、
   strings引数を受け取る設計にはしていない）。

   再描画方針: 構造が変わる操作(行の追加/削除/展開、select/checkbox、
   オペレーター確定)では#app配下を丸ごと作り直す(render。diffしない)。
   入力中の要素がinnerHTML置換で消えるとフォーカスを失うため、どの要素に
   フォーカスがあったかを data-field/data-idx で覚えておいて描画後に復元する
   （withPreservedFocus）。
   一方、数値・テキスト欄への打鍵(input/change)では入力欄そのものは作り直さず、
   そこから導出される表示(判定・折りたたみ行・計算式・↺バッジ)だけを差し替える
   （renderLive）。type="number"はselectionStartがnullでカーソル位置を復元できず、
   作り直すと毎打鍵カーソルが先頭へ戻る（"110"が"011"の順でしか打てない、
   "01"が1に丸められて"100"が打てない）ため。イベントはリスト側の要素に都度張り直すのではなく、
   #app 1箇所に委譲(delegation)することで再描画のたびの張り直しを不要にする。
   ============================================================ */


import { $, showToast } from "./ui/dom.js";
import { onAppChange, onAppClick, onAppInput, onAppSubmit } from "./ui/events.js";
import { render } from "./ui/page_view.js";
import { onSkillInfoToggle } from "./ui/row_view.js";
import { onStageFocusIn, onStageKeydown, restoreStage } from "./ui/stage_events.js";
import {
  autoOpenIdx,
  defaultEnemy,
  fetchCatalog,
  flushState,
  loadSavedState,
  previousWorkRestorer,
  saveState,
  setCatalog,
  setExpandedIdx,
  setEnemyOpen,
  setState,
  setVerdictSuggestOpen,
  state,
  takeStateFromSharedUrl,
} from "./ui/store.js";

export async function initUi() {
  setCatalog(await fetchCatalog());
  const shared = takeStateFromSharedUrl();
  const freshState = () => ({ v: 1, buffRevision: 1, enemy: defaultEnemy(), rows: [], globalBuffIds: [], globalBuffLevels: {}, inspire: { sources: {} } });
  const restored = shared ?? loadSavedState();
  setState(restored ?? freshState(), !!shared);
  window.addEventListener("pagehide", flushState);
  // 同じタブで共有URLを開くと、フラグメントだけが変わって初期化を通らない。
  // 新しいページで開く場合と同じ検証・敵履歴の退避を経て復元する。
  window.addEventListener("hashchange", () => {
    if (/^#state=.+/.test(location.hash)) location.reload();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushState();
  });
  const solo = state.rows.findIndex(row => row.solo);
  const first = state.rows.findIndex(row => row.enabled !== false);
  setExpandedIdx(state.rows.length ? solo >= 0 ? solo : Math.max(0,first) : null);
  setEnemyOpen(state.enemy.hp <= 0);

  const app = $("app");
  const loading = document.getElementById("star-loader");
  if (loading && Number(getComputedStyle(loading).opacity) > 0) app.classList.add("chart-ready");
  app.addEventListener("input", onAppInput);
  app.addEventListener("change", onAppChange);
  app.addEventListener("click", onAppClick);
  app.addEventListener("submit", onAppSubmit);
  app.addEventListener("focusin", onStageFocusIn);
  app.addEventListener("keydown", onStageKeydown);
  // 判定欄(上部sticky)をツール切り替えバーの直下に貼り付けるため、バーの高さを実測して
  // CSS変数に入れる(バーは折り返し無しだがフォント等で高さが変わり得るので決め打ちしない)。
  const syncToolnavHeight = () => {
    const nav = document.querySelector(".toolnav-bar");
    document.documentElement.style.setProperty("--toolnav-h", `${nav ? nav.offsetHeight : 0}px`);
  };
  syncToolnavHeight();
  window.addEventListener("resize", syncToolnavHeight);
  // <details>の開閉をrender()後も覚えておく(toggleイベントはbubbleしないためcapture:trueで拾う)。
  app.addEventListener(
    "toggle",
    (ev) => {
      if (ev.target && ev.target.id === "verdict-suggestions") setVerdictSuggestOpen(ev.target.open);
      if (ev.target?.classList.contains("skill-info")) onSkillInfoToggle(ev.target);
      // 行の「スキルの値」(<details data-role="row-auto">)の開閉もrender()を跨いで覚えておく。
      if (ev.target && ev.target.dataset && ev.target.dataset.role === "row-auto") {
        const idx = Number(ev.target.dataset.idx);
        if (ev.target.open) autoOpenIdx.add(idx);
        else autoOpenIdx.delete(idx);
      }
    },
    true,
  );

  // 信頼できない状態(共有URL・壊れたlocalStorage)で最初の描画が例外になっても、
  // ページが「読み込み中…」のまま固まらないよう既定の状態へ戻す。保存は描画に成功してから
  // (壊れた状態をlocalStorageへ書くと、以後の訪問も毎回壊れるため)。
  try {
    render();
  } catch (e) {
    console.error("保存/共有された状態を描画できなかったため、既定の状態に戻します", e);
    setState(freshState());
    setExpandedIdx(null);
    setEnemyOpen(true);
    render();
    // 壊れた保存値を初期状態で上書きする（残すと次の訪問でもまた描画に失敗する）。
    saveState();
    showToast("読み込んだ状態を表示できなかったため、初期状態に戻しました");
    return;
  }
  restoreStage();
  if (shared) {
    showToast("共有URLの内容を読み込みました", previousWorkRestorer(), "自分の編成に戻す");
    saveState();
  }
  // 空の編成を保存した人に、再読み込みでお試し用のメンバーを追加しない。
  return !restored;
}
