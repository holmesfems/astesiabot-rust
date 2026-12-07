"""search.py に渡すモデルの見本（オペレーターは架空、数字は説明用）。

本物を作るときは、このファイルを写して ROOMS・OPS・scenarios を書き換える。スキルの値は必ず base_skills の
説明文と references/ の「実機で確かめたこと」から入れる。ここの数字を使わない。

  python search.py example_model.py --seconds 20

単位は 理性/時（astesiabot の理性価値表 = risei_lists の values）。産出が違う部屋を1つの数で比べるため。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from trade import trade_rate  # noqa: E402

SHIFTS = 2
SHIFT_HOURS = 12
DORM_SLOTS = 20  # 宿舎4つ×5人。dorm に書ける人数の上限

# 理性価値（risei_lists values で取り直す）
SANITY_PER_LMD = 3.6 / 1000  # 龍門幣1000
SANITY_PER_GOLD = 1.8  # 純金
# 製造所で作れるいちばん上の記録は中級作戦記録（1000EXP。基本10800秒）。上級作戦記録は作れない。
# 時間は building_data の manufactFormulas（中級作戦記録 10800秒、純金 4320秒）。
RECORD_SANITY_PER_HOUR = 3.444 / 3  # 中級作戦記録を効率1で作り続けたとき
GOLD_ITEM_HOURS = 4320 / 3600
# 発電所・応接室・事務室は産出に換算しない。同じ点なら%の高い方を選ぶためだけの小さい重み。
# こうすると製造所・貿易所を削ってまでここを上げることはない（SKILL.md の「産出を優先」）。
# 制御中枢も、バフの無い人に1人あたり TIE を付けておく（0だと枠が空いたまま残る。中枢の人数は体力に効く）。
TIE = 0.001

ROOMS = (
    [{"id": "trade", "type": "trading", "slots": 3, "depends": ["ctrl"]}]
    + [{"id": "gold", "type": "manufacture", "product": "gold", "slots": 3, "depends": ["ctrl"]}]
    + [{"id": f"rec{i}", "type": "manufacture", "product": "record", "slots": 3, "depends": ["ctrl"]} for i in (1, 2, 3, 4)]
    + [{"id": f"pow{i}", "type": "power", "slots": 1} for i in (1, 2, 3)]
    + [
        {"id": "ctrl", "type": "control", "slots": 5},
        {"id": "meet", "type": "meeting", "slots": 2},
        {"id": "office", "type": "hire", "slots": 1},
    ]
)

# 1人ずつ「どの部屋で何をするか」。値は 1.0 = +100%。
OPS = {
    "記録A": {"record": 0.30},
    "記録B": {"record": 0.25},
    "記録C": {"record": 0.25},
    "騎士X": {"record": 0.10, "knight": True},
    "騎士Y": {"record": 0.10, "knight": True},
    "騎士Z": {"record": 0.15, "knight": True},
    "金A": {"gold": 0.35},
    "金B": {"gold": 0.30},
    "汎用1": {"record": 0.15, "gold": 0.15},
    "汎用2": {"record": 0.15, "gold": 0.15},
    "汎用3": {"record": 0.15, "gold": 0.15},
    "汎用4": {"record": 0.15, "gold": 0.15},
    "汎用5": {"record": 0.15, "gold": 0.15},
    "汎用6": {"record": 0.15, "gold": 0.15},
    "汎用7": {"record": 0.10, "gold": 0.10},
    "汎用8": {"record": 0.10, "gold": 0.10},
    **{f"汎用{i}": {"record": 0.05, "gold": 0.05} for i in range(9, 21)},
    "交易A": {"trade": 0.35},
    "交易B": {"trade": 0.30},
    "交易C": {"trade": 0.30},
    "交易D": {"trade": 0.25},
    "ひそひそ": {"trade_zero_others": 0.45, "tailor": "alpha"},  # 自分以外の受注効率を0、1人につき+45%
    "違約": {"trade": 0.0, "proviso": "beta"},
    "資金": {"trade": 0.0, "tequila": "beta"},
    "中枢A": {"ctrl_trade": 0.07},  # 全貿易所 +7%
    "騎士長": {"ctrl_knight": 0.07},  # 騎士のいる製造所に、その部屋の騎士1人につき +7%（実機で確かめた形）
    "中枢B": {},
    "中枢C": {},
    "中枢D": {},
    "中枢E": {},
    "中枢F": {},
    "中枢G": {},
    "発電A": {"power": 0.20},
    "発電B": {"power": 0.15},
    "発電C": {"power": 0.15},
    "発電D": {"power": 0.10},
    "発電E": {"power": 0.10},
    "発電F": {"power": 0.10},
    "応接A": {"meeting": 0.30},
    "応接B": {"meeting": 0.25},
    "応接C": {"meeting": 0.20},
    "応接D": {"meeting": 0.20},
    "事務A": {"hire": 0.45},
    "事務B": {"hire": 0.30},
}
OPERATORS = list(OPS)


def has(op, key):
    return key in OPS.get(op, {})


CANDIDATES = {
    "trading": [o for o in OPS if any(has(o, k) for k in ("trade", "trade_zero_others", "proviso", "tequila"))],
    "manufacture": [o for o in OPS if has(o, "record") or has(o, "gold")],
    "power": [o for o in OPS if has(o, "power")],
    "control": [o for o in OPS if o.startswith("中枢") or o == "騎士長"],
    "meeting": [o for o in OPS if has(o, "meeting")],
    "hire": [o for o in OPS if has(o, "hire")],
}


def scenarios():
    """施設をまたぐ前提の案。ここでは制御中枢を案ごとに固定する（中枢を探索に任せることもできる）。

    "all" は全シフトで働き続ける人、"0"・"1" はそのシフトだけの人。同じ部屋に足し合わされる。
    """
    return [
        {
            "name": "中枢に騎士長",
            "fixed": {
                "all": {"ctrl": ["中枢B", "中枢C", "中枢D"]},
                "0": {"ctrl": ["騎士長", "中枢A"]},
                "1": {"ctrl": ["中枢E", "中枢F"]},
            },
        },
        {
            # 手で組んだ案から詰め始める（start は固定ではないので入れ替わる）。
            # 手の案の値そのものを見たいときは、同じ配置を fixed にした案を別に足す。
            "id": "hand",  # --compare hand のように短く呼べる（無ければ name）
            "name": "手の案から",
            "fixed": {"all": {"ctrl": ["中枢B", "中枢C", "中枢D"]}, "0": {"ctrl": ["騎士長", "中枢A"]}, "1": {"ctrl": ["中枢E", "中枢F"]}},
            "start": {
                "0": {"trade": ["ひそひそ", "違約", "資金"], "rec1": ["騎士X", "騎士Y", "騎士Z"], "gold": ["金A", "金B", "汎用1"]},
                "1": {"trade": ["交易A", "交易B", "交易C"], "rec1": ["記録A", "記録B", "記録C"]},
            },
            # 宿舎に置きっぱなしの人（どのシフトにも出ない）。room_value からは ctx.dorm() で読める
            "dorm": ["汎用20"],
        },
        {
            "name": "騎士長なし",
            "fixed": {
                "all": {"ctrl": ["中枢B", "中枢C", "中枢D"]},
                "0": {"ctrl": ["中枢A", "中枢E"]},
                "1": {"ctrl": ["中枢F", "中枢G"]},
            },
        },
    ]


def manufacture_eff(room, ms, ctx):
    """1 + 人数×1% + スキルの合計（実機で確かめた形）。誰もいない部屋は作らない。"""
    if not ms:
        return 0.0
    product = room["product"]
    skill = sum(OPS[o].get(product, 0.0) for o in ms)
    ctrl = ctx.members("ctrl")
    if any(has(c, "ctrl_knight") for c in ctrl):
        skill += 0.07 * sum(1 for o in ms if has(o, "knight"))
    return 1 + 0.01 * len(ms) + skill


def trade_numbers(ms, ctx):
    """(龍門幣/時, 純金/時)。注文の中身を変えるスキルは trade.py に渡す。"""
    if not ms:
        return 0.0, 0.0
    if any(has(o, "trade_zero_others") for o in ms):
        eff = 0.45 * (len(ms) - 1)
    else:
        eff = sum(OPS[o].get("trade", 0.0) for o in ms)
    if any(has(c, "ctrl_trade") for c in ctx.members("ctrl")):
        eff += 0.07
    # members の並び順で結果が変わらないようにする（search.py は並び順を区別せずに値を覚える）
    tailors = sorted(OPS[o]["tailor"] for o in ms if has(o, "tailor"))
    tailor = "+".join(tailors[:2]) if tailors else "normal"  # alpha / beta / alpha+alpha / alpha+beta
    if tailor == "beta+beta":
        tailor = "beta"  # β 2人の観測値は無いので β 1人として扱う（前提として書き添える）
    proviso = max((OPS[o]["proviso"] for o in ms if has(o, "proviso")), default=None)  # "beta" > "alpha"
    tequila = max((OPS[o]["tequila"] for o in ms if has(o, "tequila")), default=None)
    return trade_rate(eff, ops=len(ms), tailor=tailor, shift_hours=SHIFT_HOURS, proviso=proviso, tequila=tequila)


def room_value(room, ms, ctx):
    """1つの部屋の値（理性/時）。ここは部屋の候補を絞るのにも使う。"""
    t = room["type"]
    if t == "manufacture":
        eff = manufacture_eff(room, ms, ctx)
        if room["product"] == "record":
            return RECORD_SANITY_PER_HOUR * eff
        return SANITY_PER_GOLD * eff / GOLD_ITEM_HOURS  # 純金は仮の値。本当の値は total_value で貿易所と合わせて出す
    if t == "trading":
        lmd, _ = trade_numbers(ms, ctx)
        return SANITY_PER_LMD * lmd
    if t in ("power", "meeting", "hire"):
        return TIE * sum(OPS[o].get(t, 0.0) for o in ms)
    if t == "control":
        return TIE * len(ms)  # 産出はしない（バフは他の部屋の値に入る）が、5人で埋めたい
    return 0.0


def total_value(plan, room_values):
    """基地全体の値（理性/時。1日の平均）。純金は貿易所が売れる分だけ価値になる。"""
    S = plan.shifts
    kind = {r["id"]: (r["type"], r.get("product")) for r in plan.rooms}
    records = sum(v for (s, rid), v in room_values.items() if kind[rid] == ("manufacture", "record")) / S
    misc = sum(v for (s, rid), v in room_values.items() if kind[rid][0] in ("power", "meeting", "hire")) / S
    supply = lmd = gold_use = 0.0
    for ctx in plan.ctxs:
        # 部屋は id を直書きせず種類で拾う（243・252 のように貿易所・純金の製造所が複数でも同じに書ける）
        for r in ctx.rooms("manufacture", "gold"):
            supply += manufacture_eff(r, ctx.members(r["id"]), ctx) / GOLD_ITEM_HOURS / S
        for r in ctx.rooms("trading"):
            l, g = trade_numbers(ctx.members(r["id"]), ctx)
            lmd += l / S
            gold_use += g / S
    raw = lmd
    if gold_use > supply:
        lmd *= supply / gold_use  # 純金が尽きると注文が止まる（trade.py と同じ扱い）
    # 純金で頭打ちのときは貿易所の人を増やしても龍門幣は増えないので、枠が空いたまま残りやすい。
    # 速さにも小さい重みを付けて、同じ点なら埋まった方を選ばせる。
    return records + SANITY_PER_LMD * lmd + misc + TIE * SANITY_PER_LMD * raw
