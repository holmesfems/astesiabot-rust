# api（axum の web API と Web UI）

ツールごとの詳細は各フォルダの CLAUDE.md（`fk_kill_calculator/`）。

## ルーティング

- 入口は `mod.rs` の `run_api`（本番）と `web_ui_router()`（本番と `serve_web` で共通の UI ルート）。
- **UI ルートは `web_ui_router()` に足す**。`run_api` に直接書くと dev 用の `serve_web` と `e2e.mjs`
  から見えなくなり、dev と本番でルートがずれる。`run_api` はそれに状態が要るルート
  （`/recruitment/`、ツールにする REST API 群、`/mcp`、FK の catalog.json）と SwaggerUi を足すだけにする。
- **ツールにする REST API 群は `tool_catalog.rs` の `GROUPS` だけに書く**（エンドポイントの定義とルーターの対）。
  公開 REST（`run_api` は `AppState.tools.rest_router()` を載せる）・MCP・会話のツール・案内ページがここから作られるので、
  片方にだけ足すことができない。新しい API 群は `GROUPS` に1行足す。
- **絶対 URL（canonical/hreflang/sitemap）は `base_url()` に集約**: `PUBLIC_BASE_URL`（任意）を優先し、
  無ければ `X-Forwarded-Proto` + `Host`（Heroku 等は手前で TLS を終端するので、scheme をヘッダから
  見ないと http になる）。個別にホスト名を書かない。
- **旧ホストのリダイレクトは GET/HEAD だけ**（`legacy_host_redirect.rs`。`*.herokuapp.com` と
  `www.` → `PUBLIC_BASE_URL` へ 301。未設定なら無効。run_api のみ）。POST をリダイレクトすると
  クライアントが GET に変えて本文を捨てる。`/recruitment/` と `/health` はパスでも除外。
  axum の `Redirect::permanent` は 308 なので 301 は自前で組んでいる。
- **`*.herokuapp.com` は無効化済み**（Cloudflare を通らない入口のため）。同じ `legacy_host_redirect.rs` で、
  GET/HEAD 以外は 403。ただし旧ショートカットが叩く `POST /recruitment/` だけは計算せず、
  通常の応答の形で「送信先が変わった・新しい版に入れ替えて」を返す（`recruitment::legacy_host_reply`。
  403 だと旧ショートカットに理由が出ない）。
- **Cloudflare 経由かを `X-Origin-Secret` で確かめる**（`origin_secret.rs`。run_api の一番外側）。
  Cloudflare の Transform Rules が付けるヘッダを環境変数 `ORIGIN_SECRET` と比べる（未設定なら無効）。
  `ORIGIN_SECRET_ENFORCE=1` のときだけ 403、それ以外は不一致をログに出すだけ（設定ずれで全体が
  403 にならないよう、ログで確かめてから Heroku の config で切り替える。戻すのも config だけ）。
  `*.herokuapp.com` 宛て（上の legacy_host_redirect が扱う）と `/health` は対象外。

## エンドポイント

- `recruitment.rs` … `POST /recruitment/`（iOS ショートカット等から叩く公開求人 API）。
  応答に `tagCount` と、`shortcutVersion` が `data/recruitment/shortcut.yaml` の最新より古い時だけ
  更新通知 `update` を付ける（版を送らない旧ショートカットには `reply` 末尾にも通知文。
  `latest_version` が0の間は出さない）。`pickupOperators` は入力しづらい別名を正式表記へ寄せる
  （`PICKUP_ALIASES`。例: `GALLUS2` → `GALLUS²`）。認証なしなので入口で量を絞る:
  `text` は `MAX_TEXT_CHARS`（2000文字。超えたら400＋通常形のエラー）、本文は `MAX_BODY_BYTES`
  （64KiB。このルートだけ DefaultBodyLimit、超えたら413）。入手用固定 URL
  `GET /shortcut/recruitment`（iCloud リンクへ307。`shortcut_router()`、web_ui_router に載せる）と、
  Apple Intelligence 非対応機種向けの `GET /shortcut/recruitment-lite`（shortcut.yaml の `lite_url`。版番号は同じ）。
- `risei/` … `GET /api/risei/*`（理性価値計算と育成コストの REST API。認証なし公開。
  理性効率動画づくりのスキル（ak-studio-fx の arknights-risei-planner）が直接叩くので、MCP があっても残す）。エンドポイントの一覧は `spec.rs` の `ENDPOINTS`。engine の DTO をそのまま JSON で返し、エラーは常に JSON で
  `did_you_mean` / `usage` を添える。`GET /api/risei` が使い方一覧（`ENDPOINTS` 表）。
  `router(RiseiApiState { risei, external_source })` を run_api が merge する（serve_web には無い）。
  `/api/risei/operators/*` は `server` 引数を持たず、bot と同じく `cn_only` で換算サーバを切り替える。
  `/api/risei/lists/kakin` はグローバル版のみ（mainland は400）で、`baselines` / `packs` を返す
  （計算は `engine/risei_calculator_engine/kakin.rs` を bot と共有）。
- `enemies/` … `GET /api/enemies/*`（敵のステータスの検索・逆引き。認証なし公開）。データは埋め込みの Seed で
  状態を持たないが、ツールにする API 群なので `GROUPS` から run_api に載る（serve_web には無い）。
  エラーの形・未知の引数を400にするのは risei と同じで、共通部品は `rest_common.rs`。
  敵だけを引くもの（find・search・詳細）の数値は基本値でステージの補正は入らないので、応答には毎回 `note` でそう書く。
  `/stage`（ステージ → 出る敵）と `/stages`（敵・値の範囲 → ステージ）は補正を入れた値を返し、計算に入れない補正は
  `other_effects` に生の値で出す。1件が大きいので既定の件数を小さくし、素質と図鑑の評価は `detail=true` のときだけ付ける。
- `operators/` … `GET /api/operators/profile`（オペレーターの性能まとめ。認証なし公開）。名前は
  `engine/operator_name` で照合し、候補が複数なら400で `candidates`、無ければ404で `did_you_mean`。
  応答が大きくなりやすいので `include`・`skill`・`skill_levels`・`module`・`module_levels` で絞れる。
  Seed（operator_combat・skill_data）を読むので `run_api` に載せる（serve_web には無い）。
  `GET /api/operators/base_skills`（MCP の `base_skills`）は基地スキル。既定は交代で回す6施設だけ（宿舎・訓練室・加工所は
  `rooms` で指定したときだけ）。手持ち（`operators`）の名前は見つからないものをまとめて400（`unknown`）にし、
  書き方で決まらない名前は候補を全員入れて `ambiguous` で知らせる。シフトの組み立て・効率の計算はしない（呼び出し側のスキル）。
- `recruit_api/` … `GET /api/recruitment/calc`・`/guaranteed`（公開求人のタグ計算。認証なし公開）。AI が画面から
  読んだタグを渡す入口で、iOS ショートカット向けの `POST /recruitment/` とは応答の形が違うので別に置く（計算は同じ）。
  タグは画面の表示どおりの文字で受け、言語で日本版か大陸版かを判別する（`engine/recruit/tag_input.rs`）。
  読めないタグは黙って捨てずに400（読み違いのまま計算させない）。結果だけを返し、どれを選ぶかは呼び出し側が決める
  （おすすめは返さない）。`RecruitEngine` を読むので `run_api` に載せる（serve_web には無い）。
- `fk/` … `GET /api/fk/search`（フレームキルの表。`/fksearch` と同じ。認証なし公開・オーナー了承済み）。名前は
  `engine/fk_data_search` で照合してから完全一致で引き、無ければ404で `did_you_mean`、表にいる候補が複数なら400で
  `candidates`。それ以外は200で `status`（found / needs_skill_selection / skill_not_found）。表の鮮度は
  `AppState.fk_data_search`（/fksearch・FK計算機と同じ時計）。出典は README・トップにも出さない（オーナーの判断）。
- `mcp/` … `POST /mcp`（MCP サーバー。Streamable HTTP・stateless・認証なし・読むだけ）。ツールは
  `tool_catalog.rs` の `GROUPS` の `EndpointSpec` から作る（`mcp_tool` が名前、`params` と `path_params` の `kind` が
  inputSchema の型）。呼ばれたら同じ REST をプロセス内で GET して JSON をそのまま返すので、新しい
  エンドポイントは `mcp_tool` と `example`（例の引数。全ツールをこれで呼ぶテストがある）を決めるだけで
  MCP・会話（占い館・メンション会話）・案内ページにも出る（JSON を返すものだけを EndpointSpec にする）。
  呼び出しとスキーマ（MCP 用・OpenAI strict 用）は `tool_catalog.rs`。
  `{kind}` などパスに入る値は `path_params` に書く（REST の usage には出ない）。`/mcp` は run_api だけに載る
  （理性価値エンジンが要るため）。データを取るスキル（REST を叩くもの）は出さない
  （スキルがあると MCP より先に呼ばれるため）。MCP と一緒に使う手順・計算のスキルだけを `skills/` から配る（配布基準は `skills/CLAUDE.md`）。使い方の案内ページ `GET /ArknightsMCP`（`mcpg_index.html`。
  ツールの一覧も EndpointSpec から作る）は状態不要なので web_ui_router に載せ、トップのカードから入る。手元で試すときに `cargo run -- --debug` を使うと本番の bot も
  つながるので、使い捨ての example で `mcp::router` だけを立てる。
- `skills/` … `GET /skills/<名前>.zip`（配布するスキル。元はリポジトリ直下の `skills/`）。元のファイルをバイナリに埋め込み、
  zip はメモリで作る（実行時にファイルを書かない）。状態不要なので web_ui_router に載せ、案内ページからリンクする。

## Web UI 共通

- `home/` がトップページ、`templates_shared/` が共通パーツ（`toolnav.html` / `head_icons.html`
  ＝全ページの `<head>` に必須 / `og_square_image.html` ＝ home 以外が使う正方形 og:image。
  include 先の struct に `base` が要る）。
- **askama の `dirs` はフラットに解決される**ので、テンプレート名はモジュールごとに前置する
  （`ef_*` / `wl_*` / `lod_*` / `fkc_*` / `home_*`）。前置の無い名前（index.html など）は他と衝突する。
- **lod_chest_solver は言語ごとに別 URL・別 HTML**（1URL=1言語）。クローラに両言語の
  中身を見せるため、静的ラベルは各言語テンプレートに直書きし、JS で差し替えない
  （localStorage / navigator.language / Accept-Language での振り分けもしない。重複扱いされ得る）。
  計算層・表現層・CSS は言語間で共有し、差は文言データだけにする
  （`engine.js` ＋ `initUi(strings)`）。
- **サイトアイコンは生成物**: 元画像は `assets/icon/`（通常版 PNG と simple 版 SVG）。差し替えたら
  `& "C:\Program Files\nodejs\node.exe" assets/icon/generate.mjs` で `site_icons/static/` を作り直す
  （手で編集しない）。48px 以下と maskable は simple 版、180px 以上は通常版。simple 版の星は
  `<use fill="…">` なので、ブラウザ以外のラスタライザだと黒くなる。PNG 化は必ず generate.mjs 経由。
  新しいページは `head_icons.html` を include し、`mod.rs` の `every_page_links_site_icons` にも足す。
- **home の星データは生成物**: `home/static/stars.json` と `zodiac_lines.json`（黄道十二星座の線）は
  `assets/stars/generate.mjs` で作る（手で編集しない。線の結び方は generate.mjs の `ZODIAC` に一から書き起こしたもの）。
  `planisphere.js` は早見盤（天の北極中心の正距方位図法）で、星空は一辺 2R の正方形の canvas（`#star-canvas`。外側が `#sky`）に
  回転0で1回だけ描き（リサイズのときだけ描き直す）、スクロールに合わせた回転は CSS の `rotate` で `#sky` と大きな fixed ダイヤル
  （`#dial` の `#dial-ring`。北極＝その中心。黄道十二星座の記号つきの金の環）を回す（再描画なし。スマホの慣性スクロールのガクつき対策）。
  `@supports (animation-timeline: scroll())` ならスクロール駆動アニメーション（JS は `--rot-max` を入れるだけ）、
  非対応なら JS が scroll で `style.rotate` を入れる。どちらも角度は scrollY×0.06deg（時計回り）。
  ダイヤルは星空と同じくカバーの下に敷き（カバーの形どおりに隠れる。`pointer-events:none`・掴めない）、下へスクロールすると時計回りに回って内容と同じ向きに動く。
  重ね順は `home_index.html` の CSS コメント。
  ダイヤルの中心は本文カバー（`.plate`）の右辺に固定（スマホは全幅なので画面の右端）で、位置と直径は JS（`layout()`）が入れる。
  オープニング（`opening.js`）の再生中は、ダイヤルと北極をエンブレム（`.opening-stage`）に重ねて置く（`--open-tx/ty/s` の FLIP）。
  自然に終わると `html.opening-done` で CSS がダイヤルと空を本来の位置へ滑らせ、スキップ（クリック・キー）はクラスを外すだけでその場で最終状態になる。
  両 JS は `window` の `home-opening-end` イベントで緩く連携する。
- **home の星図の物語（`/HomeStory`）は確認用ページ**（トップの差し替え候補。noindex・sitemap なし）。文章とリンクは
  `home/story.rs` の `SCENES` だけに書き、場面・目次・一覧・Web フォントの文字はそこから作る（JS なしでも全部読める）。
  挿絵の星の座標は `static/story/scenes.js`（同じ並び）。JS・CSS・挿絵は中身から作った版つきの URL
  （`/home-story/<版>/`）で配るので、`?v=N` は要らない。挿絵は生成物: `assets/home_figures/src/` の線画から
  `make_figures.py` で作る（手で編集しない）。動きの計算 `motion.js` は DOM に触らない（verify.mjs が確かめる）。
- **ef_recipe_calculator は計算をブラウザでする**（サーバーは計算しない。認証なしの公開ページで重い計算をサーバーに任せない）。計算層 `static/solver.js`
  （アルゴリズムは `EFRecipeCalculator.md` §4）、表示層 `static/render.js`、エディタ `static/app.js`。
  ページは `app.js?v=N` で読む（旧版のキャッシュ対策。app.js の作りを変えたら N を上げる）。
- **wl_battery_simulator も計算をブラウザでする**（理由は EF と同じ）。計算層 `static/optimizer.js`（入口）と
  `static/battery_sim.js`、表示層 `static/render.js`（Chart.js は CDN のグローバル）、ページの処理 `static/app.js`
  （`?v=N` は EF と同じ）。`testdata/golden.json` は移す前の Rust 版の出力で、verify.mjs が突き合わせる
  （計算を意図して変えたときだけ作り直す）。可変周期入力式標準制御器（CTL_2）は不安定なので対象外。
