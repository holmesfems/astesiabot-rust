// 場面の移り変わりの計算だけ（DOM に触らない。verify.mjs で確かめる）

export const DURATION = 0.9;   // 1場面の切り替えにかける秒

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mod = (n, m) => ((n % m) + m) % m;
/** 場面は輪になっていて、番号は何周でも増減する（0 と count は同じ場面）。場面 i のうち、from から近いほうの番号 */
export const nearest = (from, i, count) => { const d = mod(i - from, count); return from + (d > count / 2 ? d - count : d); };
export const ease = (f) => f * f * f * (f * (6 * f - 15) + 10);

/** いまは場面 lo と hi の間の f（0=lo, 1=hi）にいる。逆戻りは f を減らすだけなので、同じ道をそのまま戻る */
export class Journey {
  constructor(at = 0) { this.lo = at; this.hi = at; this.f = 0; this.goal = 0; this.target = at; }
  get moving() { return this.lo !== this.hi; }
  /** 環と空の回転に使う、場面の番号の連続値 */
  get pos() { return this.lo + (this.hi - this.lo) * ease(this.f); }
  go(j) { this.target = j; if (!this.moving) { this.#leave(this.lo); } else { this.#aim(); } }
  #leave(i) {
    const j = this.target;
    this.lo = Math.min(i, j); this.hi = Math.max(i, j);
    this.f = i === this.lo ? 0 : 1; this.goal = j === this.lo ? 0 : 1;
  }
  #aim() {
    // 途中で別の場面へ頼まれたら、その場面に近い端までいったん着いてから向かう
    this.goal = Math.abs(this.target - this.hi) < Math.abs(this.target - this.lo) ? 1 : 0;
  }
  step(dt) {
    if (!this.moving) { return false; }
    const detour = this.target !== (this.goal ? this.hi : this.lo);
    const d = dt / DURATION * (detour ? 2.2 : 1);
    this.f = clamp01(this.f + (this.goal ? d : -d));
    if (this.f === this.goal) {
      const at = this.goal ? this.hi : this.lo;
      this.lo = this.hi = at; this.f = 0; this.goal = 0;
      if (this.target !== at) { this.#leave(at); }
    }
    return true;
  }
}

/**
 * スクロール量（1 = 1場面ぶん）から行きたい場面を読む。
 * 画面は固定なので、少し動かしただけで次へ行き、止まったら settle() でその場面のちょうどの位置へ合わせる。
 * 同じ向きに続けて次へ行くのは、さらに 0.6 場面ぶん進んだときだけ（勢いの余りで飛びすぎない）。
 */
export class ScrollIntent {
  constructor(count, at = 0) { this.count = count; this.settle(at); }
  settle(at) { this.at = at; this.anchor = at; this.dir = 0; }
  read(p, nudge) {
    const d = p - this.anchor, dir = Math.sign(d);
    if (dir === 0 || Math.abs(d) < (dir === this.dir ? .6 : nudge)) { return this.at; }
    const far = Math.round(p);
    const next = dir > 0 ? Math.max(this.at + 1, far) : Math.min(this.at - 1, far);
    this.anchor = p; this.dir = dir;
    this.at = Math.min(this.count - 1, Math.max(0, next));
    return this.at;
  }
}

/**
 * 指の1回の動きから、次へ（1）・前へ（-1）を1回だけ読む。速さや長さは見ない。
 * 画面をつまんで送る向き: 上か左へ払うと次、下か右へ払うと前。斜めは大きく動いたほうで決める。
 */
export class Swipe {
  constructor(need = 24) { this.need = need; this.from = null; }
  start(x, y) { this.from = { x, y }; }
  cancel() { this.from = null; }
  move(x, y) {
    if (this.from === null) { return 0; }
    const dx = x - this.from.x, dy = y - this.from.y, d = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (Math.abs(d) < this.need) { return 0; }
    this.from = null;
    return d < 0 ? 1 : -1;
  }
}
