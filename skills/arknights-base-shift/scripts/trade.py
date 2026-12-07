"""貿易所（龍門商法）の龍門幣/時・純金/時の見積もり。

値の出典と、確かめられていない前提は references/trading-orders.md。
使い方の例:
  python trade.py --eff 1.07 --ops 3
  python trade.py --eff 0.97 --ops 3 --tailor alpha --shift-hours 12 --proviso beta --tequila beta
  python trade.py --eff 1.07 --ops 3 --closure-share 1.0 --gold-room-eff 1.13 --gold-room-ops 3
"""

import argparse
import json

# Lv3 の貿易所。純金の数 → (報酬, 基本の時間[時])
ORDERS = {2: (1000, 2.4), 3: (1500, 3.5), 4: (2000, 4.6)}
# 純金 2/3/4 の出やすさ
DIST = {
    "normal": (0.30, 0.50, 0.20),
    "alpha": (0.15, 0.30, 0.55),
    "beta": (0.05, 0.10, 0.85),
    "alpha+alpha": (0.13, 0.22, 0.65),
    "alpha+beta": (0.05, 0.10, 0.85),
}
# 裁縫系の上がった確率に届くまでの勤務時間[時]
TAILOR_RAMP = {"alpha": 3.0, "beta": 5.0, "alpha+alpha": 3.0, "alpha+beta": 5.0}
PROVISO = {"alpha": (1, 500), "beta": (2, 1000)}  # 純金2・3の注文に (純金+, 報酬+)
TEQUILA = {"alpha": 250, "beta": 500}  # 純金4の注文に報酬+
CLOSURE = (2, 1200, 2.4)  # (純金, 報酬, 基本の時間)
PEPE = (0, 1000, 4.5)  # 受注効率が効かない
GOLD_ITEM_HOURS = 4320 / 3600  # 純金1個の基本の製造時間（building_data の costPoint）


def mixed_dist(kind, shift_hours):
    """裁縫系の確率は勤務時間で上がる。届くまでは直線で上がると仮定して、シフトの平均を出す。"""
    base = DIST["normal"]
    if kind == "normal":
        return base, 1.0
    full = DIST[kind]
    ramp = TAILOR_RAMP[kind]
    if shift_hours is None:
        weight = 1.0
    elif shift_hours <= ramp:
        weight = shift_hours / ramp / 2
    else:
        weight = (shift_hours - ramp / 2) / shift_hours
    return tuple(b + (f - b) * weight for b, f in zip(base, full)), weight


def estimate(args):
    speed = 1 + args.eff + 0.01 * args.ops  # 時間 = 基本の時間 ÷ speed（前提）
    dist, tailor_weight = mixed_dist(args.tailor, args.shift_hours)

    def normal_order(gold, p):
        reward, hours = ORDERS[gold]
        add_gold, add_reward = 0, 0
        if args.proviso and gold in (2, 3):
            add_gold, add_reward = PROVISO[args.proviso]
        elif args.tequila and gold == 4:
            add_reward = TEQUILA[args.tequila]
        return p, gold + add_gold, reward + add_reward, hours / speed

    rows = [normal_order(g, p) for g, p in zip((2, 3, 4), dist)]
    special = []
    rest = 1.0
    if args.pepe_share:
        special.append((args.pepe_share, PEPE[0], PEPE[1], PEPE[2]))
        rest -= args.pepe_share
    if args.closure_share:
        share = min(args.closure_share, rest)
        special.append((share, CLOSURE[0], CLOSURE[1], CLOSURE[2] / speed))
        rest -= share
    rest = max(rest, 0.0)
    orders = special + [(p * rest, g, r, h) for p, g, r, h in rows]

    hours = sum(p * h for p, _, _, h in orders)
    lmd = sum(p * r for p, _, r, _ in orders)
    gold = sum(p * g for p, g, _, _ in orders)
    result = {
        "speed": round(speed, 4),
        "tailor_weight": round(tailor_weight, 3),
        "dist_2_3_4": [round(p, 3) for p in dist],
        "lmd_per_hour": round(lmd / hours, 1),
        "gold_per_hour": round(gold / hours, 3),
        "lmd_per_gold": round(lmd / gold, 1) if gold else None,
        "_lmd_per_hour": lmd / hours,
        "_gold_per_hour": gold / hours,
        "_orders_per_hour": 1.0 / hours,
    }
    if args.gold_room_eff is not None:
        supply = args.gold_rooms * (1 + args.gold_room_eff + 0.01 * args.gold_room_ops) / GOLD_ITEM_HOURS
        result["gold_supply_per_hour"] = round(supply, 3)
        if gold and supply < gold / hours:
            # 純金が足りないと注文が上限まで溜まって新しい注文が来なくなる（ペペの注文も止まる）。
            result["limited_by_gold"] = True
            result["lmd_per_hour_effective"] = round(lmd / hours * supply / (gold / hours), 1)
        else:
            result["limited_by_gold"] = False
            result["lmd_per_hour_effective"] = result["lmd_per_hour"]
    return result


def _estimate_for_model(eff, ops, tailor, shift_hours, proviso, tequila, closure_share, pepe_share):
    from types import SimpleNamespace

    return estimate(
        SimpleNamespace(
            eff=eff, ops=ops, tailor=tailor, shift_hours=shift_hours, proviso=proviso, tequila=tequila,
            closure_share=closure_share, pepe_share=pepe_share, gold_room_eff=None,
        )
    )


def trade_rate(eff, ops=3, tailor="normal", shift_hours=None, proviso=None, tequila=None, closure_share=0.0, pepe_share=0.0):
    """search.py のモデルから呼ぶ用。(龍門幣/時, 純金/時) を丸めずに返す（純金の頭打ちは掛けない）。"""
    r = _estimate_for_model(eff, ops, tailor, shift_hours, proviso, tequila, closure_share, pepe_share)
    return r["_lmd_per_hour"], r["_gold_per_hour"]


def order_rate(eff, ops=3, tailor="normal", shift_hours=None, proviso=None, tequila=None, closure_share=0.0, pepe_share=0.0):
    """1時間あたりに来る注文の数（平均）。注文上限で止まるまでの時間を出すのに使う。"""
    r = _estimate_for_model(eff, ops, tailor, shift_hours, proviso, tequila, closure_share, pepe_share)
    return r["_orders_per_hour"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--eff", type=float, required=True, help="スキルの受注効率の合計（1.0 = +100%%。制御中枢のバフも足す。シャマレは他の人を0にして 0.45×自分以外の人数（3人の部屋なら0.90））")
    ap.add_argument("--ops", type=int, default=3, help="働いている人数（1人につき+1%%）")
    ap.add_argument("--tailor", choices=list(DIST), default="normal", help="裁縫系（純金4が出やすくなる）")
    ap.add_argument("--shift-hours", type=float, help="シフトの長さ。裁縫系が上がりきるまでの時間を平均する")
    ap.add_argument("--proviso", choices=list(PROVISO), help="プロヴァイゾ（違約金請求）")
    ap.add_argument("--tequila", choices=list(TEQUILA), help="テキーラ（資金運用）")
    ap.add_argument("--closure-share", type=float, default=0.0, help="クロージャ特別オーダーになる注文の割合（0〜1）。クロージャがいれば全部の注文がなるので 1.0")
    ap.add_argument("--pepe-share", type=float, default=0.0, help="ペペ特別独占オーダーになる注文の割合（0〜1）。ペペがいれば全部の注文がなるので 1.0")
    ap.add_argument("--gold-room-eff", type=float, help="純金の製造所1部屋のスキルの製造効率の合計（1.0 = +100%%）")
    ap.add_argument("--gold-room-ops", type=int, default=3, help="純金の製造所の人数")
    ap.add_argument("--gold-rooms", type=int, default=1, help="純金の製造所の数")
    result = {k: v for k, v in estimate(ap.parse_args()).items() if not k.startswith("_")}
    print(json.dumps(result, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
