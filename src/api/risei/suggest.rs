//! 間違った入力への候補（did_you_mean）。

use super::params::ApiError;
use super::spec::{EVENTS, STAGES};
pub(super) use crate::api::rest_common::suggest;
use crate::engine::risei_calculator_engine::{RiseiCalculatorEngine, Server};
use axum::http::StatusCode;

#[derive(Clone, Copy, PartialEq)]
pub(super) enum StageKind {
    Main,
    Event,
}

/// ステージが見つからなかったときの404。候補は常に大陸版(最も先行していてステージ数が
/// 最多。Discordのオートコンプリートと同じ)から出す。恒常/イベントを取り違えている場合は
/// 正しい方のエンドポイントを`hint`で案内する。
pub(super) async fn stage_not_found(
    engine: &RiseiCalculatorEngine,
    stage: &str,
    kind: StageKind,
    msg: String,
) -> ApiError {
    let snapshot = engine.snapshot(Server::Mainland).await;
    let info = &snapshot.stage_info;
    let (own, other) = match kind {
        StageKind::Main => (&info.main_code_to_stage, &info.event_code_to_stage),
        StageKind::Event => (&info.event_code_to_stage, &info.main_code_to_stage),
    };
    let mut error = ApiError::new(StatusCode::NOT_FOUND, msg).with(
        "did_you_mean",
        suggest(stage, own.keys().map(String::as_str)),
    );
    let found_in_other = match kind {
        StageKind::Main => !snapshot.search_event_stage(stage).is_empty(),
        StageKind::Event => !snapshot.search_main_stage(stage).is_empty(),
    };
    if found_in_other {
        let (label, path) = match kind {
            StageKind::Main => ("イベントステージ", EVENTS.path),
            StageKind::Event => ("恒常ステージ", STAGES.path),
        };
        error = error.with(
            "hint",
            format!("「{stage}」は{label}にあります: {path}?stage={stage}"),
        );
    } else if !other.is_empty() {
        let other_suggestions = suggest(stage, other.keys().map(String::as_str));
        if !other_suggestions.is_empty() {
            let label = match kind {
                StageKind::Main => "did_you_mean_event",
                StageKind::Event => "did_you_mean_main",
            };
            error = error.with(label, other_suggestions);
        }
    }
    error
}
