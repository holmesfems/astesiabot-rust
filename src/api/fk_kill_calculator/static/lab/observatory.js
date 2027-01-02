import { $, fmtInt } from "../ui/dom.js";
import { clockwork, reducedMotion } from "./clockwork.js";
import { clearSummaryPreview, previewSummary } from "./summary_bar.js";

// 表示上の上限は敵HPの125%。超過時も各人の区間は伸縮させず、右端の印と実数で示す。
const target = 80;
const position = (amount,hp) => Math.min(100, target*amount/hp);
const colors = ["#78d0fd","#e9b979","#b1a1ea","#70daba","#e799ba","#b4d37f","#d6a186","#aabdd5"];
const operatorColor = index => colors[index%colors.length];
const signed = value => (value > 0 ? "+" : "−") + fmtInt(Math.abs(value));
const changeText = (before,after) => {
  const delta = Math.round(after)-Math.round(before);
  return delta ? signed(delta) : Math.abs(after-before) > 1e-6 ? (after > before ? "+1未満" : "−1未満") : "±0";
};
// 残り僅かな範囲も見分けられるよう、針は撃破直前の感度を高める。棒の目盛りは線形。
function hand(total,hp) {
  const gap = hp > 0 ? Math.max(0,1-total/hp) : 1;
  return -(38*gap + 42*(1-Math.exp(-gap*40)));
}

const face = $("observatory").content.firstElementChild.cloneNode(true);
face.style.setProperty("--line",target+"%");
const find = selector => face.querySelector(selector);
const shareMark = find(".share-mark");
const shareFeedback = find("#share-feedback");
const power = clockwork(face);
const needle = find(".dial-hand");
const ghost = find(".dial-ghost");
const projection = find(".dial-forecast");
const ratio = find(".ratio");
const forecast = find(".forecast");
const delta = find(".damage-delta");
const announcement = $("buff-preview-live");
let current, clearDelta;
const effects = new Set();

function play(node,frames,duration,delay=0,easing="ease-out") {
  if (reducedMotion.matches || !node.animate) return;
  const animation = node.animate(frames,{duration,delay,easing,fill:"backwards"});
  effects.add(animation);
  animation.onfinish = animation.oncancel = () => effects.delete(animation);
}
function cancelEffects() {
  for (const effect of effects) effect.cancel();
  effects.clear();
}
reducedMotion.addEventListener("change",cancelEffects);

function captureStar() {
  play(find(".dial-engine"),[{opacity:.18},{opacity:.68}],570,110);
  play(find(".dial-limb"),[
    {strokeDasharray:"1",strokeDashoffset:"1",opacity:0},
    {strokeDasharray:"1",strokeDashoffset:".5",opacity:.87,offset:.44},
    {strokeDasharray:"1",strokeDashoffset:"0",opacity:0},
  ],510,0,"ease-in-out");
  play(find(".dial-crown-flare"),[{opacity:0},{opacity:.9,offset:.14},{opacity:0}],350,116);
  play(find(".dial-gem"),[
    {transform:"scale(1)"},{transform:"scale(1.5)",offset:.23},
    {transform:"scale(.96)",offset:.8},{transform:"scale(1)"},
  ],444,116);
  play(find(".dial-bloom"),[
    {opacity:0,transform:"scale(.15)"},{opacity:.91,transform:"scale(1)",offset:.22},
    {opacity:0,transform:"scale(1.35)"},
  ],444,116);
  play(find(".dial-rays"),[
    {opacity:0,transform:"scale(.1,.45)"},{opacity:.94,transform:"scale(1,1)",offset:.21},
    {opacity:0,transform:"scale(1.12,.7)"},
  ],400,116);
}

function highlight(changes) {
  for (const item of document.querySelectorAll("#deck-tiles [data-change]")) {
    delete item.dataset.change;
    item.classList.remove("decrease","long-preview");
  }
  function mark(item,before,after) {
    if (!item || Math.abs(before-after)<1e-6) return;
    item.dataset.change = "→ " + fmtInt(after);
    item.classList.toggle("decrease",after < before);
    item.classList.toggle("long-preview",fmtInt(before).length + fmtInt(after).length > 13);
  }
  for (const {idx,before,after,ownAfter,slashAfter} of changes) {
    const item = document.querySelector('.op-tile[data-idx="'+idx+'"]');
    if (ownAfter == null) mark(item,before,after);
    else {
      const row = current.results[idx];
      mark(item,row.ownDamage,ownAfter);
      mark(document.querySelector('.follow-main[data-idx="'+idx+'"]'),row.slashDamage,slashAfter);
    }
  }
}

function resting() {
  ratio.hidden = false;
  forecast.hidden = true;
  delta.hidden = !current.recent;
  if (current.recent) {
    delta.textContent = current.recent;
    delta.classList.toggle("negative",current.recent.startsWith("−"));
  }
  projection.classList.remove("projected");
  ghost.hidden = true;
}

export function clearPrediction() {
  if (!current) return;
  resting();
  clearSummaryPreview();
  highlight([]);
  announcement.textContent = "";
}

// 予告では実線の針、実際の判定、駆動状態を一切変えない。
export function predict(trial,remove,name) {
  const {hp,total,angle} = current;
  const after = trial.total;
  const excluded = trial.changes.find(c => c.excluded);
  const label = remove ? "解除後" : "適用後";
  const prefix = excluded ? "対象外の試算" : label;
  const value = fmtInt(excluded ? excluded.after : after);
  const text = prefix + " " + value;
  const margin = hp > 0 && !excluded ? (after >= hp ? "余裕 " : "あと ") + fmtInt(Math.abs(after-hp)) : "";
  const diff = excluded ? changeText(excluded.before,excluded.after) : changeText(total,after);
  ratio.hidden = true;
  forecast.hidden = false;
  forecast.textContent = prefix + " ";
  const estimate = document.createElement("b");
  estimate.textContent = value;
  forecast.append(estimate);
  delta.hidden = false;
  delta.textContent = diff;
  delta.classList.toggle("negative",diff.startsWith("−"));
  if (margin) {
    const amount = document.createElement("span");
    amount.textContent = margin;
    amount.className = after >= hp ? "enough" : "short";
    forecast.append(amount);
  }
  forecast.classList.toggle("large",text.length + margin.length > 21);
  announcement.textContent = [name,text,diff,margin].filter(Boolean).join("、");
  previewSummary(prefix,value,margin || diff,hp > 0 && !excluded ? after >= hp : !diff.startsWith("−"));
  highlight(trial.changes);
  const end = hand(after,hp);
  const moved = Math.abs(angle-end) > .1;
  projection.classList.toggle("projected",moved);
  if (moved) {
    const mark = deg => [180+131*Math.sin(deg*Math.PI/180),176-131*Math.cos(deg*Math.PI/180)];
    projection.classList.toggle("negative",end<angle);
    find(".dial-estimate-span").setAttribute("d","M"+mark(angle)+"A131 131 0 0 "+(end>angle?1:0)+" "+mark(end));
    find(".dial-estimate-hand").style.transform = "rotate("+end+"deg)";
  }
  ghost.hidden = true;
  if (hp > 0 && position(total,hp) !== position(after,hp)) {
    ghost.style.left = position(Math.min(total,after),hp)+"%";
    ghost.style.width = Math.abs(position(after,hp)-position(total,hp))+"%";
    ghost.classList.toggle("negative",after<total);
    ghost.hidden = false;
  }
  return diff;
}

function fillGauge(bar,calc,previous) {
  const {hp,total} = current;
  const track = bar.querySelector(".bar-track");
  const segments = [...track.children];
  let piece = 0;
  calc.results.forEach((r,i) => {
    const color = operatorColor(i);
    const tile = document.querySelector('.op-tile[data-idx="'+i+'"]');
    if (tile) {
      tile.style.removeProperty("--tile-color");
      tile.parentElement.style.setProperty("--tile-color",color);
      tile.style.setProperty("--digits",String(Math.max(6,fmtInt(r?.ownDamage ?? 0).length)));
    }
    if (!r || r.excluded || r.rowDamage <= 0) return;
    const el = segments[piece++];
    const old = previous?.results[i];
    function part(node,key,tint) {
      node.style.background = tint;
      node.style.width = (hp ? position(r[key],hp) : 100*r[key]/total)+"%";
      if (old?.row === r.row && hp && previous.hp === hp && old[key] !== r[key]) {
        play(node,[{width:position(old[key],hp)+"%"},{width:node.style.width}],190);
      }
    }
    if (r.ownDamage > 0) part(el,"ownDamage",color);
    if (r.slashDamage > 0) {
      const slash = r.ownDamage > 0 ? el.cloneNode(false) : el;
      if (slash !== el) el.after(slash);
      slash.title = r.op.name + "の凛御S2 斬撃 " + fmtInt(r.slashDamage);
      part(slash,"slashDamage","#c2e3ff");
    }
  });
  bar.querySelector(".hp-line")?.remove();
  find("#verdict-bar")?.remove();
  find(".dial-ruler").after(bar);
  face.classList.toggle("beyond",hp>0 && total>hp*1.25);
  bar.setAttribute("aria-label",hp ? "敵HPの125%まで表示" : "オペレーター別のダメージ比率");
  if (hp>0 && previous?.hp === hp && total !== previous.total) {
    const pin = find(".dial-pin");
    pin.style.left = position(previous.total,hp)+"%";
    play(pin,[{opacity:.9},{opacity:.72,offset:.5},{opacity:0}],640);
  }
}

export function observeDamage(calc) {
  const previous = current;
  const {total,results,enemy:{hp}} = calc;
  const win = hp > 0 && calc.killed;
  const angle = hand(total,hp);
  const crossing = win && previous?.hp > 0 && !previous.win && previous.total > 0;
  const changed = previous && (total !== previous.total || hp !== previous.hp);
  if (changed) cancelEffects();
  const section = $("verdict-section");
  const score = $("verdict-numbers");
  const status = $("verdict-text");
  const bar = $("verdict-bar");
  const amount = fmtInt(total);
  if (hp > 0) {
    score.innerHTML = "<span>合計ダメージ</span><b>" + amount + "</b>";
    // 撃破直前の四捨五入で「100.0%・足りない」と出ないようにする。
    const percent = (total/hp*100).toFixed(1);
    const caption = !win && percent === "100.0" ? "100%未満" : percent+"%";
    ratio.textContent = "敵HP比 ";
    const number = document.createElement("b");
    number.textContent = caption;
    ratio.append(number);
  } else {
    ratio.textContent = results.some(Boolean) ? "敵のHPを設定すると撃破判定" : "";
  }
  // HP 未入力のときだけ合計の表示先が変わる。共有は常にその見出しに付ける。
  const heading = hp > 0 ? score.querySelector("span") : status.querySelector(".verdict-state");
  heading.classList.add("damage-heading");
  heading.append(shareFeedback,shareMark);
  find(".reading").replaceChildren(score,status);
  section.prepend(face);
  face.classList.toggle("locked",win);
  face.classList.toggle("unmeasured",!hp);
  face.style.setProperty("--figures",String(Math.max(6,amount.length)));
  const figures = fmtInt(Math.abs(total-hp)).length;
  face.style.setProperty("--difference",String(Math.max(6,figures)));
  face.classList.toggle("large-gap",hp > 0 && figures > 8);
  find(".dial-hp").textContent = hp ? "HP " + fmtInt(hp) : "";
  const recent = changed && previous.hp === hp && previous.total > 0 && total !== previous.total ?
    changeText(previous.total,total) : changed ? "" : previous?.recent;
  current = {results,total,hp,win,angle,recent};
  if (changed) {
    clearTimeout(clearDelta);
    if (recent) clearDelta = setTimeout(() => {
      current.recent = "";
      if (forecast.hidden) delta.hidden = true;
    },1600);
  }
  resting();
  fillGauge(bar,calc,previous);
  needle.style.transform = "rotate("+angle+"deg)";
  if (previous && previous.angle !== angle) {
    play(needle,[{transform:"rotate("+previous.angle+"deg)"},{transform:needle.style.transform}],220,0,"cubic-bezier(.18,.7,.22,1)");
  }
  power(win,crossing);
  if (crossing) captureStar();
}
