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
"""

import argparse
import importlib.util
import itertools
import json
import math
import random
import sys
import time


def load_model(path):
    spec = importlib.util.spec_from_file_location("base_shift_model", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for name in ("ROOMS", "OPERATORS", "room_value"):
        if not hasattr(mod, name):
            sys.exit(f"model に {name} がありません")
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

    def total(self, plan, use_cache=True):
        rv = self.room_values(plan, use_cache)
        if self.total_fn:
            return float(self.total_fn(plan, rv))
        return sum(rv.values()) / self.shifts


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
    beam = [(0.0, frozenset(fixed_names), {})]
    for info in slot_info:
        nxt = []
        for score, used, choice in beam:
            taken = 0
            for v, c in info["combos"]:
                if used.isdisjoint(set(c) - set(info["pin"])):
                    ch = dict(choice)
                    ch[info["key"]] = c
                    nxt.append((score + v, used | set(c), ch))
                    taken += 1
                    if taken >= args.branch:
                        break
            if taken == 0:
                c = greedy_fill(ev, base, info["key"][0], info["key"][1], info["pin"], info["pool"], used)
                ch = dict(choice)
                ch[info["key"]] = c
                nxt.append((score + ev.room(base, info["key"][0], info["key"][1], c), used | set(c), ch))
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
        seen = set()
        for key, rmap in start.items():
            if not str(key).isdigit() or not 0 <= int(key) < shifts:
                sys.exit(f"start のシフト {key} は 0〜{shifts - 1} の数で書く（全シフト共通の \"all\" は fixed で）")
            for rid, names in rmap.items():
                if rid not in ev.rooms:
                    sys.exit(f"start の部屋 {rid} が ROOMS にありません")
                bad = (set(names) & seen) | (set(names) & (exclude | fixed_names))
                bad |= {n for n in names if names.count(n) > 1}
                if bad:
                    sys.exit(f"start の {rid} に、2か所目・fixed・exclude・dorm の人がいます: {bad}")
                seen.update(names)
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
        used = {op for ms in plan.assign.values() for op in ms}
        # 控えとの入れ替え
        for k, i in positions:
            if time.time() > deadline:
                break
            old = plan.assign[k][i]
            best_op, best_v = None, cur
            for op in pools[k]:
                if op in used:
                    continue
                plan.assign[k][i] = op
                v = ev.total(plan)
                if v > best_v + 1e-9:
                    best_op, best_v = op, v
            plan.assign[k][i] = old
            if best_op is not None:
                plan.assign[k][i] = best_op
                used.discard(old)
                used.add(best_op)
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
                    used.discard(op)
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
                free = [op for op in pools[k] if op not in used]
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
                used.add(best_op)
                cur = best_v
                improved = True
        # 部屋どうしの交換（シフトをまたいでもよい）
        for (ka, ia), (kb, ib) in itertools.combinations(positions, 2):
            if time.time() > deadline:
                break
            if ka == kb:
                continue
            a, b = plan.assign[ka][ia], plan.assign[kb][ib]
            if b not in pools[ka] or a not in pools[kb]:
                continue
            if b in plan.assign[ka] or a in plan.assign[kb]:
                continue
            plan.assign[ka][ia], plan.assign[kb][ib] = b, a
            v = ev.total(plan)
            if v > cur + 1e-9:
                cur = v
                improved = True
            else:
                plan.assign[ka][ia], plan.assign[kb][ib] = a, b
    return cur


def perturb(plan, pools, pins, rng, n):
    used = {op for ms in plan.assign.values() for op in ms}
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
            free = [op for op in pools[k] if op not in used]
            if free:
                op = rng.choice(free)
                used.discard(plan.assign[k][i])
                used.add(op)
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
            if b in pools[k] and a in pools[k2] and b not in plan.assign[k] and a not in plan.assign[k2]:
                plan.assign[k][i], plan.assign[k2][j] = b, a


def search_scenario(ev, model, scenario, args, rng, seconds):
    deadline = time.time() + seconds
    plans, pools, pins, _ = initial_plans(ev, model, scenario, args, rng)
    best, best_v = None, -math.inf
    beam_best = ev.total(plans[0]) if plans else -math.inf  # start があればその値
    for n, p in enumerate(plans):
        if n > 0 and time.time() > deadline:
            break
        v = local_search(ev, p, pools, pins, deadline)
        if v > best_v:
            best, best_v = p.copy(), v
    rounds = 0
    cur, cur_v = best.copy(), best_v
    while pools and time.time() < deadline:
        rounds += 1
        cand = cur.copy()
        perturb(cand, pools, pins, rng, rng.randint(2, 6))
        v = local_search(ev, cand, pools, pins, deadline)
        if v >= cur_v - 1e-9:
            cur, cur_v = cand, v
        if v > best_v + 1e-9:
            best, best_v = cand.copy(), v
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


def report(ev, scenario, plan, value, beam_value, rounds):
    rv = ev.room_values(plan, use_cache=False)
    check = ev.total(plan, use_cache=False)
    out = {
        "scenario": scenario.get("name", "default"),
        "id": scenario.get("id", scenario.get("name", "default")),
        "value": round(check, 4),
        "value_after_beam": round(beam_value, 4),
        "dorm": list(scenario.get("dorm", [])),
        "rounds": rounds,
        "shifts": [],
    }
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
    results.sort(key=lambda r: -r["value"])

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
