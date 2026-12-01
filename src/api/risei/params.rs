//! 共通のエラー応答とクエリ引数の検証。

use super::spec::{endpoint_usage, EndpointSpec, LISTS};
use super::suggest::suggest;
pub(super) use crate::api::rest_common::{
    check_params, parse_limit, required, truncate, ApiError, ApiResult, Params,
};
use crate::engine::risei_calculator_engine::Server;
use axum::http::StatusCode;
use std::collections::HashMap;

pub(super) fn rfc3339(time: chrono::DateTime<chrono::Utc>) -> String {
    time.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub(super) fn parse_server(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Server, ApiError> {
    match params
        .get("server")
        .map(|v| v.trim().to_ascii_lowercase())
        .as_deref()
    {
        None | Some("") | Some("global") => Ok(Server::Global),
        Some("mainland") => Ok(Server::Mainland),
        Some(other) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("server は global か mainland です: {other}"),
        )
        .with("did_you_mean", suggest(other, ["global", "mainland"]))
        .with("usage", endpoint_usage(endpoint))),
    }
}

pub(super) fn parse_upcoming(params: &HashMap<String, String>) -> Result<bool, ApiError> {
    match params
        .get("upcoming")
        .map(|v| v.trim().to_ascii_lowercase())
        .as_deref()
    {
        None | Some("") | Some("false") => Ok(false),
        Some("true") => Ok(true),
        Some(other) => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("upcoming は true か false です: {other}"),
        )
        .with("usage", endpoint_usage(&LISTS))),
    }
}
