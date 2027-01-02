//! 星詠みの作戦室（ダメージ計算機、`/FrameKillCalculator`）。
//!
//! ページ本体+静的ファイル(`page_router`)は他のWeb UIツールと同じく`AppState`に
//! 依存しないので`web_ui_router()`に足す。カタログ・スキル説明（`catalog_router`）は
//! `run_api`(本番。ExternalSourceRegistry経由の最新データ)と
//! `serve_web`(dev。`data/seed/*.json`から起動時に1回だけ組み立てたデータ)とでデータの
//! 取得方法が全く異なる。`web_ui_router()`はどんな`S`にも使える（state引数を取らない）
//! 汎用ルーターなので、ここに`AppState`依存のロジックを混ぜ込むことはできない。そのため、
//! データの取得方法だけを`CatalogProvider`としてこのルーターの外側
//! (呼び出し側=`run_api`/`serve_web`)から注入できるようにしている。
//! `run_api`/`serve_web`の両方が`catalog_router`を個別に`merge`すること
//! （`page_router`は普通に`web_ui_router()`へ足すだけでよい）。

mod stages;

use crate::engine::external_source::skill_data::{render_template, SkillData};
use crate::engine::external_source::BoxFuture;
use crate::engine::fk_kill_calc::Catalog;
use askama::Template;
use axum::http::{header, HeaderMap, HeaderValue};
use axum::response::{Html, IntoResponse};
use axum::routing::get;
use axum::Router;
use std::sync::Arc;
use tower_http::services::ServeDir;
use tower_http::set_header::SetResponseHeaderLayer;

const STATIC_DIR: &str = "src/api/fk_kill_calculator/static";

/// ページが読む static の版つきパス（`/static/<STATIC_VERSION>/…`）。モジュール間で意味が変わる変更
/// （例: 入力欄の単位）をしたら上げる。
/// モジュールは相対 import なので、入口(lab/full.js)の URL が変われば配下も全部新しい URL になり、
/// 古いキャッシュの JS と新しい JS が混ざらない。
const STATIC_VERSION: &str = "v15";

#[derive(Template)]
#[template(path = "fkc_index.html")]
struct IndexTemplate {
    assets: String,
    preview: bool,
    /// canonical / OGP 用の絶対URLの起点（例: https://example.com）。
    base: String,
    /// ツール切り替えヘッダー(templates_shared/toolnav.html)用。
    active_tool: &'static str,
    /// toolnav.htmlが多言語ページ共通で要求するフィールド。このページは日本語専用(/en無し)
    /// なので常に"ja"固定。
    lang: &'static str,
}

fn index(headers: HeaderMap, preview: bool) -> Html<String> {
    let page = IndexTemplate {
        assets: if preview {
            "/FrameKillCalculator/static".to_owned()
        } else {
            format!("/FrameKillCalculator/static/{STATIC_VERSION}")
        },
        preview,
        base: super::base_url(&headers),
        active_tool: "fkc",
        lang: "ja",
    }
    .render()
    .unwrap();
    Html(page)
}

/// ページ本体+静的ファイル配信+敵欄のステージ選択の JSON(埋め込みの Seed だけで作れる)。`web_ui_router()`に足すこと
/// （catalog.jsonは別軸なので含めない。上記モジュール冒頭コメント参照）。
pub fn page_router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    // 版付きだけ短時間キャッシュ。試作と版なしの参照は毎回再検証する。
    let versioned = format!("/static/{STATIC_VERSION}");
    let statics = Router::new()
        // 既存の試作リンクとローカル保存を残し、画面本体は本番と同じテンプレートから配る。
        .route(
            "/static/lab/full.html",
            get(|headers: HeaderMap| async move { index(headers, true) }),
        )
        .nest_service("/static", ServeDir::new(STATIC_DIR))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-cache"),
        ))
        .nest_service(
            &versioned,
            tower_http::set_header::SetResponseHeader::overriding(
                ServeDir::new(STATIC_DIR),
                header::CACHE_CONTROL,
                |res: &axum::http::Response<_>| {
                    let policy = if res.status().is_success()
                        || res.status() == axum::http::StatusCode::NOT_MODIFIED
                    {
                        "public, max-age=300"
                    } else {
                        "no-store"
                    };
                    Some(HeaderValue::from_static(policy))
                },
            ),
        );
    Router::new()
        .route(
            "/",
            get(|headers: HeaderMap| async move { index(headers, false) }),
        )
        .merge(statics)
        .merge(stages::router())
}

/// 呼び出し毎に最新のカタログを返すプロバイダ。`run_api`は`ExternalSourceRegistry`の
/// 現在値から都度組み立て、`serve_web`は起動時に1回組み立てたものを毎回同じArcで返す。
pub type DataProvider<T> = Arc<dyn Fn() -> BoxFuture<'static, Arc<T>> + Send + Sync>;

pub struct CatalogProvider {
    pub catalog: DataProvider<Catalog>,
    pub skills: DataProvider<SkillData>,
}

/// 全員分×全レベルの説明文をカタログに積まず、展開されたスキルだけを返す。
fn skill_descriptions(skills: &SkillData, id: &str) -> Option<Vec<String>> {
    let skill = skills.get(id)?;
    let mut texts = Vec::with_capacity(skill.levels.len());
    for (i, level) in skill.levels.iter().enumerate() {
        let text = render_template(
            skill.templates.get(level.template)?,
            skill.blackboard_by_level.get(i)?,
            Some(level.duration),
        );
        if text.is_empty() {
            return None;
        }
        texts.push(text);
    }
    (!texts.is_empty()).then_some(texts)
}

/// `S`はアプリ全体の状態型(`run_api`なら`Arc<AppState>`、`serve_web`なら`()`)。
/// このルーター自体は`provider`をクロージャで直接キャプチャするだけで`State<S>`を
/// 使わないため、どんな`S`に対しても`Router<S>`として作れる
/// (`web_ui_router<S>()`内の`/health`ルートと同じパターン)。
pub fn catalog_router<S>(provider: CatalogProvider) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(
            "/FrameKillCalculator/catalog.json",
            get(move || {
                let provider = provider.catalog.clone();
                async move {
                    let catalog = (provider)().await;
                    (
                        [(header::CACHE_CONTROL, "public, max-age=300")],
                        axum::Json(catalog.as_ref()),
                    )
                        .into_response()
                }
            }),
        )
        .route(
            "/FrameKillCalculator/skills/{id}",
            get(
                move |axum::extract::Path(id): axum::extract::Path<String>| {
                    let provider = provider.skills.clone();
                    async move {
                        let skills = (provider)().await;
                        let texts = skill_descriptions(&skills, &id)
                            .ok_or(axum::http::StatusCode::NOT_FOUND)?;
                        Ok::<_, axum::http::StatusCode>((
                            [(header::CACHE_CONTROL, "public, max-age=300")],
                            axum::Json(texts),
                        ))
                    }
                },
            ),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    #[tokio::test]
    async fn index_page_renders_with_title_and_toolnav() {
        let app = page_router::<()>();
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/")
                    .header("host", "example.com")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let html = String::from_utf8(bytes.to_vec()).unwrap();
        assert!(html.contains("<title>星詠みの作戦室"));
        assert!(html.contains("<h1>星詠みの作戦室</h1>"));
        assert!(html.contains(r#"id="observatory""#));
        assert!(html.contains(r#"id="catalog-preload" rel="preload""#));
        assert!(html.contains(r#"rel="modulepreload""#));
        assert!(html.contains(r#"id="star-loader""#));
        assert!(!html.contains("noindex"));
        assert!(!html.contains("試作"));
        assert!(!html.contains("data-preview"));
        assert!(html.contains("toolnav-bar"));
        assert!(html.contains(r#"href="/FrameKillCalculator" aria-current="page""#));
        // 古いキャッシュの JS/CSS が混ざらないよう、版つきの URL を読む。
        assert!(html.contains("/FrameKillCalculator/static/v15/style.css"));
        assert!(html.contains("/FrameKillCalculator/static/v15/lz-string.min.js"));
        assert!(html.contains("/FrameKillCalculator/static/v15/lab/full.js"));
        assert!(html.contains("/FrameKillCalculator/static/v15/lab/observatory.css"));
        assert!(!html.contains("/FrameKillCalculator/static/lab/"));
    }

    #[tokio::test]
    async fn preview_keeps_its_own_storage_and_unversioned_modules() {
        let response = page_router::<()>()
            .oneshot(
                Request::builder()
                    .uri("/static/lab/full.html?example=roster")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let html = std::str::from_utf8(&bytes).unwrap();
        assert!(html.contains(r#"<html lang="ja" data-preview>"#));
        assert!(html.contains("noindex"));
        assert!(html.contains("/FrameKillCalculator/static/lab/full.js"));
        assert!(html.contains(r#"id="lab-switcher""#));
        assert!(!html.contains("toolnav-bar"));
    }

    #[tokio::test]
    async fn only_versioned_static_files_are_cached() {
        for uri in [
            "/static/v15/lab/full.js",
            "/static/v15/lab/unified.js",
            "/static/v15/lab/unified.css",
            "/static/v15/lab/atlas.js",
            "/static/v15/lab/atlas.css",
            "/static/v15/engine/summons.js",
            "/static/v15/engine/summon_catalog.js",
            "/static/v15/lab/follow_up.js",
            "/static/v15/lab/attack_picker.js",
            "/static/v15/lab/firmament.svg",
            "/static/v15/lab/observatory.css",
            "/static/v15/ui.js",
            "/static/ui.js",
            "/static/v15/ui/row_view.js",
            "/static/v15/style.css",
        ] {
            let app = page_router::<()>();
            let response = app
                .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{uri}");
            let cache_control = response
                .headers()
                .get(header::CACHE_CONTROL)
                .unwrap()
                .to_str()
                .unwrap();
            let expected = if uri.starts_with("/static/v15/") {
                "public, max-age=300"
            } else {
                "no-cache"
            };
            assert_eq!(cache_control, expected, "{uri}");
        }
    }

    fn empty_provider() -> CatalogProvider {
        CatalogProvider {
            catalog: Arc::new(|| Box::pin(async { Arc::new(Catalog::default()) })),
            skills: Arc::new(|| Box::pin(async { Arc::new(SkillData::default()) })),
        }
    }

    #[tokio::test]
    async fn skill_description_uses_the_requested_skill_and_all_its_levels() {
        let skills: SkillData = serde_json::from_str(
            &std::fs::read_to_string(crate::engine::external_source::skill_data::SEED_PATH)
                .unwrap(),
        )
        .unwrap();
        let skills = Arc::new(skills);
        let mut provider = empty_provider();
        provider.skills = Arc::new(move || {
            let skills = skills.clone();
            Box::pin(async move { skills })
        });
        let app = catalog_router::<()>(provider);
        let get = |name: &str| {
            Request::builder()
                .uri(format!("/FrameKillCalculator/skills/{name}"))
                .body(Body::empty())
                .unwrap()
        };
        let response = app.clone().oneshot(get("skchr_amiya_2")).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), 100_000)
            .await
            .unwrap();
        let levels: Vec<String> = serde_json::from_slice(&body).unwrap();
        assert_eq!(levels.len(), 10);
        assert!(levels[0].contains("33%") && levels[0].contains("6回連続攻撃"));
        assert!(levels[9].contains("60%") && levels[9].contains("8回連続攻撃"));
        assert_eq!(
            app.oneshot(get("unknown")).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn catalog_json_returns_200_with_cache_control_and_parseable_json() {
        let app = catalog_router::<()>(empty_provider());
        let response = app
            .oneshot(
                Request::builder()
                    .uri("/FrameKillCalculator/catalog.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let cache_control = response
            .headers()
            .get(header::CACHE_CONTROL)
            .unwrap()
            .to_str()
            .unwrap();
        assert_eq!(cache_control, "public, max-age=300");
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(content_type.starts_with("application/json"));
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let parsed: serde_json::Value =
            serde_json::from_slice(&bytes).expect("catalog.jsonはJSONとしてparseできること");
        assert!(parsed.get("operators").is_some());
        assert!(parsed.get("buffers").is_some());
    }
}
