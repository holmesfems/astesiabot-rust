// 展開状態は表示専用。個別は行ごと、全体は編成で共有する。
import { globalBuffImpact } from "../engine.js";
import { filterBuffs } from "../ui/page_view.js";
import { catalog, formation, state } from "../ui/store.js";
import { block } from "./cards.js";
import { currentFlyoutKey } from "./flyout.js";
import { rememberPreview } from "./preview.js";

const showAll = new WeakSet();

export function addDisclosure(panel, head, key, refresh) {
  const more = document.createElement("button");
  more.type = "button";
  more.className = "show-unchanged";
  more.dataset.field = "unchanged";
  more.hidden = true;
  more.title = "今の条件でダメージが変わらない未選択のバフ";
  more.addEventListener("click", () => {
    if (showAll.has(key)) showAll.delete(key);
    else showAll.add(key);
    refresh();
  });
  head.append(more);

  // 例：未選択のエクシアをE1にしても、E2に戻せるように閉じるまで残す。
  panel.addEventListener("toggle", event => {
    if (event.newState !== "closed" || !panel.isConnected || !event.target.matches(".flyout")) return;
    const item = event.target.closest("[data-defer-fold]");
    if (!item) return;
    const focused = item.contains(document.activeElement);
    item.removeAttribute("data-defer-fold");
    item.setAttribute("data-unchanged", "");
    refresh();
    if (focused && item.hidden) more.focus({preventScroll:true});
  }, true);
}

export function markImpact(item, toggle, same) {
  item.classList.toggle("no-impact", same);
  const optional = same && toggle.getAttribute("aria-pressed") !== "true";
  const editing = currentFlyoutKey();
  const defer = optional && editing && item.querySelector(".adjust").dataset.fly === editing;
  item.toggleAttribute("data-defer-fold", !!defer);
  return item.toggleAttribute("data-unchanged", optional && !defer);
}

export function updateDisclosure(root, key, count) {
  const more = root.querySelector(".show-unchanged");
  const all = showAll.has(key);
  more.hidden = !count;
  more.setAttribute("aria-expanded", String(all));
  more.textContent = all ? "変化なしを隠す" : "変化なし " + count + "件を表示";
  return all;
}

// 脆弱の競合や鼓舞へのバフで候補が増減しても、押したカードを同じ列・画面上の高さに保つ。
// 折りたたみ・検索・幅の変更時はグリッドの通常の並びに戻す。
function clearSlot() {
  document.querySelector('.buff-choice[style*="grid-area"]')?.style.removeProperty("grid-area");
}
window.addEventListener("resize", clearSlot);

function keepSlot(event) {
  const panel = event.currentTarget;
  const button = event.target.closest(".effect-toggle");
  if (!button || !panel.hasAttribute("data-fold-unchanged") || panel.hasAttribute("data-searching")) return;
  const card = button.closest(".buff-choice");
  const group = card.parentElement;
  const rect = card.getBoundingClientRect();
  const step = rect.width + parseFloat(getComputedStyle(group).columnGap);
  const col = 1 + Math.round((rect.left - group.getBoundingClientRect().left) / step);
  const row = 1 + new Set([...group.children].filter(el => !el.hidden && el.offsetTop < card.offsetTop)
    .map(el => el.offsetTop)).size;
  const field = CSS.escape(button.dataset.field);
  // #app のボタン処理とスクロール復元が済んだ直後、描画前に合わせる。
  requestAnimationFrame(() => {
    const next = document.querySelector(`.buff-choice .effect-toggle[data-field="${field}"]`)?.closest(".buff-choice");
    if (!next?.getClientRects().length || next.closest("[data-searching]")) return;
    // 通常の配置で列が同じなら、レスポンシブな自動配置をそのまま使う。
    if (Math.abs(next.getBoundingClientRect().left - rect.left) >= 1) {
      const layout = getComputedStyle(next.parentElement);
      const last = layout.gridTemplateRows.split(" ").length;
      if (col > layout.gridTemplateColumns.split(" ").length) return;
      next.style.gridArea = Math.min(last, row) + " / " + col;
    }
    const delta = next.getBoundingClientRect().top - rect.top;
    if (Math.abs(delta) < 1) return;
    // 最下段の鼓舞で一覧が短くなった場合も、必要な分だけスクロールできるようにする。
    const bottom = Math.ceil(scrollY + delta + innerHeight);
    if (bottom > document.documentElement.scrollHeight) document.body.style.minHeight = bottom + "px";
    window.scrollBy(0, delta);
  });
}

// 検索と開閉には計算済みの判定を使う。選択中は変化がなくても解除できるように残す。
function foldGlobal(panel) {
  clearSlot();
  const count = panel.querySelectorAll("[data-unchanged]").length;
  const all = updateDisclosure(panel, state, count);
  panel.toggleAttribute("data-fold-unchanged", !all);
  filterBuffs(panel.querySelector("#buff-search"));
}

function describeScope(panel, base, hasImpact) {
  const active = base.results.filter(r => r && !r.excluded);
  const hint = panel.querySelector(":scope > .field-hint");
  const scope = document.createElement("b");
  scope.textContent = active[0]?.row.solo ? "Solo　" + active[0].op.name : "計算対象 " + active.length + "人";
  let message = "";
  if (!active.length) {
    message = state.rows.length ? "メンバーをONにすると、効果のあるバフが表示されます。" :
      "メンバーを追加すると、効果のあるバフが表示されます。";
  } else if (!hasImpact) {
    message = "今の条件でダメージが変わるバフはありません。";
  }
  hint.replaceChildren(scope, message);
}

function globalHead(panel) {
  panel.addEventListener("click", keepSlot);
  panel.querySelector("#buff-search").addEventListener("input", clearSlot);
  const title = panel.querySelector("h2");
  const head = block("", "global-buff-head");
  title.before(head);
  head.append(title);
  addDisclosure(panel, head, state, () => foldGlobal(panel));
  head.insertAdjacentHTML("beforeend", '<span class="search-all">変化なしも検索中</span>');
}

export function updateGlobal(panel, base) {
  // 個別バフから直接開いた鼓舞の設定では、全員を常に選べるようにする。
  if (!panel.querySelector("#buff-search")) return;
  if (!panel.querySelector(".global-buff-head")) globalHead(panel);
  const { buffs, sources } = globalBuffImpact(catalog, state, base, formation);
  describeScope(panel, base, buffs.size || sources.size);
  for (const item of panel.querySelectorAll(".buff-choice")) {
    const toggle = item.querySelector(".effect-toggle");
    const { buffId, sourceId } = toggle.dataset;
    const preview = sourceId ? sources.get(sourceId) : buffs.get(buffId);
    rememberPreview(toggle,preview ?? {total:base.total,changes:[]});
    const same = !preview;
    markImpact(item, toggle, same);
    const label = toggle.querySelector(".effect-name");
    const note = label.querySelector(".impact-note");
    if (same && !note) label.insertAdjacentHTML("beforeend", '<span class="impact-note">変化なし</span>');
    if (!same && note) note.remove();
  }
  foldGlobal(panel);
}
