// 挿絵と星を WebGL で描く。形は f（0〜1）だけで決まり、時間の状態を持たないので、逆に再生しても同じ形を通る。
import { ART } from "./scenes.js";

const DUST = 2200;         // 1場面の星くずの数
const SWEEP = 26;          // 星くずが環の中心のまわりに流れる角度

const FIG_VS = `attribute vec2 q; uniform vec2 res; uniform vec3 box; varying vec2 uv;
void main(){ uv=q; vec2 p=(box.xy+q*box.z*${ART}.)/res*2.-1.; gl_Position=vec4(p.x,-p.y,0,1); }`;
const FIG_FS = `precision highp float; varying vec2 uv; uniform sampler2D tex; uniform float gone;
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  float k=.5*n(uv*9.)+.2*n(uv*40.)+.3*h(floor(uv*420.));
  float g=gone*1.3-.15, a=smoothstep(g-.12,g+.12,k);
  vec4 c=texture2D(tex,uv);
  float burn=(1.-a)*step(.001,gone)*a*4.;
  gl_FragColor=vec4(c.rgb*(1.+burn*1.2),c.a)*a; }`;

const DOT_VS = `attribute vec2 a,b; attribute vec4 s; attribute vec2 z;
uniform vec2 res,hub; uniform vec3 boxA,boxB; uniform float f,dpr,unit; varying float al;
vec2 spin(vec2 p,float t){ p-=hub; float c=cos(t),n=sin(t); return hub+vec2(c*p.x-n*p.y,n*p.x+c*p.y); }
void main(){
  float big=step(.5,s.w), e=smoothstep(s.x*.24,.76+s.x*.24,f), arc=radians(${SWEEP}.);
  vec2 pa=spin(boxA.xy+a*boxA.z,-arc*e), pb=spin(boxB.xy+b*boxB.z,arc*(1.-e));
  float mid=sin(3.14159*e);
  vec2 p=mix(pa,pb,e)+mid*mid*(1.-.6*big)*unit*.16*(s.yz-.5);
  float dust=smoothstep(.0,.3,f)*(1.-smoothstep(.7,1.,f))*(.35+.65*s.y);
  al=mix(dust,1.,big);
  // 星は挿絵の px、星くずは画面の px で大きさを持つ
  float d=big>.5 ? mix(z.x*max(boxA.z,.4),z.y*max(boxB.z,.4),e) : mix(z.x,z.y,e)*clamp(unit/700.,.7,1.4);
  gl_PointSize=dpr*mix(d*(.8+.5*mid),d*(1.+.25*mid),big);
  if(d<.01) al=0.;
  p=p/res*2.-1.; gl_Position=vec4(p.x,-p.y,0,1); }`;
const DOT_FS = `precision mediump float; varying float al;
void main(){ vec2 p=abs(gl_PointCoord*2.-1.); float d=length(p);
  float star=smoothstep(0.,.42,1.-sqrt(p.x)-sqrt(p.y))*1.2, core=smoothstep(.15,.06,d), halo=exp(-d*d*8.)*.42*max(0.,1.-d);
  float v=min(1.,max(star,core));
  gl_FragColor=vec4(vec3(1.,.95,.8)*v+vec3(1.,.82,.5)*halo,(v+halo)*.6)*al; }`;

const LINE_VS = `attribute vec2 p; uniform vec2 res; uniform vec3 box; varying float x; attribute float w;
void main(){ x=w; vec2 q=(box.xy+p*box.z)/res*2.-1.; gl_Position=vec4(q.x,-q.y,0,1); }`;
const LINE_FS = `precision mediump float; varying float x; uniform float al;
void main(){ gl_FragColor=vec4(.95,.87,.63,1.)*(1.-abs(x))*al; }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { throw new Error(`shader: ${gl.getProgramInfoLog(p)}`); }
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  return { p, u, a: (n) => gl.getAttribLocation(p, n) };
}

function rng(seed) { let s = seed >>> 0; return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0; return s / 4294967296; }; }

/** 挿絵の線の上から星くずの位置を選ぶ。重心のまわりの角度順に並べ、近い向きどうしを次の星座と組ませる */
function sampleDust(img, seed) {
  const N = 256, c = document.createElement("canvas"); c.width = c.height = N;
  const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, N, N);
  const d = x.getImageData(0, 0, N, N).data, r = rng(seed), px = [];
  let sum = 0;
  for (let i = 0; i < N * N; i++) { const v = Math.max(0, d[i * 4] - 40) * d[i * 4 + 3]; if (v > 0) { sum += v; px.push([i, sum]); } }
  const pts = []; let k = 0;
  for (let i = 0; i < DUST; i++) {
    const want = (i + r()) / DUST * sum;
    while (k < px.length - 1 && px[k][1] < want) { k++; }
    const id = px[k][0]; pts.push([(id % N + r()) * ART / N, (Math.floor(id / N) + r()) * ART / N]);
  }
  const mx = pts.reduce((a, p) => a + p[0], 0) / DUST, my = pts.reduce((a, p) => a + p[1], 0) / DUST;
  return pts.map((p) => [p, Math.atan2(p[1] - my, p[0] - mx) + (r() - .5) * .5]).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
}

export class Morph {
  constructor(canvas, scenes) {
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false }); this.gl = gl;
    if (!gl) { throw new Error("WebGL がない"); }
    this.canvas = canvas; this.scenes = scenes;
    this.fig = program(gl, FIG_VS, FIG_FS); this.dot = program(gl, DOT_VS, DOT_FS); this.line = program(gl, LINE_VS, LINE_FS);
    this.quad = this.#buffer(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
    this.dust = []; this.tex = [];
    this.pairs = new Map();
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  add(i, img) {
    const { gl } = this;
    this.dust[i] ??= sampleDust(img, 7 + i * 101);
    const t = gl.createTexture(); this.tex[i] = t; gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  drop(i) { if (this.tex[i]) { this.gl.deleteTexture(this.tex[i]); this.tex[i] = null; } }

  #buffer(data) { const { gl } = this, b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; }

  #pair(i, j) {
    const key = `${i}-${j}`; let p = this.pairs.get(key);
    if (p) { return p; }
    // 挿絵がまだ届いていない場面は、星の位置から星くずを出す
    const dust = (s) => this.dust[s] ?? Array.from({ length: DUST }, (_, k) => this.scenes[s].stars[k % this.scenes[s].stars.length]);
    const da = dust(i), db = dust(j), whole = this.dust[i] && this.dust[j];
    const A = this.scenes[i].stars, B = this.scenes[j].stars, r = rng(31 + i * 17 + j), v = [];
    da.forEach((a, k) => { const s = 3 + 9 * r() ** 4, b = db[k]; v.push(a[0], a[1], b[0], b[1], r(), r(), r(), 0, s, s); });
    const size = (m) => 16 + m * 13;
    for (let k = 0; k < Math.max(A.length, B.length); k++) {
      // 数が違うぶんは、同じ星から分かれて生まれる（着くまで大きさ 0）
      const a = A[k % A.length], b = B[k % B.length];
      v.push(a[0], a[1], b[0], b[1], r(), r(), r(), 1, k < A.length ? size(a[2]) : 0, k < B.length ? size(b[2]) : 0);
    }
    p = { buf: this.#buffer(new Float32Array(v)), n: v.length / 10 };
    if (this.spare) { this.gl.deleteBuffer(this.spare); this.spare = null; }
    if (whole) { this.pairs.set(key, p); } else { this.spare = p.buf; }
    return p;
  }

  resize(vw, vh, dpr, boxes, hub) {
    this.canvas.width = Math.round(vw * dpr); this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = `${vw}px`; this.canvas.style.height = `${vh}px`;
    Object.assign(this, { res: [vw, vh], dpr, boxes, hub });
    // 線は太さを画面の px で決めるので、大きさが変わるたびに作り直す
    this.lines?.forEach((l) => { this.gl.deleteBuffer(l.buf); });
    this.lines = this.scenes.map((s, i) => {
      const v = [], w = Math.min(1.5, .9 + boxes[i].k * .6) / boxes[i].k;
      for (const [a, b] of s.lines) {
        const [x0, y0] = s.stars[a], [x1, y1] = s.stars[b], len = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / len * w, ny = (x1 - x0) / len * w;
        const P = [[x0 + nx, y0 + ny, 1], [x0 - nx, y0 - ny, -1], [x1 + nx, y1 + ny, 1], [x1 - nx, y1 - ny, -1]];
        for (const q of [0, 1, 2, 2, 1, 3]) { v.push(...P[q]); }
      }
      return { buf: this.#buffer(new Float32Array(v)), n: v.length / 3 };
    });
  }

  #attr(prog, list, stride) {
    const { gl } = this; let off = 0;
    for (let i = 0; i < 8; i++) { gl.disableVertexAttribArray(i); }
    for (const [name, n] of list) { const l = prog.a(name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, gl.FLOAT, false, stride * 4, off * 4); off += n; }
  }

  #box(i) { const b = this.boxes[i]; return [b.x, b.y, b.k]; }

  /** 場面 i と j の間の f を描く。止まっているときは i === j で f = 0。i === j で f > 0 なら、その星座が星くずから組み上がる途中 */
  draw(i, j, f) {
    if (!this.res) { return; }   // resize の前に挿絵だけ届くことがある
    const { gl } = this, S = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const parts = i === j ? [[i, f > 0 ? 1 - S(.52, .98, f) : 0]] : [[i, S(.02, .48, f)], [j, 1 - S(.52, .98, f)]];

    gl.useProgram(this.fig.p); gl.uniform2fv(this.fig.u.res, this.res);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); this.#attr(this.fig, [["q", 2]], 2);
    for (const [s, gone] of parts) {
      if (gone >= 1 || !this.tex[s]) { continue; }
      gl.bindTexture(gl.TEXTURE_2D, this.tex[s]); gl.uniform3fv(this.fig.u.box, this.#box(s)); gl.uniform1f(this.fig.u.gone, gone);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.useProgram(this.line.p); gl.uniform2fv(this.line.u.res, this.res);
    for (const [s, gone] of parts) {
      const al = .8 * (1 - S(0, .3, gone)); if (al <= 0) { continue; }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lines[s].buf); this.#attr(this.line, [["p", 2], ["w", 1]], 3);
      gl.uniform3fv(this.line.u.box, this.#box(s)); gl.uniform1f(this.line.u.al, al);
      gl.drawArrays(gl.TRIANGLES, 0, this.lines[s].n);
    }
    const { buf, n } = this.#pair(i, j);
    gl.useProgram(this.dot.p); gl.bindBuffer(gl.ARRAY_BUFFER, buf); this.#attr(this.dot, [["a", 2], ["b", 2], ["s", 4], ["z", 2]], 10);
    const u = this.dot.u;
    gl.uniform2fv(u.res, this.res); gl.uniform2fv(u.hub, this.hub); gl.uniform3fv(u.boxA, this.#box(i)); gl.uniform3fv(u.boxB, this.#box(j));
    gl.uniform1f(u.f, f); gl.uniform1f(u.dpr, this.dpr); gl.uniform1f(u.unit, Math.min(...this.res));
    gl.drawArrays(gl.POINTS, 0, n);
  }
}
