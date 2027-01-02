// 編成欄。選択は既存の行を使い、並べ替え・削除時も同じ人の設定を保つ。
import { syncSkillBuffs } from "../engine.js";
import { $, showToast } from "../ui/dom.js";
import { render } from "../ui/page_view.js";
import {
  autoOpenIdx, buffPanelOpen, catalog, expandedIdx, formation, inspireOrigin, setBuffPanelOpen, setExpandedIdx, specialDescOpenIdx, state,
} from "../ui/store.js";
import { block } from "./cards.js";
import { closeFlyout, flyout } from "./flyout.js";
import { icon } from "./icons.js";
import { remember, searchToAdd } from "./quick.js";
import { attachAttackPicker } from "./attack_picker.js";
import { setupFollowUp } from "./follow_up.js";
import { installDrag } from "./roster_drag.js";

const addIcon = icon("add");
const copyIcon = icon("copy");
const removeIcon = icon("remove");
const groupIcon = `<svg viewBox="0 0 28 24" class="group-stars" aria-hidden="true">
  <path d="M5 15L15 6L23 17L5 15" opacity=".55"/>
  <g fill="currentColor" stroke="none">
    <use href="#dial-sirius" transform="translate(5 15) scale(.32)"/>
    <use href="#dial-sirius" transform="translate(15 6) scale(.44)"/>
    <use href="#dial-sirius" transform="translate(23 17) scale(.32)"/>
  </g>
</svg>`;

// 星図は並べ替えても本人に付いてくる。各区間に対応する色は編成順で決める。
const charts = [
  [[8,24],[31,38],[47,17],[65,24],[84,8],[101,21],[78,41],[65,24]],
  [[6,43],[25,27],[41,33],[54,15],[73,28],[86,16],[105,10]],
  [[8,38],[24,24],[51,32],[69,13],[76,37],[51,32],[94,44],[102,26]],
  [[7,31],[30,15],[47,34],[65,21],[85,31],[94,15],[74,8],[65,21]],
  [[7,45],[29,30],[41,12],[69,26],[90,11],[106,27],[74,44],[69,26]],
  [[12,19],[27,37],[43,28],[65,40],[78,19],[64,9],[43,28]],
  [[9,46],[26,33],[43,37],[53,23],[46,10],[53,23],[73,30],[91,13],[105,23]],
  [[8,36],[32,24],[46,40],[70,32],[82,16],[99,28],[70,32],[55,12]],
].map((points,index) => {
  const [x,y] = points[index%2 ? 3 : 4];
  const stars = points.map(([a,b],i) => `<circle cx="${a}" cy="${b}" r="${i%3===1?1.8:1.25}" fill="currentColor"/>`).join("");
  return `<svg class="tile-chart" viewBox="0 0 114 54" aria-hidden="true" fill="none">
    <use href="#tile-sky"/><path d="M${points.join("L")}" stroke="currentColor" stroke-width=".95" opacity=".78"/>
    ${stars}<circle cx="${x}" cy="${y}" r="5" fill="currentColor" opacity=".14"/>
    <use href="#dial-sirius" transform="translate(${x} ${y}) scale(.37)" fill="var(--gold)"/>
  </svg>`;
});

export function tileChart(id) {
  let index = 0;
  for (const c of id.split("_").at(-1)) index = (index*31+c.charCodeAt(0)) % charts.length;
  return charts[index];
}

function selectMember(idx) {
  closeFlyout();
  setBuffPanelOpen(false);
  setExpandedIdx(idx);
  render();
  const current = document.querySelector('.op-tile[aria-pressed="true"]') ?? document.querySelector("#empty-panel input");
  current?.focus({preventScroll:true});
}

// 行番号で保存した開閉状態だけを付け替える。各行の設定は同じオブジェクトのまま移動する。
function mutateRows(change) {
  const original = state.rows.slice();
  change(state.rows);
  for (const open of [autoOpenIdx, specialDescOpenIdx]) {
    const keep = new Set([...open].map(i => original[i]));
    open.clear();
    state.rows.forEach((row,i) => { if (keep.has(row)) open.add(i); });
  }
}

function moveMember(from,to) {
  if (from === to || !state.rows[from] || !state.rows[to]) return;
  mutateRows(rows => rows.splice(to,0,rows.splice(from,1)[0]));
  selectMember(to);
}

// 「元に戻す」で編成全体を巻き戻さない。外したことで消えた自動バフだけを戻す。
function restoreBuffs(ids) {
  for (const id of ids) {
    if (state.globalBuffIds.includes(id)) continue;
    const group = catalog.buffers.find(b => b.id === id)?.exclusiveGroup;
    if (group && catalog.buffers.some(b => b.exclusiveGroup === group && state.globalBuffIds.includes(b.id))) continue;
    state.globalBuffIds.push(id);
    state.autoSkillBuffIds.push(id);
  }
  Object.assign(state,syncSkillBuffs(catalog,state));
}

function removeMember(idx) {
  const rows = state.rows;
  const row = rows[idx];
  if (!row) return;
  const selected = rows[expandedIdx];
  const next = rows[idx + 1];
  const name = $("deck-tiles").children[idx].querySelector(".tile-name").textContent;
  const before = state.autoSkillBuffIds ?? [];
  remember(row);
  mutateRows(rows => rows.splice(idx,1));
  Object.assign(state,syncSkillBuffs(catalog,state));
  const lost = before.filter(id => !state.globalBuffIds.includes(id));
  const current = rows.indexOf(selected);
  selectMember(rows.length ? current >= 0 ? current : Math.min(idx,rows.length - 1) : null);
  showToast(name + "を編成から外しました",() => {
    const anchor = rows.indexOf(next);
    const at = anchor >= 0 ? anchor : Math.min(idx,rows.length);
    if (rows.some(r => r.solo)) delete row.solo;
    mutateRows(rows => rows.splice(at,0,row));
    restoreBuffs(lost);
    selectMember(at);
  },"元に戻す");
}

// 札の選択と計算対象は別々に操作できる。Solo を移しても元の ON/OFF は残す。
function memberControls(tile) {
  const idx = Number(tile.dataset.idx);
  const row = state.rows[idx];
  const name = tile.querySelector(".tile-name").textContent;
  const active = formation.rows.includes(row);
  const solo = state.rows.find(r => r.solo);
  const member = block("", "roster-member");
  member.style.setProperty("--tile-color",tile.style.getPropertyValue("--tile-color"));
  const skill = tile.querySelector(".tile-skill");
  if (skill) {
    const heading = document.createElement("span");
    heading.className = "tile-heading";
    heading.append(tile.querySelector(".tile-name"),skill);
    tile.prepend(heading);
    tile.insertAdjacentHTML("afterbegin",tileChart(row.opId));
  }
  member.classList.toggle("excluded",!active);
  member.classList.toggle("solo",row === solo);
  const controls = block(`<button type="button" data-role="deck" data-field="enabled" data-idx="${idx}" aria-pressed="${active}">
      <span class="member-switch" aria-hidden="true"></span>${active ? "ON" : "OFF"}</button>
    <button type="button" data-role="deck" data-field="solo" data-idx="${idx}" aria-pressed="${row === solo}">Solo</button>`,
    "member-controls");
  const [toggle, isolate] = controls.children;
  if (!active) {
    const value = tile.querySelector(".tile-value");
    if (value) value.textContent = solo && row.enabled !== false ? "待機中" : "対象外";
    tile.title = "合計対象外 ・ 試算 " + tile.title;
  }
  toggle.title = (solo ? "Soloを解除して" : "") + name + (active ? "を計算から外す" : "を計算に含める");
  toggle.setAttribute("aria-label",name + "を計算に含める");
  toggle.addEventListener("click",() => {
    if (solo) delete solo.solo;
    if (active) row.enabled = false;
    else delete row.enabled;
    render();
  });
  isolate.title = row === solo ? "Soloを解除して元の編成に戻る" : name + "だけで試す（もう一度押すと元の編成に戻ります）";
  isolate.setAttribute("aria-label",name + "のSolo");
  isolate.addEventListener("click",() => {
    if (solo) delete solo.solo;
    if (row !== solo) {
      row.solo = true;
      // 全体バフを見ながら Solo の対象を切り替えられるようにする。
      if (inspireOrigin) setBuffPanelOpen(false);
      setExpandedIdx(idx);
    }
    render();
  });
  tile.replaceWith(member);
  member.append(tile,controls);
}

export function setupRoster({results,total}, live) {
  const deck = $("deck");
  const strip = $("deck-tiles");
  const add = $("add-row-btn");
  const buffs = $("buff-tile");
  const tools = block(`<strong>編成 <span>${state.rows.length}</span></strong>`, "roster-tools");
  deck.setAttribute("role","group");
  deck.setAttribute("aria-label","編成");
  deck.prepend(tools);
  add.removeAttribute("data-action");
  add.className = "roster-add";
  add.innerHTML = addIcon + "追加";
  tools.append(add);
  const search = block('<label>オペレーターと攻撃方法を選択<input type="search" data-initial-focus></label>', "roster-search");
  searchToAdd(search.querySelector("input"));
  const box = flyout(add,"add-member","編成に追加",search);
  box.addEventListener("beforetoggle", e => {
    if (e.newState === "closed") {
      search.querySelector("input").value = "";
      search.querySelector(".quick-list").replaceChildren();
    }
  });
  const actions = block(`<button type="button" data-action="dup-row" data-role="deck" data-field="copy">${copyIcon}複製</button>
    <button type="button" class="roster-remove" data-role="deck" data-field="remove">${removeIcon}外す</button>`,"roster-actions");
  const [copy, remove] = actions.children;
  const idx = expandedIdx;
  const enabled = !buffPanelOpen && !!state.rows[idx];
  const current = strip.children[idx]?.querySelector(".tile-name")?.textContent ?? "";
  copy.disabled = remove.disabled = !enabled;
  copy.dataset.idx = idx;
  copy.title = enabled ? current + "を複製" : "メンバーを選択してください";
  remove.title = enabled ? current + "を編成から外す" : copy.title;
  copy.setAttribute("aria-label",copy.title);
  remove.setAttribute("aria-label",remove.title);
  copy.addEventListener("click",() => showToast(current + "を複製しました"));
  remove.addEventListener("click",() => removeMember(idx));
  buffs.insertAdjacentHTML("afterbegin",groupIcon);
  tools.append(actions,buffs);

  const drop = block(removeIcon + "<span>ここにドロップして編成から外す</span>","roster-drop");
  drop.setAttribute("aria-hidden","true");
  deck.append(drop);
  for (const tile of [...strip.children]) {
    memberControls(tile);
    const result = results[Number(tile.dataset.idx)];
    setupFollowUp(tile, result, total, live);
    if (result) attachAttackPicker(tile,result.op,state.rows[tile.dataset.idx]);
    tile.insertAdjacentHTML("afterbegin",'<span class="grip" aria-hidden="true" title="ドラッグで並べ替え・編成から外す"></span>');
    tile.setAttribute("aria-keyshortcuts","Alt+ArrowLeft Alt+ArrowRight");
    tile.addEventListener("keydown",e => {
      if (!e.altKey || !["ArrowLeft","ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const from = Number(tile.dataset.idx);
      moveMember(from,from + (e.key === "ArrowLeft" ? -1 : 1));
    });
  }
  installDrag(strip,drop,moveMember,removeMember);
}
