// 追撃は編成枠を消費しない。複製・移動・Solo と共有は参照元の行に従う。
import { findEntry } from "../engine.js";
import { computeSlashes } from "../engine/damage.js";
import { shortSkillRef } from "../ui/deck_view.js";
import { $, fmtInt } from "../ui/dom.js";
import { render } from "../ui/page_view.js";
import { renderSlashControls, renderSlashSummary } from "../ui/row_view.js";
import { catalog, state } from "../ui/store.js";
import { block } from "./cards.js";
import { bindFlyout, closeFlyout, flyout } from "./flyout.js";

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
  const group = strip.children[idx];
  group.querySelector(toggle ? ".follow-actions button" : ".follow-button")?.focus({preventScroll:true});
  const rect = group.getBoundingClientRect();
  const edge = strip.getBoundingClientRect();
  if (rect.right > edge.right) strip.scrollLeft += rect.right - edge.right;
  else if (rect.left < edge.left) strip.scrollLeft += rect.left - edge.left;
}

function offer(member, idx, result, total) {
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
  const base = result.excluded ? result.rowDamage : total;
  const added = Math.round(base + preview.slashDamage) - Math.round(base);
  const list = block(`<button type="button"><span>凛御シルバーアッシュ S2</span>
    <small>物理斬撃 ×${preview.slashes.length}</small><b>+${fmtInt(added)}</b></button>`,"follow-list");
  if (result.excluded) list.querySelector("small").append("・対象外のため試算");
  const box = flyout(button,"follow-add-"+idx,name+"の追撃",list);
  box.classList.add("follow-picker");
  list.querySelector("button").onclick = () => {
    state.rows[idx].slashMode = "add";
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
    row.slashMode = "off";
    delete row.slashDisabled;
    refresh(idx);
  };
  content.append(remove);
}

export function setupFollowUp(tile, result, total, live) {
  if (!result?.op) return;
  const idx = Number(tile.dataset.idx);
  const row = state.rows[idx];
  const member = tile.parentElement;
  if (row.slashMode !== "add" && row.slashMode !== "only") {
    if (catalog.silverashSlash?.length) offer(member,idx,result,total);
    return;
  }
  const name = result.op.name;
  const skill = findEntry(result.op,row.entryIdx);
  tile.querySelector(".tile-skill").textContent = shortSkillRef(skill,{...row,slashMode:"off"});
  if (!result.excluded) tile.querySelector(".tile-value").textContent = row.slashMode === "only" ? "斬撃のみ" : fmtInt(result.ownDamage);
  const pair = block("","roster-pair");
  member.replaceWith(pair);
  const on = !row.slashDisabled;
  const value = !on ? "OFF" : result.excluded ? "対象外" : !result.slashes.length ? "データなし" : fmtInt(result.slashDamage);
  const viewCount = on ? result.slashes.length : row.slashCount;
  const card = block(`<button class="follow-button follow-main" type="button" data-idx="${idx}">
    <span>凛御S2 斬撃${viewCount > 1 ? " ×"+viewCount : ""}</span><b>${value}</b>
    <small>↳ </small></button>
    <div class="follow-actions"><button type="button" aria-pressed="${on}"><span class="member-switch" aria-hidden="true"></span>${on ? "ON" : "OFF"}</button>
    <button type="button">設定</button></div>`,"follow-card");
  pair.append(member,card);
  card.classList.toggle("inactive",!on || result.excluded);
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
    if (on) row.slashDisabled = true;
    else delete row.slashDisabled;
    refresh(idx,true);
  };
  edit.setAttribute("aria-label",button.title);
  edit.onclick = () => button.click();
  settings(button,idx,result,live);
}
