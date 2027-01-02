# engine/fk_kill_calc（フレームキル計算機のデータ層）

フレームキル計算機（`/FrameKillCalculator`）のカタログを組み立てる、Rust 側のマージ層。
bot にも api にも依存しない。画面側（engine.js / ui.js）は
`src/api/fk_kill_calculator/CLAUDE.md` を参照。

## 3層構成

1. **機械データ**: `external_source::operator_combat`（ATK・潜在・モジュール・素質・
   昇進/レベル）＋ `skill_data`（blackboard / blackboard_by_level / is_ammo_skill）
2. **手動補正**: `data/fk_kill_calc/overrides.yaml`（`overrides.rs`）と
   `data/fk_kill_calc/buffers.yaml`（`buffers.rs`）、段別命中の `data/fk_kill_calc/hit_groups.yaml`
   （`hit_groups.rs`）を `include_str!` で埋め込み、プロセス内で1回だけパースする。
3. **マージ**: `mod.rs` の `build_catalog`。戦闘データを持つ全員が対象。通常攻撃は職分の
   `detail.damage_type`（回復・非攻撃は null）を使い、FK行は従来の順序で紐付ける。
   `operator_data.skills` から全スキルを列挙する。FKに登録済みのものは `fkEntries`、
   未掲載のものと `skill_only` の派生は `skillEntries` に入れる。FKにない技にも同じ補正を適用する。
   凛御シルバーアッシュS2の斬撃はFK行に依存せず、付与元のスキルLv別データから取得する。
   「風雪の眼」の受け取り判定には同じ戦闘データの初回配置コストを使う。昇進別の
   `costByElite`、潜在別の累積補正 `costPotentialByRank`、モジュールの `costByLevel`
   （配置コスト補正のある場合のみ）を渡す。素材コストは使わない。

`skill_attack.rs` では敵1体に対する攻撃1回分を推定する。対象数・弾薬・チャージ数は
Hit数に含めない。`skill.scope` は `attack`（通常の攻撃・連撃）、`tick`（継続効果1回）、
`noDamage`（直接攻撃なし）、`manual`（手入力）。後二者は0Hitで開始する。
`hitsByLevel` と `ignoreDefByLevel` でレベルごとのHit数と固定防御無視を渡す。
異なる属性が同時に出る場合は `combined`、時間差や条件がある場合は別の派生にする。
召喚物の成長と固有の加算は `summons.rs` で `operator_combat.tokens` と
`RawModuleStage::token_attributes` から取得する。本人の信頼・潜在・モジュールのATKは直接加算しない。
`override_token_key` でスキルに対応する子を選び、罠など本人の攻撃力を使う攻撃はフロント側で参照する。
新規対象は `data/fk_kill_calc/SEED_REVIEW.md` に沿って親子の攻撃を確認する。
元素損傷の蓄積・爆発までの時間は推定しない。
スキルLvに連動する素質倍率等は `passiveScaleByLevel` で渡す。特化前にキーがない場合も
レベルの位置を保持する。職分で通常時の攻撃の有無・スキル時の属性が変わる場合は
`build_catalog` 側で処理する（解放者、術技衛士など）。

## 特性・素質（passives/）

- `mod.rs` は `RawOperatorCombat` の特性、各素質の候補とモジュールのパッチを統合する。
  同じ素質・段階・潜在の説明と数値が別レコードになる場合はまとめる。潜在は0始まり。
  `trait`、`talent1` などの枠ごとに有効な候補を1つだけ選ぶ。通常候補の後にモジュール候補を置く。
- `traits.rs` は職分、`talents/attack.rs` は攻撃力、`talents/damage.rs` は攻撃倍率・貫通・
  軽減後倍率・追加攻撃を定義する。素質番号はゲーム内の1始まり。敵や味方の補正も同じキーを
  使うので、適用先・計算段階は個別指定し、数値は可能な限り候補の blackboard から取得する。
- `condition` が空なら初期ON。条件を見せたまま初期ONにするときは `default_on`。`base` は条件OFF時の値、`limit` は重複上限。
  同じ条件で複数効果が発動するときは同じ `key`、個別に切り替えるときは別の `key` を指定する。
  `gate`、スキルによる特例、保存の互換性は `static/engine/passives.js` も確認する。
  全体バフとの共通項目は `Global` で既存のバフIDに連動し、特殊強化・碁石盤も二重加算しない。
- 自動計算に含めない説明は閲覧できる。手動補正は画面から追加する。
  `tests.rs` で実データの解放条件重複、表示漏れ、倍率配列の長さ、代表値を検証する。

手動補正が要るのは、blackboard のキー名が `atk_scale` でない・1スキルが物理/術の2系統を
持つなど、機械的に正しく判定できない実データがあるため。DTO の `Valued<T>{value,source}` が
各値の出所（`Auto` / `Manual`）を持ち、画面の「補正」バッジに使う。

## どこから読むか

入口は `mod.rs` の `build_catalog`。バフの値をゲームデータから解決する手順は `conditional_source.rs` の冒頭コメント。

## 守ること

- **YAML の読み込みとマージを分ける**: `buffers.rs` / `overrides.rs` は YAML の生データだけを返し、
  ゲームデータとのマージは `mod.rs` / `conditional_source.rs` でする。
- **DTO の JSON は camelCase**（画面の JS がその名前で読む）。

- **名前解決**: fk_data シート → ゲームデータは、全角/半角括弧と前後空白を
  `normalize_operator_name` で正規化してから引く。解決できない名前は `skipped` に集める。（テスト: `normalize_operator_name_unifies_paren_width_and_whitespace`）
  バフ・鼓舞ソースも、参照先（operator / talentIndex / skill_num / module 等）が実データに
  無ければ `skipped` に `"buff:<id>"` / `"inspire:<id>"` として記録し、静かに落とす。
- **倍率の自動判定**は厳密一致の `atk_scale`、同名の接尾辞、段階別・範囲・継続の既知の
  倍率の順。どれも無ければ1.0。脆弱・被ダメージ軽減にも使われる `damage_scale` は
  自動採用しない。攻撃倍率として使われる場合は `multiplier_key` で設定する。候補一覧は
  「デフォルトが先頭、残りはキー名のアルファベット順」に正規化する
  （`write_seed_file` がキーをソートするので、Seed 経由と実 fetch で並びが揺れないように）。
  （テスト: `entry.rs` の `exact_atk_scale_wins_over_suffix_keys` ほか）
- **スキルLv別の値**: `FkEntry` は `multiplierByLevel` / `selfAtkPctByLevel`（Lv1〜10。
  8〜10＝特化1〜3）を持つ。`multiplier` / `self_atk_pct` は後方互換で最終レベルの値。
  overrides の `multiplier_key` と固定 `multiplier` は排他。セルフは固定 `self_atk_pct`、
  `self_atk_pct_key`、`self_atk_pct_factor`（自動値に係数を掛ける）から高々1つ。
  `*_key` と一緒に `*_factor_key` を指定すると同じレベルの係数を乗算する。
  `validate_override_level_fields` が全レベルの参照先を検証する。
  鼓舞ソースも固定 `ratio` の代わりに `ratio_key` でスキルLvに追従できる。
- **タグ**: `FkEntry.tags` ＝ オペレーター機械タグ（近距離/職業/勢力）＋スキル機械タグ
  （`弾薬スキル` ＝ `durationType == "AMMO"`）＋ overrides の手動 `tags`（加算）。
  `全員`（`tags.rs::ALL_TAG`）はどの行にも一致する特別なタグで、エントリ側には載せない。

## buffers.yaml の仕組み

- `individual` は行・鼓舞ソースごとに選ぶ。`rules.recipient_tags` があれば職業や所属も確認し、
  `only_allies` なら本人を除外する。
- `conditional` には本人と味方で共有する効果や、全員が攻撃する敵の状態も登録する。
  `rules.manual` は発生元を編成しても初期OFF。`active_skill` は発動元の技の番号で、`*` は任意の技。
  `recipient` は範囲内・離陸中など受け手の行で指定する状態。`effect` の省略時は攻撃力加算。
  与ダメージ、攻撃倍率、勇猛、術増幅、防御無視、別の味方の攻撃力に基づく追撃は計算段階を分ける。
- `operator_tags` では `nation_id`（ロドス等）、`group_id`（アビサル等）、`team_id`（学生自治団等）を
  区別する。抽出元は `external_source/operator_combat.rs`。通常攻撃・FK・一般スキル・鼓舞に共通。
- `source.talent` のキーが解決できる素質には `passives/talents.rs` が `Global` を生成する。
  同じ量を本人の個別効果に残さない。倍率や上限の第2キーは `secondary_key`・`limit_key` で指定。
  数値が用語の直前にしかないモジュールは `text:ba.magicarcane` 等を使い、解決できるか実データで検証する。
- **conditional**（条件付き）: 全体で1回 ON/OFF し、`FkEntry.tags` と `targets` が1つでも
  重なれば自動適用。`exclusive_group` が同じものは同時に効かない。
- 値は固定 `pct` / `flat`、またはゲームデータからの `source` のどれか1つ。
- `source` の種類（`conditional_source.rs` が scope を問わず共通で解決する）:
  - `talent` + `key`: 素質。`operator_combat.talents[i].candidates`（phase × potentialRank）＋
    モジュールの `talent_overrides_by_level` から 昇進×潜在（×モジュールLv）の表を作る
  - `skill_num` + `key`: スキルLv1〜10 の blackboard
  - `trait_module` + `key` は指定モジュールの特性からレベルごとの値を取得。
    未装備では0。例として、術戦士Yのブロック中の対術脆弱は敵の状態で共有する。
  - `scale_skill_num` / `scale_key`: 素質値または `base_pct` に掛けるスキルLv別の2軸目
    （例: スワイヤー S1/S2）
  - `base_pct`: ゲームデータに無い固定基礎値（例: ステインレス S1 の装置本体 +12%）
  - `stage_skill_id` + `stage_keys` + `stage_labels`: 同じスキルの複数キーを段階として使う
    （例: ナスティ S3 のアップグレード1〜3段階）
- **値が変わらない軸は自動で隠す**（`elite_varies` / `potential_varies`、値を変える
  モジュールだけ `modules` に残す、`scale.varies`）。例: ポデンコ/ペペはモジュール上書きが
  ベースと同値なので `modules` が空。スズランはベースにキーが無く、モジュールXで初めて値が付く。
- `Buffer.value` には最大成長（昇進2・潜在6・値を変えるモジュールがあればLv3・スキルは最大Lv）
  で解決した値を入れる（`ConditionalSourceDefaults`）。
- `toggle: { label, mult }`: ON/OFF で解決値に倍率を掛ける（前衛アーミヤ「スキル中は2倍」、
  ステインレス「装置2台」）。
- `bonus`（任意）: `bonus.targetTags` にも重なれば基本値を**置き換える**。`value`（固定）か
  `mult`（基本値への倍率。例: ラテラーノ勢は ×2 = 26%。実データの blackboard にも
  `mult` = 2.0 がある）。
- `max_targets_by_module`（individual のみ）: 指定モジュールLv以上の間、`single_target` 警告の
  許容数を緩める（例: エクシアはモジュールX Lv2 以上で2名まで）。値の解決には関与しない。
- 血漿（plasma）・ドリアン（durian）は「自身＋ランダムな味方1名」なので `single_target`。
- ホルン「軍事要塞」（`horn`）は素質由来の conditional（`targets: [重装]`）。S2 の +31% は
  overrides に固定値で持たず、この conditional で表す。ホルンの初期モジュールは overrides の
  `default_module: uniequip_002_horn`（X）。汎用の既定（Lv3 の ATK 加算が最大＝Y）だと
  この素質が強化されず実効 ATK が下がるため。`default_module` はオペレーター単位なので、
  選んだエントリに無ければ同じオペレーターの他エントリの指定を使う。

## 鼓舞（`buffers.yaml` の `inspire`）

データ側の約束だけここに書く（計算式と「最大値1件だけ適用」は画面側の CLAUDE.md）。

- `self_parts`（自己%条件）は特定オペレーターにハードコードしない汎用スキーマ:
  `pct` + `pct_potential_bonus`（素質凸で加算）が基本形。
  - `module_override`: 指定モジュールのLv1〜3で `pct` 自体を置き換える（素質凸ボーナスは
    置き換え後に乗る）。例: 濁心スカジの `talent` / `talent_abyssal` はモジュールYで強化。
  - `requires_module` + `pct_by_module_level`: そのモジュール装備時だけ存在する別効果
    （素質凸とは無関係）。例: モジュールXの「2名以上」は実データで Lv1〜3 とも 0.08。
  - この2系統は排他（同時に装備できるモジュールは1つ）。
  - `replaces`: 他のパーツを加算でなく置き換える（例: 「範囲内にアビサルハンター」は「素質」を置き換え）。
- `talent_potential_rank`（0始まり）: `pct_potential_bonus` が効き始める潜在。実データの
  `requiredPotentialRank` を写す。

## 特殊強化（overrides.yaml の `special`）

`label` 必須、他は省略可。2系統あり併用できる。値は行に写さず、毎回計算し直す
（モジュールを変えれば即座に反映されるように）。

- **加算系**: `requires_module` + `add_self_atk_pct_by_module_level`（要素数3、効果の無いLvは0）。
  指定モジュール装備時だけセルフ%に加算。例: ブレイズ S3「待機ボーナス」（X: 0/0.04/0.06）、
  ウィーディ S3「蓄水砲配置バフ」（X: 0/0.15/0.20）。
- **乗算系**: `mul_multiplier: { talent: <index>, key: <blackboardキー> }`。条件付きバフの
  `source.talent` と同じビルダー（`conditional_source::build_talent_source`）で値テーブルを作り、
  行の昇進/潜在/実効モジュールで引いて倍率に掛ける。例: ファイヤーウォッチ S2「遠距離特効」
  （素質「暗殺者」。E1=1.2/1.25、E2=1.4/1.45［潜在1〜4/5〜6］、モジュールY Lv2=1.45/1.5、Lv3=1.5/1.55）。
- `description`（短い説明文）は画面のⓘで表示する。
- **モジュール依存の値は必ず実データで確かめる**: `battle_equip_table.json` の該当 uniEquipId の
  `addOrOverrideTalentDataBundle` を Lv ごとに読む。Lv1 は素質強化自体が付かず0のことが多い。
  1つの定数を全 Lv に当てはめない。

## 段別命中

同じ対象への命中を個別に指定する場合は [判定基準と実装例](../../../data/fk_kill_calc/HIT_GROUPS.md)
に従う。`hit_groups.rs` はスキルIDから段別の派生を生成し、既存の全エントリの後ろに追加する。
全Lvで倍率・命中数が解決できることを `hit_groups_match_the_seed_at_every_skill_level` で検査する。
条件は各 `FkPart.hitGroup` に置く。段ごとの防御無視を共通の `ignoreDefByLevel` に重ねない。

## 混合スキル（物理＋術を同時に出す。例: ホルン S2）

- overrides の `combined: true`（省略時 false）が付いた、同じ skill_num のバリアント群を
  `build_combined_entry` が1つの `FkEntry` にまとめる。物理のみ/術のみの単独選択肢は作らない
  （オーナー承認済み）。
- 先頭バリアントがパーツ0（`FkEntry` のトップレベルの値）。hits / self_atk_pct / special /
  tags / note / default_module は先頭のものだけを使う。2番目以降がこれらを持たないこと、
  `default_module` を持つなら先頭と同値であることを `validate_combined_variants` が検証する。
- `variant_label` はパーツラベルを `+` で連結（例: `物理+術`）。`FkEntry.parts` は先頭も含む
  全パーツ（`{label, multiplier, multiplierByLevel, multiplierFixed, damageType}`）。通常エントリは空で JSON にも出さない。

## 碁石盤（overrides.yaml の `stone_board`。ウァン S3）

`talent` と3つのキー（`damage_per_stack_key` / `res_pen_per_stack_key` / `max_stacks_key`）を
`build_talent_source` で値テーブルにして `FkEntry.stoneBoard` に載せる。Rust は値だけ渡し、
数え方は画面側（`engine/stone_board.js`）が持つ。`combined` とは併用しない。

## ドリフト検知（`cargo test`）

SEED更新時は [確認手順](../../../data/fk_kill_calc/SEED_REVIEW.md) に沿って対象IDを調べる。
`node .github/scripts/fkc_seed_review.mjs --json` は未確認IDと更新差分を返す。
`shared_buffs_match_their_sources_and_target_tags` で発生元・所属・上限・追加キー・素質リンクを検証する。

ゲームデータ更新で落ちたら YAML を見直す。

- `every_override_key_points_to_existing_operator_and_skill_num`
- `validate_override_level_fields` / `validate_combined_variants`
- `validate_special_requires_module`（モジュールが実在）/ `validate_special_mul_multiplier`
  （talent/key が実在し、最大成長で0より大きい）
- `validate_stone_board`（talent/key が実在し、最大成長で0より大きい）
- `validate_conditional_sources` / `validate_individual_sources`（参照の実在、最大成長で0以下にならない）
- `every_inspire_source_points_to_existing_operator_skill_and_modules`、
  `every_inspire_source_with_potential_bonus_has_talent_potential_rank`、
  `buffers.rs` の `inspire_self_part_replaces_points_to_an_existing_part_in_the_same_source`
- `buffers.rs` の `#[cfg(test)]`: id の一意性、`pct` / `flat` / `source` のちょうど1つ、
  target タグが `tag_vocabulary()` にある、値が現実的な範囲
