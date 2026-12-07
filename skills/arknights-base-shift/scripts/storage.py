"""受け取りの間隔で頭打ちになる産出（製造所の保管上限・貿易所の注文上限）。

製造所は保管上限まで、貿易所は注文上限まで溜まると止まり、止まっている間は体力も減らない。
受け取りの間隔（collect_hours）が満杯になるまでの時間より長いと、そのぶん産出が減る。
数字の出典は references/base-rules.md の「受け取りと上限」。

search.py のモデルから:
  per_hour, active = manufacture_output(eff, "record", capacity_bonus=10, collect_hours=24)
  room_value は per_hour（個/時）から、active_hours は shift_hours * active で返す。
"""

# building_data の manufactData（Lv1〜3）と manufactFormulas（1個が保管上限をいくつ使うか・基本の時間）
MANUFACTURE_CAPACITY = {1: 24, 2: 36, 3: 54}
ITEMS = {
    "record": {"weight": 5, "hours": 10800 / 3600},  # 中級作戦記録
    "record_basic": {"weight": 2, "hours": 2700 / 3600},  # 入門作戦記録
    "record_initial": {"weight": 3, "hours": 4800 / 3600},  # 初級作戦記録
    "gold": {"weight": 2, "hours": 4320 / 3600},  # 純金
}
# building_data の tradingData（Lv1〜3）
ORDER_LIMIT = {1: 6, 2: 8, 3: 10}


def capped(rate_per_hour, limit, collect_hours):
    """1時間あたり rate_per_hour で溜まり、limit で止まるものを collect_hours ごとに受け取るときの
    (1時間あたりの受け取り量, 動いている時間の割合)。collect_hours が None なら頭打ちなし。"""
    if rate_per_hour <= 0:
        return 0.0, 0.0
    if collect_hours is None:
        return rate_per_hour, 1.0
    fill_hours = limit / rate_per_hour
    if fill_hours >= collect_hours:
        return rate_per_hour, 1.0
    return limit / collect_hours, fill_hours / collect_hours


def manufacture_output(eff, product, capacity_bonus=0, collect_hours=None, level=3):
    """製造所の (1時間あたりの個数, 動いている時間の割合)。

    eff は施設の基本を含めた製造効率（1 + 人数×1% + スキル）。capacity_bonus は保管上限のスキルの合計。
    保管上限に入りきらない端数の個は数えない（1個ぶんの容量が空かないと次が作れない）。
    """
    item = ITEMS[product]
    limit_items = max(0, (MANUFACTURE_CAPACITY[level] + capacity_bonus) // item["weight"])
    return capped(eff / item["hours"], limit_items, collect_hours)


def trade_output(orders_per_hour, limit_bonus=0, collect_hours=None, level=3):
    """貿易所の (1時間あたりの注文数, 動いている時間の割合)。orders_per_hour は trade.order_rate の値。"""
    return capped(orders_per_hour, max(1, ORDER_LIMIT[level] + limit_bonus), collect_hours)
