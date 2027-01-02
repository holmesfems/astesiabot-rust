# SEED更新時の星詠みの作戦室レビュー

新しいオペレーターが自動でカタログに載っても、固有の倍率や対象条件の追加が必要な場合があります。更新のたびに通常攻撃、スキル、素質・特性、[味方に渡せる効果と敵の状態](SHARED_BUFFS.md)を確認します。

## 1. 更新対象を特定する

既存の `regen-seeds.yml` がコミット前に作るPR本文とActionsの実行サマリーに「星詠みの作戦室」欄があります。新規・未確認・日本版実装を先に表示します。30件を超えた場合は次のコマンドで全件を取得できます。以下はリポジトリのルートで実行します。

| 状況 | 実行するコマンド |
|---|---|
| ローカルでSEEDを更新した直後 | `node .github/scripts/fkc_seed_review.mjs` |
| マージ後に未確認の新規IDを拾う | `node .github/scripts/fkc_seed_review.mjs --json` |
| PRや複数の更新をまとめて再確認 | `node .github/scripts/fkc_seed_review.mjs --base 更新直前のコミットSHA --json` |

比較先は現在の作業ツリーです。既定の比較元は `HEAD` です。過去の日本版実装・既存データ変更・削除も再現する場合は、対象更新の直前のコミットを指定します。作業ツリーが更新済みか確認してください。

- `operator_data.json` と `operator_combat.json` のIDの和集合を調べます。職分変更や異格は別IDとして扱い、名前だけの変更は新規実装に数えません。
- `skill_data.json` をスキルIDで突き合わせます。モジュール、素質、特性、攻撃力、職分、所属、スキルの変更と、欠落・不整合も表示します。`--json` にはスキルID、最終段階の数値キー（`skillKeys`）、モジュールID、召喚物ID（`tokenIds`）を含めます。本人に変更がなくても、召喚物やその固有スキルが変わると親の「召喚物・罠」に表示します。PR本文には比較元のSHAを埋めた実行コマンドが載ります。
- 説明文のキーワードは確認候補の目安です。新規IDはキーワードが無くても確認します。既存PRの自動マージ条件は維持します。確認結果の登録や計算機の自動修正は行いません。
- 「S1 段別命中」などの表示は、複数倍率、連撃・追撃、複数属性、条件付き追加があるスキルの候補です。「説明の倍率変更Lv」は説明に現れる倍率キーが変わる境目です。焔狐竜オーキッドS1のように解放前からキーが存在する場合があるため、境目の前後の説明と命中数を確認します。
- [reviewed_operators.txt](reviewed_operators.txt) は導入時点の443IDと、その後にレビューを終えたIDの一覧です。実機検証の認証リストではありません。掲載されていないIDは、SEEDがマージされても次回のレポートに残ります。既存IDの値変更は差分のある回に通知します。

## 2. 更新要否を判定する

まず `char_…` で3つのSEEDを照合し、日本語と中国語の説明、各レベルの `blackboard`、潜在・昇進・モジュールで差し替わる値を読みます。JP未実装なら中国語の原文を使い、仮訳と挙動を区別します。

| 確認箇所 | 判断すること | 主な修正先 |
|---|---|---|
| 通常攻撃と各スキル | 攻撃の有無、物理・術・確定・元素、セルフ加算、乗算、ヒット数、追加攻撃、初撃と継続1回、召喚物や防御力参照 | `skill_attack.rs`、`entry.rs`、[overrides.yaml](overrides.yaml) |
| [段別命中の判定](HIT_GROUPS.md) | 同じ敵への命中数や倍率・属性の違い、解放Lv、排他的な段、段限定の貫通、追加ダメージの重複 | [hit_groups.yaml](hit_groups.yaml)、`hit_groups.rs`、`static/engine/hit_groups.js`、`e2e_hit_groups.mjs` |
| 召喚物・罠 | 本人と子のどちらの攻撃力を使うか、スキルごとの召喚物IDと攻撃属性、専用モジュール補正、本人の通常攻撃を初期合計に含めるか。ダメージのない罠は対象外 | `summons.rs`、`static/engine/summon_catalog.js`、`static/engine/summons.js`、`e2e_companions.mjs` |
| 素質と特性 | 解放条件、潜在やモジュール、常時・条件付き、回数・上限、排他、スキル確定、手動補正との重複 | `passives/`、`static/engine/passives.js` |
| 複数の味方に及ぶ効果 | 全員、職業、★、国・組織・小隊、範囲、離陸、装着スキル、本人を含むか。本人と味方で数値が違う場合は差分だけを個別に残す | [buffers.yaml](buffers.yaml) の `conditional`、`tags.rs`、`conditional_source.rs`、`static/engine/buff_rules.js` |
| 単体・鼓舞・敵の状態 | 抽選の1名は `individual`、参照元の攻撃力から付与する鼓舞は `inspire`、脆弱など同じ敵にかかる状態は共有して同種の最大値を確認 | `buffers.yaml`、`inspire.rs`、`static/engine/buffs.js`、`damage.js` |
| 凛御シルバーアッシュS2 | バフと鼓舞を含む攻撃力を参照。本人の攻撃倍率、連撃、貫通や追加ダメージは継承しない。敵側の状態は共通 | `static/engine/damage.js`、`static/ui/formula_view.js` |

Rustの起点は [src/engine/fk_kill_calc](../../src/engine/fk_kill_calc/CLAUDE.md)、画面・計算は [src/api/fk_kill_calculator](../../src/api/fk_kill_calculator/CLAUDE.md) です。個人の効果を共有へ移すときは旧URL・保存設定の移行も確認します。

**対応不要** と記録できるのは、実カタログ上で通常攻撃と全スキルの値が説明と一致し、単発ダメージに関係する新しい条件・対象が残っていない場合です。コスト、攻撃速度、回復量の変化だけならその理由を記録します。解釈が分かれたり数値が欠けたりした場合は、未確認のまま根拠と調査項目を残します。

## 3. 検証し、確認したIDだけを記録する

```sh
cargo test --locked fk_kill_calc
node --test .github/scripts/fkc_seed_review.test.mjs
node src/api/fk_kill_calculator/verify.mjs
node src/api/fk_kill_calculator/e2e.mjs
```

最後のコマンドはChromiumとPlaywrightを使い、ローカルの専用ポートで `serve_web` を起動・終了します。[e2e_buffs.mjs](../../src/api/fk_kill_calculator/e2e_buffs.mjs) で実データの代表値も確認します。

1. 新規IDが `/FrameKillCalculator/catalog.json` にあり、通常攻撃と全スキルが選べるか確認します。SLv1・7・特化3、素質解放前後、潜在の境界、モジュールなし・Lv1〜3を比較します。
2. 条件ON/OFF、上限、対象・非対象、発生元本人、バフを外した状態を比較します。全体バフなら編成に発生元を置く場合と外部から選ぶ場合の両方を試します。例として、クロージャはロドスと所属外、予願アンジェリーナは離陸中と地上の味方を並べます。
3. 共有URL・再読み込み・斬撃のみ・本人＋斬撃を確認します。必要なら独立した期待値の回帰テストを加えます。
4. 既存のSEED更新とは別に、結果と根拠、未解決点を記録します。新規IDは対応済みまたは対応不要を確認したものだけ `reviewed_operators.txt` に1行ずつ昇順・重複なしで追加します。リスト全体をSEEDで上書きすると未確認者を見落とします。最後に検出テストと `--json` を再実行します。比較元にも差分がある間は「新規」が表示されます。

## AIへの依頼例

> astesiabotの星詠みの作戦室を確認してください。更新直前のSHAは〈SHA〉、対象は〈char_ID一覧〉です。`node .github/scripts/fkc_seed_review.mjs --base 〈SHA〉 --json` を実行し、この手順で各IDの通常攻撃、全スキルの段別命中と解放Lv、素質・特性、全体・個別バフ、鼓舞、敵の状態と付与斬撃を照合してください。自動収録で十分な項目は根拠を示し、足りない分を実装して対象・非対象の回帰テストを追加してください。確認済みの新規IDだけを一覧に追加し、未解決点と実行したテストを報告してください。
