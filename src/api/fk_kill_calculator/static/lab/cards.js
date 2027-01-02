import { buffEligible, isSummon, summonBuffCondition, computeBuffBreakdown, computeInspireSource, findEntry, findOperator, findSingleTargetConflicts, receivesBuff, resolveConditionalValue, valueAtLevel, WIND_EYE_COST } from "../engine.js";
import { buffEffectName, buffValueLabel, renderBuffAxisControls, renderReceiving, renderWindEyeReceipt } from "../ui/buff_view.js";
import { escapeHtml as esc, fmtInt, fmtPct, trimNum } from "../ui/dom.js";
import { buffRequirement } from "../ui/enemy_view.js";
import { renderInspireSourceCard } from "../ui/inspire_view.js";
import { buffLevels, buffLevelsState, catalog, formation, recipientRows, inspireStates, linkedOperatorFor, sourceCfg, state } from "../ui/store.js";
import { flyout } from "./flyout.js";
import { icon } from "./icons.js";

export const buff = id => catalog.buffers.find(b => b.id === id);
export const amount = b => resolveConditionalValue(b, buffLevels(b));
export const effect = (b, value = amount(b)) => {
  const label = buffValueLabel(b, value, buffLevels(b));
  return label.startsWith("+") ? buffEffectName(b) + " " + label : label;
};

export function block(html = "", name = "") {
  const el = document.createElement("div");
  el.className = name;
  el.innerHTML = html;
  return el;
}

export function opener(label, name = "adjust") {
  const el = document.createElement("button");
  el.type = "button";
  el.className = name;
  el.setAttribute("aria-label", label);
  el.title = label;
  el.innerHTML = icon("settings");
  return el;
}

// 星と軌道の原画はページで共有する。表示はボタンの aria-pressed だけで切り替える。
const sky = `<span class="effect-sky" aria-hidden="true">
  <svg viewBox="0 0 204 100" fill="none">
    <use class="effect-dust" href="#buff-sky-dust"/>
    <use class="effect-arcs" href="#buff-arcs"/>
    <g class="star-orbit"><use class="star-rings" href="#buff-rings"/><use href="#buff-dial"/></g>
    <use class="effect-star" href="#buff-beacon"/>
  </svg></span>`;

function effectText(value) {
  return value.split(/([+−-]?\d[\d,.]*%?)/).map((s,i) => i % 2 ? "<span>" + s + "</span>" : esc(s)).join("");
}

// 一覧のON/OFFボタンと設定ボタンは兄弟にして、設定を見ただけでは選択を変えない。
function card(button, key, title, target, value, body) {
  const wrap = block("", "effect-card");
  const warning = button.querySelector(".chip-warn");
  button.className = "effect-toggle";
  button.dataset.field = "toggle-" + key;
  button.removeAttribute("title");
  // 「ブロック中」などの条件はひとかたまりで次の行へ送る。
  const name = esc(title).replace(/（[^（）]+）$/, '<span class="effect-condition">$&</span>');
  button.innerHTML = `${sky}<span class="effect-label">
    <span class="effect-name"><strong>${name}</strong><small>${esc(target)}</small></span>
    <span class="effect-values"><b>${effectText(value)}</b>${icon("check")}</span></span>`;
  if (warning) button.querySelector("strong").prepend(warning);
  const edit = opener(title + "の設定");
  wrap.append(button, edit);
  const pop = flyout(edit, key, title, body);
  // 鼓舞は設定の中で攻撃力と加算量をまとめて更新する。
  if (!button.dataset.sourceId) {
    const amountLabel = document.createElement("b");
    amountLabel.className = "effect-amount";
    amountLabel.textContent = value;
    pop.querySelector(".fly-close").before(amountLabel);
  }
  return wrap;
}

function recipient(b, row, i) {
  const op = findOperator(catalog, row.opId);
  if (!op) return "";
  const entry = findEntry(op, row.entryIdx);
  if (!recipientRows.includes(row) || !buffEligible(b, row, entry)) return "";
  const fixed = row.opId === b.source.operatorId && ["halo_arts","silverash_alter"].includes(b.id);
  const title = op.name + " " + (entry.skillNum ? /^\d+$/.test(entry.skillNum) ? "S" + entry.skillNum : entry.skillNum : "通常攻撃");
  const name = esc(title);
  if (!b.rules?.recipient || fixed) return `<span>${name}</span>`;
  const checked = receivesBuff(b, row, entry, op);
  if (b.id === "silverash_alter") return renderWindEyeReceipt(op, row, checked, `data-idx="${i}"`, title);
  return `<label class="recipient"><span>${name}</span><span><input type="checkbox" data-role="receiving"
    data-idx="${i}" data-buff-id="${esc(b.id)}" data-field="receiving-${esc(b.id)}" ${checked ? "checked" : ""}>
    ${esc(b.rules.recipient)}</span></label>`;
}

function recipients(b, target) {
  const items = state.rows.map((r,i) => recipient(b,r,i)).join("");
  if (b.id === "silverash_alter") target = `初回コスト${WIND_EYE_COST}以下で自動ON`;
  return `<h4>対象${target ? "（" + esc(target) + "）" : ""}</h4>
    <div class="recipients">${items || "<small>計算中のメンバーに該当者なし</small>"}</div>`;
}

// スキルLvと素質を両方参照するバフでは、どちらの設定にも直接移れるようにする。
function sourceLinks(content, linked, source) {
  const ref = content.querySelector('[data-action="focus-source"]');
  if (!ref) return;
  const group = ref.parentElement;
  group.replaceChildren();
  function add(label, target) {
    const link = ref.cloneNode(false);
    link.textContent = linked.name + "の" + label;
    link.insertAdjacentHTML("beforeend",icon("link"));
    link.dataset.target = target;
    group.append(link);
  }
  if (linked.bardId) return add("鼓舞設定", "bard");
  if (linked.skillLinked && (source.skill || source.scale?.varies)) add("スキル設定", "skillLevel");
  if (source.talent || !group.childElementCount) add("育成設定", "elite");
}

function buffNote(b, levels) {
  const { stage, scale, basePct } = b.source;
  if (stage?.skillLabel) return stage.skillLabel + "の強化段階";
  if (basePct != null && scale && (!b.rules?.optionalScale || levels.scaleOn)) {
    const factor = valueAtLevel(scale.valuesByLevel, levels.skillLevel ?? b.source.defaults.skillLevel);
    return `基本補正 +${fmtPct(basePct,2)}% × ${trimNum(factor)}（S${scale.skillNum}）`;
  }
  return b.note || b.bonus?.note;
}

function buffCard(button, prefix) {
  const b = buff(button.dataset.buffId);
  const levels = buffLevels(b);
  const linked = linkedOperatorFor(b);
  const { controls, hint, value } = renderBuffAxisControls(b, levels, linked);
  const global = b.scope.type === "conditional";
  const enemy = b.rules?.effect?.startsWith("enemy");
  const tags = b.scope.targetTags ?? b.rules?.recipientTags;
  const requirement = buffRequirement(b.id);
  const scope = tags?.join("/") ?? "";
  const target = scope === "全員" || scope === "離陸可能" ? b.rules?.recipient ?? scope : scope;
  const condition = !global && isSummon(state.rows[button.dataset.idx]) && summonBuffCondition(b.id);
  const caption = enemy ? requirement && !requirement.active ? "未成立" : "" : condition?.label ?? target;
  const text = effect(b, value);
  const note = condition?.note ?? buffNote(b, levels);
  const content = block(`${controls ? `<div class="cond-source-controls">${controls}</div>` : ""}${hint}
    ${note ? `<p class="explain">${esc(note)}</p>` : ""}
    ${global && !enemy ? recipients(b, scope) : ""}`, "buff-settings");
  if (linked) sourceLinks(content, linked, b.source);
  for (const el of content.querySelectorAll("select")) {
    const name = { elite:"昇進", potential:"潜在", moduleId:"モジュール", moduleLevel:"モジュールLv", skillLevel:"スキルLv", stageIndex:"装置の強化段階" };
    el.setAttribute("aria-label",name[el.dataset.field] ?? el.closest("label")?.firstChild.textContent.trim() ?? "条件");
  }
  return card(button, prefix + b.id, b.name, caption, text, content);
}

export function individualCards(root) {
  const grid = root.querySelector('.chip-row:has([data-action="toggle-row-buff"])');
  if (!grid) return;
  grid.parentElement.querySelector(".buff-levels")?.remove();
  grid.classList.add("effect-grid");
  const buttons = [...grid.children];
  grid.replaceChildren(...buttons.map(btn => buffCard(btn, "personal-")));
}

export function globalCards(root) {
  const levels = buffLevelsState();
  const conflicts = findSingleTargetConflicts(catalog, recipientRows, inspireStates(), levels);
  const template = document.createElement("template");
  for (const item of root.querySelectorAll(".buff-choice")) {
    const btn = item.querySelector("button");
    const id = btn.dataset.sourceId;
    if (!id) {
      item.replaceChildren(buffCard(btn, "global-"));
      continue;
    }
    const source = catalog.inspireSources.find(s => s.id === id);
    const cfg = sourceCfg(source);
    const r = computeInspireSource(source, cfg, catalog, formation.globalBuffIds, levels);
    template.innerHTML = renderInspireSourceCard(source, conflicts, true);
    const form = template.content.firstElementChild;
    const tile = card(btn, "bard-" + id, source.name, "S" + cfg.skillNum, "攻撃力 +" + fmtInt(r.amount), form);
    tile.querySelector(".effect-label b").dataset.bard = id;
    item.replaceChildren(tile);
  }
}

export function refreshBards() {
  for (const el of document.querySelectorAll("[data-bard]")) {
    const source = catalog.inspireSources.find(s => s.id === el.dataset.bard);
    const r = computeInspireSource(source, sourceCfg(source), catalog, formation.globalBuffIds, buffLevelsState());
    el.innerHTML = effectText("攻撃力 +" + fmtInt(r.amount));
  }
}

export function passiveCards(root) {
  if (!root) return;
  for (const arrow of root.querySelectorAll(".ref-arrow")) arrow.innerHTML = icon("link");
  if (state.rows[root.dataset.idx].slashMode !== "only") root.querySelector(".group-sub")?.remove();
  root.querySelector(":scope > .passive-result + .field-hint")?.remove();
  // 素質の全体バフを外しても受け手の条件欄の場所を維持する。
  const ids = [...root.querySelectorAll(".passive-link")].map(el => el.dataset.buffId)
    .filter(id => buff(id)?.rules?.recipient && !(id === "angelina_alter" && root.dataset.op === "char_1015_aglna2"));
  if (ids.length) {
    const row = state.rows[root.dataset.idx];
    const entry = findEntry(findOperator(catalog,row.opId),row.entryIdx);
    const all = [...new Set([...formation.globalBuffIds, ...ids])].sort();
    const preview = computeBuffBreakdown(row,entry,catalog,all,buffLevelsState());
    const fields = block(renderReceiving(preview,row.opId,row,`data-idx="${root.dataset.idx}"`));
    for (const input of fields.querySelectorAll("input")) {
      if (formation.globalBuffIds.includes(input.dataset.buffId)) continue;
      input.disabled = true;
      input.checked = false;
      input.closest("label").classList.remove("is-on");
    }
    root.querySelector(".receive-group")?.remove();
    root.querySelector(".passive-result").before(...fields.childNodes);
  }
  for (const group of root.querySelectorAll(".passive-group")) {
    const details = group.querySelector("details");
    const summary = details.querySelector("summary");
    const title = [...summary.childNodes].filter(node => node.nodeName !== "SMALL")
      .map(node => node.textContent).join("").trim();
    const btn = opener(title + "の詳細", "trait-name");
    btn.prepend(...summary.childNodes);
    details.before(btn);
    const info = block();
    info.append(details);
    for (const child of group.querySelectorAll(":scope > .cond-source-controls, :scope > p")) info.append(child);
    const pop = flyout(btn, "passive-" + details.dataset.passiveGroup, title, info);
    if (details.querySelector(".passive-growth")) {
      const note = document.createElement("small");
      note.textContent = "育成と連動";
      pop.querySelector(".fly-header strong").after(note);
    } else if (group.classList.contains("is-locked")) {
      pop.querySelector(".fly-header strong").append("　" + btn.querySelector("small").textContent);
    }
    pop.addEventListener("beforetoggle", e => { details.open = e.newState === "open"; });
    for (const link of group.querySelectorAll(".passive-link")) {
      const b = buff(link.dataset.buffId);
      link.dataset.field = "linked-" + b.id;
      link.textContent = b.name + " ・ " + effect(b) + "　" + (link.getAttribute("aria-pressed") === "true" ? "ON" : "OFF");
      link.title = "全体バフと連動";
    }
  }
}
