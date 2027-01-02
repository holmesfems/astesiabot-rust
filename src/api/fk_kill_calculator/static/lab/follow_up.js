// 追撃は編成枠を消費しない。複製・移動・Solo と共有は参照元の行に従う。
import { computeSlashes, findEntry, previewBuffChange } from "../engine.js";
import { shortSkillRef } from "../ui/deck_view.js";
import { $, fmtInt } from "../ui/dom.js";
import { render } from "../ui/page_view.js";
import { renderSlashControls, renderSlashSummary } from "../ui/row_view.js";
import { catalog, clearSolo, state } from "../ui/store.js";
import { block } from "./cards.js";
import { bindFlyout, closeFlyout, flyout } from "./flyout.js";

// 既存の共有URLと同じ形式で、本人と斬撃の2つのスイッチを表す。
// どちらもOFFのときだけ行全体を外し、育成・斬撃回数・各撃の攻撃力は保持する。
export function hasFollowUp(row) {
  return row.slashMode === "add" || row.slashMode === "only";
}

function setAttacks(row, own, slash) {
  row.slashMode = own ? "add" : "only";
  if (slash) delete row.slashDisabled;
  else row.slashDisabled = true;
  if (own || slash) delete row.enabled;
  else row.enabled = false;
}

export function toggleAttack(row, target, on) {
  if (!row.solo) clearSolo();
  // 旧形式では本人のOFFで2枚まとめて無効になっていた。
  const enabled = row.enabled !== false || row.solo === true;
  const own = target === "own" ? on : enabled && row.slashMode !== "only";
  const slash = target === "slash" ? on : enabled && !row.slashDisabled;
  setAttacks(row,own,slash);
}

function projected(result) {
  const {row,enemy,attack,breakdown,ownDamage} = result;
  const slashes = computeSlashes(catalog,{...row,slashMode:"add"},enemy,attack,breakdown.shared);
  const slashDamage = slashes.reduce((n,d) => n+d.rowDamage,0);
  return {...result,slashes,slashDamage,rowDamage:ownDamage+slashDamage};
}

function refresh(idx, toggle = false) {
  closeFlyout();
  render();
  const strip = $("deck-tiles");
  const group = strip.querySelector(`.op-tile[data-idx="${idx}"]`).closest(".unit-card,.roster-pair,.roster-member");
  group.querySelector(toggle ? ".follow-actions button" : ".follow-button")?.focus({preventScroll:true});
  const rect = group.getBoundingClientRect();
  const edge = strip.getBoundingClientRect();
  if (rect.right > edge.right) strip.scrollLeft += rect.right - edge.right;
  else if (rect.left < edge.left) strip.scrollLeft += rect.left - edge.left;
}

function offer(member, idx, result, calc) {
  const name = result.op.name;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "follow-button follow-add";
  button.textContent = "＋ 追撃";
  button.dataset.idx = idx;
  button.setAttribute("aria-label",name+"に追撃を追加");
  member.append(button);
  const preview = projected(result);
  // カードは単独の実ダメージ、追加前の予告は合計表示が何点変わるかを示す。
  const waiting = state.rows.some(r => r.solo && r !== result.row);
  const own = result.row.enabled !== false || result.row.solo === true;
  const added = Math.round(calc.total + preview.slashDamage) - Math.round(calc.total);
  const list = block(`<button type="button"><span>凛御シルバーアッシュ S2</span>
    <small>物理斬撃 ×${preview.slashes.length}</small><b>+${fmtInt(added)}</b></button>`,"follow-list");
  if (waiting) list.querySelector("small").append("・Solo中のため試算");
  else if (!own) list.querySelector("small").append("・斬撃のみ");
  const box = flyout(button,"follow-add-"+idx,name+"の追撃",list);
  box.classList.add("follow-picker");
  // OFFの配置先に斬撃を足すと、育成の参照元や自動バフも編成に戻る。
  if (!own && !waiting) box.addEventListener("beforetoggle",e => {
    if (e.newState !== "open") return;
    const rows = state.rows.slice();
    rows[idx] = { ...result.row };
    setAttacks(rows[idx],false,true);
    const trial = previewBuffChange(catalog,state,calc,{rows});
    const delta = Math.round(trial.total) - Math.round(calc.total);
    list.querySelector("b").textContent = (delta > 0 ? "+" : "") + fmtInt(delta);
  });
  list.querySelector("button").onclick = () => {
    setAttacks(state.rows[idx],own,true);
    refresh(idx);
  };
}

function settings(button, idx, result, live) {
  const key = "follow-settings-"+idx;
  const row = state.rows[idx];
  const view = row.slashDisabled ? projected(result) : result;
  // 数値の入力中は編成欄だけが作り直される。入力欄を残し、参照先のボタンをつなぎ直す。
  const existing = live && document.querySelector(`.follow-settings[data-owner="${idx}"]`);
  if (existing) {
    bindFlyout(button,key,existing);
    const summary = existing.querySelector(".slash-result");
    if (summary) summary.innerHTML = renderSlashSummary(view);
    return;
  }
  const content = block(renderSlashControls(row,idx,view,true));
  const title = result.op.name+"の追撃"+(row.slashDisabled ? "（OFF・試算）" : result.excluded ? "（対象外・試算）" : "");
  const box = flyout(button,key,title,content);
  box.classList.add("follow-settings");
  box.dataset.owner = idx;
  $("app").append(box);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "follow-remove";
  remove.textContent = "凛御S2 斬撃を外す";
  remove.onclick = () => {
    // 斬撃だけを使っていた場合も、外した瞬間に本人をONにしない。
    if (row.slashMode === "only") {
      row.enabled = false;
      delete row.solo;
    }
    if (row.soloPart === "slash") clearSolo();
    row.slashMode = "off";
    delete row.slashDisabled;
    refresh(idx);
  };
  content.append(remove);
}

export function setupFollowUp(tile, result, calc, live) {
  if (!result?.op) return;
  const idx = Number(tile.dataset.idx);
  const row = state.rows[idx];
  const member = tile.parentElement;
  if (!hasFollowUp(row)) {
    if (catalog.silverashSlash?.length) offer(member,idx,result,calc);
    return;
  }
  const name = result.op.name;
  const skill = findEntry(result.op,row.entryIdx);
  tile.querySelector(".tile-skill").textContent = shortSkillRef(skill,{...row,slashMode:"off"});
  if (!result.excluded && row.slashMode !== "only") tile.querySelector(".tile-value").textContent = fmtInt(result.ownDamage);
  const pair = block("","roster-pair");
  member.replaceWith(pair);
  const on = !row.slashDisabled && !result.excluded;
  const waiting = result.excluded && row.enabled !== false && !row.slashDisabled;
  const value = !on ? waiting ? "待機中" : "対象外" : !result.slashes.length ? "データなし" : fmtInt(result.slashDamage);
  const viewCount = row.slashDisabled ? row.slashCount : result.slashes.length;
  const card = block(`<button class="follow-button follow-main" type="button" data-idx="${idx}">
    <span>凛御S2 斬撃${viewCount > 1 ? " ×"+viewCount : ""}</span><b>${value}</b>
    <small>↳ </small></button>
    <div class="follow-actions"><button type="button" aria-pressed="${on}"><span class="member-switch" aria-hidden="true"></span>${on ? "ON" : "OFF"}</button>
    <button type="button">設定</button></div>`,"follow-card");
  pair.append(member,card);
  card.classList.toggle("inactive",!on);
  const button = card.querySelector(".follow-main");
  button.style.setProperty("--digits",String(Math.max(6,value.length)));
  button.querySelector("small").append(name);
  button.insertAdjacentHTML("beforeend", `<svg class="ice-seal" viewBox="-44 -44 88 88" aria-hidden="true">
    <use href="#field-limb"/>
    <g stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round">
      ${[0,60,120].map(angle => `<path transform="rotate(${angle})" d="M0 -23V23 M-7 -17L0 -10L7 -17 M-7 17L0 10L7 17"/>`).join("")}
    </g></svg>`);
  button.title = name+"の追撃を設定";
  const [toggle, edit] = card.querySelectorAll(".follow-actions button");
  toggle.setAttribute("aria-label",name+"の凛御S2 斬撃を有効にする");
  toggle.onclick = () => {
    toggleAttack(row,"slash",!on);
    refresh(idx,true);
  };
  edit.setAttribute("aria-label",button.title);
  edit.onclick = () => button.click();
  settings(button,idx,result,live);
}
