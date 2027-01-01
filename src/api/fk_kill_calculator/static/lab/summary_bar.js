// 狭い画面で下へスクロールしたときだけ上端に残す、合計・判定・編集中の対象。
// 元の欄はページに並べたまま流し、この帯は重ねて出す。出し入れしてもページの高さは変わらない。
import { $, fmtInt } from "../ui/dom.js";
import { buffPanelOpen, expandedIdx, inspireOrigin } from "../ui/store.js";
import { icon } from "./icons.js";

const narrow = matchMedia("(max-width:595px)");
const bar = document.createElement("button");
bar.type = "button";
bar.id = "summary-bar";
bar.setAttribute("aria-controls","hud");
bar.setAttribute("aria-expanded","false");
bar.innerHTML = `<svg class="summary-star" viewBox="-20 -20 40 40" aria-hidden="true" fill="none">
    <circle r="17.5" stroke="currentColor" stroke-width="1.2" stroke-dasharray="1.2 3.38"/>
    <ellipse rx="18" ry="6.6" transform="rotate(-27)" stroke="currentColor" stroke-width="1"/>
    <use href="#dial-sirius" transform="scale(.72)" fill="currentColor"/>
  </svg>
  <span class="summary-result"><span class="summary-label"></span><b></b><span class="summary-state"></span><span class="summary-gap"></span></span>
  <span class="summary-target"><span class="summary-editing">編集中</span><span class="summary-name"></span><span class="summary-skill"></span><span class="summary-own"></span></span>
  ${icon("expand")}<span class="visually-hidden">敵と編成の表示を開く</span>
  <span class="summary-gauge" aria-hidden="true"></span>`;
const part = name => bar.querySelector(".summary-" + name);
const shown = () => bar.classList.contains("is-shown");
// 帯から全体を開いた位置。そこから動いたら、読み進めているとみなして帯に戻す。
let heldAt = null;
let result;

// 上端に重なって本文を隠している部分の下端。
export function pinnedBottom() {
  return Math.max($("hud").getBoundingClientRect().bottom, shown() ? bar.offsetHeight : 0);
}

function hold(at) {
  heldAt = at;
  document.body.classList.toggle("hud-held",at !== null);
}

// 固定中の位置ではなく、ページに並んだ位置で合計の見出しが上端を越えるかを見る。境目でも表示が往復せず、
// 合計がどちらにも見えない位置を作らない。
function sync() {
  const hud = $("hud");
  if (!hud) return;
  const passed = narrow.matches && !document.body.classList.contains("starting") &&
    $("app").getBoundingClientRect().top + hud.querySelector(".damage-heading").getBoundingClientRect().top <
      hud.getBoundingClientRect().top;
  const editing = hud.querySelector("[data-fly][aria-expanded=true]");
  if (heldAt !== null && !editing && (!passed || Math.abs(scrollY - heldAt) > 12)) hold(null);
  bar.classList.toggle("is-shown",passed);
}

function showResult({ label, total, state, gap, enough }) {
  part("label").textContent = label;
  bar.querySelector("b").textContent = total;
  part("state").textContent = state;
  part("gap").textContent = gap;
  bar.classList.toggle("is-enough",enough);
  bar.classList.toggle("is-unmeasured",state === "HP未設定");
  bar.classList.toggle("is-long",total.length + gap.length > 15);
}

export function updateSummary(calc) {
  const { total, killed, enemy:{hp}, results } = calc;
  const gap = fmtInt(Math.abs(total - hp));
  result = { label:"合計",total:fmtInt(total),state:hp > 0 ? killed ? "撃破できる" : "足りない" : "HP未設定",
    gap:hp > 0 ? (killed ? "余裕 " : "あと ") + gap : "",enough:hp > 0 && killed };
  showResult(result);
  const tile = document.querySelector('.op-tile[aria-pressed="true"]');
  const text = name => tile?.querySelector(name)?.textContent ?? "";
  const recipient = buffPanelOpen && inspireOrigin && results[expandedIdx];
  part("name").textContent = recipient ? recipient.op.name + "の鼓舞" : buffPanelOpen ? "全体バフ" : text(".tile-name");
  part("skill").textContent = text(".tile-skill");
  part("own").textContent = text(".tile-value");
  bar.style.setProperty("--tile-color",tile?.parentElement.style.getPropertyValue("--tile-color") || "var(--accent)");
  const gauge = part("gauge");
  gauge.classList.toggle("measured",hp > 0);
  gauge.replaceChildren(...document.querySelector("#verdict-bar .bar-track").cloneNode(true).children);
  sync();
}

// 長押しの試算は元の判定欄に出る。帯だけが見えている間も同じ値を読めるようにする。
export function previewSummary(label, total, gap, enough) {
  bar.classList.add("is-preview");
  showResult({ label,total,gap,enough,state:"" });
}
export function clearSummaryPreview() {
  if (!bar.classList.contains("is-preview")) return;
  bar.classList.remove("is-preview");
  showResult(result);
}

export function installSummaryBar() {
  document.querySelector(".wrap").before(bar);
  bar.addEventListener("click",() => {
    hold(scrollY);
    (document.querySelector('.op-tile[aria-pressed="true"]') ?? $("buff-tile")).focus({preventScroll:true});
  });
  document.addEventListener("pointerdown",e => {
    if (heldAt !== null && !e.target.closest("#hud")) hold(null);
  },true);
  document.addEventListener("keydown",e => {
    if (heldAt === null || e.key !== "Escape" || e.defaultPrevented) return;
    hold(null);
    bar.focus({preventScroll:true});
  });
  window.addEventListener("scroll",sync,{passive:true});
  window.addEventListener("resize",sync);
}
