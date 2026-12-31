# engine/external_source（外部データのレジストリ）

外部データをメモリに持ち、機能側はそこから読む。ゲームデータは Seed を読むだけ（`Source::from_seed`）、
速く変わるもの（penguin-stats のステージ・ドロップ・区分名、FK のシート）だけ起動時と実行中に fetch する。
bot にも api にも依存しない。fetch 失敗の扱いと Seed の運用はルートの CLAUDE.md
（全体のルール）を参照。

## 仕組み

- `mod.rs`: `ExternalSourceRegistry`。`load` / `refresh_all`（日次の再 fetch）。`SEED_JOBS`（regen_seeds が回す一覧。
  `seed_only` が毎日作り直す情報源）もここ。
  **情報源を増やす手順はこのファイルのコメント**。
- `cache.rs`: `Source<T>`。`from_seed`（Seed だけ）と `load`（fetch、失敗したら Seed）。Seed は読むだけ。
  `write_seed_file` は regen_seeds 専用。
- `http.rs`: 全情報源共通の fetch（7s タイムアウト・最大3回リトライ）。巨大 JSON の一部だけ
  使うなら、`Value` を経由しない `fetch_typed_with_retry`。fetch ごとに独自のリトライを書かない。

## 情報源

一覧は `mod.rs` の `SEED_JOBS`。情報源ごとに1ファイル（または1フォルダ）で、Seed は `data/seed/` の同じ名前の `.json`。

- penguin-stats の matrix は CN 固定で取る。ステージごとの集計は risei_calculator_engine 側でする。
- `jp_first_seen`・`enemy_data`・`stage_enemies`・`mainland_only`・`glossary` は Source ではない（下記）。

`data/seed/operator_names.json` は統合前の古い Seed。regen_seeds では更新しないが、
名前解決が壊れていないかのゴールデン参照として意図的に残している。

## 守ること

- **operator_combat と operator_data は意図的に別ソース**（オーナー方針: 消費素材ドメインと
  戦闘ドメインを混ぜない）。CN/JP マージ・名前解決・昇格オペレーターの扱いは同じ方針を
  複製している（依存を作らないための意図的な重複）。
- **operator_combat の `detail`（`combat_detail.rs`）は性能まとめ（`engine/operator_profile`）専用**。
  フレームキル計算機は使わない。説明文は原文（プレースホルダ入り）のまま持ち、表示するときに
  `skill_data/description.rs` で blackboard を埋める（潜在・昇進・スキルのレベルで値が変わるため）。
- **モジュールの振り分けは `tmplId.unwrap_or(charId)`**（operator_data / operator_combat の両方）。
  uniequip_table のエントリは `charId` が基礎オペレーター（前衛アーミヤでも `char_002_amiya`）のままで、
  どの派生形専用かは `tmplId` が持つ。`charId` だけで振ると派生形専用のモジュールが基礎オペレーターに付く。
- **`skill_data/raw.rs` の `spData.spType` は数値も来る**（CN の PASSIVE 中心に600件超。例: イネス S3）。
  `string_or_number` で両方受ける。`String` に戻すと該当スキルが丸ごと欠落し、名前が "Missing" になる。
- **`skill_data/description.rs` は実データに即して正しく表示する**（フォーマット指定子の小数点、
  `chain.max_target` を `max_target` と混同しない等。詳細はファイル冒頭コメント）。
- **fk_data は日次の `refresh_all` に入れない**。`engine/fk_data_search` が読み取りのたびに
  「前回から1時間経っていれば再 fetch」する。オートコンプリートはこの TTL を通さず直接読む。

## 公開求人のプール（recruit_pool.rs）

- CN/JP の `gacha_table.json` の `recruitDetail`（ゲーム内の説明文）から名前と★、
  character_table から職業・位置・タグを引く。CN/JP の突き合わせは charId（名前だと表記変更で別人扱いになる）。
- JP の character_table に無いオペレーターは CN のタグを `tagZhToJa.yaml` で訳し、名前は
  `customOperatorZhToJa.yaml` の仮訳を使う。character_table は型付き fetch で必要なフィールドだけ読む。
- `recruitDetail` は人が書いた文章で表記ゆれがある（CN は改行が文字の `\n`、JP は `/` 前後の
  スペース抜けや全角スペース）。パーサーはこれを吸収する。
- 一方、名前が引けない・知らないタグ（tagList.json に無い）・★の食い違いは **fetch 失敗にする**
  （黙って落とすと計算結果が気づかれずに間違うため。失敗なら直前の値/Seed を使い続ける）。
  ゲームに新しいタグが増えたら tagList.json と OCR 辞書に足す。
- 同じ★の中の並びはゲームの掲載順（JP 分 → CN 追加分）。

## 誕生日（operator_birthdays.rs）

- CN の `handbook_info_table.json` の「基础档案」【生日】（ロボットは【出厂日】）から読む
  （JP 未実装もお祝いするため CN。CN/JP 両方にいる分は日付が全員一致）。
- 先頭の `M月D日` だけ読み、注記は無視する（GALLUS² の `5月4日（…推算）` 等）。「未公开」等は対象外。
  入手不可でも日付があれば対象（予備隊員）。
- `char_meta_table.json` の spCharGroups で異格をまとめる: 元と同じ日付なら元の1件に、
  元に日付が無ければ異格側を残す（凯尔希·思衡托・烛煌）。
- 表示名は JP 名 → customOperatorZhToJa → CN 名。同じ日の並びは charId 順。
- 1件も読めなければ fetch 失敗（書式変更で全員消えるのを防ぐ）。敬称・文面は bot 側。

## JP 初登場日（jp_first_seen.rs）

`/operatorcostlist` の「直近実装」判定（`AllOperatorsInfo::is_recent`）に使う。

- regen_seeds（`jp_first_seen::update_seed`）だけが更新し、実行時は `include_str!` で埋め込んだ記録を
  読むだけ（GitHub にアクセスしない）。
- ArknightsAssets の `jp/.../char_meta_table.json`（約75KB。JP で入手可能なオペレーターが全員載る）の
  コミット一覧を GitHub API で `since=checked_at` 以降だけ取り（`GITHUB_TOKEN` があれば使う）、
  最新版に載っていて記録に無いキャラだけを新しいコミットの範囲で二分探索する（ダウンロードはキャラ間で共有）。
  新しいコミットが無ければ API 1回で終わる。履歴の最初のコミットから載っているキャラはその日付。
- 昇格オペレーターは載らないので直近実装にならない。記録に無い非昇格の JP 実装済みオペレーターは
  `checked_at` より後に実装されたので、その日付で代用する（regen_seeds 前でも当日分が直近実装に入るように）。
- `customOperatorZhToJa.yaml` は名前の仮訳専用。`operator_data.rs` の
  `custom_operator_names_need_no_tidying` が、誤字のキー・JP 実装済みで消してよい行・仮訳の無い
  CN 限定オペレーターを見つけて落ちる（regen_seeds 後に落ちたら直す）。

## 基地スキル（base_skills.rs）

- JP/CN の building_data の `chars`・`buffs` と、gamedata_const の `termDescriptionDict`（用語の中身）。
- 各枠（`buffChar` の1要素）の最後の段（最大育成）だけ持つ。JP にいないオペレーターだけ CN の文（`in_global` が false）。
- JP は空の枠の `buffData` が `[]` でなく `{}` になる。
- 説明文の色タグは外し、用語のタグは文字を残して id を `terms` に持つ。`buffId` や用語が引けなければ fetch 失敗。

## 敵のステータス（enemy_data.rs）

- **Seed だけで持つ**（`jp_first_seen` と同じく `include_str!` で埋め込み、実行時は fetch しない）。
  元の `enemy_database` は JP/CN とも1ファイル16MB あり、変わるのは新しい敵が入るときくらいなので、
  起動のたびに取りに行かない。更新は `regen_seeds`（毎日の Seed 自動 PR）だけ。
- `enemy_database` は **レベル1以上がレベル0との差分**（`m_defined` が true のフィールドだけが上書き）。
  レベル0は `m_defined` が false でも `m_value` が基本値。素質（`talentBlackboard`）はレベル側にあれば丸ごと置き換わる。
- JP は id → レベルの配列、CN は `{"enemies": [{"Key", "Value"}]}` と形が違う。JP に無い敵だけ CN から取る（名前は中国語のまま）。
- JP の図鑑は、中身が無い `abilityList` / `linkEnemies` が `[]` でなく `{}` になる。
- 図鑑の評価（SS〜E）の範囲は図鑑の `levelInfoList`（min 以上 max 未満、max=-1 は上限なし）。攻撃速度の範囲は攻撃間隔（秒）。

## ステージに出る敵（stage_enemies.rs）

- **Seed だけで持つ**。元はステージごとの JSON で JP/CN 合わせて数千個・数百MB あるので、HTTP で1つずつ取らず、
  `git` の部分取得（`--filter=blob:none` ＋ sparse-checkout）で相手のリポジトリのステージのフォルダだけ取る。regen_seeds を回す所には `git` が要る。
- 対象は stage_table に載るステージ全部（統合戦略は stage_table に無いので入らない）。JP のステージで JP にファイルが無ければ
  CN のファイルで補い、`StageLevel.server` に残す。日本版に未実装のステージは CN だけを見る。
- 強襲・六つ星は通常と同じファイルを使い、rune の `difficultyMask` で分かれる。低難度（easy_）も専用のファイルが無ければ
  通常のファイルの EASY の rune を使う。
- 値の形が揃っていない: 空の配列が `{}`、blackboard が `{名前: 値}`、CN の列挙値（`difficultyMask`・`actionType`・`levelType`）が数。
  どれも受ける。知らない難度・マスクは黙って落とさず fetch 失敗にする。
- Wave の最後の敵は難度・抽選で変わるので、1体に決めずに終わりごろの出現（`Wave.tail`）を条件つきで持つ。決めるのは
  `engine/enemy_search/waves.rs`。出る時刻は preDelay と間隔から出し、fragment は前の動作が全部終わってから次が始まるとみなす。
- 補正の計算は `engine/enemy_search/stages.rs`。`ebuff_weight` は名前と違って重量への加算、`enemy_attribute_mul` と
  `ebuff_attribute` は重なれば全部掛け合わせる（5-10 強襲のメフィストの HP で実測済み。テストが値を固定している）。

## 用語・名前の日中対訳（glossary/）

- **Seed だけで持つ**（`include_str!` で埋め込み、実行時は fetch しない）。CN/JP の同じ表を id で突き合わせる。
- 仮訳（`customOperatorZhToJa.yaml`・`customItemZhToJa.yaml`）は `ja` に入れず `ja_provisional` に分ける。
- 名前の組が同じものは1件にまとめる。用語は名前が同じで中身の違うものがあるので、説明まで同じときだけまとめる。
- 用語の使用例は、説明文に付いた用語のタグ（`<$ba.weightless>`）を手がかりに、CN/JP の同じスキル・素質・敵の能力・
  基地スキルの文を対で取る。どの説明文にもタグで出てこない用語には例が無い（モジュールの説明文は見ない）。
- どれかの表が片方の言語で空なら fetch 失敗にする（全部が「未訳」になるのを防ぐ）。

## 大陸版にだけあるもの（mainland_only.rs）

グローバル版の理性価値計算から外す素材・本編ステージを決める（`risei_calculator_engine/server.rs`）。
大陸先行の素材や章を手で書いた一覧は持たない。

- **Seed だけで持つ**（`include_str!` で埋め込み、実行時は fetch しない）。stage_table は JP/CN とも20MB 超。
- 素材は CN の item_table の `MATERIAL` のうち JP に id が無いもの（中国語名で持つ）。ステージは CN の stage_table の
  MAIN / SUB のうち JP に stageId が無いもの。常設化したサイドストーリーは JP で ID が違うので対象にしない。
- 素材とステージを同じ Seed から決める。日本版に片方だけ先に入って理性価値の連立方程式が合わなくなっても、
  本番は壊れず、Seed の PR の golden・テストで止まる。
- JP の表が空なら fetch 失敗にする（全部が「日本版に無い」になって計算が空になるのを防ぐ）。
