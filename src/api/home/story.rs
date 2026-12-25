//! 星図の物語（ホームの新しい案）の確認用ページ `/HomeStory`。
//!
//! 文章とリンクはここの `SCENES` だけに書き、場面・目次・一覧をテンプレートがここから作る。
//! 挿絵の星の座標と環の印は `static/story/scenes.js`（並び順は揃える。テストが確かめる）。
//! 検索には載せない（noindex・sitemap に書かない）。

use std::collections::BTreeSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::LazyLock;

use askama::Template;
use axum::response::Html;
use axum::routing::get;
use axum::Router;
use tower_http::services::ServeDir;

const STATIC_DIR: &str = "src/api/home/static/story";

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
        short: "FK計算機",
        tool: "フレームキル計算機",
        omen: "その一突きは、<wbr>すでに星に記されている",
        about: "スキルダメージが敵を撃破できるか計算",
        link: link("計算機を開く", "/FrameKillCalculator"),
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
        sub: None,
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
#[template(path = "home_story.html")]
struct StoryTemplate {
    scenes: &'static [Scene],
    /// 版つきの配信元（例 `/home-story/1a2b3c4d`）
    assets: &'static str,
    /// Web フォントに要る文字を `%XX` で並べたもの
    font_text: String,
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
    walk(std::path::Path::new(STATIC_DIR), &mut hasher);
    format!("/home-story/{:016x}", hasher.finish())
});

/// 日本語フォントは全部読むと重いので、ページに出てくる文字だけを `text=` で頼む。
/// 一度組み立てた HTML から文字を集めるので、文章を直しても字が欠けない。
static PAGE: LazyLock<String> = LazyLock::new(|| {
    let render = |font_text| {
        StoryTemplate {
            scenes: &SCENES,
            assets: &ASSETS,
            font_text,
        }
        .render()
        .unwrap()
    };
    let chars: BTreeSet<char> = render(String::new())
        .chars()
        .filter(|c| !c.is_control())
        .chain(' '..='~')
        .collect();
    let mut encoded = String::new();
    for byte in chars.into_iter().collect::<String>().bytes() {
        encoded.push_str(&format!("%{byte:02X}"));
    }
    render(encoded)
});

async fn index() -> Html<&'static str> {
    Html(&PAGE)
}

pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/HomeStory", get(index))
        // 版は見ない。更新の前に開いたページが、あとから挿絵を取りに来ても返せるように
        .nest_service("/home-story/{version}", ServeDir::new(STATIC_DIR))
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
        let (status, html) = get_text("/HomeStory").await;
        assert_eq!(status, StatusCode::OK);
        assert!(html.contains(r#"<meta name="robots" content="noindex">"#));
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

    /// 今のトップにあるリンクは、差し替えたときに消えないよう全部ここにもあること。
    #[tokio::test]
    async fn covers_every_link_of_the_current_home() {
        let (_, story) = get_text("/HomeStory").await;
        let home = include_str!("templates/home_index.html");
        let body = &home[home.find("<main>").unwrap()..];
        let links: Vec<_> = body
            .split(r#"<a "#)
            .skip(1)
            .filter_map(|a| a.split(r#"href=""#).nth(1)?.split('"').next())
            .collect();
        assert!(links.len() > 15, "{links:?}");
        let story = story.to_lowercase();
        for l in links {
            assert!(
                story.contains(&format!(r#"href="{}""#, l.to_lowercase())),
                "{l}"
            );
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
