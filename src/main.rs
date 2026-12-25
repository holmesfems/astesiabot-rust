use astesiabot_rust::api::{run_api, AppState};
use astesiabot_rust::bot::run_bot;
use astesiabot_rust::bot::services::moderation::ModerationState;
use astesiabot_rust::engine;
use chrono::{FixedOffset, TimeZone, Utc};
use std::sync::Arc;

/// 外部サイト情報の定期再fetchを行う時刻（可用性確保のため、利用者が少ない深夜帯に寄せる）。
const EXTERNAL_SOURCE_REFRESH_HOUR_JST: u32 = 3;

fn jst() -> FixedOffset {
    FixedOffset::east_opt(9 * 3600).expect("valid JST offset")
}

/// 次の JST 3:00 までの Duration。
fn duration_until_next_refresh_jst() -> std::time::Duration {
    let offset = jst();
    let now_jst = Utc::now().with_timezone(&offset);
    let today_3am = offset
        .from_local_datetime(
            &now_jst
                .date_naive()
                .and_hms_opt(EXTERNAL_SOURCE_REFRESH_HOUR_JST, 0, 0)
                .expect("valid time"),
        )
        .single()
        .expect("JST has no DST, always unambiguous");
    let next_3am = if today_3am > now_jst {
        today_3am
    } else {
        today_3am + chrono::Duration::days(1)
    };
    (next_3am - now_jst)
        .to_std()
        .unwrap_or(std::time::Duration::from_secs(1))
}

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();

    // `cargo run -- --debug`: 外部サイトへのfetchを一切行わず、常にSeed
    // （data/seed/*.json）だけを使って起動する（デバッグ版の立ち上げ高速化用）。
    let debug = std::env::args().any(|arg| arg == "--debug");
    if debug {
        println!("[debug] --debug: 外部情報はfetchせずSeedのみ使用します");
    }

    let token = std::env::var("DISCORD_TOKEN").expect("DISCORD_TOKEN not set");

    let moderation = ModerationState::from_env();
    // 外部サイト情報を起動時に一括fetch（失敗時の扱いは Source::load 参照）。
    let external_source =
        Arc::new(engine::external_source::ExternalSourceRegistry::load(debug).await);
    // 求人データは公開求人のプール（external_source）から組み立てる。bot と api で共有し、
    // 日次更新のたびに作り直す（下の refresh ループ）。
    let recruit_engine =
        engine::recruit::RecruitEngine::load(&*external_source.recruit_pool.get().await)
            .expect("求人データのロードに失敗");
    // 理性価値表もここで一括計算（グローバル版・大陸版とも）。
    let risei_calculator = Arc::new(
        engine::risei_calculator_engine::RiseiCalculatorEngine::load_or_seed(&external_source)
            .await
            .expect("理性価値表の初期計算に失敗"),
    );
    let fk_data_search = std::sync::Arc::new(engine::fk_data_search::FkDataSearchEngine::new());
    let uranai = astesiabot_rust::bot::services::uranai::UranaiState::from_env();
    let local_ocr = astesiabot_rust::bot::services::recruit::local_ocr::LocalOcr::from_env();
    let recruit = Arc::new(recruit_engine);
    let tools = astesiabot_rust::api::tool_catalog::ToolInvoker::new(
        &astesiabot_rust::api::tool_catalog::ToolDeps {
            risei: risei_calculator.clone(),
            external_source: external_source.clone(),
            recruit: recruit.clone(),
            fk_data_search: fk_data_search.clone(),
        },
    );
    let state = Arc::new(AppState {
        recruit,
        moderation,
        external_source,
        risei_calculator,
        fk_data_search,
        uranai,
        local_ocr,
        tools,
    });
    let bot_state = state.clone();

    if !debug {
        let refresh_state = state.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(duration_until_next_refresh_jst()).await;
                refresh_state.external_source.refresh_all().await;
            }
        });

        // 理性価値表の定期再計算。リクエスト側(snapshot)は常にキャッシュを読むだけで、
        // 更新はこのループだけが行う（更新と応答の切り分け）。
        let risei_state = state.clone();
        tokio::spawn(async move {
            let interval = engine::risei_calculator_engine::REFRESH_INTERVAL;
            loop {
                tokio::time::sleep(interval).await;
                risei_state
                    .risei_calculator
                    .refresh(&risei_state.external_source)
                    .await;
            }
        });
    }

    println!("astesia-bot rust ready!");

    tokio::select! {
        _ = run_bot(token, bot_state) => {},
        _ = run_api(state) => {},
    }
}
