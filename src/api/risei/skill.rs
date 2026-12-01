//! skill の配布（`GET /api/risei/skill.zip`）。

use crate::api::rest_common::skill_zip_response;
use axum::response::Response;
use axum::routing::get;
use axum::Router;

pub const SKILL_ZIP_PATH: &str = "/api/risei/skill.zip";

/// zip内のフォルダ名(=skill名)。展開してそのまま`.claude/skills/`に置ける形にする。
const SKILL_NAME: &str = "arknights-risei-api";

pub(super) const SKILL_MD_PATH: &str = "src/api/risei_skill/SKILL.md";

/// skill配布(`GET /api/risei/skill.zip`)だけのルーター。状態に依存しないので
/// `web_ui_router()`に載せる。`/api/risei`の他のルート([`router`])とはパスが重ならない
/// (静的パスはnestのワイルドカードより優先される)。
pub fn skill_router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new().route(SKILL_ZIP_PATH, get(skill_zip))
}

async fn skill_zip() -> Response {
    skill_zip_response(SKILL_NAME, SKILL_MD_PATH)
}
