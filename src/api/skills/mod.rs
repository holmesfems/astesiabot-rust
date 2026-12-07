//! 配布するスキル（リポジトリの `skills/<名前>/`）の zip を返す（`GET /skills/<名前>.zip`）。
//!
//! zip はバイナリに埋め込んだ元のファイルからメモリで作る。Heroku は実行時に書いたファイルが
//! 再起動で消えるので、作った zip を置いておかない。元と zip がずれることもない。

use axum::extract::Path;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{routing::get, Router};
use std::io::{Cursor, Write};
use std::sync::OnceLock;

#[cfg(test)]
mod tests;

pub struct Skill {
    pub name: &'static str,
    /// zip の中でのスキルのフォルダからの相対パスと中身。
    pub files: &'static [(&'static str, &'static [u8])],
}

macro_rules! skill_file {
    ($skill:literal, $path:literal) => {
        (
            $path,
            include_bytes!(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/skills/",
                $skill,
                "/",
                $path
            )) as &[u8],
        )
    };
}

/// ファイルを足したら、ここにも足す（足し忘れはテストが元のフォルダと比べて見つける）。
pub const SKILLS: &[Skill] = &[Skill {
    name: "arknights-base-shift",
    files: &[
        skill_file!("arknights-base-shift", "SKILL.md"),
        skill_file!("arknights-base-shift", "references/base-rules.md"),
        skill_file!("arknights-base-shift", "references/trading-orders.md"),
        skill_file!("arknights-base-shift", "scripts/search.py"),
        skill_file!("arknights-base-shift", "scripts/example_model.py"),
        skill_file!("arknights-base-shift", "scripts/trade.py"),
        skill_file!("arknights-base-shift", "scripts/unpromoted_page.py"),
        skill_file!("arknights-base-shift", "scripts/storage.py"),
        skill_file!("arknights-base-shift", "assets/unpromoted.html"),
    ],
}];

pub fn zip_path(name: &str) -> String {
    format!("/skills/{name}.zip")
}

/// claude.ai のスキルのアップロードは、zip の一番上にスキルのフォルダがある形を受け付ける。
fn build_zip(skill: &Skill) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    // 日時を固定して、同じ中身なら同じ zip にする
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .last_modified_time(zip::DateTime::default());
    for (path, bytes) in skill.files {
        zip.start_file(format!("{}/{path}", skill.name), options)
            .expect("zip の項目を作れない");
        zip.write_all(bytes).expect("zip に書けない");
    }
    zip.finish().expect("zip を閉じられない").into_inner()
}

fn zip_bytes(index: usize) -> &'static [u8] {
    static CACHE: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
    &CACHE.get_or_init(|| SKILLS.iter().map(build_zip).collect())[index]
}

async fn download(Path(file): Path<String>) -> Response {
    let found = file
        .strip_suffix(".zip")
        .and_then(|name| SKILLS.iter().position(|s| s.name == name));
    let Some(index) = found else {
        return (StatusCode::NOT_FOUND, "not found").into_response();
    };
    (
        [
            (header::CONTENT_TYPE, "application/zip".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{file}\""),
            ),
        ],
        zip_bytes(index),
    )
        .into_response()
}

/// 状態が要らないので web_ui_router に載せる。
pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new().route("/skills/{file}", get(download))
}
