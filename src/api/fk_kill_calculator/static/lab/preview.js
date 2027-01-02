// カードに表示した試算はその描画の間だけ有効。hover や長押しで保存・共有状態に書き込まない。
import { previewBuffChange, toggledBuffIds, toggledGlobalBuff, toggledInspireSource } from "../engine.js";
import { fmtInt } from "../ui/dom.js";
import { catalog, formation, sourceCfg, state } from "../ui/store.js";
import { reducedMotion } from "./clockwork.js";
import { clearPrediction, predict } from "./observatory.js";

const selector = '.effect-toggle, .passive-link[data-action="toggle-global-buff"], [data-action="toggle-source-buff"], .inspire-card .check-label';
let cache = new WeakMap();
let base, shown, hold, pending, ignoreClick;

export function rememberPreview(button,preview) {
  cache.set(button,preview);
}

// 個別バフから開いた鼓舞一覧と素質リンクには、折りたたみ用の試算がない。
function trialFor(button) {
  if (cache.has(button)) return cache.get(button);
  const { action, buffId, sourceId } = button.dataset;
  let patch, edited;
  if (action === "toggle-global-buff") {
    patch = toggledGlobalBuff(catalog,state,buffId,formation.globalBuffIds);
  } else if (sourceId) {
    const source = catalog.inspireSources.find(s => s.id === sourceId);
    if (!source) return;
    if (action === "toggle-source-buff") {
      const cfg = sourceCfg(source);
      const updated = { ...cfg,buffIds:toggledBuffIds(cfg.buffIds,buffId) };
      patch = { inspire:{ ...state.inspire,sources:{ ...state.inspire?.sources,[sourceId]:updated } } };
    } else patch = toggledInspireSource(catalog,state,source);
  } else if (button.matches(".check-label")) {
    edited = Number(button.querySelector('input[data-field="inspireOn"]').dataset.idx);
    const rows = state.rows.slice();
    rows[edited] = { ...rows[edited],inspireOn:rows[edited].inspireOn === false };
    patch = {rows};
  } else return;
  const preview = previewBuffChange(catalog,state,base,patch,edited);
  rememberPreview(button,preview);
  return preview;
}

function clear() {
  if (!shown) return;
  shown.classList.remove("previewing");
  const tag = shown.querySelector(".preview-amount");
  if (tag) tag.remove();
  shown.closest(".flyout")?.querySelector(".preview-in-flyout")?.remove();
  shown = null;
  clearPrediction();
}

function show(button) {
  if (!button?.isConnected || shown === button) return;
  clear();
  const trial = trialFor(button);
  if (!trial) return;
  const name = button.querySelector("strong")?.textContent ?? button.textContent;
  const removing = button.getAttribute("aria-pressed") === "true" || button.querySelector("input")?.checked;
  const diff = predict(trial,removing,name);
  if (matchMedia("(max-height:520px)").matches) {
    const rect = button.getBoundingClientRect();
    document.getElementById("buff-preview-live").classList.toggle("at-bottom",rect.top < innerHeight/2);
  }
  shown = button;
  button.classList.add("previewing");
  const header = button.closest(".flyout")?.querySelector(".fly-header");
  const operation = removing ? "解除" : "適用";
  const tag = document.createElement("span");
  tag.setAttribute("aria-hidden","true");
  tag.className = header ? "preview-in-flyout" : "preview-amount";
  tag.classList.toggle("negative",diff.startsWith("−"));
  tag.classList.toggle("neutral",diff === "±0");
  if (header) {
    // この設定パネルがゲージに重なる場合も、付与先の合計が読めるようにする。
    const height = header.offsetHeight;
    const change = operation + " " + diff;
    tag.textContent = "合計 " + fmtInt(trial.total) + "（" + change + "）";
    header.querySelector(".fly-close").before(tag);
    if (header.offsetHeight > height) tag.textContent = change;
  } else {
    // カードの上辺に固定し、名前・条件・効果量の長さにかかわらず差分を表示する。
    tag.dataset.operation = operation;
    tag.textContent = diff;
    button.append(tag);
  }
}

// #app は選択ごとに作り直す。設定を変更しただけの星や、他の選択済みの星は再点灯させない。
function lightStar(button) {
  if (!button || reducedMotion.matches) return;
  const key = CSS.escape(button.dataset.field);
  requestAnimationFrame(() => {
    const star = document.querySelector(`.effect-toggle[data-field="${key}"][aria-pressed=true] .effect-star`);
    star?.animate([
      {transform:"scale(.64) rotate(-18deg)"},
      {transform:"scale(1.17)",offset:.58},
      {transform:"scale(1)"}
    ],{duration:230,easing:"ease-out"});
  });
}

function release() {
  clearTimeout(hold);
  if (pending?.held) {
    ignoreClick = pending.button;
    clear();
  }
  pending = null;
}

export function resetPreviews(calc) {
  base = calc;
  cache = new WeakMap();
  release();
  clear();
}

export function installPreviews() {
  const app = document.getElementById("app");
  let blockFocus = false;
  // #app 全体の差し替えで同じ位置に新しいボタンが来る。マウスが動くまでは逆の試算を出さない。
  app.addEventListener("pointermove",e => {
    if (e.pointerType === "mouse" && !e.buttons) show(e.target.closest(selector));
    if (pending?.pointer === e.pointerId && Math.hypot(e.clientX-pending.x,e.clientY-pending.y)>10) {
      pending.held = true;
      release();
    }
  });
  app.addEventListener("pointerout",e => {
    if (e.pointerType === "mouse" && shown && !shown.contains(e.relatedTarget)) clear();
  });
  app.addEventListener("focusin",e => {
    if (!blockFocus && !pending && e.target.matches(":focus-visible")) show(e.target.closest(selector));
  });
  app.addEventListener("focusout",e => { if (shown?.contains(e.target)) clear(); });
  document.addEventListener("keydown",e => { if (e.key === "Escape") { release(); clear(); } });
  app.addEventListener("pointerdown",e => {
    ignoreClick = null;
    if (e.pointerType === "mouse" || !e.isPrimary || e.button !== 0) return;
    const button = e.target.closest(selector);
    if (!button) return;
    pending = { button,pointer:e.pointerId,x:e.clientX,y:e.clientY };
    hold = setTimeout(() => {
      if (pending?.button !== button) return;
      pending.held = true;
      show(button);
    },360);
  });
  app.addEventListener("contextmenu",e => {
    if (pending?.button.contains(e.target) || ignoreClick?.contains(e.target)) e.preventDefault();
  });
  for (const event of ["pointerup","pointercancel"]) {
    document.addEventListener(event,e => { if (pending?.pointer === e.pointerId) release(); },true);
  }
  app.addEventListener("click",e => {
    // タッチの長押しは試算のみ。指を離したときの合成 click を選択処理に渡さない。
    if (ignoreClick?.contains(e.target) && e.detail !== 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ignoreClick = null;
    } else lightStar(e.target.closest('.effect-toggle[aria-pressed=false]'));
    clear();
    blockFocus = true;
    // 別の click リスナー内の再描画・フォーカス復元まで待つ。リスナー間でも microtask は走る。
    setTimeout(() => { blockFocus = false; },0);
  },true);
  window.addEventListener("blur",() => { release(); clear(); });
  window.addEventListener("resize",clear);
}
