// 一覧のレイアウトに参加しないトップレイヤーで、押した項目の近くに表示する。
import { icon } from "./icons.js";
import { pinnedBottom } from "./summary_bar.js";

let active;
let serial = 0;
const gap = 7;
const find = (key) => document.querySelector(`[data-fly="${CSS.escape(key)}"]`);

// 画面のキーボードで入力する欄。編集中はブラウザーが欄を見せるためにページを動かす。
function typingField(box) {
  const field = document.activeElement;
  return box.contains(field) && field.matches("input:not([type=checkbox],[type=radio])") ? field : null;
}

// 針は選択肢の中での位置を示す。開いている設定だけを装飾し、入力・フォーカスは元のselectに任せる。
function syncDials(box) {
  const fields = "select:is([data-field=potential],[data-growth=potential],[data-field=skillLevel],[data-field=stageIndex])";
  for (const select of box.querySelectorAll(fields)) {
    if (select.options.length < 2) continue;
    if (!select.parentElement.classList.contains("dial-field")) {
      const wrap = document.createElement("span");
      wrap.className = "dial-field";
      select.before(wrap);
      wrap.append(select);
      wrap.insertAdjacentHTML("beforeend", `<svg class="setting-dial" viewBox="-20 -20 40 40" aria-hidden="true" fill="none">
        <use href="#setting-scale"/><path d="M0 -11V-2" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
      </svg>`);
    }
    const angle = -120 + 240 * select.selectedIndex / (select.options.length - 1);
    select.nextElementSibling.querySelector("path").setAttribute("transform",`rotate(${angle})`);
  }
}

// 再描画で要素が入れ替わっても、編集中のカードを同じキーで特定する。
export function currentFlyoutKey() {
  return active?.key;
}

function position() {
  if (!active) return;
  const { anchor, box } = active;
  const rect = anchor.getBoundingClientRect();
  const viewport = window.visualViewport;
  const w = Math.min(viewport?.width ?? innerWidth, document.body.clientWidth);
  const h = viewport?.height ?? innerHeight;
  const top = viewport?.offsetTop ?? 0;
  const left = viewport?.offsetLeft ?? 0;
  const below = top + h - rect.bottom - 2 * gap;
  const above = rect.top - top - 2 * gap;
  // 設定が増減しても途中で開く向きが反転しないよう、空き領域から先に向きを決める。
  const down = below >= 245 || below >= above;
  const room = down ? below : above;
  box.style.maxWidth = Math.max(0,w - 2 * gap) + "px";
  box.style.maxHeight = Math.min(h - 2 * gap, Math.max(245, room)) + "px";
  // 上に開く素質設定は説明の行数でセレクトが移動しやすい。比較中は枠を保ち、長い説明は中でスクロールする。
  const growth = box.querySelector(".passive-growth");
  if (growth) box.style.height = !down && active.growthHeight ? active.growthHeight + "px" : "";
  const height = box.offsetHeight;
  if (growth) active.growthHeight = height;
  const width = box.offsetWidth;
  const x = active.key === "add-member" ? rect.left : rect.right - width;
  const y = down ? rect.bottom + gap : rect.top - gap - height;
  box.style.left = Math.max(left + gap, Math.min(x, left + w - width - gap)) + "px";
  box.style.top = Math.max(top + gap, Math.min(y, top + h - height - gap)) + "px";
}

// キーボードで見える範囲が縮むと、設定の高さも縮む。入力中の欄をその外に残さない。
function fitViewport() {
  if (!active) return;
  position();
  const field = typingField(active.box);
  if (!field) return;
  const box = active.box.getBoundingClientRect();
  const rect = field.getBoundingClientRect();
  const top = box.top + active.box.querySelector(".fly-header").offsetHeight + 2 * gap;
  const bottom = box.bottom - 2 * gap;
  if (rect.bottom > bottom) active.box.scrollTop += rect.bottom - bottom;
  else if (rect.top < top) active.box.scrollTop -= top - rect.top;
}

const observer = new ResizeObserver(position);
export function closeFlyout(restore = false) {
  if (!active) return;
  const { anchor, box } = active;
  active = null;
  observer.disconnect();
  if (box.matches(":popover-open")) box.hidePopover();
  anchor.setAttribute("aria-expanded", "false");
  if (restore) anchor.focus({ preventScroll: true });
}

function show(anchor, focus = false, growthHeight = 0) {
  const box = document.getElementById(anchor.getAttribute("aria-controls"));
  active = { key: anchor.dataset.fly, anchor, box, growthHeight };
  anchor.setAttribute("aria-expanded", "true");
  syncDials(box);
  box.showPopover();
  position();
  observer.observe(box);
  const initial = box.querySelector("[data-initial-focus]");
  if (initial || focus) (initial ?? box.querySelector(".fly-close")).focus({preventScroll:true});
}

// 再描画の前後で同じ設定を開き、長い設定欄のスクロール位置も保つ。
export function restoreFlyout() {
  if (!active) return;
  // Lvの入力だけでも潜在の選択肢は差し替わる。
  if (active.box.isConnected) syncDials(active.box);
  if (active.anchor.isConnected && active.box.isConnected) return;
  const { key, box, growthHeight } = active;
  const scroll = box.scrollTop;
  const anchor = find(key);
  if (anchor && box.isConnected && box.matches(":popover-open")) {
    active.anchor = anchor;
    position();
    return;
  }
  closeFlyout();
  if (anchor) {
    show(anchor, false, growthHeight);
    active.box.scrollTop = scroll;
  }
}

export function flyout(anchor, key, title, content) {
  const box = document.createElement("section");
  box.className = "flyout";
  box.id = "fly-" + ++serial;
  box.popover = "manual";
  box.setAttribute("role","dialog");
  box.setAttribute("aria-label",title);
  const header = document.createElement("div");
  header.className = "fly-header";
  const heading = document.createElement("strong");
  heading.textContent = title;
  header.append(heading);
  header.insertAdjacentHTML("beforeend", `<button type="button" class="fly-close" aria-label="閉じる">${icon("close")}</button>`);
  box.append(header, content);
  bindFlyout(anchor, key, box);
  anchor.after(box);
  return box;
}

export function bindFlyout(anchor, key, box) {
  anchor.dataset.fly = key;
  anchor.setAttribute("aria-controls",box.id);
  anchor.setAttribute("aria-haspopup","dialog");
  anchor.setAttribute("aria-expanded",String(box.matches(":popover-open")));
}

export function installFlyouts() {
  document.addEventListener("pointerdown", e => {
    if (active && !active.box.contains(e.target) && !active.anchor.contains(e.target)) closeFlyout();
  }, true);
  document.addEventListener("click", e => {
    const anchor = e.target.closest("[data-fly]");
    if (anchor) {
      e.preventDefault();
      const same = active?.anchor === anchor;
      closeFlyout();
      if (!same) show(anchor, e.detail === 0);
    } else if (e.target.closest(".fly-close")) closeFlyout(true);
    else if (active && !active.box.contains(e.target)) closeFlyout();
  }, true);
  document.addEventListener("keydown", e => {
    if (active && e.key === "Escape" && e.target.dataset?.role !== "stage") {
      closeFlyout(true);
      e.preventDefault();
    }
  });
  document.addEventListener("focusin", e => {
    if (active?.box.isConnected && !active.box.contains(e.target) && !active.anchor.contains(e.target)) closeFlyout();
  });
  window.addEventListener("resize", fitViewport);
  window.visualViewport?.addEventListener("resize", fitViewport);
  // iOS はキーボードを出すとき、ページではなく見える範囲だけを下へずらす。
  window.visualViewport?.addEventListener("scroll", fitViewport);
  window.addEventListener("scroll", e => {
    if (!active || active.box.contains(e.target)) return;
    if (e.target === document || e.target.contains(active.anchor)) {
      const rect = active.anchor.getBoundingClientRect();
      const edge = active.anchor.closest("#hud") ? 0 : pinnedBottom();
      if (!typingField(active.box) && (rect.bottom < edge || rect.top > innerHeight)) closeFlyout();
      else position();
    }
  },true);
}
