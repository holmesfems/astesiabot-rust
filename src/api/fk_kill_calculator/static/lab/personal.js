// 個別バフの先頭から全体の鼓舞を開く。受け取りだけはこの行で切り替える。
import { previewBuffChange, toggledBuffIds } from "../engine.js";
import { catalog, state } from "../ui/store.js";
import { rememberPreview } from "./preview.js";
import { block } from "./cards.js";
import { icon } from "./icons.js";
import { calculate } from "./breakdown.js";
import { addDisclosure, markImpact, updateDisclosure } from "./impact.js";

function inspireCard(panel,grid) {
  const jump = panel.querySelector(".inspire-link");
  if (!jump) return;
  for (const arrow of panel.querySelectorAll('[data-action="open-inspire"] [aria-hidden]')) arrow.innerHTML = icon("link");
  const card = block("", "effect-card inspire-card");
  const receive = panel.querySelector(".inspire-receive");
  if (receive) {
    const label = receive.querySelector("label");
    label.title = "このオペレーターが鼓舞を受ける";
    label.lastChild.remove();
    label.querySelector("input").setAttribute("aria-label","鼓舞を受ける");
    label.append("受取");
    const source = receive.querySelector(".inspire-source-link");
    if (source) source.title = source.textContent.trim() + " の設定を開く";
    receive.prepend(jump);
    card.append(label,receive);
  } else {
    jump.insertAdjacentHTML("afterbegin",'<svg viewBox="0 0 32 32" aria-hidden="true"><use href="#inspire-lyre"/></svg>');
    jump.insertAdjacentHTML("beforeend","<small>攻撃力を加算</small>");
    card.append(jump);
  }
  grid.prepend(card);
}

export function setupPersonal(panel) {
  const row = state.rows[panel.dataset.buffIdx];
  const grid = panel.querySelector(".effect-grid");
  if (!grid) return;
  inspireCard(panel,grid);
  const head = panel.querySelector(".personal-head");
  // 横にスクロールして編集中のメンバーが画面外にいても、付与先を確認できる。
  // 罠では見出し自体が「○○の個別バフ」なので、設置者名を重ねない。
  if (state.rows.length > 1 && panel.dataset.buffIdx === panel.closest(".row-expanded").dataset.idx) {
    head.append(block("", "personal-owner"));
  }
  addDisclosure(panel,head,row,() => updatePersonal(panel.closest(".row-expanded")));
}

// 物理・術の種類だけでは、混合攻撃、最低保証、追加攻撃、付与斬撃などを判断できない。
// そのバフだけを切り替え、本人分と、発動元として変化させた味方のダメージを比較する。
function personalPreview(idx,id,base) {
  const rows = state.rows.slice();
  const row = rows[idx];
  rows[idx] = { ...row,buffIds:toggledBuffIds(row.buffIds,id) };
  return previewBuffChange(catalog,state,base,{rows},idx);
}

// 必要なときだけ再計算。選択済みは差がなくても必ず解除できるようにする。
export function updatePersonal(root,base) {
  if (root.dataset.section !== "buffs") return;
  const grid = root.querySelector(".personal .effect-grid");
  if (!grid) return;
  const idx = Number(grid.closest(".personal").dataset.buffIdx);
  const row = state.rows[idx];
  const owner = root.querySelector(".personal-owner");
  if (owner) {
    const labels = document.querySelectorAll(`.op-tile[data-idx="${idx}"] .tile-heading > span`);
    owner.textContent = [...labels].map(el => el.textContent).join(" ");
  }
  base ??= calculate();
  const optional = [];
  for (const toggle of grid.querySelectorAll(".effect-toggle[data-buff-id]")) {
    const id = toggle.dataset.buffId;
    const card = toggle.closest(".effect-card");
    const preview = personalPreview(idx,id,base);
    rememberPreview(toggle,preview);
    const same = !preview.changes.length;
    if (markImpact(card,toggle,same)) optional.push(card);
    else card.hidden = false;
    const caption = toggle.querySelector("small");
    caption.dataset.original ??= caption.textContent;
    caption.textContent = same ? [caption.dataset.original,"変化なし"].filter(Boolean).join("・") : caption.dataset.original;
  }
  const all = updateDisclosure(root,row,optional.length);
  for (const card of optional) card.hidden = !all;
}
