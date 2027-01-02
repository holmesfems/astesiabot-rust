# api/fk_kill_calculator（星詠みの作戦室）

`/FrameKillCalculator`。日本語専用（/en 無し）。カタログを組み立てるデータ層は
`src/engine/fk_kill_calc/CLAUDE.md` を参照。

## どこから読むか

- 計算層は `static/engine.js`（入口。公開する名前と単位の約束を冒頭コメントに持つ）と `static/engine/`。
- 画面は `templates/fkc_index.html` と線画・天球儀の `templates/fkc_art.html`。
  `static/lab/full.js` が入口で、`static/ui.js` と `static/ui/` の共通フォームに星図のカードと設定を組み込む。
  状態・保存・共有 URL は `static/ui/store.js`。
- ルーターは `mod.rs`。計算層は `verify.mjs`、画面は `e2e.mjs` で確かめる（実行方法はルートの CLAUDE.md）。
  `e2e_workspace.mjs` は公開パスで初回操作、共有、旧FKの復元を確認する。
  共通フォーム単体の回帰テストでは `e2e_base.mjs` がブラウザー内で入口を `ui.js` に切り替える。

## 層の約束

- **計算層は `document` / `window` を参照しない**（verify.mjs が node で読み込むため）。
- **表現層は計算層を入口の `../engine.js` からだけ import する**。
- ダーク固定。共通のスタイルは `static/style.css`、公開画面の配色と幅は `static/lab/full.css` にある。
- `static/lz-string.min.js` は外から持ってきたもの（1.5.0, MIT）。手で直さない。

## static の版つき URL と先読み

テンプレートは `/FrameKillCalculator/static/v15/…`（`mod.rs` の `STATIC_VERSION`）を読み、版なしの `/static` も残す。
モジュールは相対 import なので入口（`lab/full.js`）の URL が変われば配下も全部新しい URL になる。
JS・CSSの更新時は `STATIC_VERSION` を上げる。カタログの互換性も変わる場合は
`fkc_index.html` の `catalog-preload` と `ui/store.js` の予備URLの版も上げる。
版付きは5分キャッシュし、試作など版なしの応答は `no-cache`（変更がなければ 304）。
カタログはHTMLから先読みし、`fetchCatalog` でも同じURLを使う。天球儀は300ms後から表示し、初回描画で取り除く。

## catalog.json だけ web_ui_router() に入れない

ページ本体と static は `web_ui_router()` に足すが、`catalog_router()` は別軸。
`run_api`（本番。ExternalSourceRegistry の現在値からリクエスト毎に `build_catalog`）と
`serve_web`（dev。起動時に `data/seed/*.json` から1回だけ組み立てたものを使い回す）で取得方法が
全く違い、状態を持たない `web_ui_router()` に AppState 依存を混ぜられないため。
`CatalogProvider` はカタログとスキルデータを取得する2つのクロージャを持つ。両者がそれぞれ組み立てて
`catalog_router(provider)` に渡し、個別に `merge` する。スキル説明の初期値は最高Lv。
他のLvで説明を開くと `/FrameKillCalculator/skills/{id}` から当該スキルの全Lvの説明を読み、
取得できない場合は最高Lvの説明と明記して表示する。説明の取得に計算処理は依存しない。

## ステージから敵を選ぶ（stages.rs / ui/stage_view.js / ui/stage_events.js）

- 補正の計算は `engine/enemy_search/stages.rs` だけがする（MCP の `enemy_stage` と同じ値）。JS は受け取った値を欄に入れるだけ。
- データは埋め込みの Seed だけなので、catalog.json と違って `web_ui_router()` に載る。一覧（stages.json）は欄を触ったときに
  1回だけ、敵の値（stage.json?id=）は選んだステージの分だけ読む（ページを開く速さを変えないため）。
- ステージからは補正後の HP・防御・術耐性・重量と飛行属性・凍結無効・浮遊無効を取得し、`state.enemy` に保存する。
  `state.enemySource` は名前と「変更あり」の表示に使い、旧データでは欠けた属性だけ補う。取得できない場合も保存済みの値で計算する。
  敵を選び直してもデバフや状態の指定は残す。無効な状態は計算に入れない。
- 敵名とステージ番号を見出しにする。ステージの選択中は `stagePicker.draft` に候補を持ち、
  敵の決定まで計算対象を維持する。再読み込みには `enemyBook.pendingStageId`、確定後は `state.enemySource` を使う。
  ステージを取得できなくても保存済みの名前・難度と値を表示し、手動の変更は「元の値に戻す」まで残す。
- `ui/enemy_book.js` は現在の敵を切り替えるとき、直前の数値・状態・デバフ・参照元を履歴に移す。
  履歴は12件まで。★ 保存した敵は上限の対象外で、編集中の変更は自動保存する。比較用の別設定は複製で作る。
  `enemyBook` は各ページの localStorage にだけ書き込み、共有URLには現在の敵だけを含める。
  `e2e_enemy_book.mjs` で復元、履歴上限、参照の取得失敗、共有範囲を確認する。
- `engine/enemy.js` の `resolveEnemy` が編成から攻撃時点の敵の状態を求める。素質の `target` はその結果を全員で共有する。
  重量未設定では「3以下」「3以上」をどちらも仮定しない。重量3は両方が成立。以前の行単位の重量スイッチは使用しない。
  `weightless` 未指定で離陸中の予願アンジェリーナ（第1素質解放・範囲内を仮定）またはアンジェリーナS3があれば反重力を1回適用。
  重量に下限はない。反重力で重量0は−1になる。保存・共有するのは元の重量で、未設定は反重力中も未設定のまま。
  通知の取り消しや手動切替は真偽値で保存し、「自動に戻す」で指定を解除する。
- 凍結による術耐性低下は固定値の段階で1回だけ引く。浮遊は飛行判定に含め、実効重量4以上なら時間半減を表示する。
  凍結・浮遊の有無は命中時点を手動で指定する。カッターS2・オーロラS2は敵の状態で倍率を選び、手入力の倍率を優先する。
  ノーシスS3は終了時の凍結した敵への1撃を扱う。ノーシス・カニパラートの脆弱は全体バフで選択し、敵の状態も確認する。
- 一覧は難度違いを1件にまとめ、番号・名前・中身が同じステージは1つにする。番号と名前が同じで中身が違うものは
  `ambiguous` で、画面に id も出す（`engine/enemy_search/stage_groups.rs`）。
- Wave の最後に出る敵（`last`）は一覧の先頭に金色で出す。どれが最後かは `engine/enemy_search/waves.rs` が決め、JS は並べるだけ。
  分かるのは「最後に出る敵」で、最後に倒す敵とは限らない（考えていないものは waves.rs の冒頭）。

## 計算（engine.js）

SEED更新時の判定とAIへの依頼例は [SEED_REVIEW.md](../../../data/fk_kill_calc/SEED_REVIEW.md)。
`e2e.mjs` から `e2e_buffs.mjs` の実データ検証も行う。

- `buff_rules.js` で発生元の状態と受け手の条件を区別する。`row.receiving` は該当バフIDごとの真偽値。
  離陸の初期値は職分と技で決まり、コントレイルの素質が解放済みなら離陸条件を共有する。
  全体バフと本人の素質は同じ `globalBuffIds` で操作する。手動でOFFにした状態を再描画で戻さない。
- `manual` の全体バフは編成時に自動選択しない。複数の脆弱は種類ごと、術増幅と勇猛も同種の最大値を使う。
  敵側の脆弱・物理被ダメージ補正は付与斬撃にも反映。別の味方の追加攻撃は本人の攻撃ごとに独立して計算する。
- 参照元が攻撃行にいれば `findLinkedRow`、鼓舞のみなら `findLinkedBard` を使う。
  選んだ技を外すと `autoSkillBuffIds` のうち発動元が残っていないものだけを解除する。
  全体バフ欄の検索は表示だけを絞り込み、選択内容・共有URLを変えない。

- 全員が使える通常攻撃・手入力は `entryIdx = -1`。非負の番号は `attackEntries(op)` の添字。
  従来の `fkEntries` に `skillEntries` を連結し、表示だけスキル番号で並べ替える。
  新しい共有URL・保存データは `entryKey`（スキルIDまたは素質名＋派生ラベル）で復元する。
  キーが無い旧データは通常攻撃か従来のFK番号のみ受け付ける。
  回復・非攻撃の職分は0Hitから始める。通常攻撃の行は素質の育成をリンクし、バフのスキルLvはバフ側で選ぶ。
- 素質・特性は `engine/passives.js` の `selectPassive` で育成状態に合う候補を各枠1つだけ選ぶ。
  `passiveGrowth` は説明・効果が変化する潜在とモジュール段階を候補から求める。素質側の潜在は1〜6を個別に指定できる。
  本人の値はその場で同じ行の `potential`、`moduleId`、`moduleLv` を更新する。敵や別の行の値は参照元の設定へ誘導する。
  `passiveGroups` の結果を計算と表示で共有する。条件付きは原則OFF、常時とスキル確定、カタログの `defaultOn` はON。
  OFFでも `base` があるときは通常値を使う。排他的な条件は一方を選ぶと他方を解除する。
  `row.passiveSettings` は「枠:効果」ごとの重複数。0はOFF、無指定なら既定値。
  一時OFFにした回数は `.count` に保存する。手動補正 `passiveCustom` は1枠1つ、%は入力単位で保存する。
  `dropStaleRows` が種別・数値・キーを検証する。連動する全体バフは従来の `globalBuffIds` に一本化する。
  既存の特殊強化や碁石盤の効果は従来の設定を使う。効果を追加したら `verify.mjs` と実カタログの
  `e2e.mjs` で、通常・ON/OFF・育成変更・共有復元・斬撃を確認する。
- 編成カード右の星環は攻撃方法の選択欄。下の攻撃方法カードと候補・変更処理を共用し、編集中の行やSoloを変えない。
- 編成カードの「＋ 追撃」で凛御S2を追加。本人と斬撃を別々に表示し、並べ替え・複製・Solo・削除は同じ行として扱う。
  本人と斬撃の採否はそれぞれのカードのON/OFFで決める。本人OFFで追加したときは斬撃だけを計算する。
  Solo中もこの2つのスイッチは独立。両方OFFの行は自動バフの対象からも外れる。斬撃を外しても本人のOFFは保つ。
- 凛御シルバーアッシュS2の共有形式は従来通り。未追加は `slashMode: "off"`（省略可）、追加後は
  本人ONで `"add"`、本人OFFで `"only"`。斬撃OFFは `slashDisabled: true` で回数・攻撃力を保持する。
  配置後33Fと48Fの各撃は本人のHit数・パーツ数から独立。各撃の攻撃力は手入力を優先し、空欄なら
  本人のバフ・鼓舞込み、攻撃倍率適用前の値。斬撃自体は物理で、本人の防御無視とダメージ倍率を継承しない。

```
attack = (atk + buffFlat + passive.atkFlat) × (1 + pct) + inspireFlat
final = attack × multiplier × specialMulFactor × passive.attackScale
```

- `pct` は素質・特性の割合加算を含む。軽減と最低保証は攻撃ごとに解決してから与ダメージ倍率を掛ける。
  追加攻撃は `damage.js` で混合攻撃の展開後に一度だけ加える。毒・反撃等は任意で1回分を扱い、
  任意時間の総ダメージや確率の期待値は求めない。付与斬撃には `attack` だけを引き渡す。
- **判定ロジックを Rust と JS に重複させない**: 条件付き/個別バフや乗算系特殊強化の値は、
  Rust が作った値テーブルを `resolveConditionalValue` / `resolveTalentTableValue` で引くだけ。
- **ATK**: `computeBaseAtk` が `phases[i]`（Lv1 / Lv最大の2点）を線形補間して **`Math.round`**
  （切り捨てだと実測と食い違う。実機確認済み: エーベンホルツ E2 Lv60=1310、シー E2 Lv71・信頼度100%・無凸で 1031）。
  信頼度は `atk_trust_max × trust/100` を別に四捨五入して足す。
- **潜在**: `row.potential`（0〜5。既定5＝潜在6）で `resolveAtkPotential` が
  `atkPotentialByRank[rank]` を引く。選択肢は `atkPotentialGroups(op, entry, row)` で、値が変わる
  境目だけにまとめる（境目が無ければセレクトを隠す）。乗算系特殊強化があると素質テーブルの境目も
  合成する（例: ファイヤーウォッチは「潜在1-3 / 4 / 5-6」）。鼓舞ソースは `inspirePotentialGroups`
  （ATK 加算の境目 ∪ 素質凸の解放境目）。全体バフで凛御シルバーアッシュXを有効にすると
  どちらの選択肢にも配置コストの変化点を含める。
- **モジュール**: `effectiveModuleId(op, rowOrCfg)` が「選択中のモジュールを今の elite / level で
  装備できるか（`moduleUsable`）」を1か所で判定する。ATK・特殊強化・鼓舞の自己%パーツのモジュール条件は
  全部これ経由。装備できない間は効果に含めず、UI は「昇進X Lv Y以上で装備可能」を出す。
- **スキルLv**は `row.skillLevel`（既定は該当スキルの最大Lv）。`resolveEntryValues` は
  スキル・派生・Lvを変えると攻撃倍率、セルフ、Hit数、固定防御無視、属性を初期値に戻す。
  付与斬撃側のLvと回数は独立して保持する。
- **警告は出すが計算は続ける**（オーナー方針）: `skillUnlockWarning`（スキル未解放）、
  `maxSkillLevelForElite` / `skillLevelWarning`（E0 は SLv4、E1 は SLv7 まで、特化は昇進2）。
  昇進を変えてもスキルLv は自動で変えない。
- **特殊強化**: 加算系は `resolveSpecialAddPct`、乗算系は `resolveSpecialMultiplierFactor`
  （値0＝素質未解放なら ×1）。条件を満たさない間はチェックボックスの代わりにヒントを出す
  （`specialUiState` / `specialMulCanApply`）。ⓘの「現在: +N% / ×N」は
  `resolveSpecialCurrentValue` が出す「今 ON にしたら」の値（乗算系の0は1として見せる）。
- **バフ**: `computeBuffBreakdown`。条件付きは `exclusive_group` 内で両方 ON（共有 URL 等）なら最大1件だけ。
  `findSingleTargetConflicts` は行と鼓舞ソースの選択を同じ名前空間で数える（OFF のソースは数えない）。
- **育成設定リンク**では同じオペレーターの昇進・潜在・モジュールを参照し、スキルLvは
  発動元と同じスキルの行がある場合だけ参照する。スキル由来の全体バフは該当の技を選ぶと
  `syncSkillBuffs` が自動で有効にし、最後の該当行がなくなったら自動選択分だけを解除する
  （`effectiveBuffLevels` / `findLinkedRow` / `computeEffectiveGlobalBuffLevels`。トグルはユーザー操作のまま）。
  状態には持たせず `state.rows` から都度計算するので、行を消せばリンクも外れる。
- **風雪の眼** は全体バフ `silverash_alter`。本人は常に対象、それ以外は初回配置コスト
  （`deploymentCost`）が `WIND_EYE_COST`（19）以下で受取ON、コスト不明ならOFF。
  配置時の並びが異なるときは攻撃行と鼓舞ソースで各自の `receiving.silverash_alter` を優先する。
  「自動に戻す」はこのキーだけを外す。S2斬撃の有無には連動させない。
- **鼓舞** は `inspireSourceId` がなければ攻撃力の上昇量が最大の1件だけを `inspireFlat` に足す。
  指定がある行にはその相手の鼓舞だけを適用する。相手がOFFなら0、カタログから消えたIDと
  自己指定は読み込み時に破棄する。
  ソース自身の行には乗らない。`鼓舞 = ソースATK × (1 + 自己%パーツ + 個別% + 条件付き% + 手入力%) × スキル比率`
  （`computeInspireSource`）。バフの判定は行と同じ `computeBuffBreakdown` をソースの `tags` 込みで使う。
- **`row.buffFlat`**（手入力の基礎攻撃力+）: 行自身の%バフ前に足す。鼓舞ソースの ATK には乗らない。
  式表示は `(691+150)` のように出す。式では、効いていない（0の）項を出さない（`pctFactor`）。
- **混合スキル**: 行のトップレベル（multiplier / dmgType / dmgMult）が常にパーツ0、2番目以降は
  `row.extraParts`（トップレベルへのミラーは作らない）。同時に出る混合攻撃のHit数は全パーツ共通。
  `expandRowParts(row)` が疑似行の配列を返し、`computeTotal` はパーツごとに `computeRowDamage` して
  合算する（バフ・鼓舞・特殊強化は行で1回だけ計算）。結果はパーツの無い行と同じフィールド＋`parts`。
  `suggest` の Hit 数提案は行単位で1件。
- **[段別命中](../../../data/fk_kill_calc/HIT_GROUPS.md)** は `entry.parts[].hitGroup` を使う。
  `engine/hit_groups.js` がLv別の上限・解放・排他を解決し、変更した段を `row.hitGroups` に保存する。
  `ui/hit_group_view.js` は共通Hit数の代わりに段ごとのカードと小計を描く。撃破案はONの段の上限内で探す。
  `attackOptions` が新規選択の段別を先頭にし、既存の編成や共有URLの派生は保持する。
  `/FrameKillCalculator?example=orchid` ではオーキッドの段別命中を通常の編成と別に試せる。

- **碁石盤（ウァン S3）**: `entry.stoneBoard` があるエントリは Hit 数欄の代わりに5x5の盤面を出す
  （`row.stones` はマス番号の配列、中央12は赤マスで置けない）。ルールは `engine/stone_board.js` の冒頭コメント
  （スタックは縦横の線のうち多い方の個数で、自分も数える。オーナーの実測で確認済み）。`computeTotal` は同じスタック数の碁石を
  1パーツにまとめ、倍率に `1 + n×増加率`、敵の `resFlat` に `n×貫通` を足した疑似行で計算する（`parts` に
  `stacks` / `count`）。全碁石が同時に1回ずつ発動する扱い（実機ではスタックが下がらないので、命中タイミングの
  ずれはダメージに影響しない）。実機のスタックは石ごとの履歴（入った一番長い線）だが、盤面は履歴を持たず今の線を数える。
  5x5 の外に伸びる線も数えない。`verify.mjs` にオーナーの実測値（ATK 729 / 669）を入れてある。

## 本人と召喚物・罠の親子カード

- `static/lab/unified.js` で本人・召喚物または罠・追撃を1枚にまとめる。下段の一括OFF（`groupMuted`）で各行の選択は保持する。
  下段のSoloはONの行をまとめて試し、各行の照準はその攻撃だけを試す。単体カードのSoloではOFFでも一時的に計算できる。
- `static/lab/atlas.js` で職業ごとの星座を描き、単体カードには攻撃情報を添える。8職の表示例は `?example=atlas`。

- `summons` はスキルに応じて選べる召喚物。検索候補・編成人数に含めない。
  カタログ側の対応表は `src/engine/fk_kill_calc/summons.rs`、攻撃方法の割り当ては `engine/summon_catalog.js`。
  `ownerCommands` は既存FK・スキルの後ろに本人用の攻撃方法を追加し、`entryKey` の「本人」で識別する。
  旧URLの単独計算に子を自動追加しない。ケルシーの旧素質単独行だけ、下記の移行がある。
- `?example=ling` と `?example=magallan` は本人の星環でスキルを変更すると同じ札の召喚物も替わる。
  リィンS3は通常形態・上位形態・周囲術の1回を切り替える。マゼランS1のドローンは攻撃しない。
  `?example=radian` ではレイディアンの素質2をほかの鼓舞と同じく最大1件だけ使う。
- 召喚物への個別バフは `engine/buff_rules.js` の `buffEligible` で表示・計算・共有URLの復元を統一する。
  候補を追加するときは [個別バフの対象表](../../../data/fk_kill_calc/SHARED_BUFFS.md) と `e2e_companions.mjs` も更新する。
- 罠の星環と攻撃方法、スキルLv、個別バフ（鼓舞の受取・手入力を含む）は `skillAndBuffIndex` で直前の設置者の行を編集する。
  罠側の選択・ON/OFF、Hit数・倍率・碁石盤はそのまま。罠への個別バフの直接付与は不可。
- `referenceOwner` のある攻撃は直前の本人の強化後攻撃力を使う。罠、リィンS3の周囲術、メイヤーS2の起爆が対象。
  本人OFF・子Soloでも参照するため、バフ試算の `computeTotal` には編成の全行を渡す。
  全体バフの対象欄と単体バフの競合判定には `buffRecipients` を使う。発生元が攻撃するかと受け取り判定を分ける。
  ウァンS1・S2は子の素質2の連結数で与ダメージと術耐性無視を計算し、S3の盤面とは重ねない。
  `?example=wang`、`?example=dorothy`、`?example=mayer` は本人の通常攻撃を初期OFFにする。
  `?example=frost` ではS2の追加射撃と罠が両方ON。Elaは本人の攻撃だけを扱う。回帰テストは `e2e_companions.mjs`。

### ケルシーと召喚版 Mon3tr

- `?example=kaltsit` は HP5,000・防御500の敵で、S3発動直後と素質2を試せる独立した保存先。
- `engine/summon_catalog.js` は本人の `summons` から召喚用の攻撃候補を作る。名前でオペレーター版と結び付けない。
  攻撃力は召喚物の成長曲線、S2・S3の加算値はスキルの `attack@atk`。S3の減衰は現在の上昇率を手動指定する。
  Xの素質2・HP低下時は同じ固定確定値を別々に計算する。Aの統合戦略は条件を選んだ時だけ適用する。
- `engine/summons.js` は同一オペレーターを複数置けるよう、行を本人→召喚物の順で隣接させる。
  複製と並べ替えはペア単位。召喚物だけ外すと再追加するまで外れたまま。親を外すと子も外す。
  ON/OFF・Soloで絞る前に親の育成とスキルを同期し、個別バフ・攻撃回数は各行で持つ。
  凛御S2の付与斬撃はオペレーターのみ対象。召喚物には追撃を表示せず、復元時にも斬撃設定を取り除く。
- 旧FKの添字は保持し、復元時に素質2とモジュールXの攻撃を子に移す。本人の付与斬撃は旧来の参照値を保つ。
  旧Soloで両方を含む場合だけ `soloWithOwner` を使い、解除後は独立。回帰テストは `e2e_summons.mjs`。

## 状態と互換（ui.js / dropStaleRows）

- 公開パスの編成は `fkc-state-v1`、各オペレーターの育成履歴は `fkc-growth-v1-<ID>` に保存する。
  `?example=clockwork` などの編成例は `fkc-state-v1-sample-<保存名>` と保存名ごとの育成履歴を使う。
  編成例の顔ぶれや初期HPを替えるときは `full.js` の `exampleKey` も替え、前の例を開いた端末にも新しい例を出す。
  `/FrameKillCalculator/static/lab/full.html` も同じテンプレートから配る。試作専用の保存先を維持し、
  初回だけ本番の編成を参照する。試作では版なしのモジュールを使う。
- `buffRevision` のない保存データを1回だけ移行する。本人の素質から全体バフに移した選択と
  スワイヤー旧個別バフの対象を復元する。`compactBuffSettings` は未使用の既定値だけを省く。
- 状態は localStorage に自動保存し、**アドレスバーの URL は書き換えない**（ページ自体を共有しやすく
  するため）。`#state=` 付き URL は「共有URLをコピー」時だけ作り、開いたら読み込んで消す。
  共有URLは手元の編成を上書きするので、通知の「自分の編成に戻す」で直前の保存内容へ戻せる。
- state の `v` は 1 のまま。後から足したフィールドは省略可能で、`dropStaleRows` が欠損補完・
  未知のバフ id / 鼓舞ソース id / パーツ id の除去を兼ねる。
- 合わない値は既定値に戻す
  （例: `potential` が数値でなければ5、`extraParts` の形が合わなければ作り直す）。
  旧形式の移行対象には 前衛アーミヤ旧2エントリ → `amiya_guard`＋toggle、
  ステインレス旧 `stainless_1` / `stainless_2` → `stainless_s1`＋toggle がある。

## 再描画

- 画面の状態は `ui/store.js` の `export let`（`state`・`catalog`・`expandedIdx` など）。読むのは import した名前の
  ままでよい（値の変化は見える）が、import した名前には代入できないので、書き換えは `setState` などの setter を通す。
- 構造が変わる操作は `render`（`#app` 丸ごと。フォーカスは `withPreservedFocus` で戻す）。
- 数値欄の打鍵中は `renderLive`（入力欄を作り直さず導出表示だけ差し替え。type=number は
  カーソル位置を戻せないため）。チップ・チェックボックス・select は常に `render`。
- `ROW_PERCENT_FIELDS` は%換算する欄（`selfPct` / `buffPct` / `dmgMult` / `multiplier`）。`buffFlat` は入れない。
  `multiplier` は状態が小数（0.5）のまま、入力欄の表示・読み取りだけ % （50）。倍率候補セレクトの value も小数で、
  ラベルだけ %。バッジ判定（`fieldBadges`）に渡す現在値は小数。
- 混合スキルの入力要素は `data-part="<n>"`（0は省略）を持ち、`onRowFieldChange` / `renderLive` /
  reset-field は `partTarget` で row 自身か `row.extraParts[n-1]` かを決める。
  `renderDamagePartsSection` が「スキルの値」の中身（パーツごとのブロック。パーツ有りでは倍率候補セレクトを出さない）を描く。
  式表示（`renderFormulaLine`）はパーツごとに1行＋合計行。
- 行のオペレーターが確定した瞬間（`onOperatorNameChange`）だけ、そのオペレーター由来の条件付きバフを
  `autoEnableSourcedBuffs` で ON にする。ユーザーが OFF にしたら他の操作で再 ON しない。
- 個別バフの育成カード（`renderIndividualBuffLevels`）は、選んだチップのすぐ下（行・鼓舞ソースのそれぞれ）に出す。
  設定はバフごとに1つなので、同じバフを選んだ他の行にも効く。軸の選択 UI は条件付きと共通の `renderBuffAxisControls`
  （リンク中は「FK行（<name>）の設定を使用」）。

## レイアウト

- 上部（`#hud`）の敵と合計は共通ナビの直下に固定する。高さは `ui.js` が測って `--toolnav-h` に入れる。
  高さ520px以下では結果の固定を解除する。敵の設定はカードに紐づくポップオーバーで開く。
- 幅595px以下では共通ナビと `#hud` を本文と一緒に流し、合計が画面の外へ出たら `static/lab/summary_bar.js` の帯だけを上端に重ねる。
  帯に残すのは合計と撃破の可否、次に編集中の対象。敵の情報は出さず、帯を押すか敵の設定を開いたときだけ `#hud` を固定する。
  帯の出し入れでページの高さを変えない（境目で表示が往復し、スクロール位置が跳ねるため）。
- スマホのキーボードは、見える範囲だけを縮めるものとページごと縮めるものがある。`flyout.js` は入力中の設定をスクロールでは閉じず、
  縮んだ枠の中に欄を残す。どちらも `e2e_mobile.mjs` で検証する。
- 札の下には設定欄を1つだけ出す（選んだオペレーターか全体バフ。`expandedIdx` / `buffPanelOpen`）。
- 札の上端の色は棒グラフのセグメントと同じ（`rowColor`。札が凡例を兼ねる）。札に入らない昇進・Lv・スキルLv・バフ件数・
  パーツ内訳は `title`（`rowPlainSummary`）に出す。信頼度100%と特化3は省く。
- 札は作り直しても横スクロールの位置を保つ（`withDeckScroll`）。
- 敵の状態が他の行に影響するため、札・判定・素質・計算式は編成全体の同じ `computeTotal` の結果を使う。
  `/FrameKillCalculator?example=wang` と `/FrameKillCalculator?example=angelina` は通常の編成・育成履歴と別に保存する。
  `e2e_passive_growth.mjs` と `e2e_enemy_status.mjs` が実カタログと試作の操作を検証する。
- 編成例 `?example=roster` は初回にブレイズ・ウァン・碁石・焔狐竜オーキッドの3人3枚（計算は4行）を入れる。空にした場合も保存する。
  `static/lab/roster.js` が追加・複製・削除と復元を扱う。検索を確定するまで空行は作らない。
  `static/lab/roster_drag.js` は左右の並べ替えと、下のごみ箱だけへのドロップを扱う。
  タッチでは左のグリップだけでドラッグする。上の「外す」はクリック・タップ用で、ドラッグ中は配置を保持して隠す。
  `e2e_roster.mjs` で操作の中断、上下の判定、復元と自動バフ、マウス・キーボード・タッチを検証する。
- 各カードの ON/OFF は `row.enabled`、一人だけ試す Solo は `row.solo`。Solo を解除すると元の ON/OFF に戻る。
  `activeFormation` で有効な行と自動バフを決める。手動の全体バフ、鼓舞、各行の編集値は維持する。
  `computeTotal` には全行と有効な全体バフ・育成値を渡す。除外した行は `result.excluded` を付けて編集用に試算する。
  合計、反重力、全体バフの育成リンク、単体バフの競合には有効な行だけを使用する。
- 名前の横の「育成」に昇進・Lv・信頼・潜在・モジュール、攻撃方法の横の設定にスキルLv・Hit数・倍率をまとめる。
  `static/lab/editor.css` の青いカードは本人のIDに応じた星図、金のカードは目盛り内に S 番号を表示する。
  見出しは元の選択肢から作り、名前検索は input、番号・スキル名の選択は一つの select で行う。
  碁石と段別指定は対象スキルのそばに表示する。本人の値はその場で編集し、外部参照は参照元の設定に誘導する。
  `static/lab/flyout.js` の目盛りは開いている設定の特化・潜在・装置の選択位置に追従する。操作と値は元の select に保つ。
  編成カードの星図は職業ごとに選ぶ装飾、色は合計ゲージの編成順、上辺の金の印は編集対象を示す。
- 個別バフ、全体バフ、鼓舞はカード本体だけで選択・解除し、右端のボタンは設定専用にする。
  `static/lab/effects.css` は `aria-pressed` に合わせて背景・星・軌道・効果量横のチェックを切り替える。
  未選択でも星とチェックの幅を確保し、切り替えで本文を動かさない。受け取りや装置数のように独立した条件の入力は残す。
  編成内の発動元を参照する場合、素質は育成、スキル倍率はスキルLv、鼓舞は発動元の鼓舞設定を開く。
  効果がなくなった未選択のカードも編集中は残す。閉じて畳んだ場合のフォーカスを含め `e2e_preview.mjs` で確認する。
  バフ定義の `note` は画面表示・検索用。抽出キーと検証根拠は YAML のコメントに残す。
- 「個別バフ → 鼓舞を設定」は全体バフの鼓舞カードだけを開き、適用中の名前からはその人の設定に直接移る。
  付与元の設定は編成で共有し、受け取りのON/OFFは各行の `inspireOn`、受け取る相手は
  `inspireSourceId` に保持する。個別バフのカードと鼓舞一覧の両方で同じ選択を編集する。
  配置条件の指定と保存・共有の検証は `e2e_receiving.mjs` にある。
  `inspireOrigin` は戻る操作のための画面内の状態。保存や共有はしない。往復の検証は `e2e_preview.mjs` にある。
- `static/lab/personal.js` は鼓舞を先頭のカードに置き、個別バフの表示中だけ1件ずつ切り替えて実ダメージを比べる。
  付与斬撃や他の行の追撃にも影響がなく未選択なら「変化なし」に畳む。選択済みの解除は常に可能にする。
- 全体バフも `static/lab/impact.js` で「変化なし」を畳む。`engine/buff_changes.js` の
  `globalBuffImpact` は、全体バフと鼓舞を実際の選択と同じ手順で1件ずつ試算し、計算対象の各行の
  `rowDamage` を比較する。Solo 中はその1行のみ。排他関係、鼓舞の育成リンクと自動発動も含める。
  選択中・編集中のカードは残し、検索中は畳んだ候補も検索する。個別バフから直行した鼓舞の設定では全候補を表示する。
  開閉は保存・共有しない。`e2e_comparison.mjs` で編成・敵・斬撃・鼓舞の変更や検索、操作位置の維持を確認する。
- `?example=clockwork` は編成例を別に保存する。初期状態は HP 35,100、ブレイズの個別バフを開く。
  そのままではわずかに足りず、アS3 を足すと撃破できる HP にしている。
  アS3 のカードにマウスを合わせるか、Tab でフォーカスするか、タッチで長押しして撃破前後を試せる。
  `static/lab/preview.js` は「変化なし」の判定で計算した合計と行ごとの変化を描画中だけ再利用する。
  変化するメンバーの星図に試算後の値を重ねる。試算中は各バフカードの右上に適用・解除と差分（変化なしは ±0）を表示し、名前・対象・効果量と操作位置を保つ。
  鼓舞の設定内で付与元のバフを試算するときは、開いているパネルの見出しに差分を表示する。
  個別から開いた鼓舞などは `previewBuffChange` で試算する。試算は保存・共有・自動発動に影響させない。
- `static/lab/observatory.js` は HP の 125% をゲージ全幅とし、撃破位置を 80% に固定する。
  判定欄は全幅を使い、バフの内訳は各オペレーターの「計算式」を開いたときだけ表示する。
  結果カード全体で共有URLをコピーする。天球儀の再生・停止は独立させ、合計の横に共有の印を出す。
  コピー成功時はカード内に「✓ コピーしました」を1.6秒間表示する。自動コピーができない場合は URL を選択して表示する。
  下部はクレジットのみとし、他のツールへは上部の共通ナビから移動する。
  撃破案は休止中。`full.js` の `setPageEnhancer` に `suggestions: false` を渡し、候補を探索しない。
  上限を超えた場合も数値と判定には丸める前の合計を使う。HP 未入力では各人の寄与率を表示する。
  `clockwork.js` の天球儀は再描画時に同じ SVG を使い、撃破の確定で駆動する。端末の動きの軽減設定・
  一時停止・画面外・タブ非表示に対応する。`e2e_observatory.mjs` で試算、駆動、停止、入力方法を検証する。
- 判定は `#app` ごと差し替わって読み上げに載らないので、`renderVerdict` が作る平文を `#verdict-live`
  （`#app` の外・`visually-hidden`・`role=status`）へ 600ms デバウンスで反映する（前回と同文なら何もしない）。
- 共通フォームの `updateVerdictGlow` が付ける縁の光は `full.css` で非表示にし、撃破時は天球儀を動かす。
- 「スキルの値」（`details.auto`）は倍率・ダメージ種別・セルフ・防御無視など自動で埋まる欄。開閉は `store.js` の `autoOpenIdx`
  （`ui.js` の toggle リスナーが更新、描画時に `open`。`specialDescOpenIdx` と同じく行の削除・複製による idx のずれは追わない）。
  e2e で中の欄を触るときは先に開く（`openAuto`）。敵の欄・全体バフも同じ（`openEnemy` / `openBuffs`）。
- `renderLive` は敵の行・判定・札と、開いている行の式・バッジ・モジュールヒント・
  summary の「今の値」（`row-auto-now`）・「変更あり」（`renderAutoSummaryDynamic`）を差し替える。
