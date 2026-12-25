// 動かない部分の絵: 天球（canvas）・環（SVG）・星座の星と線（SVG）
const RAD = Math.PI / 180;
const SPAN = 145;          // 天球の中心（北極）から端までの角度
export const SLOTS = 12;   // 環の区切り。1場面で 1 つぶん（30°）回る

export function drawSky(canvas, R, dpr, stars, zodiac) {
  canvas.width = canvas.height = Math.round(2 * R * dpr);
  canvas.style.width = canvas.style.height = `${2 * R}px`;
  const c = canvas.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, R * dpr, R * dpr);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
  g.addColorStop(0, "#121a40"); g.addColorStop(.55, "#0c1232"); g.addColorStop(1, "#070a1c");
  c.fillStyle = g; c.fillRect(-R, -R, 2 * R, 2 * R);
  const rad = (dec) => (90 - dec) / SPAN * R;
  const at = (ra, dec) => [rad(dec) * Math.sin(ra * RAD), -rad(dec) * Math.cos(ra * RAD)];

  // 赤緯の円と時角の線
  c.lineWidth = 1;
  for (const dec of [40, 20, 0, -20, -40]) {
    c.strokeStyle = dec === 0 ? "rgba(227,198,123,.2)" : "rgba(227,198,123,.13)";
    c.setLineDash(dec === 0 ? [] : [7, 6]);
    c.beginPath(); c.arc(0, 0, rad(dec), 0, 7); c.stroke();
  }
  c.setLineDash([2, 6]); c.strokeStyle = "rgba(227,198,123,.16)"; c.beginPath();
  for (let k = 0; k < SLOTS; k++) {
    const a = (k * 30 + 15) * RAD;
    c.moveTo(rad(40) * Math.sin(a), -rad(40) * Math.cos(a)); c.lineTo(R * Math.sin(a), -R * Math.cos(a));
  }
  c.stroke(); c.setLineDash([]);
  // 0° の円の目盛りと、円に沿った度数
  c.strokeStyle = "rgba(227,198,123,.22)"; c.beginPath();
  for (let d = 0; d < 360; d += 2) {
    const a = d * RAD, r0 = rad(0), r1 = r0 + (d % 10 ? 4 : 9);
    c.moveTo(r0 * Math.sin(a), -r0 * Math.cos(a)); c.lineTo(r1 * Math.sin(a), -r1 * Math.cos(a));
  }
  c.stroke();
  c.fillStyle = "rgba(227,198,123,.5)"; c.font = "italic 12px Georgia, serif"; c.textBaseline = "middle";
  for (let k = 0; k < SLOTS; k++) {
    for (const dec of [20, 0, -20, -40]) {
      c.save(); c.rotate((k * 30 + 15 - 90) * RAD); c.fillText(`${Math.abs(dec)}°`, rad(dec) + 12, -9); c.restore();
    }
  }

  if (zodiac) {
    c.setLineDash([1.5, 3.5]); c.strokeStyle = "rgba(227,198,123,.34)"; c.beginPath();
    for (const z of zodiac) { c.moveTo(...at(z[0] / 10, z[1] / 10)); c.lineTo(...at(z[2] / 10, z[3] / 10)); }
    c.stroke(); c.setLineDash([]);
  }
  for (const s of stars ?? []) {
    const dec = s[1] / 10; if (dec < -55) { continue; }
    const br = 5.6 - s[2] / 10, [x, y] = at(s[0] / 10, dec);
    c.fillStyle = `rgba(240,226,190,${Math.min(.85, .14 + br * .15).toFixed(3)})`;
    c.beginPath(); c.arc(x, y, Math.max(.45, br * .42), 0, 7); c.fill();
  }
}

const polar = (r, deg) => [(r * Math.sin(deg * RAD)).toFixed(2), (-r * Math.cos(deg * RAD)).toFixed(2)];
const ticks = (n, r0, r1, skip) => {
  let d = "";
  for (let i = 0; i < n; i++) { if (skip && i % skip === 0) { continue; } const a = i * 360 / n; d += `M${polar(r0, a)}L${polar(r1, a)}`; }
  return d;
};

/** 環。区切り i の印は +30i° に置く（反時計回りに回すと次の印が来る） */
export function ringSvg(scenes) {
  // 花弁: 内側から外へ広がる細い線を並べ、銅版画の陰のように片側だけ密にする
  let petals = "", rays = "";
  for (let k = 0; k < SLOTS; k++) {
    const a = k * 30, w = 13.5;
    petals += `M${polar(70, a - w)}C${polar(118, a - w)} ${polar(150, a - w * .8)} ${polar(163, a)}C${polar(150, a + w * .8)} ${polar(118, a + w)} ${polar(70, a + w)}`;
    for (let j = -11; j <= 11; j++) {
      const t = j / 11, end = 160 - 46 * t * t;
      if (j > 0 || j % 2 === 0) { rays += `M${polar(74, a + t * 12)}L${polar(end - (j > 0 ? 0 : 26), a + t * 11.5)}`; }
    }
  }
  let scroll = "";
  for (let k = 0; k < 48; k++) {
    const a = k * 7.5;
    scroll += `M${polar(170, a)}C${polar(172, a + 5)} ${polar(188, a + 5)} ${polar(187, a + 1)}C${polar(186, a - 2)} ${polar(177, a - 1)} ${polar(179, a + 2)}`;
  }
  // 印は小さくて押しにくいので、区切り1つぶんをまるごと押せるようにする
  const hit = `M${polar(194, -15)}A194 194 0 0 1 ${polar(194, 15)}L${polar(250, 15)}A250 250 0 0 0 ${polar(250, -15)}Z`;
  let icons = "";
  for (let i = 0; i < SLOTS; i++) {
    const s = scenes[i];
    icons += s
      ? `<g class="slot" data-i="${i}" transform="rotate(${30 * i})"><path class="hit" d="${hit}"/><g transform="translate(0 -213)"><g class="up"><path transform="translate(-12 -12)" d="${s.icon}"/></g></g></g>`
      : `<g class="slot blank" transform="rotate(${30 * i}) translate(0 -213)"><path d="M0-4 1-1 4 0 1 1 0 4-1 1-4 0-1-1Z"/></g>`;
  }
  return `<svg viewBox="-256 -256 512 512" fill="none" stroke="#E3C67B" stroke-linecap="round" stroke-linejoin="round">
    <circle r="250" stroke-width="1.8" opacity=".85"/><circle r="240" stroke-width=".7" opacity=".6"/>
    <path d="${ticks(360, 240, 244, 5)}" stroke-width=".5" opacity=".5"/><path d="${ticks(72, 240, 248)}" stroke-width=".7" opacity=".7"/>
    <circle r="194" stroke-width="1.2" opacity=".7"/><circle r="190" stroke-width=".5" opacity=".6"/>
    <g transform="rotate(15)"><path d="${ticks(12, 194, 240)}" stroke-width=".7" opacity=".45"/></g>
    <path d="${scroll}" stroke-width=".7" opacity=".55"/>
    <circle r="167" stroke-width=".9" opacity=".6"/>
    <path d="${rays}" stroke-width=".45" opacity=".5"/><path d="${petals}" stroke-width=".9" opacity=".7"/>
    <circle r="70" stroke-width="1" opacity=".7"/><circle r="64" stroke-width=".5" opacity=".6"/>
    <path d="${ticks(72, 40, 63)}" stroke-width=".4" opacity=".45"/><circle r="39" stroke-width=".8" opacity=".7"/>
    ${icons}</svg>`;
}

/** 星座の星と線。動かさない一覧（reduced-motion）と、動かす前の確認で挿絵に重ねる */
export function constellationSvg(scene, size) {
  const seg = scene.lines.map(([a, b]) => `M${scene.stars[a].slice(0, 2)}L${scene.stars[b].slice(0, 2)}`).join("");
  const stars = scene.stars.map(([x, y, m]) => {
    const r = 6 + m * 5, q = r * .13;
    return `<circle cx="${x}" cy="${y}" r="${r * 1.25}" fill="url(#halo-${scene.id})"/><path fill="#FFF6DC" d="M${x} ${y - r}L${x + q} ${y - q}L${x + r} ${y}L${x + q} ${y + q}L${x} ${y + r}L${x - q} ${y + q}L${x - r} ${y}L${x - q} ${y - q}Z"/><circle cx="${x}" cy="${y}" r="${1.8 + m * .9}" fill="#FFF6DC"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${size} ${size}" fill="none"><defs><radialGradient id="halo-${scene.id}"><stop stop-color="#FFE9B0" stop-opacity=".75"/><stop offset=".35" stop-color="#E3C67B" stop-opacity=".25"/><stop offset="1" stop-color="#E3C67B" stop-opacity="0"/></radialGradient></defs><path d="${seg}" stroke="#F3DDA0" stroke-width="1.5" opacity=".8"/>${stars}</svg>`;
}
