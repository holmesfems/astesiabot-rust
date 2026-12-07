"""skills/arknights-base-shift の scripts を確かめる（標準ライブラリだけ。CI の Ubuntu の python3 で回す）。

  python3 skills/tests/test_arknights_base_shift.py

- search.py: 総当たりで最適が分かる小さい問題を、乱数で何問か作って同じ値になるか。
  depends の書き忘れで止まるか。start・dorm・--compare が動くか。
- trade.py: references/trading-orders.md の例の値が出るか。
- unpromoted_page.py: search.py の --json から、その案の配置を埋め込んだページが作れるか。
"""

import itertools
import json
import math
import os
import random
import subprocess
import sys
import tempfile
import textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.join(HERE, "..", "arknights-base-shift", "scripts")
SEARCH = os.path.join(SCRIPTS, "search.py")

# 2シフト × (製造所2枠・貿易所2枠・中枢1枠)。製造所は中枢の顔ぶれで値が変わり、貿易所に「自分以外を0にする」型の人がいる。
TOY_MODEL = textwrap.dedent(
    """
    import random
    rng = random.Random({seed})
    SHIFTS = 2
    ROOMS = [
        {{"id": "manu", "type": "manufacture", "slots": 2, "depends": ["ctrl"]}},
        {{"id": "trade", "type": "trading", "slots": 2}},
        {{"id": "ctrl", "type": "control", "slots": 1}},
    ]
    OPS = [f"o{{i}}" for i in range(10)]
    OPERATORS = OPS
    CANDIDATES = {{"manufacture": OPS, "trading": OPS, "control": ["C1", "C2"]}}
    M = {{o: rng.randint(0, 30) for o in OPS}}
    T = {{o: rng.randint(0, 30) for o in OPS}}
    PB = {{(a, b): rng.choice([0, 0, 0, 25, -20]) for a in OPS for b in OPS if a < b}}
    KNIGHT = set(rng.sample(OPS, 3))
    SOLO = rng.choice(OPS)

    def scenarios():
        return [
            {{"name": "c1", "fixed": {{"0": {{"ctrl": ["C1"]}}, "1": {{"ctrl": ["C2"]}}}}}},
            {{"name": "c2", "fixed": {{"0": {{"ctrl": ["C2"]}}, "1": {{"ctrl": ["C1"]}}}}}},
        ]

    def room_value(room, ms, ctx):
        if room["type"] == "control":
            return 0
        pair = PB.get(tuple(sorted(ms)), 0) if len(ms) == 2 else 0
        if room["type"] == "manufacture":
            v = sum(M[o] for o in ms) + len(ms) + pair
            if "C1" in ctx.members("ctrl"):
                v += 12 * sum(o in KNIGHT for o in ms)
            return v * (0.9 if ctx.index == 1 else 1)
        if SOLO in ms:
            return 1 + 40 * (len(ms) - 1)
        return sum(T[o] for o in ms) + len(ms) + pair
    """
)


class _Ctx:
    def __init__(self, assign, index):
        self.assign, self.index = assign, index

    def members(self, rid):
        return tuple(self.assign.get((self.index, rid), ()))


def brute_force(model_path):
    ns = {}
    exec(open(model_path, encoding="utf-8").read(), ns)
    best = -1.0
    for sc in ns["scenarios"]():
        fixed = {(int(k), r): v for k, rm in sc["fixed"].items() for r, v in rm.items()}
        for p in itertools.permutations(ns["OPS"], 8):
            if not (p[0] < p[1] and p[2] < p[3] and p[4] < p[5] and p[6] < p[7]):
                continue
            a = dict(fixed)
            a[(0, "manu")], a[(0, "trade")], a[(1, "manu")], a[(1, "trade")] = p[0:2], p[2:4], p[4:6], p[6:8]
            total = sum(ns["room_value"](r, a.get((s, r["id"]), ()), _Ctx(a, s)) for s in range(2) for r in ns["ROOMS"])
            best = max(best, total / 2)
    return best


def run_search(model_path, *args):
    # 結果はスキルのフォルダに書かない（見本のモデルはスキルのフォルダにある）
    out = os.path.join(tempfile.gettempdir(), "arknights_base_shift_test_out.json")
    proc = subprocess.run(
        [sys.executable, SEARCH, model_path, "--json", out, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return proc, (json.load(open(out, encoding="utf-8")) if proc.returncode == 0 else None)


def write(dirname, name, text):
    path = os.path.join(dirname, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    return path


def test_search_matches_brute_force(tmp):
    for seed in range(1, 6):
        path = write(tmp, f"toy{seed}.py", TOY_MODEL.format(seed=seed))
        proc, res = run_search(path, "--seconds", "2")
        assert proc.returncode == 0, proc.stderr
        want = brute_force(path)
        assert abs(res[0]["value"] - want) < 1e-6, (seed, res[0]["value"], want)


def test_missing_depends_stops_with_a_hint(tmp):
    src = TOY_MODEL.format(seed=1).replace(', "depends": ["ctrl"]', "")
    proc, _ = run_search(write(tmp, "nodep.py", src), "--seconds", "1")
    assert proc.returncode != 0
    assert '"depends": ["ctrl"]' in proc.stderr, proc.stderr


def test_start_dorm_and_compare(tmp):
    src = TOY_MODEL.format(seed=2) + textwrap.dedent(
        """
        _base = scenarios
        def scenarios():
            hand = {"0": {"ctrl": ["C1"]}, "1": {"ctrl": ["C2"]}}
            return _base() + [
                {"id": "hand", "name": "手の案", "fixed": dict(hand, **{"0": {"ctrl": ["C1"], "manu": ["o1", "o2"], "trade": ["o3", "o4"]}, "1": {"ctrl": ["C2"], "manu": ["o5", "o6"], "trade": ["o7", "o8"]}})},
                {"id": "from_hand", "name": "手の案から", "fixed": hand, "start": {"0": {"manu": ["o1", "o2"]}}, "dorm": ["o9"]},
            ]
        """
    )
    proc, res = run_search(write(tmp, "start.py", src), "--seconds", "3", "--compare", "hand")
    assert proc.returncode == 0, proc.stderr
    by_id = {r["id"]: r for r in res}
    assert by_id["from_hand"]["value"] >= by_id["hand"]["value"]
    used = {m for rows in by_id["from_hand"]["shifts"] for row in rows for m in row["members"]}
    assert "o9" not in used and by_id["from_hand"]["dorm"] == ["o9"]
    assert "手の案 の違い" in proc.stdout, proc.stdout


def test_dorm_over_capacity_stops(tmp):
    src = TOY_MODEL.format(seed=1) + '\ndef scenarios():\n    return [{"name": "a", "dorm": [f"x{i}" for i in range(21)]}]\n'
    proc, _ = run_search(write(tmp, "dorm.py", src), "--seconds", "1")
    assert proc.returncode != 0 and "宿舎の枠" in proc.stderr, proc.stderr


def test_example_model_runs(tmp):
    proc, res = run_search(os.path.join(SCRIPTS, "example_model.py"), "--seconds", "6")
    assert proc.returncode == 0, proc.stderr
    assert {r["id"] for r in res} == {"中枢に騎士長", "hand", "騎士長なし"}
    assert all("warning" not in r for r in res), res


class _RotModel:
    """ローテーションのシミュレーションだけを確かめる最小のモデル（部屋1つ・枠1）。"""

    def __init__(self, costs, dorm_slots, shifts=3):
        self.ROOMS = [{"id": "r", "type": "manufacture", "slots": 1}]
        self.OPERATORS = list(costs)
        self.SHIFTS = shifts
        self.DORM_SLOTS = dorm_slots
        self.ROTATION = {"hours": 24, "dorm_recovery": 4.0}
        self._costs = costs

    def room_value(self, room, members, ctx):
        return float(len(members))

    def morale(self, room, members, ctx):
        return {m: self._costs[m] for m in members}


def simulate(costs, dorm_slots, by_shift, shifts=3, dorm=(), active=None):
    sys.path.insert(0, SCRIPTS)
    import search

    model = _RotModel(costs, dorm_slots, shifts)
    if active is not None:
        model.active_hours = lambda room, members, ctx: active
    ev = search.Evaluator(model, model.ROOMS, shifts)
    plan = search.Plan(model.ROOMS, shifts, {"dorm": list(dorm)})
    for s, who in enumerate(by_shift):
        if who:
            plan.assign[(s, "r")] = [who]
    return ev.simulate(plan, detail=True)


def test_rotation_simulation():
    # 消費1で1日働くと0。翌日、宿舎の1枠に入って満タンに戻るので回る
    short, days = simulate({"x": 1.0}, 1, ["x", None, None])
    assert short == 0 and days[1]["dorm"] == ["x"], days
    # 同じ人が2日続けて働くと、2日目は体力が足りない（1周で24足りない）
    short, _ = simulate({"x": 1.0}, 1, ["x", "x", None])
    assert abs(short - 24) < 1e-9, short
    # 消費0.5なら2日続けて働けて（24→12→0）、3日目の宿舎で戻る
    short, _ = simulate({"x": 0.5}, 1, ["x", "x", None])
    assert short == 0, short
    # 宿舎が空いていなければ戻らない（置きっぱなしの人が枠を埋めている）
    short, _ = simulate({"x": 1.0}, 1, ["x", None, None], dorm=["d"])
    assert short > 0, short
    # 自動休憩は体力の少ない人から入れる: x と y が交互に空になり、宿舎1枠を譲り合って回る
    short, days = simulate({"x": 1.0, "y": 1.0}, 1, ["x", "y", None])
    assert short == 0, days
    assert days[1]["dorm"] == ["x"] and days[2]["dorm"] == ["y"], [d["dorm"] for d in days]
    # 部屋が12時間で満杯になって止まるなら、消費1でも1日12しか減らず、2日続けて働ける
    short, _ = simulate({"x": 1.0}, 1, ["x", "x", None], active=12)
    assert short == 0, short


ROT_MODEL = textwrap.dedent(
    """
    import random
    rng = random.Random({seed})
    SHIFTS = 3
    DORM_SLOTS = 1
    ROTATION = {{"hours": 24, "dorm_recovery": 4.0}}
    ROOMS = [{{"id": "a", "type": "manufacture", "slots": 1}}, {{"id": "b", "type": "trading", "slots": 1}}]
    OPS = ["p", "q", "r", "s"]
    OPERATORS = OPS
    VAL = {{(o, k): rng.randint(1, 20) for o in OPS for k in ("a", "b")}}
    COST = {{o: rng.choice([0.25, 0.5, 1.0]) for o in OPS}}

    def room_value(room, members, ctx):
        return float(sum(VAL[(m, room["id"])] for m in members))

    def morale(room, members, ctx):
        return {{m: COST[m] for m in members}}
    """
)


def test_rotation_search_matches_brute_force(tmp):
    sys.path.insert(0, SCRIPTS)
    import search

    for seed in range(4):
        path = write(tmp, f"rot{seed}.py", ROT_MODEL.format(seed=seed))
        model = search.load_model(path)
        ev = search.Evaluator(model, model.ROOMS, 3)
        choices = [None] + model.OPS
        best = -math.inf
        # 3シフト × 2部屋、各枠は空きか4人のだれか（同じシフトで2か所は不可、シフトをまたぐのは可）
        for picks in itertools.product(choices, repeat=6):
            plan = search.Plan(model.ROOMS, 3, {})
            ok = True
            for s in range(3):
                a, b = picks[2 * s], picks[2 * s + 1]
                if a is not None and a == b:
                    ok = False
                    break
                if a:
                    plan.assign[(s, "a")] = [a]
                if b:
                    plan.assign[(s, "b")] = [b]
            if ok:
                best = max(best, ev.total(plan))
        proc, res = run_search(path, "--seconds", "2")
        assert proc.returncode == 0, proc.stderr
        assert abs(res[0]["score"] - best) < 1e-3, (seed, res[0]["score"], best, res[0])
        assert "rotation" in res[0]


def embedded_plan(html):
    head = '<script id="plan" type="application/json">'
    start = html.index(head) + len(head)
    return json.loads(html[start : html.index("</script>", start)])


def test_unpromoted_page_from_search_json(tmp):
    proc, res = run_search(os.path.join(SCRIPTS, "example_model.py"), "--seconds", "3")
    assert proc.returncode == 0, proc.stderr
    src = os.path.join(tmp, "res.json")
    json.dump(res, open(src, "w", encoding="utf-8"), ensure_ascii=False)
    page = os.path.join(tmp, "page.html")
    proc = subprocess.run(
        [sys.executable, os.path.join(SCRIPTS, "unpromoted_page.py"), src, "--id", "hand", "-o", page],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stderr
    html = open(page, encoding="utf-8").read()
    assert "__PLAN_JSON__" not in html
    data = embedded_plan(html)
    hand = next(r for r in res if r["id"] == "hand")
    assert data["scenario"] == hand["scenario"]
    assert data["dorm"] == hand["dorm"]
    assert [[row["members"] for row in rows] for rows in data["shifts"]] == [
        [row["members"] for row in rows] for rows in hand["shifts"]
    ]
    # 部屋の種類が渡っている（ページは「製造所（純金）」のように出す）
    rows = data["shifts"][0]
    assert {row["type"] for row in rows} >= {"manufacture", "trading", "control"}, rows
    assert any(row.get("product") == "gold" for row in rows), rows


def test_unpromoted_page_escapes_script_end():
    sys.path.insert(0, SCRIPTS)
    import unpromoted_page

    odd = "a</script><b>"
    result = {"scenario": "x", "value": 1.0, "dorm": [odd], "shifts": [[{"room": "r", "type": "power", "members": [odd]}]]}
    data = embedded_plan(unpromoted_page.render(result))
    assert data["dorm"] == [odd] and data["shifts"][0][0]["members"] == [odd], data
    best = unpromoted_page.pick([{"id": "a", "scenario": "A", "value": 1}, {"id": "b", "scenario": "B", "value": 2}])
    assert best["id"] == "b"
    assert unpromoted_page.pick([{"id": "a", "scenario": "A", "value": 1}, {"id": "b", "scenario": "B", "value": 2}], "A")["id"] == "a"


def test_storage_caps():
    sys.path.insert(0, SCRIPTS)
    import storage
    import trade

    # 中級作戦記録は容量54のうち1個5なので10個まで。効率2なら1.5時間に1個で15時間で満杯
    per_hour, active = storage.manufacture_output(2.0, "record", collect_hours=24)
    assert abs(per_hour - 10 / 24) < 1e-9 and abs(active - 15 / 24) < 1e-9, (per_hour, active)
    # 受け取りが満杯より早ければ頭打ちしない
    per_hour, active = storage.manufacture_output(2.0, "record", collect_hours=12)
    assert abs(per_hour - 2.0 / 3) < 1e-9 and active == 1.0, (per_hour, active)
    # 保管上限+10で12個（64 // 5）。間隔を決めなければ頭打ちなし
    per_hour, _ = storage.manufacture_output(2.0, "record", capacity_bonus=10, collect_hours=24)
    assert abs(per_hour - 12 / 24) < 1e-9, per_hour
    assert storage.manufacture_output(2.0, "gold")[0] == 2.0 / 1.2
    # 貿易所は注文10件まで。注文上限のスキルで増える
    rate = trade.order_rate(1.0)
    per_hour, active = storage.trade_output(rate, collect_hours=24)
    assert per_hour <= rate and abs(per_hour * 24 - min(10, rate * 24)) < 1e-9, (rate, per_hour)
    per_hour, _ = storage.trade_output(rate, limit_bonus=5, collect_hours=24)
    assert abs(per_hour * 24 - min(15, rate * 24)) < 1e-9, (rate, per_hour)


def test_trade_examples():
    sys.path.insert(0, SCRIPTS)
    import trade

    lmd, gold = trade.trade_rate(0.97, tailor="alpha", shift_hours=12, proviso="beta", tequila="beta")
    assert round(lmd) == 1248 and round(gold, 2) == 2.23, (lmd, gold)
    lmd, gold = trade.trade_rate(1.07)
    assert round(lmd) == 898 and round(gold, 2) == 1.80, (lmd, gold)
    lmd, gold = trade.trade_rate(0.0, pepe_share=1.0)
    assert round(lmd, 1) == 222.2 and gold == 0.0, (lmd, gold)


def main():
    sys.dont_write_bytecode = True  # trade を import してもスキルのフォルダに __pycache__ を作らない
    random.seed(0)
    tests = [(k, v) for k, v in globals().items() if k.startswith("test_")]
    failed = 0
    with tempfile.TemporaryDirectory() as tmp:
        for name, fn in tests:
            try:
                fn(tmp) if fn.__code__.co_argcount else fn()
                print(f"ok   {name}")
            except AssertionError as e:
                failed += 1
                print(f"FAIL {name}: {e}")
    if failed:
        sys.exit(f"{failed} 件失敗")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    main()
