import { BASIC_ATTACK, findEntry, findOperator } from "../engine.js";
import { attackOptionHtml } from "../ui/row_view.js";
import { catalog, skillAndBuffIndex, state } from "../ui/store.js";

export const skillNumber = option => option.text.match(/^S\d+(?= |$)/)?.[0];
export const attackMark = option => Number(option.value) === BASIC_ATTACK
  ? '<use href="#field-sword"/>' : '<use href="#buff-star" fill="currentColor"/>';

// 標準の選択・読み上げ・文字検索はselectに任せ、装飾できるブラウザーだけ番号を揃える。
export function decorateOptions(select) {
  if (!CSS.supports("(appearance:base-select) and selector(::picker(select))")) return;
  for (const item of select.options) {
    const number = skillNumber(item);
    if (number) {
      const mark = document.createElement("span");
      mark.textContent = number;
      item.replaceChildren(mark, item.text.slice(number.length));
    } else {
      item.insertAdjacentHTML("afterbegin",
        `<svg viewBox="-18 -18 36 36" aria-hidden="true">${attackMark(item)}</svg>`);
    }
  }
}

// 選択欄は札ボタンの兄弟に置く。編集対象やドラッグ先を変えずに攻撃だけを切り替える。
const previous = new WeakMap();
export function attachAttackPicker(tile,op,row) {
  const seal = document.createElement("label");
  seal.className = "roster-seal";
  const select = document.createElement("select");
  select.dataset.role = "row";
  select.dataset.field = "rosterAttack";
  select.dataset.idx = tile.dataset.idx;
  select.setAttribute("aria-label",op.trap ? op.ownerName+"のスキル（"+op.name+"）" :
    op.name+(op.ownerId ? "（召喚）" : "")+"の攻撃方法");
  const source = state.rows[skillAndBuffIndex(Number(tile.dataset.idx))];
  select.innerHTML = source === row ? attackOptionHtml(op,row) : attackOptionHtml(findOperator(catalog,source.opId),source);
  const option = select.selectedOptions[0];
  if (!option) return;
  const number = skillNumber(option);
  const basic = row.entryIdx === BASIC_ATTACK;
  seal.dataset.skill = number ?? (basic ? "basic" : "other");
  seal.title = option.text + (op.trap ? " ・ "+op.ownerName+"のスキルを変更" : " ・ 攻撃方法を変更");
  const center = number ? `<text y="10" text-anchor="middle" fill="currentColor">${number}</text>` : attackMark(option);
  seal.innerHTML = `<svg viewBox="-44 -44 88 88" aria-hidden="true">
    <circle r="31" fill="var(--seal-core)" stroke="currentColor" stroke-width="1.4"/>
    <g class="seal-ring"><use href="#field-skill"/><path fill="currentColor" d="M-6 -39H6L0 -32Z"/></g>
    ${center}</svg>`;
  const entry = findEntry(op,row.entryIdx);
  const variant = entry?.skill?.id === "skchr_cutter_2" ? "" : entry?.variantLabel;
  const detail = number ? variant?.split("・")[0] : basic ? "" : entry?.skillNum;
  const longName = op.ownerId && op.name.length >= 6 && !detail;
  if (detail || longName) {
    const badge = document.createElement("small");
    if (longName) badge.className = "seal-kind";
    badge.textContent = longName ? (op.trap ? "罠" : "召喚") : detail;
    seal.append(badge);
  }
  decorateOptions(select);
  seal.append(select);
  tile.parentElement.append(seal);
  if (previous.has(row) && previous.get(row) !== row.entryIdx) seal.classList.add("changed");
  previous.set(row,row.entryIdx);
}
