"""おすすめ案に入った人から「育成がまだの人」を選ぶページ（HTML 1枚）を作る。

  python unpromoted_page.py out.json [--id <案の id>] [-o unpromoted.html]

out.json は search.py の --json の出力。--id を省くといちばん値の高い案を使う。
ページで選んだ人は「育成がまだの人: A、B」の1行になり、ユーザーはそれをチャットに貼る。
"""

import argparse
import json
import os
import sys

TEMPLATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "unpromoted.html")
PLACEHOLDER = "__PLAN_JSON__"


def pick(results, plan_id=None):
    if not results:
        sys.exit("out.json に案がありません")
    if plan_id is None:
        return max(results, key=lambda r: r["value"])
    for r in results:
        if plan_id in (r.get("id"), r.get("scenario")):
            return r
    names = "、".join(str(r.get("id")) for r in results)
    sys.exit(f"案 {plan_id} が見つからない（{names}）")


def page_data(result):
    return {
        "scenario": result["scenario"],
        "value": result["value"],
        "dorm": list(result.get("dorm", [])),
        "shifts": [
            [
                {k: row[k] for k in ("room", "type", "product", "members") if k in row}
                for row in rows
            ]
            for rows in result["shifts"]
        ],
    }


def render(result):
    with open(TEMPLATE, encoding="utf-8") as f:
        html = f.read()
    # </script> で script の中身が切れないように、"</" を "<\/" にする（JSON としては同じ文字列）
    payload = json.dumps(page_data(result), ensure_ascii=False).replace("</", "<\\/")
    return html.replace(PLACEHOLDER, payload)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("json", help="search.py --json の出力")
    ap.add_argument("--id", help="ページにする案の id か名前（省くといちばん値の高い案）")
    ap.add_argument("-o", "--out", default="unpromoted.html", help="書き出す先")
    args = ap.parse_args()
    with open(args.json, encoding="utf-8") as f:
        results = json.load(f)
    result = pick(results, args.id)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(render(result))
    print(f"{args.out} に書き出した（案: {result['scenario']}）")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    main()
