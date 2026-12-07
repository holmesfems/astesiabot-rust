#!/usr/bin/env python3
"""基地シフトの探索。AI が書いた評価のモデル（model.py）を読み、配置を探す。

スキルの読み方（誰がどの部屋で何%か、条件、トークン）はモデルに書き、
組み合わせの探索だけをこのスクリプトがやる。モデルの書き方は SKILL.md の「6. search.py で詰める」と
scripts/example_model.py を見る。

使い方:
  python search.py model.py [--seconds 60] [--pool 40] [--topk 300] [--beam 40] [--seed 1] [--json out.json]
                            [--compare 手の案]

流れ（前提の案 = scenarios() の1つごとに）:
  1. 部屋ごとに、候補の中から上位 --pool 人に絞る（2人組での最高値で並べるので、相方がいて伸びる人も残る）。
  2. 部屋ごとに全部の組（多すぎるときはビーム）を評価し、上位 --topk 組を残す。
  3. 全シフトの部屋に、人が重ならないように組を割り当てる（ビームサーチ）。
  4. 1人の入れ替え・交換で詰め、崩して詰め直す（反復局所探索）を時間いっぱい続ける。
     ここでは total_value（無ければ部屋の値の合計 ÷ シフト数）を最大にする。
全部の組み合わせを試すわけではない（NP 困難）。ただし部屋の中の組は上位の候補から全部試す。

ローテーション（モデルに ROTATION を書いたとき）:
  シフトを 1→2→…→1 と ROTATION["hours"]（既定24）時間ごとに回す。同じ人を複数のシフトに入れてよい
  （1つのシフトでは1か所だけ）。交代のたびに、そのシフトに入っていない人のうち体力の少ない順に宿舎の空きを埋める
  （ゲームの「自動休憩」）。体力の消費はモデルの morale(room, members, ctx) が返す1時間あたりの値で、
  宿舎では ROTATION["dorm_recovery"]（既定4.0）ずつ戻る。モデルに active_hours(room, members, ctx) があれば、
  消費はその時間（受け取りまでに満杯で止まる部屋は、満杯になるまでの時間）だけにする。働いている途中で体力が尽きる人がいる配置は、
  足りない体力1につき罰を引いて、回る配置を探す。罰は前半を軽く（PENALTY_EXPLORE）して形を探し、
  残りの時間で重く（PENALTY）して回る配置に詰める。
"""

import argparse
import importlib.util
import itertools
import json
import math
import random
import sys
import time

MORALE_MAX = 24.0
# 体力が足りない分の罰。部屋の値（理性/時で数〜十数）より十分大きくして、回る配置を必ず先に選ばせる
PENALTY = 10.0
# 探索の前半の罰。体力1の不足で実際に失う生産は0.01〜0.02ほどなので、最初から重いと人を外して逃げるだけになる
PENALTY_EXPLORE = 0.3
EXPLORE_SHARE = 0.6


def load_model(path):
    spec = importlib.util.spec_from_file_location("base_shift_model", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for name in ("ROOMS", "OPERATORS", "room_value"):
        if not hasattr(mod, name):
            sys.exit(f"model に {name} がありません")
    if getattr(mod, "ROTATION", None) is not None and not hasattr(mod, "morale"):
        sys.exit("ROTATION を書いたモデルには morale(room, members, ctx)（1時間あたりの体力の消費）が要ります")
    return mod


class Ctx:
    """room_value に渡す、そのシフトの状態。"""

    def __init__(self, plan, index):
        self.plan = plan
        self.index = index
        self.reading = None  # 評価中の部屋。depends に無い部屋を読んだら止める

    def _check(self, need, room_id=None):
        room = self.reading
        if room is None:
            return
        dep = room.get("depends", [])
        if dep == "plan" or (dep == "shift" and need in ("shift", "room")):
            return
        if need == "room" and (room_id == room["id"] or (isinstance(dep, list) and room_id in dep)):
            return
        what = f"部屋 {room_id}" if need == "room" else ("working()" if need == "shift" else "resting()")
        want = f'"depends": ["{room_id}"]' if need == "room" else ('"depends": "shift"' if need == "shift" else '"depends": "plan"')
        sys.exit(f"room_value({room['id']}) が {what} を読んでいる。ROOMS の {room['id']} に {want} を書く")

    @property
    def scenario(self):
        return self.plan.scenario

    def members(self, room_id):
        """その部屋に今いる人（まだ決まっていなければ空）。"""
        self._check("room", room_id)
        return tuple(self.plan.assign.get((self.index, room_id), ()))

    def rooms(self, type=None, product=None):
        return [
            r
            for r in self.plan.rooms
            if (type is None or r["type"] == type)
            and (product is None or r.get("product") == product)
        ]

    def working(self):
        """このシフトで働いている人。"""
        self._check("shift")
        out = set()
        for (s, _), ms in self.plan.assign.items():
            if s == self.index:
                out.update(ms)
        return out

    def resting(self):
        """ほかのシフトで働いている人（このシフトの間は休み）。

        宿舎に入れる人だけでなく、休む全員を返す（宿舎の枠は見ない）。
        """
        self._check("plan")
        out, here = set(), set()
        for (s, _), ms in self.plan.assign.items():
            (here if s == self.index else out).update(ms)
        return out - here

    def dorm(self):
        """scenario の dorm（宿舎に置きっぱなしの人。どのシフトにも出ない）。"""
        return tuple(self.plan.scenario.get("dorm", ()))


class Plan:
    def __init__(self, rooms, shifts, scenario, assign=None):
        self.rooms = rooms
        self.shifts = shifts
        self.scenario = scenario
        self.assign = dict(assign or {})
        self.ctxs = [Ctx(self, i) for i in range(shifts)]

    def copy(self):
        return Plan(self.rooms, self.shifts, self.scenario, {k: list(v) for k, v in self.assign.items()})


class Evaluator:
    def __init__(self, model, rooms, shifts):
        self.model = model
        self.rooms = {r["id"]: r for r in rooms}
        self.shifts = shifts
        self.cache = {}
        self.calls = 0
        # id 以外が同じ部屋は値も同じとみなしてキャッシュを共有する
        self.klass = {
            r["id"]: json.dumps({k: v for k, v in r.items() if k != "id"}, sort_keys=True, ensure_ascii=False)
            for r in rooms
        }
        self.total_fn = getattr(model, "total_value", None)
        self.rotation = getattr(model, "ROTATION", None)
        # ローテーションでは同じ人が別のシフトにも出られる（1つのシフトの中では1か所だけ）
        self.reuse = bool(self.rotation) and self.rotation.get("reuse", True)
        self.dorm_slots = getattr(model, "DORM_SLOTS", 20)
        self.mcache = {}
        self.penalty = PENALTY

    def used_map(self, plan):
        """部屋のキー (shift, room) → そのキーで「もう使っている人」の集合。

        ローテーションではシフトごと、それ以外は全シフトで1つの集合（1人は1か所だけ）。
        同じ集合のオブジェクトを返すので、呼び出し側が足し引きすると次の呼び出しにも効く。
        """
        if self.reuse:
            per = {s: set() for s in range(self.shifts)}
            for (s, _), ms in plan.assign.items():
                per[s].update(ms)
            return lambda k: per[k[0]]
        everyone = {op for ms in plan.assign.values() for op in ms}
        return lambda k: everyone

    def room_morale(self, plan, s, rid):
        """その部屋の人ごとの、1時間あたりの体力の消費（model.morale）。"""
        room = self.rooms[rid]
        ms = tuple(plan.assign.get((s, rid), ()))
        if not ms:
            return {}
        key = (self.klass[rid], s, tuple(sorted(ms)), self._dep_key(plan, s, room))
        if key in self.mcache:
            return self.mcache[key]
        ctx = plan.ctxs[s]
        ctx.reading = room
        try:
            got = self.model.morale(room, ms, ctx)
        finally:
            ctx.reading = None
        missing = [m for m in ms if m not in got]
        if missing:
            sys.exit(f"morale({rid}) が {'・'.join(missing)} の消費を返していない（部屋の全員ぶん返す）")
        # 部屋が満杯で止まっている間は体力が減らない（実機で確認）。働く時間をモデルが返せば、そのぶんだけ減らす
        scale = 1.0
        if hasattr(self.model, "active_hours"):
            hours = self.rotation.get("hours", 24)
            scale = max(0.0, min(hours, float(self.model.active_hours(room, ms, ctx)))) / hours
        out = {m: float(got[m]) * scale for m in ms}
        self.mcache[key] = out
        return out

    def simulate(self, plan, detail=False):
        """ローテーションを何周か回して、働いている途中で足りなくなった体力の合計（1周あたり）を返す。

        最初の数周は「全員満タンから」の立ち上がりなので数えず、後ろ半分の周だけで数える。
        detail=True なら、最後の1周の日ごとの様子も返す。
        """
        rot = self.rotation
        hours = rot.get("hours", 24)
        recovery = rot.get("dorm_recovery", 4.0)
        cycles = rot.get("cycles", 8)
        free = self.dorm_slots - len(plan.scenario.get("dorm", ()))
        cost = []
        for s in range(self.shifts):
            c = {}
            for rid in self.rooms:
                c.update(self.room_morale(plan, s, rid))
            cost.append(c)
        people = sorted(set().union(*cost)) if cost else []
        m = {p: MORALE_MAX for p in people}
        measure_from = cycles // 2
        short = 0.0
        days = []
        for cyc in range(cycles):
            for s in range(self.shifts):
                work = cost[s]
                # 自動休憩: そのシフトに入っていない人を体力の少ない順に宿舎へ（同じ体力は名前の順。ゲームの順は分からない）
                off = sorted((p for p in people if p not in work), key=lambda p: (m[p], p))
                dorm = off[: max(0, free)]
                tie = (
                    0 < free < len(off)
                    and abs(m[off[free - 1]] - m[off[free]]) < 1e-9
                    and m[off[free]] < MORALE_MAX - 1e-9
                )
                start = dict(m) if detail and cyc == cycles - 1 else None
                day_short = {}
                for p, c in work.items():
                    need = c * hours
                    if need > m[p] + 1e-9:
                        day_short[p] = need - m[p]
                        m[p] = 0.0
                    else:
                        m[p] = min(MORALE_MAX, m[p] - need)
                for p in dorm:
                    m[p] = min(MORALE_MAX, m[p] + recovery * hours)
                if cyc >= measure_from:
                    short += sum(day_short.values())
                if start is not None:
                    days.append(
                        {
                            "shift": s,
                            "start": {p: round(start[p], 2) for p in people},
                            "end": {p: round(m[p], 2) for p in people},
                            "dorm": dorm,
                            "short": {p: round(v, 2) for p, v in day_short.items()},
                            "tie_at_cutoff": tie,
                        }
                    )
        per_cycle = short / (cycles - measure_from)
        return (per_cycle, days) if detail else per_cycle

    def _dep_key(self, plan, s, room):
        dep = room.get("depends", [])
        if dep == "plan":
            return tuple(sorted((k, tuple(sorted(v))) for k, v in plan.assign.items()))
        if dep == "shift":
            return tuple(sorted((k[1], tuple(sorted(v))) for k, v in plan.assign.items() if k[0] == s))
        return tuple((d, tuple(sorted(plan.assign.get((s, d), ())))) for d in dep)

    def room(self, plan, s, rid, members=None, use_cache=True):
        if members is not None:
            # 候補の組を評価するときも、その組が部屋にいる状態にする（ctx.members(自分の部屋)・working() が合うように）
            k = (s, rid)
            had, old = k in plan.assign, plan.assign.get(k)
            plan.assign[k] = list(members)
            try:
                return self.room(plan, s, rid, use_cache=use_cache)
            finally:
                if had:
                    plan.assign[k] = old
                else:
                    del plan.assign[k]
        room = self.rooms[rid]
        ms = tuple(plan.assign.get((s, rid), ()))
        key = (self.klass[rid], s, tuple(sorted(ms)), self._dep_key(plan, s, room))
        if use_cache and key in self.cache:
            return self.cache[key]
        self.calls += 1
        ctx = plan.ctxs[s]
        ctx.reading = room
        try:
            v = float(self.model.room_value(room, ms, ctx))
        finally:
            ctx.reading = None
        self.cache[key] = v
        return v

    def room_values(self, plan, use_cache=True):
        return {
            (s, rid): self.room(plan, s, rid, use_cache=use_cache)
            for s in range(self.shifts)
            for rid in self.rooms
        }

    def production(self, plan, use_cache=True):
        rv = self.room_values(plan, use_cache)
        if self.total_fn:
            return float(self.total_fn(plan, rv))
        return sum(rv.values()) / self.shifts

    def total(self, plan, use_cache=True):
        """探索で最大にする値。ローテーションでは、体力が足りない分を罰として引く。"""
        v = self.production(plan, use_cache)
        if self.rotation:
            if not use_cache:
                self.mcache = {}
            v -= self.penalty * self.simulate(plan)
        return v


def pool_for(model, room):
    cands = getattr(model, "CANDIDATES", {})
    if "pool" in room:
        names = room["pool"]
    elif room["id"] in cands:
        names = cands[room["id"]]
    elif room["type"] in cands:
        names = cands[room["type"]]
    else:
        names = model.OPERATORS
    return list(dict.fromkeys(names))  # 同じ名前が2回あっても1人


def rank_pool(ev, plan, s, rid, pinned, pool, limit):
    """2人組での最高値（枠が1つなら1人の値）で並べて上位を残す。"""
    if len(pool) <= limit:
        return pool
    slots = ev.rooms[rid]["slots"] - len(pinned)
    best = {op: ev.room(plan, s, rid, pinned + (op,)) for op in pool}
    if slots >= 2:
        for a, b in itertools.combinations(pool, 2):
            v = ev.room(plan, s, rid, pinned + (a, b))
            if v > best[a]:
                best[a] = v
            if v > best[b]:
                best[b] = v
    if len(set(best.values())) == 1:
        print(
            f"注意: {rid} は候補の誰を置いても room_value が同じなので、候補の絞り込みが名前の順になる。"
            "中枢のように他の部屋に効く部屋は scenarios で固定するか、--pool を候補の人数以上にする",
            file=sys.stderr,
        )
    return sorted(pool, key=lambda op: -best[op])[:limit]


def room_combos(ev, plan, s, rid, pinned, pool, topk, beam_width=3000, exact_limit=60000):
    m = min(ev.rooms[rid]["slots"] - len(pinned), len(pool))
    if m <= 0:
        return [(ev.room(plan, s, rid, pinned), pinned)]
    if math.comb(len(pool), m) <= exact_limit:
        scored = [(ev.room(plan, s, rid, pinned + c), pinned + c) for c in itertools.combinations(pool, m)]
    else:
        # 1人ずつ足して、途中の上位 beam_width 組だけを伸ばす
        idx = {op: i for i, op in enumerate(pool)}
        layer = [()]
        n = len(pool)
        for step in range(m):
            nxt = {}
            for part in layer:
                start = idx[part[-1]] + 1 if part else 0
                # あと (m - step - 1) 人足せる位置までしか選ばない
                for op in pool[start : n - (m - step - 1)]:
                    c = part + (op,)
                    nxt[c] = ev.room(plan, s, rid, pinned + c)
            layer = [c for c, _ in sorted(nxt.items(), key=lambda kv: -kv[1])[:beam_width]]
        scored = [(ev.room(plan, s, rid, pinned + c), pinned + c) for c in layer]
    scored.sort(key=lambda x: -x[0])
    return scored[:topk]


def greedy_fill(ev, plan, s, rid, pinned, pool, used):
    ms = list(pinned)
    free = [op for op in pool if op not in used]
    while len(ms) < ev.rooms[rid]["slots"] and free:
        op = max(free, key=lambda o: ev.room(plan, s, rid, tuple(ms) + (o,)))
        ms.append(op)
        free.remove(op)
    return tuple(ms)


def initial_plans(ev, model, scenario, args, rng):
    rooms = list(ev.rooms.values())
    shifts = ev.shifts
    base = Plan(rooms, shifts, scenario)
    dorm = set(scenario.get("dorm", []))
    exclude = set(scenario.get("exclude", [])) | dorm
    pinned = {}
    # "all" は全シフトで働き続ける人（中枢に置きっぱなしなど）。それ以外の固定と探索では、1人は1か所だけ。
    fixed_names = set()
    for key in sorted(scenario.get("fixed", {}), key=lambda k: k != "all"):
        rmap = scenario["fixed"][key]
        targets = range(shifts) if key == "all" else [int(key)]
        if key != "all" and not 0 <= int(key) < shifts:
            sys.exit(f"fixed のシフト {key} が SHIFTS の範囲外")
        new_names = set()
        for rid, names in rmap.items():
            if rid not in ev.rooms:
                sys.exit(f"fixed の部屋 {rid} が ROOMS にありません")
            dup = (fixed_names | new_names) & set(names)
            if dup or len(set(names)) != len(names):
                sys.exit(f"fixed で同じ人が2か所にいます: {dup or names}")
            new_names.update(names)
            for s in targets:
                pinned[(s, rid)] = pinned.get((s, rid), ()) + tuple(names)
                if len(pinned[(s, rid)]) > ev.rooms[rid]["slots"]:
                    sys.exit(f"fixed の {rid}（シフト{s + 1}）が枠より多い")
        fixed_names.update(new_names)
    if fixed_names & dorm:
        sys.exit(f"dorm の人が fixed にもいます: {fixed_names & dorm}")
    # 固定の部屋は先に置いておく（前提として他の部屋の評価に効く）
    for k, names in pinned.items():
        base.assign[k] = list(names)

    slot_info = []
    for s in range(shifts):
        for rid, room in ev.rooms.items():
            pin = pinned.get((s, rid), ())
            if len(pin) == room["slots"]:
                continue
            full = [op for op in pool_for(model, room) if op not in exclude and op not in fixed_names]
            pool = rank_pool(ev, base, s, rid, pin, full, args.pool)
            combos = room_combos(ev, base, s, rid, pin, pool, args.topk)
            slot_info.append({"key": (s, rid), "pin": pin, "pool": pool, "full": full, "combos": combos})

    for info in slot_info:
        if not info["combos"]:
            info["combos"] = [(ev.room(base, *info["key"], info["pin"]), info["pin"])]
    slot_info.sort(key=lambda x: -x["combos"][0][0])

    # 使った人の印。ローテーションでは (シフト, 人)、それ以外は人（全シフトで1か所だけ）
    def toks(s, names):
        return {(s, n) for n in names} if ev.reuse else set(names)

    beam = [(0.0, frozenset(t for (s, _), names in pinned.items() for t in toks(s, names)), {})]
    for info in slot_info:
        s_, rid_ = info["key"]
        nxt = []
        for score, used, choice in beam:
            taken = 0
            for v, c in info["combos"]:
                new = toks(s_, set(c) - set(info["pin"]))
                if used.isdisjoint(new):
                    ch = dict(choice)
                    ch[info["key"]] = c
                    nxt.append((score + v, used | new, ch))
                    taken += 1
                    if taken >= args.branch:
                        break
            if taken == 0:
                used_ops = {t[1] for t in used if t[0] == s_} if ev.reuse else used
                c = greedy_fill(ev, base, s_, rid_, info["pin"], info["pool"], used_ops)
                ch = dict(choice)
                ch[info["key"]] = c
                nxt.append((score + ev.room(base, s_, rid_, c), used | toks(s_, c), ch))
        nxt.sort(key=lambda x: -x[0])
        seen, beam = set(), []
        for st in nxt:
            sig = tuple(sorted((k, tuple(sorted(v))) for k, v in st[2].items()))
            if sig in seen:
                continue
            seen.add(sig)
            beam.append(st)
            if len(beam) >= args.beam:
                break

    plans = []
    start = scenario.get("start")
    if start:
        # 手の案などから詰め始める。固定ではないので入れ替わってよい
        p = base.copy()
        seen = {}  # ローテーションではシフトごと、それ以外は全シフトで1つ
        for key, rmap in start.items():
            if not str(key).isdigit() or not 0 <= int(key) < shifts:
                sys.exit(f"start のシフト {key} は 0〜{shifts - 1} の数で書く（全シフト共通の \"all\" は fixed で）")
            seen_here = seen.setdefault(int(key) if ev.reuse else None, set())
            for rid, names in rmap.items():
                if rid not in ev.rooms:
                    sys.exit(f"start の部屋 {rid} が ROOMS にありません")
                bad = (set(names) & seen_here) | (set(names) & (exclude | fixed_names))
                bad |= {n for n in names if names.count(n) > 1}
                if bad:
                    sys.exit(f"start の {rid} に、2か所目・fixed・exclude・dorm の人がいます: {bad}")
                seen_here.update(names)
                k = (int(key), rid)
                p.assign[k] = list(pinned.get(k, ())) + list(names)
                if len(p.assign[k]) > ev.rooms[rid]["slots"]:
                    sys.exit(f"start の {rid}（シフト{int(key) + 1}）が枠より多い")
        plans.append(p)
    for _, _, choice in beam[: args.starts]:
        p = base.copy()
        for k, c in choice.items():
            p.assign[k] = list(c)
        plans.append(p)
    # 詰める段では、絞り込みで落とした人も入れ替えの相手にする（絞り込みは2人組の値だけで決めているので）
    pools = {info["key"]: info["full"] for info in slot_info}
    pins = {info["key"]: info["pin"] for info in slot_info}
    return plans, pools, pins, exclude | fixed_names


def local_search(ev, plan, pools, pins, deadline):
    """1人の入れ替え（控えと）・空ける・埋める・交換（部屋どうし）で良くなる限り続ける。"""
    cur = ev.total(plan)
    improved = True
    while improved and time.time() < deadline:
        improved = False
        positions = [
            (k, i) for k in pools for i in range(len(plan.assign.get(k, []))) if plan.assign[k][i] not in pins[k]
        ]
        used = ev.used_map(plan)
        # 控えとの入れ替え（ローテーションでは、ほかのシフトで働く人もここで入れられる）
        for k, i in positions:
            if time.time() > deadline:
                break
            old = plan.assign[k][i]
            best_op, best_v = None, cur
            for op in pools[k]:
                if op in used(k):
                    continue
                plan.assign[k][i] = op
                v = ev.total(plan)
                if v > best_v + 1e-9:
                    best_op, best_v = op, v
            plan.assign[k][i] = old
            if best_op is not None:
                plan.assign[k][i] = best_op
                used(k).discard(old)
                used(k).add(best_op)
                cur = best_v
                improved = True
        # 1人外して枠を空ける（自分だけが働く型など、人を減らした方が良いとき）
        for k in pools:
            for i in reversed(range(len(plan.assign.get(k, [])))):
                if time.time() > deadline:
                    break
                op = plan.assign[k][i]
                if op in pins[k]:
                    continue
                del plan.assign[k][i]
                v = ev.total(plan)
                if v > cur + 1e-9:
                    used(k).discard(op)
                    cur = v
                    improved = True
                else:
                    plan.assign[k].insert(i, op)
        positions = [
            (k, i) for k in pools for i in range(len(plan.assign.get(k, []))) if plan.assign[k][i] not in pins[k]
        ]
        # 空いている枠を埋める
        for k in pools:
            room = ev.rooms[k[1]]
            while len(plan.assign.setdefault(k, [])) < room["slots"]:
                free = [op for op in pools[k] if op not in used(k)]
                if not free:
                    break
                best_op, best_v = None, cur
                for op in free:
                    plan.assign[k].append(op)
                    v = ev.total(plan)
                    plan.assign[k].pop()
                    if v > best_v + 1e-9:
                        best_op, best_v = op, v
                if best_op is None:
                    break
                plan.assign[k].append(best_op)
                used(k).add(best_op)
                cur = best_v
                improved = True
        # 部屋どうしの交換（シフトをまたいでもよい）
        for (ka, ia), (kb, ib) in itertools.combinations(positions, 2):
            if time.time() > deadline:
                break
            if ka == kb:
                continue
            a, b = plan.assign[ka][ia], plan.assign[kb][ib]
            if not swappable(ev, plan, used, ka, kb, a, b, pools):
                continue
            plan.assign[ka][ia], plan.assign[kb][ib] = b, a
            v = ev.total(plan)
            if v > cur + 1e-9:
                cur = v
                improved = True
                moved(ev, used, ka, kb, a, b)
            else:
                plan.assign[ka][ia], plan.assign[kb][ib] = a, b
    return cur


def swappable(ev, plan, used, ka, kb, a, b, pools):
    """部屋 ka の a と部屋 kb の b を入れ替えてよいか（候補に入っているか・同じシフトで2か所にならないか）。"""
    if a == b or b not in pools[ka] or a not in pools[kb]:
        return False
    if b in plan.assign[ka] or a in plan.assign[kb]:
        return False
    if ev.reuse and ka[0] != kb[0] and (b in used(ka) or a in used(kb)):
        return False
    return True


def moved(ev, used, ka, kb, a, b):
    """入れ替えたあと、シフトごとの「使っている人」を直す（シフトが同じなら顔ぶれは変わらない）。"""
    if ev.reuse and ka[0] != kb[0]:
        used(ka).discard(a)
        used(ka).add(b)
        used(kb).discard(b)
        used(kb).add(a)


def perturb(ev, plan, pools, pins, rng, n):
    used = ev.used_map(plan)
    keys = [k for k in pools if plan.assign.get(k)]
    if not keys:
        return
    for _ in range(n):
        k = rng.choice(keys)
        free_idx = [i for i, op in enumerate(plan.assign[k]) if op not in pins[k]]
        if not free_idx:
            continue
        i = rng.choice(free_idx)
        if rng.random() < 0.5:
            free = [op for op in pools[k] if op not in used(k)]
            if free:
                op = rng.choice(free)
                used(k).discard(plan.assign[k][i])
                used(k).add(op)
                plan.assign[k][i] = op
        else:
            k2 = rng.choice(keys)
            if k2 == k:
                continue
            j_idx = [j for j, op in enumerate(plan.assign[k2]) if op not in pins[k2]]
            if not j_idx:
                continue
            j = rng.choice(j_idx)
            a, b = plan.assign[k][i], plan.assign[k2][j]
            if swappable(ev, plan, used, k, k2, a, b, pools):
                plan.assign[k][i], plan.assign[k2][j] = b, a
                moved(ev, used, k, k2, a, b)


def search_scenario(ev, model, scenario, args, rng, seconds):
    t0 = time.time()
    deadline = t0 + seconds
    # ローテーションでは、前半は罰を軽くして探す（後半で重くして回る配置に詰め直す）
    switch_at = t0 + seconds * EXPLORE_SHARE if ev.rotation else t0
    ev.penalty = PENALTY_EXPLORE if ev.rotation else PENALTY
    plans, pools, pins, _ = initial_plans(ev, model, scenario, args, rng)
    best, best_v = None, -math.inf
    beam_best = ev.total(plans[0]) if plans else -math.inf  # start があればその値
    for n, p in enumerate(plans):
        if n > 0 and time.time() > deadline:
            break
        v = local_search(ev, p, pools, pins, min(deadline, max(switch_at, time.time() + 1)))
        if v > best_v:
            best, best_v = p.copy(), v
    rounds = 0
    cur, cur_v = best.copy(), best_v
    while pools and time.time() < deadline:
        if ev.penalty != PENALTY and time.time() >= switch_at:
            ev.penalty = PENALTY
            cur = best.copy()
            cur_v = local_search(ev, cur, pools, pins, deadline)
            best, best_v = cur.copy(), cur_v
        rounds += 1
        cand = cur.copy()
        perturb(ev, cand, pools, pins, rng, rng.randint(2, 6))
        v = local_search(ev, cand, pools, pins, deadline)
        if v >= cur_v - 1e-9:
            cur, cur_v = cand, v
        if v > best_v + 1e-9:
            best, best_v = cand.copy(), v
    if ev.penalty != PENALTY:
        # 時間が足りず重い罰に切り替える前に終わったときも、結果は重い罰で数え直す
        ev.penalty = PENALTY
        best_v = ev.total(best)
    return best, best_v, beam_best, rounds


def influential_rooms(rooms):
    """ほかの部屋の値に効く部屋（誰かの depends に名前がある部屋。"shift"・"plan" の部屋があれば全部）。"""
    out = set()
    for r in rooms:
        dep = r.get("depends", [])
        if dep in ("shift", "plan"):
            return {x["id"] for x in rooms}
        out.update(dep)
    return out


def where(result):
    """人 → 配置先（"シフト1 rec2" / "宿舎"）。"""
    loc = {}
    for s, rows in enumerate(result["shifts"]):
        for row in rows:
            for m in row["members"]:
                loc.setdefault(m, []).append(f"シフト{s + 1} {row['room']}")
    for m in result["dorm"]:
        loc.setdefault(m, []).append("宿舎")
    return {m: "・".join(v) for m, v in loc.items()}


def compare(results, name, rooms):
    """いちばん良い案と、指定した案（id か名前）の違い。部屋ごとの値の差と、人ごとの移動。"""
    other = next((r for r in results if name in (r["id"], r["scenario"])), None)
    if other is None:
        names = ", ".join(f"{r['id']}（{r['scenario']}）" if r["id"] != r["scenario"] else r["id"] for r in results)
        print(f"\n--compare: 案 {name} が見つからない（{names}）")
        return
    best = results[0]
    print(
        f"\n{best['scenario']} と {other['scenario']} の違い"
        f"（値 {best['value']:.3f} − {other['value']:.3f} = {best['value'] - other['value']:+.3f}）"
    )
    keep = influential_rooms(rooms)
    hidden = 0
    print("[部屋ごと]")
    for s, (rows_b, rows_o) in enumerate(zip(best["shifts"], other["shifts"])):
        for rb, ro in zip(rows_b, rows_o):
            out_ = [m for m in ro["members"] if m not in rb["members"]]
            in_ = [m for m in rb["members"] if m not in ro["members"]]
            if not (out_ or in_):
                continue
            # 値が同じでも、ほかの部屋に効く部屋（中枢など）の入れ替えは出す
            if abs(rb["value"] - ro["value"]) < 1e-4 and rb["room"] not in keep:
                hidden += 1
                continue
            print(
                f"  シフト{s + 1} {rb['room']:<10} {rb['value'] - ro['value']:+8.4f}  "
                f"抜け: {'・'.join(out_) or '-'}  入り: {'・'.join(in_) or '-'}"
            )
    if hidden:
        print(f"  （人は替わったが値が変わらない部屋 {hidden} 個は省いた。--json で全部見られる）")
    wb, wo = where(best), where(other)
    moves = [(m, wo.get(m, "なし"), wb.get(m, "なし")) for m in dict.fromkeys(list(wo) + list(wb)) if wo.get(m) != wb.get(m)]
    if moves:
        print("[人ごと]（前 → 後。「なし」は使っていない）")
        for m, a, b in moves:
            print(f"  {m}: {a} → {b}")


def rotation_report(ev, plan):
    """ローテーションの最後の1周: 人ごとの並び（働く部屋・宿舎・休み と体力）と、日ごとの宿舎。"""
    short, days = ev.simulate(plan, detail=True)
    where_ = {}
    for (s, rid), ms in plan.assign.items():
        for m in ms:
            where_[(s, m)] = rid
    people = sorted({m for (_, m) in where_})
    rows = {}
    for p in people:
        row = []
        for d in days:
            s = d["shift"]
            if (s, p) in where_:
                state = where_[(s, p)]
            elif p in d["dorm"]:
                state = "宿舎"
            else:
                state = "休み"
            row.append({"state": state, "start": d["start"][p], "end": d["end"][p], "short": d["short"].get(p, 0.0)})
        rows[p] = row
    return {
        "shortfall_per_cycle": round(short, 4),
        "people": rows,
        "dorm_by_shift": [d["dorm"] for d in days],
        "ties_at_cutoff": [d["shift"] for d in days if d["tie_at_cutoff"]],
    }


def report(ev, scenario, plan, value, beam_value, rounds):
    rv = ev.room_values(plan, use_cache=False)
    check = ev.total(plan, use_cache=False)
    out = {
        "scenario": scenario.get("name", "default"),
        "id": scenario.get("id", scenario.get("name", "default")),
        "value": round(ev.production(plan, use_cache=False), 4),
        "score": round(check, 4),
        "value_after_beam": round(beam_value, 4),
        "dorm": list(scenario.get("dorm", [])),
        "rounds": rounds,
        "shifts": [],
    }
    if ev.rotation:
        out["rotation"] = rotation_report(ev, plan)
        if out["rotation"]["shortfall_per_cycle"] > 1e-9:
            out["warning"] = (
                f"働いている途中で体力が尽きる人がいる（1周で体力 {out['rotation']['shortfall_per_cycle']:.1f} 足りない）。"
                "この配置は回らない"
            )
    if abs(check - value) > 1e-6 * max(1.0, abs(check)):
        out["warning"] = (
            f"キャッシュの値 {value:.4f} と計算し直した値 {check:.4f} が違う。"
            "room_value がほかの部屋を読むなら ROOMS の depends に書く"
        )
    for s in range(ev.shifts):
        rows = []
        for rid in ev.rooms:
            room = ev.rooms[rid]
            row = {"room": rid, "type": room.get("type"), "members": list(plan.assign.get((s, rid), [])), "value": round(rv[(s, rid)], 4)}
            if room.get("product"):
                row["product"] = room["product"]
            rows.append(row)
        out["shifts"].append(rows)
    return out


def print_rotation(rot, shifts):
    head = " → ".join(f"シフト{s + 1}" for s in range(shifts))
    print(f"\n[ローテーション（{head} → …）の人ごとの並び] 部屋・宿舎・休み（体力 交代時→次の交代時）")
    for p, row in rot["people"].items():
        cells = []
        for c in row:
            mark = f" 足りない{c['short']:.1f}" if c["short"] else ""
            cells.append(f"{c['state']}({c['start']:.0f}→{c['end']:.0f}{mark})")
        print(f"  {p}: {' / '.join(cells)}")
    print("\n[自動休憩で宿舎に入る人（置きっぱなしの人を除く）]")
    for s, names in enumerate(rot["dorm_by_shift"]):
        print(f"  シフト{s + 1} の間: {'・'.join(names) or '-'}")
    if rot["ties_at_cutoff"]:
        ss = "・".join(f"シフト{s + 1}" for s in rot["ties_at_cutoff"])
        print(f"  ※ {ss} は、宿舎に入るかどうかの境目に同じ体力の人が並ぶ（ゲームがどちらを選ぶかは分からない）")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model")
    ap.add_argument("--seconds", type=float, default=60, help="全部の前提の案で使う時間（秒）")
    ap.add_argument("--pool", type=int, default=40, help="部屋ごとに残す候補の人数")
    ap.add_argument("--topk", type=int, default=300, help="部屋ごとに残す組の数")
    ap.add_argument("--beam", type=int, default=40, help="割り当てのビームの幅")
    ap.add_argument("--branch", type=int, default=8, help="割り当てで1つの状態から伸ばす組の数")
    ap.add_argument("--starts", type=int, default=5, help="局所探索を始める割り当ての数")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--json", help="結果を JSON で書き出す先")
    ap.add_argument("--compare", help="いちばん良い案と比べる案の id か名前（手の案など）。部屋ごとの値の差と人ごとの移動を出す")
    args = ap.parse_args()

    model = load_model(args.model)
    rooms = model.ROOMS
    ids = [r["id"] for r in rooms]
    if len(set(ids)) != len(ids):
        sys.exit("ROOMS の id が重なっています")
    shifts = getattr(model, "SHIFTS", 2)
    scenarios = model.scenarios() if hasattr(model, "scenarios") else [{"name": "default"}]
    rng = random.Random(args.seed)
    dorm_slots = getattr(model, "DORM_SLOTS", 20)
    seen_ids = set()
    for sc in scenarios:
        sid = sc.get("id", sc.get("name", "default"))
        if sid in seen_ids:
            sys.exit(f"案の id（無ければ name）が重なっています: {sid}")
        seen_ids.add(sid)
        if len(sc.get("dorm", [])) > dorm_slots:
            sys.exit(
                f"案 {sid} の dorm が {len(sc['dorm'])} 人で、宿舎の枠 {dorm_slots} 人より多い"
                "（宿舎の数・レベルが違うならモデルに DORM_SLOTS を書く）"
            )

    results = []
    per = args.seconds / len(scenarios)
    for sc in scenarios:
        ev = Evaluator(model, rooms, shifts)
        plan, v, beam_v, rounds = search_scenario(ev, model, sc, args, rng, per)
        res = report(ev, sc, plan, v, beam_v, rounds)
        res["room_value_calls"] = ev.calls
        res["has_start"] = bool(sc.get("start"))
        results.append(res)
    results.sort(key=lambda r: -r["score"])

    print("前提の案ごとの値（大きい順）")
    for r in results:
        warn = "  ※" + r["warning"] if "warning" in r else ""
        first = "start の値" if r["has_start"] else "割り当て直後"
        label = r["scenario"] if r["id"] == r["scenario"] else f"{r['id']}: {r['scenario']}"
        print(f"  {r['value']:>12.3f}  {label}  （{first} {r['value_after_beam']:.3f}、詰め直し {r['rounds']} 回）{warn}")
    best = results[0]
    print(f"\nいちばん良い案: {best['scenario']}")
    for s, rows in enumerate(best["shifts"]):
        print(f"\n[シフト{s + 1}]")
        for row in rows:
            print(f"  {row['room']:<12} {row['value']:>10.4f}  {'・'.join(row['members'])}")
    if best["dorm"]:
        print(f"\n[宿舎に置きっぱなし] {'・'.join(best['dorm'])}")
    if "rotation" in best:
        print_rotation(best["rotation"], shifts)
    if args.compare:
        compare(results, args.compare, rooms)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=1)
        print(f"\n{args.json} に書き出した")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    main()
