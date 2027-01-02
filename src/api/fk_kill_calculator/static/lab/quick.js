import {
  addSummon, airborne, attackOptions, autoEnableSourcedBuffs, BASIC_ATTACK, findEntry, isSummon, isSummonAttack,
  makeDefaultExtraParts, makeDefaultRow, maxLevelForElite, replaceMember, resolveEntryValues, selectSummonAttack, syncSkillBuffs, tokensFor,
} from "../engine.js";
import { $, fmtInt, fmtPct } from "../ui/dom.js";
import { render } from "../ui/page_view.js";
import { weightEffect } from "../ui/passive_view.js";
import { catalog, expandedIdx, skillAndBuffIndex, setBuffPanelOpen, setExpandedIdx, state } from "../ui/store.js";
import { block } from "./cards.js";
import { closeFlyout } from "./flyout.js";
import { icon } from "./icons.js";

const growthKeys = ["elite","level","potential","trust","moduleId","moduleLv","skillLevel"];
let memoryPrefix = "fkc-growth-v1-";
const key = id => memoryPrefix + id;
let section = "";
let selected;

export function remember(row) {
  if (!row?.opId || isSummon(row)) return;
  try {
    localStorage.setItem(key(row.opId), JSON.stringify(Object.fromEntries(growthKeys.map(k => [k,row[k]]))));
  } catch { /* 保存不可でも計算は続行 */ }
}

function prepareRow(op, index, preset, append = false) {
  const current = append ? null : state.rows[expandedIdx];
  const row = makeDefaultRow(op,index);
  if (preset) Object.assign(row,preset);
  const entry = findEntry(op,index);
  let prev = state.rows.findLast(r => r.opId === op.id);
  try { prev ??= JSON.parse(localStorage.getItem(key(op.id))); } catch { /* 初期値を使う */ }
  if (prev) {
    const max = {elite:row.elite,potential:5,trust:100,moduleLv:3,skillLevel:row.skillLevel};
    for (const k of growthKeys) {
      if (k === "level") max.level = maxLevelForElite(op,row.elite);
      if (k === "moduleId") {
        if (prev[k] === null || op.modules.some(m => m.id === prev[k])) row[k] = prev[k];
      } else if (Number.isInteger(prev[k]) && prev[k] >= (["level","moduleLv","skillLevel"].includes(k) ? 1 : 0)) {
        row[k] = Math.min(prev[k],max[k]);
      }
    }
    Object.assign(row,resolveEntryValues(entry,row.skillLevel));
    row.extraParts = makeDefaultExtraParts(entry,row.skillLevel);
  }
  remember(current);
  setBuffPanelOpen(false);
  setExpandedIdx(replaceMember(state.rows, append ? state.rows.length : expandedIdx ?? 0, op, row));
  // 自動で付けた素質は発生元を入れ替えたら解除する。手動で選んだ全体バフは残す。
  const enabled = autoEnableSourcedBuffs(catalog,state.globalBuffIds,op.id);
  const added = enabled.filter(id => !state.globalBuffIds.includes(id));
  state.autoSkillBuffIds = [...(state.autoSkillBuffIds ?? []),...added];
  state.globalBuffIds = enabled;
  Object.assign(state,syncSkillBuffs(catalog,state,row));
}

function choose(op, index, preset, append = false) {
  const current = append ? null : state.rows[expandedIdx];
  if (current?.opId === op.id && isSummonAttack(op,findEntry(op,index))) {
    selectSummonAttack(op,state.rows,expandedIdx,findEntry(op,index).skillNum);
    setExpandedIdx(expandedIdx+1);
    return render();
  }
  if (current?.opId === op.id) {
    const command = findEntry(op,index)?.ownerAttack;
    if (command && current.entryIdx !== BASIC_ATTACK && !isSummon(state.rows[expandedIdx+1])) {
      addSummon(op,state.rows,expandedIdx);
      render();
    }
    if (current.entryIdx === index) return render();
    const select = document.querySelector('.lineup [data-field=entryIdx]');
    select.value = String(index);
    select.dispatchEvent(new Event("change",{bubbles:true}));
    return;
  }
  prepareRow(op,index,preset,append);
  render();
}

function search(input, pick = choose) {
  input.removeAttribute("list");
  input.placeholder = "名前で検索（例　ウァン S3）";
  input.autocomplete = "off";
  const original = input.value;
  const choices = block("", "quick-list");
  const wrap = block("", "quick-search");
  input.closest("label").after(wrap);
  wrap.append(choices);
  function hide() {
    choices.replaceChildren();
    input.value = original;
  }
  input.addEventListener("focus",() => input.select());
  input.addEventListener("change",e => e.stopPropagation());
  input.addEventListener("input",e => {
    e.stopPropagation();
    choices.replaceChildren();
    const normalize = s => s.normalize("NFKC").toLowerCase().replace(/\s/g,"");
    const q = normalize(input.value);
    if (!q) return;
    // GALLUS² の末尾も正規化で s2 になる。名前そのものならスキル指定にはしない。
    let skill = q.match(/s([123])$/)?.[1];
    if (skill && catalog.operators.some(o => normalize(o.name) === q)) skill = null;
    const name = skill ? q.slice(0,-2) : q;
    const matches = catalog.operators.filter(o => normalize(o.name).includes(name))
      .sort((a,b) => Number(normalize(b.name) === name) - Number(normalize(a.name) === name));
    for (const op of matches) {
      const line = block();
      const title = document.createElement("strong");
      title.textContent = op.name;
      line.append(title);
      const seen = new Set();
      for (const {e:entry,i} of attackOptions(op)) {
        if ((skill && entry.skillNum !== skill) || seen.has(entry.skillNum)) continue;
        seen.add(entry.skillNum);
        add(i,/^\d+$/.test(entry.skillNum) ? "S" + entry.skillNum : entry.skillNum);
      }
      if (!skill) add(BASIC_ATTACK,op.basicDamageType === null ? "手入力" : "通常");
      function add(i,label) {
        const btn = document.createElement("button");
        btn.textContent = isSummonAttack(op,findEntry(op,i)) ? tokensFor(op)[0].name + " " + label : label;
        btn.setAttribute("aria-label", op.name + " " + label);
        btn.addEventListener("click",() => pick(op,i));
        line.append(btn);
      }
      if (line.childElementCount > 1) choices.append(line);
      if (choices.childElementCount === 8) break;
    }
    if (!choices.childElementCount) choices.textContent = "該当なし。名前を短くしてお試しください。";
  });
  input.addEventListener("keydown",e => {
    if (e.isComposing) return;
    if (e.key === "Escape") hide();
    if (e.key === "Enter") choices.querySelector("button")?.click();
  });
  const container = wrap.parentElement;
  container.addEventListener("focusout",e => {
    if (!container.contains(e.relatedTarget)) hide();
  });
  choices.addEventListener("mousedown",e => e.preventDefault());
}

// 追加は決定時にのみ行う。検索中・キャンセル時は編成、選択、合計を変えない。
export function searchToAdd(input) {
  search(input,(op,index) => {
    closeFlyout();
    choose(op,index,null,true);
    document.querySelector('.op-tile[aria-pressed=true]')?.focus({preventScroll:true});
    window.scrollTo(0,0);
  });
}

function exampleSkill(skillId) {
  for (const op of catalog.operators) {
    const choice = attackOptions(op).find(({e}) => e.skill?.id === skillId);
    if (choice) return [op,choice.i];
  }
}

export function openExample(skillId, preset) {
  const skill = exampleSkill(skillId);
  if (skill) choose(...skill,preset);
}

// 編成例の読み込み中に、途中の合計との差分や撃破演出を出さない。
export function openRosterExample(hp, example) {
  state.enemy = { ...state.enemy,hp,def:500,weight:4,res:50 };
  const rows = example === "atlas" ? [
    ["skchr_huang_3"],["skchr_angel_3"],["skchr_amgoat_3"],["skchr_wang_3",{stones:[6,7,8]}],
    ["skchr_bpipe_3"],["skchr_hsguma_3"],["skchr_plosis_2"],["skchr_aglina_3"],["skchr_phatom_3"],
  ] : example === "unified" ? [["skchr_ling_3"],["skchr_wang_3",{stones:[6,7,8]}],["skchr_huang_3"]] : [["skchr_huang_3"],["skchr_wang_3",{stones:[6,7,8]}],["skchr_orchd2_1"]];
  for (const [id,preset] of rows) {
    const skill = exampleSkill(id);
    if (skill) prepareRow(...skill,preset,true);
  }
  setExpandedIdx(example === "unified" ? 1 : 0);
  render();
}

export function startScreen() {
  const empty = $("empty-panel");
  document.body.classList.toggle("starting",Boolean(empty));
  if (empty) {
    empty.innerHTML = `<div>
      <label>オペレーターとスキル<input type="search"></label>
    </div>
    <div class="try-examples">
      <button type="button" class="demo">ブレイズ S3 で試す</button>
      <a href="?example=clockwork">3人の編成例を開く ↗</a>
    </div>`;
    search(empty.querySelector("input"));
    empty.querySelector(".demo").onclick = () => openExample("skchr_huang_3");
  }
}

export function organize(root,row,result,onSectionChange) {
  if (!isSummon(row)) search(root.querySelector('[data-field="opName"]'));
  if (selected !== row) section = "";
  selected = row;
  if (!row.opId) return;
  const nav = block("", "detail-nav");
  const brief = block("", "brief");
  root.querySelector(".lineup").after(brief);
  root.querySelector('[data-role="passive-panel"]').before(nav);
  const reference = result.passive.ownerAttack != null;
  const groups = [["traits","素質・特性"],["buffs","個別バフ"],["math","計算式"]];
  for (const [id,label] of groups) {
    if (id === "traits" && !root.querySelector(".passive-panel")) {
      if (section === id) section = "";
      continue;
    }
    const btn = document.createElement("button");
    if (id === "buffs" && reference && !result.op.trap) {
      if (section === id) section = "";
      const owner = document.createElement("span");
      owner.className = "buff-recipient";
      owner.textContent = result.op.ownerName + "の";
      btn.append(owner,"個別バフ ↗");
      btn.setAttribute("aria-label",result.op.ownerName + "の個別バフ設定へ");
      btn.dataset.action = "focus-source";
      btn.dataset.idx = expandedIdx - 1;
      btn.dataset.target = "buffs";
      nav.append(btn);
      continue;
    }
    btn.textContent = label;
    btn.dataset.section = id;
    nav.append(btn);
    btn.onclick = () => {
      section = section === id ? "" : id;
      update();
      onSectionChange();
    };
  }
  function update() {
    root.dataset.section = section;
    for (const btn of nav.querySelectorAll("[data-section]")) btn.setAttribute("aria-expanded",String(btn.dataset.section === section));
  }
  update();
}

export function summarize(root,row,r) {
  const entry = findEntry(r.op,row.entryIdx);
  const parts = [];
  if (entry.ownerAttack && r.op.summons[0].trap) parts.push(entry.skill.id === "skchr_rfrost_2" ? "本人の追加射撃" : "本人の通常攻撃");
  if (entry.skill?.id === "skchr_wang_3" && entry.ownerAttack) parts.push("S3発動中は攻撃停止");
  if (entry.skill?.id === "skchr_wang_1" && r.op.trap) parts.push("継続ダメージ1秒分");
  if (entry.stoneLine) {
    const line = r.passive.groups.flatMap(g => g.controls).find(c => c.key === "stoneLine");
    if (line) parts.push(line.count ? "碁石" + line.count + "個連結" : "連結補正なし");
  }
  if (r.op.ownerId && entry.skillNum === "素質2") parts.push("Mon3tr撃破時（撤退を除く）");
  if (r.op.ownerId && entry.skillNum === "モジュールX") parts.push(r.inactive ? "ケルシーのX Lv2以上で解放" : "配置後、初めてHP50%未満になった時");
  if (r.excluded && (r.op.id !== "char_003_kalts" || row.hits || r.slashes.length)) parts.push("合計対象外");
  if (row.slashMode === "only" && !r.excluded) parts.push("本人の攻撃は対象外");
  const flight = r.breakdown.appliedConditional.find(b => b.id === "angelina_alter");
  if (entry.tags?.includes("離陸可能")) {
    const landing = entry.parts?.some(p => p.hitGroup?.grounded);
    parts.push(airborne(row,entry) ? landing ? "着地前は離陸中" : "離陸中" : "地上");
    if (row.opId === "char_1015_aglna2") parts.push(flight?.value ? "第二素質 攻撃力 +" + fmtPct(flight.value,2) + "%" : "第二素質なし");
  }
  const conditions = [...root.querySelectorAll(".passive-control.is-on label span")].map(el => el.textContent).filter(s => s !== "常時");
  if (conditions.length) parts.push(conditions.length > 1 ? "条件成立 " + conditions.length + "件" : conditions[0]);
  const chosen = catalog.inspireSources?.find(s => s.id === row.inspireSourceId);
  const source = r.inspireApplied && r.inspireApplied === r.ownerInspire ? r.op.ownerName + " 素質2" : chosen?.name;
  if (r.inspireApplied) parts.push((source ? source + "の" : "") + "鼓舞 +" + fmtInt(r.inspireApplied.amount));
  else if (row.inspireOn === false && root.querySelector(".inspire-receive")) parts.push("鼓舞 OFF");
  else if (chosen) parts.push(chosen.name + "の鼓舞なし");
  if (row.buffFlat || row.buffPct || root.querySelector("[data-role=row-auto-changed]")) parts.push("手動補正あり");
  const brief = root.querySelector(".brief");
  brief.replaceChildren(...parts.map(text => {
    const item = document.createElement("span");
    item.textContent = text;
    return item;
  }));
  // 素質を開く前でも、重量の仮定と現在の効果を確認し、そのまま敵の入力に移れる。
  const weight = r.passive.groups.flatMap(g => g.controls).find(c => c.target?.startsWith("weight"));
  if (weight && row.slashMode !== "only") {
    const { label, value, condition } = weightEffect(weight, r.enemy);
    const link = document.createElement("button");
    link.type = "button";
    link.className = "brief-target";
    link.dataset.action = "focus-enemy";
    link.dataset.target = "weight";
    link.setAttribute("aria-label",[label, value, condition, "敵の設定へ"].join("、"));
    link.textContent = (r.enemy.weight == null ? "重量を設定" : "重量" + r.enemy.effectiveWeight) +
      "　" + value;
    link.insertAdjacentHTML("beforeend",icon("link"));
    brief.append(link);
  }
  const buffs = root.querySelector('[data-section="buffs"]');
  if (buffs) {
    const count = state.rows[skillAndBuffIndex(expandedIdx)].buffIds.length;
    const text = "個別バフ" + (count ? " " + count : "");
    if (r.op.trap) {
      const recipient = document.createElement("span");
      recipient.className = "buff-recipient";
      recipient.textContent = r.op.ownerName + "の";
      const label = document.createElement("span");
      label.append(recipient,text);
      buffs.replaceChildren(label);
      buffs.setAttribute("aria-label",label.textContent);
    } else buffs.textContent = text;
  }
  if (r.op.id !== "char_003_kalts" && !r.op.ownerId && !r.rowDamage && !row.hits && row.slashMode !== "only") {
    brief.append((row.entryIdx === BASIC_ATTACK ? "攻撃設定" : "スキル設定") + "でHit数・倍率を確認");
  }
}

export function installMemory(exampleKey,preview) {
  if (preview) memoryPrefix = "fkc-preview-growth-v1-";
  if (exampleKey) memoryPrefix += exampleKey + "-";
  // #app の変更処理で育成が確定した後に保存。再描画で元のセレクトが外れてもイベントは届く。
  document.addEventListener("change",e => {
    if (e.target.dataset.role === "passive-growth" ||
        (e.target.dataset.role === "row" && growthKeys.includes(e.target.dataset.field))) {
      remember(state.rows[Number(e.target.dataset.idx)]);
    }
  });
}
