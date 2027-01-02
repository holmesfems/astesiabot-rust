import { initUi } from "../ui.js";
import { installMemory, openExample, openRosterExample, organize, startScreen, summarize } from "./quick.js";
import { $, fmtInt, fmtPct } from "../ui/dom.js";
import { BASIC_ATTACK, findEntry, isSummon, tokensFor, resolveEntryValues } from "../engine.js";
import { skillLevelOptionLabel } from "../ui/buff_view.js";
import { attackSummaryFields } from "../ui/row_view.js";
import { attackMark, decorateOptions, skillNumber } from "./attack_picker.js";
import { setupRoster, summonControl, tileChart } from "./roster.js";
import { icon } from "./icons.js";
import { setPageEnhancer } from "../ui/page_view.js";
import { buffPanelOpen, expandedIdx, setEnemyOpen, state, useWorkspaceStorage } from "../ui/store.js";
import { block, globalCards, individualCards, opener, passiveCards, refreshBards } from "./cards.js";
import { flyout, installFlyouts, restoreFlyout } from "./flyout.js";
import { buffBreakdown } from "./breakdown.js";
import { setupPersonal, updatePersonal } from "./personal.js";
import { updateGlobal } from "./impact.js";
import { observeDamage } from "./observatory.js";
import { installPreviews, resetPreviews } from "./preview.js";
import { installSummaryBar, updateSummary } from "./summary_bar.js";

// 共通フォームのうち、カードに紐づく設定だけを近くに開く。
function enemyPanel(live, total) {
  const plate = $("enemy-plate");
  const drawer = $("enemy-drawer");
  plate.removeAttribute("data-action");
  setEnemyOpen(false);
  $("hud").classList.remove("hud-open");
  const change = plate.querySelector(".plate-open");
  change.textContent = "変更";
  plate.querySelector(".plate-label").insertAdjacentHTML("afterbegin",
    '<svg viewBox="-44 -44 88 88" aria-hidden="true"><use href="#enemy-eclipse"/></svg>');
  // 反重力の自動切り替えでステータスが増えても、狭い画面で編成の位置を変えない。
  const stats = document.createElement("span");
  stats.className = "plate-stats";
  change.before(plate.querySelector(".plate-status"));
  stats.append(...plate.querySelectorAll(":scope > span:not(.plate-heading)"));
  plate.append(stats);
  if (live) {
    plate.dataset.fly = "enemy";
    plate.setAttribute("aria-controls",drawer.parentElement.id);
    plate.setAttribute("aria-haspopup","dialog");
    plate.setAttribute("aria-expanded",drawer.parentElement.matches(":popover-open"));
  } else {
    drawer.hidden = false;
    const pop = flyout(plate,"enemy","敵とステージ",drawer);
    // 狭い画面では設定が合計表示にかぶるため、編集中の結果も同じ値で示す。
    pop.querySelector(".fly-close").before(block("", "enemy-total"));
  }
  drawer.parentElement.querySelector(".enemy-total").textContent = "合計 " + fmtInt(total);
}

// 選択肢の表記をそのまま使い、S番号だけを左の目盛りに移す。
function decoratePick(label) {
  const input = label.querySelector("input,select");
  const choice = document.createElement("span");
  choice.className = "field-choice";
  input.before(choice);
  choice.append(input);
  const option = input.selectedOptions?.[0];
  const number = option && skillNumber(option);
  const symbol = option ? "field-skill" : "field-north";
  const center = number ? `<text y="8" text-anchor="middle" fill="currentColor">${number}</text>`
    : option ? attackMark(option) : "";
  label.insertAdjacentHTML("afterbegin", `<svg class="field-seal" viewBox="-44 -44 88 88" aria-hidden="true">
    <use href="#${symbol}"/>${center}</svg>`);
  if (option) {
    // 長いスキル名や「段別」「FK」の後置情報も、押す前に読めるよう折り返す。
    const caption = document.createElement("span");
    caption.className = "skill-caption";
    caption.setAttribute("aria-hidden","true");
    caption.textContent = option.text.slice(number?.length ?? 0).trim();
    choice.append(caption);
    decorateOptions(input);
  } else choice.insertAdjacentHTML("beforeend",icon("search"));
}

// オペレーターと攻撃方法はそれぞれ、選択欄・設定の入口・現在値をひとまとまりにする。
function field(lineup, label, kind, text, key, title, content) {
  const group = block("", "editor-field " + kind);
  const pair = block("", "field-pair");
  const pick = block("", "field-pick");
  const tools = block("", "field-tools");
  const trigger = opener(title, "field-settings");
  trigger.append(text);
  decoratePick(label);
  pick.append(label);
  tools.append(trigger);
  pair.append(pick, tools);
  const box = content ? flyout(trigger,key,title,content) : null;
  const summary = block("", "field-summary");
  group.append(pair,summary);
  lineup.append(group);
  return { group, tools, box, summary };
}

function setupRow(root,row,result) {
  const head = root.querySelector(".row-field");
  root.querySelector(".rowfoot").remove();
  if (!row.opId) return;
  const attack = head.nextElementSibling;
  const lineup = block("", "lineup");
  root.prepend(lineup);
  const growth = root.querySelector('[data-role="module-grid"]')?.closest(".group");
  const child = result.op.ownerId;
  const operator = field(lineup, head.querySelector("label"), "operator-field", "育成", "growth", "育成・モジュール", child ? null : growth);
  operator.group.insertAdjacentHTML("afterbegin",tileChart(child ?? row.opId));
  if (tokensFor(result.op).length && (isSummon(state.rows[expandedIdx+1]) || ["add","only"].includes(row.slashMode))) {
    operator.tools.prepend(summonControl(expandedIdx,result.op));
  }
  if (child) {
    root.querySelector(".summon-growth").remove();
    operator.group.classList.add("summon-field");
    const label = operator.group.querySelector("label");
    [...label.childNodes].find(node => node.nodeType === Node.TEXT_NODE).textContent = result.op.trap ? "罠" : "召喚物";
    label.querySelector(".field-choice").textContent = result.op.name;
    operator.tools.innerHTML = `<button type="button" class="summon-source" data-action="focus-source" data-idx="${expandedIdx-1}">育成 ↗</button>`;
    const source = document.createElement("button");
    source.type = "button";
    source.className = "owner-link";
    source.dataset.action = "edit-row";
    source.dataset.idx = expandedIdx-1;
    source.textContent = result.op.ownerName + " ↗";
    label.querySelector(".field-choice").append(source);
  }
  head.remove();

  const skill = block("", "attack-fields");
  const values = root.querySelector("details.auto");
  const levelLine = attack.querySelector(".skill-line");
  skill.append(levelLine);
  if (values) skill.append(values);
  const basic = row.entryIdx === BASIC_ATTACK;
  const settings = basic || result.passive.standalone || (child && !result.op.trap) ? "攻撃設定" : "スキル設定";
  const edit = field(lineup, attack.querySelector("label"), "attack-field",
    settings, "auto", basic ? "通常攻撃の設定" : settings, skill);
  if (child) {
    const decay = skill.querySelector(".decay-control");
    if (decay) {
      skill.querySelector(".skill-line").after(decay);
      decay.classList.add("skill-decay");
    }
  }
  if (row.opId === "char_003_kalts" && !basic && values && row.slashMode !== "only") {
    const manual = document.createElement("details");
    manual.className = "owner-manual";
    manual.innerHTML = "<summary>ケルシー本人の攻撃を手入力</summary>";
    manual.open = !!row.hits;
    manual.append(levelLine.querySelector('[data-field="hits"]').closest("label"),values);
    skill.append(manual);
  }
  if (child && !result.op.trap && findEntry(result.op,row.entryIdx).skill) {
    const source = block(`<button class="owner-skill" type="button" data-action="focus-source" data-idx="${expandedIdx-1}" data-target="skillLevel">${result.op.ownerName}のスキルLvを変更 ↗</button>`);
    skill.prepend(source);
  }
  if (values) edit.box.addEventListener("beforetoggle", e => { values.open = e.newState === "open"; });
  const description = attack.querySelector(".skill-info");
  if (description) {
    const btn = opener("スキル説明","info-key");
    btn.textContent = "スキル説明";
    const content = block();
    content.append(attack.querySelector(".skill-scope"),description);
    edit.tools.prepend(btn);
    const pop = flyout(btn,"skill","スキル説明",content);
    pop.addEventListener("beforetoggle",e => { description.open = e.newState === "open"; });
  }
  const board = root.querySelector(".stone-board-block");
  if (board) {
    const btn = opener("碁石を配置","board-key");
    btn.textContent = "碁石を配置";
    edit.summary.append(btn);
    flyout(btn,"stones","碁石を配置",board);
  }
  edit.summary.append(block("", "attack-summary"));
  // 狭い画面では上に開く設定がダメージ欄を覆うので、編集中の本人分を見出しにも出す。
  for (const box of lineup.querySelectorAll(".flyout:not(:has(.skill-info))")) {
    box.querySelector(".fly-close").before(block("", "member-total"));
  }
  // 未解放・手入力など、結果を読む前に必要な注意は設定を開かなくても見せる。
  lineup.after(...attack.children);
  attack.remove();

  individualCards(root);
  const buffs = root.querySelector(":scope > .group");
  if (buffs) {
    buffs.classList.add("personal");
    const title = buffs.querySelector(".group-title");
    title.textContent = result.op.trap ? result.op.ownerName + "の個別バフ" : "個別バフ";
    const tags = root.querySelector(".row-tags");
    if (tags) buffs.querySelector(".personal-head").after(tags);
    buffs.querySelector(".group-label")?.classList.add("visually-hidden");
    const line = buffs.querySelector(".row-conditional-status");
    if (line) {
      line.firstChild.textContent = "対象の全体バフ　";
      buffs.append(line);
    }
    setupPersonal(buffs);
  }
  const formula = root.querySelector(".row-formula");
  formula.before(block("", "row-stats"), block("", "row-effects"));
}

function updateSection(root, calc) {
  if (root.dataset.section === "math") {
    root.querySelector(".row-effects").innerHTML = buffBreakdown(expandedIdx, calc);
  } else {
    updatePersonal(root, calc);
  }
}

function showFacts(container, facts) {
  container.replaceChildren(...facts.map(text => {
    const part = document.createElement("span");
    part.textContent = text;
    return part;
  }));
}

function settingsSummary(root,row,result,child) {
  const damage = fmtInt(result.rowDamage);
  const label = result.excluded ? "対象外・試算" : "この攻撃";
  const healing = row.opId === "char_003_kalts" && !row.hits && row.slashMode !== "only" && row.slashMode !== "add";
  for (const total of root.querySelectorAll(".member-total")) {
    total.textContent = !healing ? label + " " + damage :
      child ? child.op.name + (child.excluded ? " 試算 " : " ") + fmtInt(child.rowDamage) : "召喚なし";
  }
  const mod = result.op.modules.find(m => m.id === row.moduleId);
  const growth = ["E" + row.elite + " Lv" + row.level, "潜在" + (row.potential + 1),
    mod ? mod.typeName + " Lv" + row.moduleLv : "モジュールなし"];
  if (result.passive.ownerAttack != null) growth.push(result.op.ownerName + "の攻撃力 " + fmtInt(result.attack));
  else if (result.op.ownerId && result.op.basicDamageType) growth.push("基礎攻撃力 " + fmtInt(result.atk));
  else if (row.trust !== 100) growth.push("信頼" + row.trust + "%");
  showFacts(root.querySelector(".operator-field .field-summary"), growth);
  const skill = [];
  if (row.entryIdx !== BASIC_ATTACK && !result.passive.standalone) skill.push(skillLevelOptionLabel(row.skillLevel));
  const board = root.querySelector(".board-key");
  if (board) board.textContent = "碁石を配置（" + result.parts.reduce((n,p) => n + p.count,0) + "個発動）";
  else if (!healing && row.slashMode !== "only" && result.groupHits == null) skill.push(result.hits + " Hit");
  const entry = findEntry(result.op,row.entryIdx);
  if (healing) {
    skill.push(child ? child.op.name : "召喚なし");
    const childEntry = child && findEntry(child.op,child.row.entryIdx);
    if (childEntry?.skill) {
      const pct = resolveEntryValues(childEntry,row.skillLevel).selfPct;
      skill.push(pct ? "攻撃力 +" + fmtPct(pct,2) + "%" + (entry.skillNum === "3" ? " → 0% ・ 確定" : "") : "通常攻撃");
    } else if (childEntry) skill.push(childEntry.skillNum);
  } else {
    const fields = attackSummaryFields(entry,row,result.condition,true,result.passive);
    if (result.op.ownerId && entry.skill?.id === "skchr_kalts_3" && row.slashMode !== "only") {
      const max = resolveEntryValues(entry,row.skillLevel).selfPct;
      fields.push(row.selfPct === max ? "発動直後" : row.selfPct === 0 ? "減衰後 +0%" : "手動指定");
    }
    skill.push(...fields);
  }
  showFacts(root.querySelector(".attack-summary"), skill);
  const summary = root.querySelector(".row-stats");
  summary.innerHTML = `<span>攻撃力 <b>${fmtInt(result.attack)}</b></span><span>${label} <b>${damage}</b></span>`;
}

const hudSize = new ResizeObserver(() => {
  document.documentElement.style.setProperty("--hud-height", $("hud").offsetHeight + "px");
});

function enhance(live, calc) {
  resetPreviews(calc);
  enemyPanel(live, calc.total);
  setupRoster(calc, live);
  // 共有は天球儀にまとめ、共通フォームの下部操作欄は外す。
  if (!live) $("page-footer-actions").remove();
  observeDamage(calc);
  if (!live) {
    hudSize.disconnect();
    hudSize.observe($("hud"));
  }
  const root = document.querySelector(".row-expanded");
  if (root) {
    const row = state.rows[expandedIdx];
    if (!live) { setupRow(root,row,calc.results[expandedIdx]); organize(root,row,calc.results[expandedIdx],() => updateSection(root)); }
    if (row?.opId) {
      passiveCards(root.querySelector(".passive-panel"));
      const result = calc.results[expandedIdx];
      settingsSummary(root,row,result,isSummon(state.rows[expandedIdx+1]) ? calc.results[expandedIdx+1] : null);
      summarize(root,row,result);
      updateSection(root,calc);
    }
  }
  if (buffPanelOpen) {
    const panel = $("global-buffs-section");
    if (live) refreshBards();
    else globalCards(panel);
    updateGlobal(panel,calc);
  }
  if (!live) startScreen();
  updateSummary(calc);
  restoreFlyout();
}

const params = new URLSearchParams(location.search);
const example = ["atlas","unified","orchid","wang","angelina","roster","clockwork","kaltsit","slash","ling","magallan","dorothy","mayer","radian","frost"].find(key => params.get("example") === key) ?? "";
const preview = document.documentElement.hasAttribute("data-preview");
const quick = preview && params.get("quick") === "1";
// 顔ぶれや初期HPを替えた編成例は保存名も替える。前の例を開いた端末でも新しい例から始まり、前の編集は元の保存先に残る。
const exampleKey = { roster:"roster-2", clockwork:"clockwork-3" }[example] ?? example;
installMemory(exampleKey,preview);
useWorkspaceStorage({preview,quick,example,exampleKey});
$("year").textContent = new Date().getFullYear();
$("roster-workspace").hidden = !quick && !example;
if (quick && !example) $("single-workspace").remove();
installFlyouts();
installPreviews();
installSummaryBar();
// 撃破案は休止。HP やバフの変更時にも候補を探索しない。
setPageEnhancer(enhance, { suggestions: false });
// 内訳が短くなっても末尾でスクロール位置を強制的に戻されないようにする。
function keepScrollRoom() {
  document.body.style.minHeight = scrollY ? Math.ceil(scrollY + innerHeight) + "px" : "";
}
window.addEventListener("scroll", keepScrollRoom, {passive:true});
window.addEventListener("resize", keepScrollRoom);
initUi().then(fresh => {
  if ((example === "atlas" || example === "unified") && fresh) openRosterExample(22000,example);
  if ((example === "roster" || example === "clockwork") && fresh) {
    openRosterExample(example === "clockwork" ? 35100 : 25000);
  }
  if (example === "clockwork") document.querySelector('.detail-nav [data-section="buffs"]')?.click();
  if (example === "slash" && fresh) {
    Object.assign(state.enemy, { hp:10000, def:500 });
    openExample("skchr_huang_3",{slashMode:"add"});
  }
  const summonExamples = {ling:"ling_3",magallan:"mgllan_3",dorothy:"doroth_3",mayer:"otter_2",radian:"radian_2",frost:"rfrost_2"};
  if (summonExamples[example] && fresh) {
    Object.assign(state.enemy,{hp:5000,def:300,res:20});
    openExample("skchr_" + summonExamples[example]);
  }
  if (example === "kaltsit" && fresh) {
    Object.assign(state.enemy, { hp:5000, def:500, res:50 });
    openExample("skchr_kalts_3");
  }
  if (example === "angelina") {
    if (fresh) {
      Object.assign(state.enemy, { weight: 4, res: 50 });
      openExample("skchr_aglna2_3");
    }
    document.querySelector('.detail-nav [data-section="traits"]')?.click();
  } else if (example === "wang") {
    if (fresh) {
      // 与ダメージ増加と術耐性無視の両方を比較できる盤面。
      state.enemy.res = 50;
      openExample("skchr_wang_3", { stones: [6,7,8] });
    }
    if (!document.querySelector(".stone-board-block")) return;
    document.querySelector('.detail-nav [data-section="traits"]')?.click();
    document.querySelector('[data-fly="passive-talent2"]')?.click();
  } else if (example === "orchid" && fresh) openExample("skchr_orchd2_1");
}).catch(error => {
  console.error(error);
  $("app").textContent = "計算機の読み込みに失敗しました。ページを再読み込みしてください。";
});
