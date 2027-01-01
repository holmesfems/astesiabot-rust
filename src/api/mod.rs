mod ef_recipe_calculator;
mod enemies;
mod fk;
pub mod fk_kill_calculator;
mod glossary;
mod home;
mod legacy_host_redirect;
mod lod_chest_solver;
pub mod mcp;
mod operators;
mod origin_secret;
mod recruit_api;
mod recruitment;
mod rest_common;
pub mod risei;
mod site_icons;
mod skills;
pub mod tool_catalog;
mod wl_battery_simulator;

use crate::bot::services::moderation::ModerationState;
use crate::bot::services::uranai::UranaiState;
use crate::engine::external_source::ExternalSourceRegistry;
use crate::engine::fk_data_search::FkDataSearchEngine;
use crate::engine::fk_kill_calc::{self, Overrides};
use crate::engine::recruit::RecruitEngine;
use crate::engine::risei_calculator_engine::RiseiCalculatorEngine;
use axum::extract::DefaultBodyLimit;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Redirect};
use axum::{routing::get, routing::post, Router};
use std::sync::Arc;
use utoipa::OpenApi;
use utoipa_swagger_ui::SwaggerUi;

/// FastAPI の /docs 相当。JSON API（/recruitment/）のみを対象とする。
/// Web UI のツール（WLBatterySimulator など）は HTML のページで、計算もブラウザでするので対象外。
#[derive(OpenApi)]
#[openapi(
    paths(recruitment::do_recruitment),
    components(schemas(
        recruitment::OcrRawData,
        recruitment::TagReplyData,
        recruitment::ShortcutUpdate
    ))
)]
struct ApiDoc;

fn swagger_ui() -> SwaggerUi {
    SwaggerUi::new("/docs").url("/api-docs/openapi.json", ApiDoc::openapi())
}

/// アプリ全体で共有する状態。
pub struct AppState {
    /// 公開求人の計算データ。REST API（`/api/recruitment/*`）と MCP のルーターにも渡すので Arc で持つ。
    pub recruit: Arc<RecruitEngine>,
    pub moderation: ModerationState,
    /// 外部サイトから取得する情報のレジストリ（operator_data など）。
    pub external_source: Arc<ExternalSourceRegistry>,
    /// 理性価値表の計算エンジン（グローバル版・大陸版）。REST API(`/api/risei`)の
    /// ルーターにも単体で渡すためArcで持つ（`external_source`も同じ理由でArc）。
    pub risei_calculator: Arc<RiseiCalculatorEngine>,
    /// FK情報スプレッドシートの鮮度管理（読み取り駆動で1時間毎に再fetch）。/fksearch・FK計算機・
    /// `/api/fk` で同じ時計を共有するので Arc で持つ。
    pub fk_data_search: Arc<FkDataSearchEngine>,
    /// 占い館（OpenAIチャット）の会話セッション・課金ロール判定・APIクライアント。
    pub uranai: UranaiState,
    /// 公開求人のローカル OCR（タグ枠のテンプレート照合）。モードは LOCAL_OCR_MODE（既定 off）。
    pub local_ocr: crate::bot::services::recruit::local_ocr::LocalOcr,
    /// ツール（REST の API 群）の呼び出し口。公開 REST・MCP・会話がこの1つを共有する。
    pub tools: tool_catalog::ToolInvoker,
}

/// canonical / hreflang / sitemap で使う絶対URLの起点（例: `https://example.com`）。
///
/// `PUBLIC_BASE_URL` があればそれを優先する（独自ドメインへ寄せたい場合に設定する）。
/// 無ければリバースプロキシ越しの `X-Forwarded-Proto` + `Host` から組み立てる
/// （Heroku 等は手前でTLSを終端するので scheme をヘッダから見ないとhttpになる）。
pub(crate) fn base_url(headers: &HeaderMap) -> String {
    if let Ok(base) = std::env::var("PUBLIC_BASE_URL") {
        let base = base.trim_end_matches('/').to_string();
        if !base.is_empty() {
            return base;
        }
    }
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("localhost");
    let scheme = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| {
            if is_plain_http_host(host) {
                "http"
            } else {
                "https"
            }
        });
    format!("{scheme}://{host}")
}

/// `Host` ヘッダ（ポート付き可）が localhost か IP アドレスか。
fn is_plain_http_host(host: &str) -> bool {
    let name = match host.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or(""),
        None => host.split(':').next().unwrap_or(""),
    };
    name == "localhost" || name.parse::<std::net::IpAddr>().is_ok()
}

/// Web UI のツール類（HTML のページ）だけをクローラに拾わせる。
/// JSON API・MCP・Swagger UI は対象外。API と MCP は GET だと 400/405 を返すので、
/// クローラに拾われると Search Console に「他の 4xx」として出る。
async fn robots(headers: HeaderMap) -> impl IntoResponse {
    let base = base_url(&headers);
    let body = format!(
        "User-agent: *\n\
         Allow: /\n\
         Disallow: /docs\n\
         Disallow: /api-docs/\n\
         Disallow: /health\n\
         Disallow: /api/\n\
         Disallow: /mcp\n\
         Disallow: /recruitment/\n\
         Sitemap: {base}/sitemap.xml\n"
    );
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], body)
}

async fn sitemap(headers: HeaderMap) -> impl IntoResponse {
    let base = base_url(&headers);
    // LodChestSolver は言語ごとに別URLなので、各URLから相互に hreflang を張る。
    let body = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>{base}/</loc>
  </url>
  <url>
    <loc>{base}/LodChestSolver</loc>
    <xhtml:link rel="alternate" hreflang="ja" href="{base}/LodChestSolver"/>
    <xhtml:link rel="alternate" hreflang="en" href="{base}/LodChestSolver/en"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="{base}/LodChestSolver"/>
  </url>
  <url>
    <loc>{base}/LodChestSolver/en</loc>
    <xhtml:link rel="alternate" hreflang="ja" href="{base}/LodChestSolver"/>
    <xhtml:link rel="alternate" hreflang="en" href="{base}/LodChestSolver/en"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="{base}/LodChestSolver"/>
  </url>
  <url>
    <loc>{base}/WLBatterySimulator</loc>
  </url>
  <url>
    <loc>{base}/EFRecipeCalculator</loc>
  </url>
  <url>
    <loc>{base}/FrameKillCalculator</loc>
  </url>
  <url>
    <loc>{base}/ArknightsMCP</loc>
  </url>
</urlset>
"#
    );
    (
        [(header::CONTENT_TYPE, "application/xml; charset=utf-8")],
        body,
    )
}

/// Web UI（AppState に依存しないページ群）だけのルーター。
/// 本番の `run_api` と、dev 用の `serve_web` バイナリ / e2e テストが共有する。
/// ここにルートを足せば両方に反映される。片方にだけ書かないこと。
pub fn web_ui_router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .merge(home::router())
        .merge(site_icons::router())
        .merge(mcp::guide_router())
        .merge(skills::router())
        .merge(recruitment::shortcut_router())
        .route("/health", get(|| async { "ok" }))
        .route("/robots.txt", get(robots))
        .route("/sitemap.xml", get(sitemap))
        // axum の nest() は内側の "/" を末尾スラッシュなしにしか割り当てないので、末尾スラッシュ付きは別途リダイレクトする。
        .route(
            "/WLBatterySimulator/",
            get(|| async { Redirect::permanent("/WLBatterySimulator") }),
        )
        .nest("/WLBatterySimulator", wl_battery_simulator::router())
        .route(
            "/EFRecipeCalculator/",
            get(|| async { Redirect::permanent("/EFRecipeCalculator") }),
        )
        .nest("/EFRecipeCalculator", ef_recipe_calculator::router())
        .route(
            "/LodChestSolver/",
            get(|| async { Redirect::permanent("/LodChestSolver") }),
        )
        .nest("/LodChestSolver", lod_chest_solver::router())
        .route(
            "/FrameKillCalculator/",
            get(|| async { Redirect::permanent("/FrameKillCalculator") }),
        )
        .nest("/FrameKillCalculator", fk_kill_calculator::page_router())
}

/// `state`のExternalSourceRegistry(operator_data/operator_combat/skill_data)+
/// fk_data_search(1時間TTL。/fksearchと同じ鮮度)から、リクエストの都度カタログを
/// 組み立てるプロバイダ。カタログ生成自体はJSONを舐めるだけの軽い処理なので、
/// 現時点ではリクエスト間キャッシュはしない(重くなるようなら`Source`と同じ
/// 「メモリ保持+TTL」方式に寄せて再検討する)。
fn catalog_provider_for(state: Arc<AppState>) -> fk_kill_calculator::CatalogProvider {
    let skill_state = state.clone();
    fk_kill_calculator::CatalogProvider {
        skills: Arc::new(move || {
            let state = skill_state.clone();
            Box::pin(async move { state.external_source.skill_data.get().await })
        }),
        catalog: Arc::new(move || {
            let state = state.clone();
            Box::pin(async move {
                let fk = state.fk_data_search.snapshot(&state.external_source).await;
                let ops = state.external_source.operator_data.get().await;
                let combat = state.external_source.operator_combat.get().await;
                let skills = state.external_source.skill_data.get().await;
                let build =
                    fk_kill_calc::build_catalog(&fk, &ops, &combat, &skills, Overrides::global());
                Arc::new(build.catalog)
            })
        }),
    }
}

pub async fn run_api(state: Arc<AppState>) {
    let catalog_provider = catalog_provider_for(state.clone());
    let mut app = web_ui_router::<Arc<AppState>>()
        .merge(fk_kill_calculator::catalog_router::<Arc<AppState>>(
            catalog_provider,
        ))
        // 既存のクライアントが使っているパスなので変えない。認証なしで叩けるので本文の大きさを絞る（recruitment.rs 参照）
        .route(
            "/recruitment/",
            post(recruitment::do_recruitment)
                .layer(DefaultBodyLimit::max(recruitment::MAX_BODY_BYTES)),
        )
        .merge(state.tools.rest_router().with_state(()))
        .merge(mcp::router(state.tools.clone()))
        .merge(swagger_ui())
        .fallback(not_found)
        .with_state(state);
    // 旧ホスト（*.herokuapp.com / www.）の GET を PUBLIC_BASE_URL へ 301。未設定なら何もしない。
    // serve_web は 127.0.0.1 でしか受けないので、ここ（本番側）だけに掛ける。
    let canonical = legacy_host_redirect::CanonicalBase::from_env();
    let origin_secret = origin_secret::OriginSecret::from_env();
    // origin_secret は *.herokuapp.com 宛てを対象外にして旧ホストの層に任せるので、
    // 旧ホストの層が無いまま ORIGIN_SECRET だけ有効だと herokuapp 経由で素通りになる。起動時に止める。
    if let Err(message) = check_origin_layers(origin_secret.is_some(), canonical.is_some()) {
        panic!("{message}");
    }
    if let Some(canonical) = canonical {
        app = app.layer(axum::middleware::from_fn_with_state(
            Arc::new(canonical),
            legacy_host_redirect::redirect_legacy_host,
        ));
    }
    // Cloudflare を通ったかを X-Origin-Secret で確かめる（一番外側）。ORIGIN_SECRET 未設定なら何もしない。
    if let Some(origin_secret) = origin_secret {
        app = app.layer(axum::middleware::from_fn_with_state(
            Arc::new(origin_secret),
            origin_secret::check_origin_secret,
        ));
    }
    let port = std::env::var("PORT")
        .unwrap_or_else(|_| "3000".to_string())
        .parse::<u16>()
        .expect("PORT must be a number");
    let address = std::net::SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(address).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

/// ORIGIN_SECRET が有効なのに旧ホストの層（PUBLIC_BASE_URL）が無い構成を弾く。
fn check_origin_layers(
    origin_secret_enabled: bool,
    canonical_base_enabled: bool,
) -> Result<(), &'static str> {
    if origin_secret_enabled && !canonical_base_enabled {
        return Err(
            "ORIGIN_SECRET が設定されていますが PUBLIC_BASE_URL が未設定または不正です。*.herokuapp.com 宛てが Cloudflare を素通りするので、PUBLIC_BASE_URL を正しく設定してください",
        );
    }
    Ok(())
}

async fn not_found() -> (StatusCode, &'static str) {
    (StatusCode::NOT_FOUND, "404 Not Found")
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    #[test]
    fn plain_http_only_for_localhost_and_ip_hosts() {
        for host in [
            "localhost:3000",
            "127.0.0.1:3000",
            "192.168.11.39:3000",
            "[::1]:3000",
            "10.0.0.5",
        ] {
            assert!(is_plain_http_host(host), "{host}");
        }
        for host in [
            "astesiabot.com",
            "discordbot-riseicalculator.herokuapp.com",
            "localhost.example.com",
        ] {
            assert!(!is_plain_http_host(host), "{host}");
        }
    }

    async fn get_html(path: &str) -> String {
        let response = web_ui_router::<()>()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("host", "example.com")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        String::from_utf8(bytes.to_vec()).unwrap()
    }

    /// templates_shared/head_icons.html を include し忘れたページが無いこと。
    #[tokio::test]
    async fn every_page_links_site_icons() {
        for path in [
            "/",
            "/WLBatterySimulator",
            "/EFRecipeCalculator",
            "/LodChestSolver",
            "/LodChestSolver/en",
            "/FrameKillCalculator",
            "/ArknightsMCP",
            "/HitsujiOmikuji",
        ] {
            let html = get_html(path).await;
            let head = &html[..html.find("</head>").expect(path)];
            assert!(
                head.contains(r#"<link rel="icon" href="/favicon.svg""#),
                "{path}"
            );
            assert!(
                head.contains(r#"<link rel="apple-touch-icon" href="/apple-touch-icon.png">"#),
                "{path}"
            );
            assert!(
                head.contains(r#"<link rel="manifest" href="/site.webmanifest">"#),
                "{path}"
            );
        }
    }

    /// Swagger UI の画面と OpenAPI の JSON が出ること（utoipa を上げたときの確認用）。
    #[tokio::test]
    async fn swagger_ui_serves_openapi() {
        let app = || Router::<()>::new().merge(swagger_ui());
        let response = app()
            .oneshot(Request::builder().uri("/docs").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert!(response.status().is_redirection(), "{}", response.status());
        assert_eq!(response.headers()[header::LOCATION], "/docs/");
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/docs/")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let response = app()
            .oneshot(
                Request::builder()
                    .uri("/api-docs/openapi.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert!(doc["paths"]["/recruitment/"]["post"].is_object(), "{doc}");
        for schema in ["OcrRawData", "TagReplyData", "ShortcutUpdate"] {
            assert!(doc["components"]["schemas"][schema].is_object(), "{schema}");
        }
    }

    fn headers_with(host: &str, proto: Option<&str>) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, host.parse().unwrap());
        if let Some(proto) = proto {
            headers.insert("x-forwarded-proto", proto.parse().unwrap());
        }
        headers
    }

    #[test]
    fn base_url_takes_scheme_from_forwarded_proto_or_host() {
        // PUBLIC_BASE_URL が設定された環境では確かめられない
        if std::env::var("PUBLIC_BASE_URL").is_ok() {
            return;
        }
        assert_eq!(
            base_url(&headers_with("example.com", Some("https, http"))),
            "https://example.com"
        );
        assert_eq!(
            base_url(&headers_with("localhost:3000", None)),
            "http://localhost:3000"
        );
        assert_eq!(
            base_url(&headers_with("astesiabot.com", None)),
            "https://astesiabot.com"
        );
    }

    async fn get_response(path: &str) -> axum::response::Response {
        web_ui_router::<()>()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("host", "example.com")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn trailing_slash_redirects_to_slashless_path() {
        for path in [
            "/WLBatterySimulator",
            "/EFRecipeCalculator",
            "/LodChestSolver",
            "/FrameKillCalculator",
        ] {
            let response = get_response(&format!("{path}/")).await;
            assert_eq!(response.status(), StatusCode::PERMANENT_REDIRECT, "{path}");
            assert_eq!(response.headers()[header::LOCATION], path);
        }
    }

    #[tokio::test]
    async fn robots_and_sitemap_cover_crawler_contract() {
        let robots = get_html("/robots.txt").await;
        for line in [
            "Disallow: /docs
",
            "Disallow: /api-docs/
",
            "Disallow: /health
",
            "Disallow: /api/
",
            "Disallow: /mcp
",
            "Disallow: /recruitment/
",
            "Sitemap: https://example.com/sitemap.xml
",
        ] {
            assert!(robots.contains(line), "{line}");
        }
        let sitemap = get_html("/sitemap.xml").await;
        for path in [
            "/",
            "/LodChestSolver",
            "/LodChestSolver/en",
            "/WLBatterySimulator",
            "/EFRecipeCalculator",
            "/FrameKillCalculator",
            "/ArknightsMCP",
        ] {
            assert!(
                sitemap.contains(&format!("<loc>https://example.com{path}</loc>")),
                "{path}"
            );
        }
        for link in [
            r#"hreflang="ja" href="https://example.com/LodChestSolver""#,
            r#"hreflang="en" href="https://example.com/LodChestSolver/en""#,
            r#"hreflang="x-default" href="https://example.com/LodChestSolver""#,
        ] {
            assert_eq!(sitemap.matches(link).count(), 2, "{link}");
        }
    }

    /// 横長OGPを持たないページは正方形アイコンを絶対URLで og:image にする。
    #[tokio::test]
    async fn pages_without_own_ogp_use_square_icon() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "example.com".parse().unwrap());
        let base = base_url(&headers);
        for path in [
            "/WLBatterySimulator",
            "/EFRecipeCalculator",
            "/LodChestSolver",
            "/LodChestSolver/en",
            "/FrameKillCalculator",
            "/ArknightsMCP",
        ] {
            let html = get_html(path).await;
            assert!(
                html.contains(&format!(
                    r#"<meta property="og:image" content="{base}/icon-512.png">"#
                )),
                "{path}"
            );
            assert!(
                html.contains(r#"<meta name="twitter:card" content="summary">"#),
                "{path}"
            );
        }
        let home = get_html("/").await;
        assert!(home.contains(&format!(
            r#"<meta property="og:image" content="{base}/static/ogp.png">"#
        )));
        assert!(!home.contains("icon-512.png"));
    }
}

#[cfg(test)]
mod origin_layer_tests {
    use super::check_origin_layers;

    #[test]
    fn origin_secret_without_canonical_base_is_rejected() {
        assert!(check_origin_layers(true, false).is_err());
    }

    #[test]
    fn other_combinations_are_accepted() {
        assert!(check_origin_layers(true, true).is_ok());
        assert!(check_origin_layers(false, true).is_ok());
        assert!(check_origin_layers(false, false).is_ok());
    }
}
