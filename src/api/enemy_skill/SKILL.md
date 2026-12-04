---
name: arknights-enemy-api
description: アークナイツ（明日方舟 / Arknights）の敵のステータス（HP・攻撃力・防御力・術耐性・元素耐性・損傷耐性・重量・移動速度・攻撃間隔・状態異常の無効・図鑑の評価・能力）を astesiabot の REST API（https://astesiabot.com/api/enemies）から取得する。「◯◯（敵の名前）のステータス」「◯◯の防御いくつ」「◯◯は術耐性高い?」「スタン効く?」「重量いくつ」「図鑑の評価」のように敵の数値の話が出たとき、さらに「このスキルを見せるのにちょうど良い敵」「防御が高くて術耐性が低い敵」「HP◯万くらいの敵」「試し殴りの相手」「一撃で倒せる敵を探して」のように条件から敵を逆引きしたいときは、キャラ紹介動画の準備中やフレームキル計算の途中であっても必ずこのスキルを使うこと。記憶やWiki知識で敵の数値を答えず、必ずAPIを叩くこと。
---

# astesiabot 敵ステータス API

ベースURL: `https://astesiabot.com/api/enemies`（認証なし・全部 GET・応答は JSON）

元データはゲームデータの `enemy_database`（敵のレベルごとの数値）と敵の図鑑。日本版にいる敵は日本版のデータ、
日本版に未実装で大陸版にだけいる敵は大陸版のデータ（`server: "mainland"`。名前・説明は中国語）。
データは毎日更新される（ゲームデータに変化があった日だけ）。

**数値は敵の基本値。** ステージによって使うレベル・ステージ側の上書き・強襲や契約の倍率が違うので、
実際のステージでの値とは違うことがある。応答の `note` にも毎回書いてある。動画やフレームキルの計算で使うときは
「基本値である」ことを前提に扱い、ステージ固有の値が要るならユーザーに確かめる。

## まず使い方一覧を読む

```bash
curl -s https://astesiabot.com/api/enemies
```

エンドポイント・引数・数値の名前（`stats`）・状態異常の名前（`immunities`）・図鑑の評価の範囲（`grade_bands`）が返る。

## エンドポイント

| パス | 用途 | 必須引数 |
|---|---|---|
| `/api/enemies/find` | 名前・id・図鑑番号で敵を探し、全レベルの詳細を返す | `name`（例: `キッコウソウ`, `HS07`） |
| `/api/enemies/search` | 数値の範囲・タイプ・状態異常・語で敵を逆引き | なし（条件を1つ以上付ける） |
| `/api/enemies/{id}` | id（例: `enemy_1306_mhtrtl`）で1体の詳細 | なし |

`find` は完全一致があればそれだけ、無ければ部分一致を返す。ひらがな/カタカナ・全角/半角・空白の違いは無視する。

### search の引数

- 数値の範囲: `{名前}_min` / `{名前}_max`（両端を含む）。名前は
  `hp` / `atk` / `def` / `res`（術耐性）/ `ep_res`（元素耐性）/ `ep_damage_res`（損傷耐性）/ `move_speed` /
  `attack_interval`（攻撃間隔・秒）/ `weight`（重量）/ `range`（攻撃範囲の半径・マス）/ `life_point_reduce`（耐久値の減少量）
- `level_type`: `NORMAL` / `ELITE` / `BOSS`
- `apply_way`: `MELEE`（近接攻撃）/ `RANGED`（遠距離攻撃）/ `ALL` / `NONE`（攻撃しない）
- `motion`: `WALK`（地上）/ `FLY`（飛行）
- `affected_by=stun,sleep`: その状態異常がすべて効く敵だけ。`immune_to=…`: すべて効かない敵だけ
- `text=軽減`: 名前・図鑑の「ステータス」欄・説明のどれかに含む語
- `server=global` / `mainland`、`include_hidden=true`（図鑑に載らない召喚物・装置も含める）
- `sort=hp&order=desc`（並べ替え。省略時は id 順）、`limit`（既定50・最大500。`total` は切る前の件数）

判定は **敵×レベルの1組ずつ** で、当たったレベルを1件として返す（同じ敵のレベル0と1が両方当たることがある）。

日本語は URL エンコードする（`curl -G --data-urlencode` が楽）:

```bash
curl -sG https://astesiabot.com/api/enemies/find --data-urlencode "name=キッコウソウ"
curl -s  "https://astesiabot.com/api/enemies/search?def_min=1000&res_max=20&sort=hp&order=desc&limit=10"
curl -s  "https://astesiabot.com/api/enemies/search?motion=FLY&affected_by=stun&hp_min=10000"
curl -sG https://astesiabot.com/api/enemies/search --data-urlencode "text=分裂"
curl -s  https://astesiabot.com/api/enemies/enemy_1306_mhtrtl
```

**Windows（Git Bash / PowerShell）の curl は日本語の引数を UTF-8 で送らない**（化けて404になる）。
Windows では UTF-8 でパーセントエンコードしたものを URL に直接書くこと:

```bash
q=$(python -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))' キッコウソウ)
curl -s "https://astesiabot.com/api/enemies/find?name=$q"
```

## 値の読み方

- `levels`: レベルごとの数値。多くのステージはレベル0、上位のステージや強化版はレベル1以上を使う
- `stats.max_hp` / `atk` / `def`: HP・攻撃力・防御力
- `stats.magic_resistance`（術耐性）/ `ep_resistance`（元素耐性）/ `ep_damage_resistance`（損傷耐性）: 0〜100
- `stats.mass_level`: 重量。`move_speed`: 移動速度。`range_radius`: 攻撃範囲の半径（マス）
- `attack_interval`: 攻撃間隔（秒）= `base_attack_time × 100 ÷ attack_speed`
- `stats.life_point_reduce`: 防衛ラインに入られたときに減る耐久値
- `grades`: 図鑑の評価（SS〜E）。ゲーム内の図鑑に出る文字と同じ範囲で判定している
- `immunities`: 効かない状態異常（`stun` スタン / `silence` 沈黙 / `sleep` 睡眠 / `frozen` 凍結 /
  `levitate` 浮遊 / `disarmedCombat` / `feared` / `palsy` / `attract`。名前はゲームデータのキー）
- `talents`: 素質の生の値。図鑑の文の「大幅に」などの中身（例: `Weakness.damage_resistance: 0.8` は
  背面から受けるダメージを80%軽減）
- `abilities`: 図鑑の「ステータス」欄の箇条書き。`description`: ステージで見られる短い説明
- `level_type`: `NORMAL`（通常）/ `ELITE`（精鋭）/ `BOSS`（ボス）
- `link_enemies`: 一緒に出てくる・関係する敵（`{id, name}`）

## スキルを見せるのにちょうど良い敵を探すとき

1. スキルの性能（倍率・防御無視・術ダメージか・範囲か）は `arknights-operator-analysis` スキルで調べる
2. スキルの強みが出る条件を数値にする（例: 防御無視なら `def_min` を高く、術ダメージなら `def_min` を高く `res_max` を低く、
   一撃で倒すのを見せるなら総ダメージに合わせて `hp_max`、群れに強いスキルなら `text=分裂` や `level_type=NORMAL`）
3. `search` で候補を出し、`find` で詳細（素質・能力）を確かめて、見せ方の邪魔になる能力（ダメージ軽減・回避・無効）が無いか見る
4. どのステージで出るかはこのAPIでは分からない（今は敵の基本値まで）。ステージはユーザーに確かめる

## 間違えたとき

エラーは常に JSON で `{error, did_you_mean?, usage?, hint?}` を返す。読んで直して再試行すればよい。

- 名前が無い → 404 と `did_you_mean`（近い名前）
- `/api/enemies/{id}` に名前を渡した → 404 と、名前で引ける id の `did_you_mean` と `hint`
- 未知の引数・数値でない値・知らない状態異常・`min > max` → 400 と `usage`（`did_you_mean` が付くこともある）
- 存在しないパス → `did_you_mean` に近いエンドポイント

## 注意

- claude.ai から使う場合、コード実行のネットワーク許可に `astesiabot.com` を含める必要がある
  （許可されていないと接続できない。そのときはユーザーに設定を頼む）
