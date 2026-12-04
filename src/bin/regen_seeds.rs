//! outer_source の各情報源のSeed（`data/seed/*.json`）を手動で再生成するツール。
//! main.rs（bot/api本体）とは独立に動く。プロジェクトルートで
//! `cargo run --bin regen_seeds` を実行し、差分を確認してcommit/pushする。
//! Heroku等では実行時のファイル書き込みが揮発するため、Seedはこのツールで
//! 生成してリポジトリに含めておく運用にしている。
//! `cargo run --bin regen_seeds -- enemy_data zones` のようにジョブ名を渡すと、それだけを更新する。
//! `-- --seed-only` なら、実行時に取りに行かず Seed だけで持つ情報源だけ（毎日の自動更新が使う）。

use astesiabot_rust::engine::external_source::SEED_JOBS;

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();

    let mut only: Vec<String> = std::env::args().skip(1).collect();
    let seed_only = only.iter().any(|arg| arg == "--seed-only");
    only.retain(|arg| arg != "--seed-only");
    if let Some(unknown) = only
        .iter()
        .find(|name| !SEED_JOBS.iter().any(|job| job.name == name.as_str()))
    {
        let names: Vec<&str> = SEED_JOBS.iter().map(|job| job.name).collect();
        eprintln!(
            "知らないジョブ名です: {unknown}（使えるのは {}）",
            names.join(", ")
        );
        std::process::exit(2);
    }

    let mut had_failure = false;
    for job in SEED_JOBS
        .iter()
        .filter(|job| only.is_empty() || only.iter().any(|name| name == job.name))
        .filter(|job| !seed_only || job.seed_only)
    {
        print!("[{}] {} を更新中... ", job.name, job.path);
        match (job.update)().await {
            Ok(()) => println!("OK"),
            Err(e) => {
                had_failure = true;
                println!("失敗: {e}");
            }
        }
    }

    if had_failure {
        eprintln!("一部のSeed更新に失敗しました。ネットワーク状況を確認して再実行してください。");
        std::process::exit(1);
    }

    println!("Seedの更新が完了しました。`git status` で差分を確認してcommit/pushしてください。");
}
