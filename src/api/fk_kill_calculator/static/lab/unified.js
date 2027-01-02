// 計算・保存の行を変えず、本人と召喚物・追撃を1枚の札にまとめる。
import { isSummon } from "../engine.js";
import { fmtInt } from "../ui/dom.js";
import { render } from "../ui/page_view.js";
import { inspireOrigin, clearSolo, state, setExpandedIdx, setBuffPanelOpen } from "../ui/store.js";
import { block } from "./cards.js";
import { hasFollowUp, toggleAttack } from "./follow_up.js";


function button(label,idx,field) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  el.dataset.role = "deck";
  el.dataset.idx = idx;
  el.dataset.field = field;
  return el;
}

function soloButton(idx,part,name,single = false) {
  const row = state.rows[idx];
  const group = part === "group";
  const active = !!row.solo && (single || (row.soloPart ?? "own") === part);
  const el = button(group ? "Solo" : "",idx,"solo-"+part);
  if (!group) el.innerHTML = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="7.5"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>
    <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none"/></svg>`;
  if (single || part === "own") el.dataset.field = "solo";
  el.className = group ? "unit-isolate" : "line-isolate";
  el.title = active ? "Soloを解除" : name + (group ? "のONの攻撃をまとめて試す" : "の攻撃だけで試す");
  el.setAttribute("aria-label",el.title);
  el.setAttribute("aria-pressed",active);
  el.onclick = () => {
    clearSolo();
    if (!active) {
      row.solo = true;
      if (!isSummon(row)) row.soloPart = part;
      if (!group || single) {
        if (inspireOrigin) setBuffPanelOpen(false);
        setExpandedIdx(idx);
      }
    }
    render();
  };
  return el;
}

function attackLine(card,result,idx,tile,part) {
  const {op,row,excluded} = result;
  const slash = part === "slash";
  const kind = slash ? "追撃" : op.trap ? "罠" : op.ownerId ? "召喚" : "本人";
  const label = slash ? "凛御S2" + (row.slashCount > 1 ? " ×"+row.slashCount : "") :
    op.ownerId ? op.name : "本人";
  const name = slash ? op.name+"の凛御S2斬撃" : op.name;
  const solo = row.solo && row.soloPart;
  const enabled = row.enabled !== false && (slash ? !row.slashDisabled : row.slashMode !== "only");
  const on = !excluded && (solo === "own" || solo === "slash" ? solo === part :
    (slash ? !row.slashDisabled : row.slashMode !== "only"));
  const amount = slash ? result.slashDamage : result.ownDamage;
  const line = block("","unit-line");
  line.dataset.kind = kind;
  if (op.ownerId) line.classList.add("summon-member");
  line.style.setProperty("--tile-color",tile.style.getPropertyValue("--tile-color") || "#c2caff");
  line.classList.toggle("asleep",!on);
  const caption = document.createElement("span");
  caption.className = "line-label";
  caption.textContent = label;
  if (op.ownerId || slash) {
    const tag = document.createElement("small");
    tag.textContent = kind;
    caption.prepend(tag);
  }
  const value = document.createElement("b");
  value.className = "tile-value";
  value.textContent = on ? fmtInt(amount) : "—";
  const heading = tile.querySelector(".tile-heading");
  tile.replaceChildren(caption,value);
  if (heading) {
    heading.hidden = true;
    tile.append(heading);
  }
  tile.classList.add("unit-part");
  tile.setAttribute("aria-label",name + " " + value.textContent + "の設定");
  const muted = state.rows[Number(card.dataset.idx)].groupMuted && !state.rows.some(r => r.solo);
  const checked = muted ? enabled : on;
  const toggle = button(checked ? "ON" : "OFF",idx,"switch-"+part);
  if (!slash) toggle.dataset.field = "enabled";
  toggle.className = "line-toggle";
  toggle.setAttribute("aria-pressed",checked);
  toggle.title = name+"を計算に含める";
  toggle.setAttribute("aria-label",toggle.title);
  if (excluded && enabled && !muted) toggle.textContent = "待機";
  toggle.onclick = () => {
    if (!row.solo || row.soloPart !== "group") clearSolo();
    if (hasFollowUp(row)) toggleAttack(row,part,!checked);
    else if (checked) row.enabled = false;
    else delete row.enabled;
    render();
  };
  line.append(tile,toggle,soloButton(idx,part,name));
  card.append(line);
}

// 札全体のスイッチと行別の設定を分離。個別Soloも一時的な試算として扱う。
function footer(group,idx,result,child,follow) {
  const {row,op} = result;
  const bar = block("","unit-tools");
  const single = !child && !follow;
  const any = row.enabled !== false || (child && child.row.enabled !== false);
  const on = !result.excluded || !!(child && !child.excluded);
  const toggle = button(on ? "ON" : "OFF",idx,single ? "enabled" : "unit-power");
  toggle.insertAdjacentHTML("afterbegin",'<span class="member-switch" aria-hidden="true"></span>');
  toggle.setAttribute("aria-label",op.name+"のカード全体を計算に含める");
  toggle.setAttribute("aria-pressed",on);
  toggle.onclick = () => {
    clearSolo();
    if (on && single) row.enabled = false;
    else if (on) row.groupMuted = true;
    else {
      delete row.groupMuted;
      // 手動で全行をOFFにしていた場合も、カードから復帰できる。
      if (!any) {
        if (child) delete child.row.enabled;
        else if (follow) toggleAttack(row,"own",true);
        else delete row.enabled;
      }
    }
    render();
  };
  const solo = soloButton(idx,"group",op.name,single);
  solo.disabled = !single && !any && !row.solo;
  bar.append(toggle,solo);
  if (follow) {
    const edit = button("追撃設定",idx,"unit-follow");
    edit.setAttribute("aria-label",op.name+"の追撃設定");
    edit.onclick = () => follow.click();
    bar.append(edit);
  } else {
    const add = group.querySelector(".follow-add");
    const picker = group.querySelector(".follow-picker");
    if (add) bar.append(add);
    if (picker) bar.append(picker);
  }
  return bar;
}

export function unify(strip,calc) {
  strip.classList.add("unified-strip");
  const groups = [...strip.children];
  for (let i=0; i<groups.length; i++) {
    const result = calc.results[i];
    if (!result || isSummon(result.row)) continue;
    const child = isSummon(state.rows[i+1]) && calc.results[i+1];
    const group = groups[i];
    const follow = group.querySelector(".follow-main");
    const bar = footer(group,i,result,child,follow);
    if (!child && !follow) {
      group.append(bar);
      if (result.row.groupMuted && !result.row.solo) group.querySelector(".tile-value").textContent = "対象外";
      continue;
    }
    const tile = group.querySelector(".op-tile");
    const main = result.op.name;
    const card = block("","unit-card");
    card.dataset.idx = i;
    if (group.classList.contains("summon-owner")) card.classList.add("summon-owner");
    card.style.setProperty("--tile-color",tile.style.getPropertyValue("--tile-color"));
    const head = button("",i,"unit-head");
    head.className = "unit-head";
    head.dataset.action = "edit-row";
    const total = (result.excluded ? 0 : result.rowDamage) + (child && !child.excluded ? child.rowDamage : 0);
    head.innerHTML = '<span class="tile-name"></span><b></b>';
    head.querySelector("span").textContent = main;
    head.querySelector("b").textContent = fmtInt(total);
    if (fmtInt(total).length > 7) head.classList.add("long-total");
    head.prepend(tile.querySelector(".grip"));
    const top = block("","unit-top");
    top.append(head,group.querySelector(".roster-seal"));

    group.replaceWith(card);
    card.append(top);
    attackLine(card,result,i,tile,"own");
    if (child) {
      attackLine(card,child,i+1,groups[i+1].querySelector(".op-tile"),"own");
      groups[i+1].remove();
    }
    if (follow) attackLine(card,result,i,follow,"slash");
    card.append(bar);
  }
}
