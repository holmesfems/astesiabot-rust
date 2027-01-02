// 職業の線画と、星を結ぶ主線は100×100の同じ星図座標で描く。
import { BASIC_ATTACK, findEntry } from "../engine.js";
import { attackSummaryFields } from "../ui/row_view.js";
import { fmtPct } from "../ui/dom.js";

const stars = {
  前衛: {
    color:"#ffcc87",
    lines:"M17 83L34 66L55 38L86 14L62 46L34 66M21 52L34 66L48 79",
    points:[[86,14],[55,38],[62,46],[34,66],[21,52],[48,79],[17,83]],
    art:"M86 14L77 34L40 70L30 60L66 23ZM34 66L86 14M31 58L43 57L42 69M24 52Q25 61 48 76L49 82L41 78L21 58L18 51ZM31 65L16 80L20 84L35 69M16 78L22 84L17 89L11 83ZM32 72L28 68M29 75L25 71M26 78L22 74"
  },
  狙撃: {
    color:"#ffac8a",
    lines:"M14 23L37 18L61 29L71 39L82 63L77 86L24 76L14 23M24 76L88 12",
    points:[[88,12],[14,23],[37,18],[61,29],[71,39],[82,63],[77,86],[24,76]],
    art:"M10 25Q29 8 57 23L77 43Q92 71 75 90Q85 66 70 46L54 30Q34 15 10 25ZM15 24L24 76L76 85M12 88L88 12L81 29L78 22L71 19L88 12M31 69L21 69L9 81L19 81L19 91L31 79ZM59 30L70 41"
  },
  術師: {
    color:"#b7baff",
    lines:"M26 88L41 57L64 29L78 10L86 38L56 48L42 22L64 29L86 38",
    points:[[64,29],[26,88],[41,57],[78,10],[86,38],[56,48],[42,22]],
    art:"M26 88L36 55L54 41L60 46L47 65ZM26 88L56 44M37 55L47 65M38 53L49 63M42 22Q42 53 75 45Q57 59 43 42Q37 34 42 22ZM64 29L78 10L86 38L64 29L42 22L78 10M78 10L74 26L86 38M63 17A13 13 0 1 1 62.9 17M70 5L84 13L93 27"
  },
  先鋒: {
    color:"#93e9ca",
    lines:"M19 88L36 60L54 29L66 9M54 29L77 50L87 70L64 66L42 49L54 29M36 60L15 48",
    points:[[66,9],[54,29],[77,50],[87,70],[64,66],[42,49],[19,88],[36,60],[15,48]],
    art:"M18 90L60 16L65 19L22 91ZM66 6L70 22L61 18L54 18ZM54 29Q74 27 89 50L74 48L87 70Q60 71 42 49ZM51 35Q72 38 80 60Q63 58 46 43ZM42 50Q22 67 12 45Q31 56 48 39"
  },
  重装: {
    color:"#8fd9ff",
    lines:"M50 10L83 24L76 60L50 88L24 60L17 24L50 10L50 46L76 60M24 60L50 46L83 24",
    points:[[50,46],[50,10],[83,24],[76,60],[50,88],[24,60],[17,24]],
    art:"M50 10Q67 21 85 22Q86 69 50 88Q14 69 15 22Q32 21 50 10ZM50 17L79 28Q78 62 50 81Q22 62 21 28ZM50 24L55 40L68 46L55 50L50 69L45 50L32 46L45 40ZM50 69V81M21 28L45 40"
  },
  医療: {
    color:"#74e4ce",
    lines:"M50 88L38 68L61 51L36 33L50 14L64 33L39 51L62 68L50 88M36 33L14 21M64 33L86 21",
    points:[[50,14],[50,88],[38,68],[61,51],[36,33],[64,33],[39,51],[62,68],[14,21],[86,21]],
    art:"M50 88V14M45 14A5 5 0 1 1 55 14A5 5 0 1 1 45 14M34 32C27 49 79 54 58 72L50 78L42 72C21 54 73 49 66 32M44 34Q29 12 9 20Q18 42 39 42M56 34Q71 12 91 20Q82 42 61 42M19 27L35 35M81 27L65 35"
  },
  補助: {
    color:"#d8b0ff",
    lines:"M19 26L38 35L59 21L81 26L65 64L49 82L35 64L19 26M38 35L35 64L65 64L59 21",
    points:[[59,21],[19,26],[38,35],[81,26],[65,64],[49,82],[35,64]],
    art:"M50 83C8 61 42 29 13 22Q27 14 36 32Q50 39 64 25Q73 14 87 22C58 29 92 61 50 83ZM34 34C26 58 45 71 50 72Q73 59 66 28M42 36V66M50 34V72M58 30V66M36 84H64M32 88H68"
  },
  特殊: {
    color:"#8ce2f7",
    lines:"M50 8L61 40L92 50L60 61L50 92L39 60L8 50L40 39L50 8M40 39L60 61M61 40L39 60",
    points:[[50,8],[61,40],[92,50],[60,61],[50,92],[39,60],[8,50],[40,39],[50,50]],
    art:"M50 8Q56 37 79 21Q67 45 92 50Q63 56 79 79Q55 67 50 92Q44 63 21 79Q33 55 8 50Q37 44 21 21Q45 33 50 8ZM50 8V37L92 50H63L50 92V63L8 50H37ZM50 38L62 50L50 62L38 50Z"
  }
};

function chart({art,lines,points}) {
  return `<svg class="job-chart" aria-hidden="true" viewBox="0 0 100 100" fill="none" stroke="currentColor">
    <g opacity=".27" stroke-width=".6">
      <circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="43" stroke-dasharray="1 4"/>
      <ellipse cx="50" cy="50" rx="62" ry="23" transform="rotate(-28 50 50)"/>
      <path d="M1 35L99 65M35 99L65 1" stroke-dasharray="1 4"/>
    </g>
    <path d="${art}" stroke-width="1" stroke-linejoin="round" fill="currentColor" fill-opacity=".065" opacity=".83"/>
    <path d="${lines}" stroke-width=".8" stroke-dasharray="2 1.6"/>
    <g fill="currentColor" stroke="none">${points.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="${i%3 ? 1.45 : 2}"/>`).join("")}
    ${[points[0],points[3]].map(([x,y],i)=>`<g transform="translate(${x} ${y}) scale(${i ? .58 : 1})"><circle r="7" opacity=".14"/><path fill="#fff5dd" d="M0 -9Q.8 -1 7 0Q.8 1 0 9Q-.8 1 -7 0Q-.8 -1 0 -9"/></g>`).join("")}</g></svg>`;
}

function fact(name,text) {
  const span = document.createElement("span");
  span.className = name;
  span.textContent = text;
  return span;
}

function details(result,job) {
  const {row,op,condition,passive,parts} = result;
  const entry = findEntry(op,row.entryIdx);
  const label = row.entryIdx === BASIC_ATTACK ? entry.skillNum : entry.skillLabel || entry.skillNum;
  const fields = attackSummaryFields(entry,row,condition,true,passive);
  let summary;
  if (condition?.inactive) summary = condition.inactive;
  else if (passive.standalone) summary = fields.slice(0,2).join("  ");
  else if (!parts.some(p=>p.hits)) summary = "直接ダメージなし";
  else if (parts.length > 1 || entry.parts?.length > 1) {
    const types = {physical:"物理",arts:"術",true:"確定",elemental:"元素"};
    const hits = new Map();
    for (const p of parts) {
      if (!p.hits) continue;
      const type = types[p.dmgType] ?? p.dmgType;
      hits.set(type,(hits.get(type) ?? 0) + p.hits);
    }
    summary = [...hits].map(([type,count])=>type + " ×" + count).join(" ＋ ") + " Hit";
  } else {
    summary = fields[0] + "  " + fmtPct(condition?.multiplier ?? row.multiplier,2) + "%  ×" + result.hits + " Hit";
  }
  const info = fact("job-info","");
  info.append(fact("job-title",job),fact("job-skill",label),fact("job-damage",summary));
  info.title = label + " ・ " + summary;
  return info;
}

const previous = new WeakMap();
export function decorateAtlas(strip,calc) {
  strip.classList.add("atlas");
  for (const card of strip.children) {
    const tile = card.querySelector(".op-tile");
    const result = calc.results[Number(tile?.dataset.idx)];
    const job = result?.op.tags.find(tag=>Object.hasOwn(stars,tag));
    if (!job) continue;
    const compact = card.classList.contains("unit-card");
    const head = compact ? card.querySelector(".unit-head") : tile;
    const symbol = stars[job];
    card.style.setProperty("--job-color",symbol.color);
    head.querySelector(".tile-chart")?.remove();
    head.insertAdjacentHTML("beforeend",chart(symbol));
    if (!compact) head.append(details(result,job));
    if (previous.has(result.row) && previous.get(result.row) !== compact) card.classList.add("chart-transition");
    previous.set(result.row,compact);
  }
}
