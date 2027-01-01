//! サイトのトップページ（星図の物語）。F鯖（アークナイツDiscordサーバー）とアステシアちゃんbotの
//! 紹介、各ツールへの入口を、12の星座の場面にまとめる。
//!
//! 日本語のみ・1URL（`/`）。LodChestSolverのような言語別URL分割はしない。
//! F鯖向けの案内が主目的で、汎用ツールのようにクローラへ多言語を見せる必要が薄いため。
//!
//! 文章とリンクはここの `SCENES` だけに書き、場面・目次・一覧をテンプレートがここから作る。
//! 挿絵の星の座標と環の印は `static/story/scenes.js`（並び順は揃える。テストが確かめる）。

mod omikuji;

use std::collections::BTreeSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::LazyLock;

use askama::Template;
use axum::http::{HeaderMap, Uri};
use axum::response::{Html, Redirect};
use axum::routing::get;
use axum::Router;
use tower_http::services::ServeDir;

const STATIC_DIR: &str = "src/api/home/static";
const STORY_DIR: &str = "src/api/home/static/story";

struct Link {
    label: &'static str,
    href: &'static str,
}

impl Link {
    /// サイトの外へ出るもの（ショートカットの入手は iCloud へ飛ぶ）は別のタブで開く。
    fn leaves_site(&self) -> bool {
        self.href.starts_with("http") || self.href.starts_with("/shortcut/")
    }
}

struct Scene {
    id: &'static str,
    /// 星座の名前（大見出し）
    name: &'static str,
    /// 環の横の目次に出す短い名前
    short: &'static str,
    tool: &'static str,
    /// 電波の一行。改行位置の `<br>` `<wbr>` を含む HTML
    omen: &'static str,
    /// ふつうの言葉の説明
    about: &'static str,
    /// 無い場面（出典）はボタンで札を開く
    link: Option<Link>,
    sub: Option<Link>,
}

impl Scene {
    /// 見出しの大きさを字数で決めるため
    fn name_len(&self) -> usize {
        self.name.chars().count()
    }
}

const fn link(label: &'static str, href: &'static str) -> Option<Link> {
    Some(Link { label, href })
}

static SCENES: [Scene; 12] = [
    Scene {
        id: "astrologer",
        name: "占星術師座",
        short: "アステシアちゃん",
        tool: "アステシアちゃんbot",
        omen: "星はすべてを知っている。<br>知らないことは、<wbr>たいてい計算中だ",
        about: "F鯖での日々を支える案内役bot",
        link: link(
            "GitHubで見る",
            "https://github.com/holmesfems/astesiabot-rust",
        ),
        sub: None,
    },
    Scene {
        id: "crier",
        name: "求人座",
        short: "公開求人",
        tool: "公開求人ショートカット",
        omen: "タグは五つ。<br>運命は、ひとつ",
        about: "iOSからワンクリックで公開求人検索",
        link: link("ショートカットを入手", "/shortcut/recruitment"),
        sub: link(
            "Apple Intelligence 非対応の機種はこちら",
            "/shortcut/recruitment-lite",
        ),
    },
    Scene {
        id: "watchman",
        name: "時守座",
        short: "理性タイマー",
        tool: "理性タイマーショートカット",
        omen: "理性は必ず満ちる。<br>ただし、<wbr>あなたが眠ったころに",
        about: "iOSで理性満タンになる瞬間をお知らせ",
        link: link(
            "ショートカットを入手",
            "https://www.icloud.com/shortcuts/a203881800bd4de18f49c823dc306b47",
        ),
        sub: None,
    },
    Scene {
        id: "fencer",
        name: "剣士座",
        short: "ダメージ計算",
        tool: "星詠みの作戦室",
        omen: "その一突きは、<wbr>すでに星に記されている",
        about: "編成とバフを選んでダメージと撃破の成否を計算",
        link: link("作戦室を開く", "/FrameKillCalculator"),
        sub: None,
    },
    Scene {
        id: "librarian",
        name: "司書座",
        short: "データ検索MCP",
        tool: "アークナイツデータ検索MCP（Claude用）",
        omen: "問えば、星は数字で答える。<br>記憶で答える者を<wbr>信じるな",
        about: "理性効率・育成コスト・性能・敵のステータスをClaudeから直接検索",
        link: link("使い方を見る", "/ArknightsMCP"),
        sub: link(
            "AIと危機契約920点に挑んだ記録",
            "https://github.com/holmesfems/arknights-agent-lab/blob/main/experiments/2026-12-11_cc-bokusen-shokaku/README.md",
        ),
    },
    Scene {
        id: "bearer",
        name: "蓄電者座",
        short: "武陵発電",
        tool: "武陵発電計算機",
        omen: "電池は嘘をつかない。<br>嘘をつくのは、<wbr>いつも需要のほうだ",
        about: "武陵ステージの発電制御を最適化",
        link: link("計算機を開く", "/WLBatterySimulator"),
        sub: None,
    },
    Scene {
        id: "alchemist",
        name: "錬金術師座",
        short: "レシピ計算機",
        tool: "ENDFIELDレシピ計算機",
        omen: "すべての資材は、<br>ひとつの原料から始まり、<br>ひとつの不足で終わる",
        about: "エンドフィールドの資材レシピを計算",
        link: link("計算機を開く", "/EFRecipeCalculator"),
        sub: None,
    },
    Scene {
        id: "pirate",
        name: "海賊座",
        short: "宝箱ソルバー",
        tool: "幽霊船宝箱ソルバー",
        omen: "開けるべき箱は、<br>最後に開ける箱ではない",
        about: "レジェンド オブ ドラグーンの幽霊船宝箱を解く",
        link: link("ソルバーを開く", "/LodChestSolver"),
        sub: None,
    },
    Scene {
        id: "orator",
        name: "弁士座",
        short: "AI解説スタジオ",
        tool: "AI解説スタジオ",
        omen: "台本も声も、星がくれる。<br>締切だけが、<wbr>人間のものだ",
        about: "台本・声・演出をClaudeと作る解説動画の編集アプリ",
        link: link(
            "GitHubで見る",
            "https://github.com/holmesfems/ai-kaisetsu-studio",
        ),
        sub: None,
    },
    Scene {
        id: "petter",
        name: "蟹撫座",
        short: "なでなでMod",
        tool: "ClawdなでなでMod",
        omen: "働く蟹を撫でよ。<br>仕事は速くならないが、<br>心は凪ぐ",
        about: "Claude Codeでお仕事中になでなで",
        link: link("GitHubで見る", "https://github.com/holmesfems/clawd-parade"),
        sub: None,
    },
    Scene {
        id: "mackerel",
        name: "鯖座",
        short: "F鯖",
        tool: "F鯖（フレーム鯖）",
        omen: "二千の鱗がひしめき、<br>一フレームを競っている",
        about: "約2000人規模のアークナイツ Discordサーバー。高速周回の情報共有・初心者支援・雑談",
        link: link("Discordに参加する", "https://discord.gg/arknightsflame"),
        sub: None,
    },
    Scene {
        id: "scribe",
        name: "写字生座",
        short: "出典",
        tool: "出典・注意書き",
        omen: "この星図は、<br>よその星々を借りて<wbr>描かれている",
        about: "データの出典・ライセンス・連絡先",
        link: None,
        sub: None,
    },
];

#[derive(Template)]
#[template(path = "home_index.html")]
struct IndexTemplate<'a> {
    base: String,
    scenes: &'static [Scene],
    /// 版つきの配信元（例 `/home-story/1a2b3c4d`）
    assets: &'static str,
    /// Web フォントに要る文字を `%XX` で並べたもの
    font_text: &'a str,
    /// 新年のおみくじ（`omikuji.rs`）への入口を出すか
    omikuji: bool,
}

/// 配信する JS・CSS・挿絵の中身から作る版。更新したときに、ブラウザや Cloudflare に残った
/// 古いファイルと新しいファイルが混ざらないよう URL に入れる。
static ASSETS: LazyLock<String> = LazyLock::new(|| {
    fn walk(dir: &std::path::Path, hasher: &mut DefaultHasher) {
        let mut paths: Vec<_> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                walk(&path, hasher);
            } else {
                path.hash(hasher);
                std::fs::read(&path).unwrap_or_default().hash(hasher);
            }
        }
    }
    let mut hasher = DefaultHasher::new();
    walk(std::path::Path::new(STORY_DIR), &mut hasher);
    format!("/home-story/{:016x}", hasher.finish())
});

fn render(base: String, font_text: &str, omikuji: bool) -> String {
    IndexTemplate {
        base,
        scenes: &SCENES,
        assets: &ASSETS,
        font_text,
        omikuji,
    }
    .render()
    .unwrap()
}

/// 日本語フォントは全部読むと重いので、ページに出てくる文字だけを `text=` で頼む。
/// 一度組み立てた HTML から文字を集めるので、文章を直しても字が欠けない。
static FONT_TEXT: LazyLock<String> =
    LazyLock::new(|| encode_font_text(&render(String::new(), "", true)));

fn encode_font_text(text: &str) -> String {
    let chars: BTreeSet<char> = text
        .chars()
        .filter(|c| !c.is_control())
        .chain(' '..='~')
        .collect();
    let mut encoded = String::new();
    for byte in chars.into_iter().collect::<String>().bytes() {
        encoded.push_str(&format!("%{byte:02X}"));
    }
    encoded
}

async fn index(headers: HeaderMap, uri: Uri) -> Html<String> {
    // `?omikuji` 付きなら期間の外でも入口を出す（確認用）
    let omikuji = uri.query() == Some("omikuji") || omikuji::in_season(chrono::Utc::now());
    Html(render(super::base_url(&headers), &FONT_TEXT, omikuji))
}

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/", get(index))
        .route(omikuji::PATH, get(omikuji::index))
        // 公開前の確認に使っていた URL。配ったリンクが切れないように
        .route("/HomeStory", get(|| async { Redirect::permanent("/") }))
        .nest_service("/static", ServeDir::new(STATIC_DIR))
        // 版は見ない。更新の前に開いたページが、あとから挿絵を取りに来ても返せるように
        .nest_service("/home-story/{version}", ServeDir::new(STORY_DIR))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    async fn get_text(uri: &str) -> (StatusCode, String) {
        let response = router::<()>()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    /// JS が動かなくても、場面・目次・一覧の全部が HTML にあること。
    #[tokio::test]
    async fn every_scene_is_in_the_html() {
        let (status, html) = get_text("/").await;
        assert_eq!(status, StatusCode::OK);
        assert!(!html.contains("noindex"));
        for s in &SCENES {
            assert!(html.contains(&format!(r#"id="{}""#, s.id)), "{}", s.id);
            assert_eq!(
                html.matches(&format!(r##"href="#{}""##, s.id)).count(),
                2,
                "目次と一覧: {}",
                s.id
            );
            assert!(html.contains(s.about), "{}", s.id);
            for l in s.link.iter().chain(&s.sub) {
                assert!(
                    html.contains(&format!(r#"href="{}""#, l.href)),
                    "{}",
                    l.href
                );
            }
        }
    }

    /// 入口は1つだけで、確認用の `?omikuji` でも出ること。
    #[tokio::test]
    async fn omikuji_entrance_can_be_previewed() {
        let (_, html) = get_text("/?omikuji").await;
        let href = format!(r#"href="{}""#, omikuji::PATH);
        assert_eq!(html.matches(&href).count(), 1);
        assert!(!render(String::new(), "", false).contains(&href));
    }

    /// サイトの案内として欠かせない行き先と、データの出典・連絡先が載っていること。
    #[tokio::test]
    async fn links_every_destination_and_credit() {
        let (_, html) = get_text("/").await;
        for href in [
            "https://discord.gg/arknightsflame",
            "https://github.com/holmesfems/astesiabot-rust",
            "/shortcut/recruitment",
            "/shortcut/recruitment-lite",
            "https://www.icloud.com/shortcuts/a203881800bd4de18f49c823dc306b47",
            "/FrameKillCalculator",
            "/ArknightsMCP",
            "/WLBatterySimulator",
            "/EFRecipeCalculator",
            "/LodChestSolver",
            "https://github.com/holmesfems/ai-kaisetsu-studio",
            "https://github.com/holmesfems/clawd-parade",
            "https://penguin-stats.io/",
            "https://creativecommons.org/licenses/by-nc/4.0/deed.ja",
            "https://github.com/Kengxxiao/ArknightsGameData",
            "https://github.com/ArknightsAssets/ArknightsGamedata",
            "https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50",
            "https://opensource.org/license/mit/",
            "https://www.youtube.com/holmesfems",
            "https://x.com/holmesfems",
            "mailto:holmesfems@gmail.com",
        ] {
            assert!(html.contains(&format!(r#"href="{href}""#)), "{href}");
        }
        assert!(html.contains("非公式のファンサイト"));
    }

    /// 検索と SNS のカードに要る情報が、アクセスされたホストの絶対 URL で出ること。
    #[tokio::test]
    async fn head_describes_the_site() {
        let request = Request::builder()
            .uri("/")
            .header("host", "example.com")
            .header("x-forwarded-proto", "https")
            .body(Body::empty())
            .unwrap();
        let response = router::<()>().oneshot(request).await.unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let html = String::from_utf8(bytes.to_vec()).unwrap();
        for part in [
            r#"<link rel="canonical" href="https://example.com/">"#,
            r#"<meta property="og:image" content="https://example.com/static/ogp.png">"#,
            r#"<meta name="twitter:card" content="summary_large_image">"#,
            r#"<script type="application/ld+json">"#,
            "<h1>アステシアちゃんbot</h1>",
        ] {
            assert!(html.contains(part), "{part}");
        }
    }

    #[tokio::test]
    async fn preview_url_goes_to_the_top() {
        let response = router::<()>()
            .oneshot(
                Request::builder()
                    .uri("/HomeStory")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PERMANENT_REDIRECT);
        assert_eq!(response.headers()["location"], "/");
    }

    #[tokio::test]
    async fn static_files_are_served() {
        for uri in [
            "/static/opening.js",
            "/static/stars.json",
            "/static/zodiac_lines.json",
            "/static/ogp.png",
        ] {
            assert_eq!(get_text(uri).await.0, StatusCode::OK, "{uri}");
        }
    }

    /// 挿絵の座標（scenes.js）と文章（SCENES）の並びが同じで、挿絵が配られていること。
    #[tokio::test]
    async fn scenes_match_the_figures() {
        let (_, js) = get_text(&format!("{}/scenes.js", *ASSETS)).await;
        let ids: Vec<_> = js
            .split("    id: \"")
            .skip(1)
            .map(|s| s.split('"').next().unwrap())
            .collect();
        assert_eq!(ids, SCENES.iter().map(|s| s.id).collect::<Vec<_>>());
        for id in ids {
            let (status, _) = get_text(&format!("{}/figures/{id}.webp", *ASSETS)).await;
            assert_eq!(status, StatusCode::OK, "{id}");
        }
        let (status, _) = get_text("/home-story/old-version/story.js").await;
        assert_eq!(status, StatusCode::OK, "古い版の URL でも返す");
    }
}
