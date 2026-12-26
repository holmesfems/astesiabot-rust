//! 新年の小さな遊び「未座おみくじ」。269F後に爆発するスキルを先読みで押し、
//! 最後の羊が門を出た瞬間にどれだけ近づけたかで今年の運勢が決まる。
//!
//! 遊びも判定もブラウザだけで済ませ、サーバーは何も受け取らず、何も残さない。
//! 盤面・判定・運勢の文章は `static/story/omikuji_rules.js` だけに書く。
//! トップの入口は `in_season` の間だけ出る。ページはいつでも開ける（配ったリンクを切らさない）。

use std::sync::LazyLock;

use askama::Template;
use axum::http::HeaderMap;
use axum::response::Html;
use chrono::{DateTime, Datelike, Utc};
use chrono_tz::Asia::Tokyo;

use super::{encode_font_text, ASSETS, STORY_DIR};

pub(super) const PATH: &str = "/HitsujiOmikuji";

/// 未年
const YEAR: i32 = 2027;
/// 小正月まで
const LAST_DAY_OF_JANUARY: u32 = 15;

/// トップに入口を出す期間か（日本時間の元日から小正月まで）。
pub(super) fn in_season(now: DateTime<Utc>) -> bool {
    let day = now.with_timezone(&Tokyo).date_naive();
    day.year() == YEAR && day.month() == 1 && day.day() <= LAST_DAY_OF_JANUARY
}

#[derive(Template)]
#[template(path = "home_omikuji.html")]
struct OmikujiTemplate<'a> {
    base: String,
    assets: &'static str,
    font_text: &'a str,
}

fn render(base: String, font_text: &str) -> String {
    OmikujiTemplate {
        base,
        assets: &ASSETS,
        font_text,
    }
    .render()
    .unwrap()
}

/// 運勢の文章と操作中のひとことは JS が出すので、その文字もフォントに入れる。
static FONT_TEXT: LazyLock<String> = LazyLock::new(|| {
    let mut text = render(String::new(), "");
    for file in ["omikuji_rules.js", "omikuji_field.js", "omikuji.js"] {
        text += &std::fs::read_to_string(format!("{STORY_DIR}/{file}")).unwrap_or_default();
    }
    encode_font_text(&text)
});

pub(super) async fn index(headers: HeaderMap) -> Html<String> {
    Html(render(crate::api::base_url(&headers), &FONT_TEXT))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn season_runs_from_new_year_to_koshogatsu_in_japan() {
        let at = |s: &str| in_season(s.parse().unwrap());
        assert!(!at("2026-12-31T23:59:59+09:00"));
        assert!(at("2027-01-01T00:00:00+09:00"));
        assert!(at("2027-01-15T23:59:59+09:00"));
        assert!(!at("2027-01-16T00:00:00+09:00"));
        assert!(!at("2028-01-05T12:00:00+09:00"));
    }

    #[tokio::test]
    async fn page_stands_alone() {
        let mut headers = HeaderMap::new();
        headers.insert("host", "example.com".parse().unwrap());
        let Html(html) = index(headers).await;
        for part in [
            r#"<link rel="canonical" href="https://example.com/HitsujiOmikuji">"#,
            r#"<meta name="robots" content="noindex">"#,
            r#"href="/""#,
        ] {
            assert!(html.contains(part), "{part}");
        }
        for file in ["story.css", "omikuji.css", "omikuji.js"] {
            assert!(html.contains(&format!("{}/{file}", *ASSETS)), "{file}");
        }
    }

    /// JS だけが出す文字も、頼むフォントに入っていること。
    #[test]
    fn font_covers_the_fortunes() {
        for c in ["凶", "橙", "撃", "写"] {
            let encoded: String = c.bytes().map(|b| format!("%{b:02X}")).collect();
            assert!(FONT_TEXT.contains(&encoded), "{c}");
        }
    }
}
