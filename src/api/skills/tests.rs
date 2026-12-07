use super::*;
use axum::body::Body;
use axum::http::Request;
use std::collections::BTreeSet;
use std::io::Read;
use tower::ServiceExt;

/// 元のフォルダのファイル（Python のキャッシュは除く）。
fn files_on_disk(skill: &str) -> BTreeSet<String> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("skills")
        .join(skill);
    let mut out = BTreeSet::new();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                if path.file_name().unwrap() != "__pycache__" {
                    stack.push(path);
                }
            } else {
                let rel = path.strip_prefix(&root).unwrap();
                out.insert(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    out
}

#[test]
fn embedded_files_match_the_skill_folder() {
    for skill in SKILLS {
        let embedded: BTreeSet<String> = skill.files.iter().map(|(p, _)| p.to_string()).collect();
        assert_eq!(
            embedded,
            files_on_disk(skill.name),
            "{} の SKILLS を元のフォルダに合わせる",
            skill.name
        );
    }
}

#[test]
fn zip_has_the_skill_folder_at_the_top_and_the_same_bytes() {
    for (i, skill) in SKILLS.iter().enumerate() {
        let mut archive = zip::ZipArchive::new(Cursor::new(zip_bytes(i))).unwrap();
        assert_eq!(archive.len(), skill.files.len());
        for (path, bytes) in skill.files {
            let mut entry = archive.by_name(&format!("{}/{path}", skill.name)).unwrap();
            let mut got = Vec::new();
            entry.read_to_end(&mut got).unwrap();
            assert_eq!(&got, bytes, "{path}");
        }
        let skill_md = std::str::from_utf8(skill.files[0].1).unwrap();
        assert!(
            skill_md.starts_with("---\nname: ") || skill_md.starts_with("---\r\nname: "),
            "SKILL.md は先頭に name の frontmatter が要る"
        );
    }
}

#[test]
fn zip_is_the_same_every_time() {
    assert_eq!(build_zip(&SKILLS[0]), build_zip(&SKILLS[0]));
}

#[tokio::test]
async fn download_route_serves_the_zip_and_404s_unknown_names() {
    let app = router::<()>();
    let res = app
        .clone()
        .oneshot(
            Request::get(zip_path("arknights-base-shift"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers()[header::CONTENT_TYPE], "application/zip");
    assert!(res.headers()[header::CONTENT_DISPOSITION]
        .to_str()
        .unwrap()
        .contains("arknights-base-shift.zip"));

    for path in [
        "/skills/nothing.zip",
        "/skills/arknights-base-shift",
        "/skills/arknights-base-shift.tar",
    ] {
        let res = app
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
    }
}
