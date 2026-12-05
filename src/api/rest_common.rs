//! 認証なしで Claude などが叩く REST API（`/api/risei/*`・`/api/enemies/*`）に共通の部品:
//! エンドポイントの定義、エラー応答、クエリ引数の検証、近い候補（did_you_mean）。

use axum::extract::Query;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;

/// 引数の型。REST はどれも文字列で受けるが、MCP のツールの inputSchema はこれで型を付ける。
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum ParamKind {
    Text,
    Integer,
    Number,
    Boolean,
    /// 決まった値のどれか。
    Choice(&'static [&'static str]),
}

pub(crate) struct ParamSpec {
    pub(crate) name: &'static str,
    pub(crate) required: bool,
    pub(crate) description: &'static str,
    pub(crate) kind: ParamKind,
}

pub(crate) struct EndpointSpec {
    pub(crate) path: &'static str,
    pub(crate) description: &'static str,
    pub(crate) params: &'static [ParamSpec],
    /// パスの `{name}` の部分。REST の usage には出さず、MCP のツールの必須引数になる。
    pub(crate) path_params: &'static [ParamSpec],
    /// MCP のツール名。`None` は MCP に出さない（skill.zip のように JSON を返さないもの）。
    pub(crate) mcp_tool: Option<&'static str>,
}

pub(crate) fn endpoint_usage(endpoint: &EndpointSpec) -> Value {
    json!({
        "path": endpoint.path,
        "method": "GET",
        "description": endpoint.description,
        "params": endpoint
            .params
            .iter()
            .map(|p| json!({ "name": p.name, "required": p.required, "description": p.description }))
            .collect::<Vec<_>>(),
    })
}

/// 全エラー共通のJSON応答。
pub(crate) struct ApiError {
    pub(crate) status: StatusCode,
    pub(crate) body: Value,
}

impl ApiError {
    pub(crate) fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            body: json!({ "error": message.into() }),
        }
    }

    pub(crate) fn with(mut self, key: &str, value: impl Serialize) -> Self {
        self.body[key] = json!(value);
        self
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(self.body)).into_response()
    }
}

pub(crate) type ApiResult = Result<Json<Value>, ApiError>;

pub(crate) type Params = Query<HashMap<String, String>>;

pub(crate) fn check_params(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<(), ApiError> {
    let mut unknown: Vec<&String> = params
        .keys()
        .filter(|key| !endpoint.params.iter().any(|p| p.name == key.as_str()))
        .collect();
    if unknown.is_empty() {
        return Ok(());
    }
    unknown.sort();
    let did_you_mean: Vec<String> = unknown
        .iter()
        .flat_map(|key| suggest(key, endpoint.params.iter().map(|p| p.name)))
        .collect();
    Err(ApiError::new(
        StatusCode::BAD_REQUEST,
        format!(
            "未知のクエリ引数です: {}",
            unknown
                .iter()
                .map(|s| s.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    )
    .with("did_you_mean", did_you_mean)
    .with("usage", endpoint_usage(endpoint)))
}

pub(crate) fn required<'a>(
    params: &'a HashMap<String, String>,
    name: &str,
    endpoint: &EndpointSpec,
) -> Result<&'a str, ApiError> {
    match params.get(name).map(|v| v.trim()) {
        Some(v) if !v.is_empty() => Ok(v),
        _ => Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            format!("必須引数 {name} がありません"),
        )
        .with("usage", endpoint_usage(endpoint))),
    }
}

pub(crate) fn parse_limit(
    params: &HashMap<String, String>,
    endpoint: &EndpointSpec,
) -> Result<Option<usize>, ApiError> {
    match params.get("limit").map(|v| v.trim()) {
        None | Some("") => Ok(None),
        Some(v) => match v.parse::<usize>() {
            Ok(n) if n > 0 => Ok(Some(n)),
            _ => Err(ApiError::new(
                StatusCode::BAD_REQUEST,
                format!("limit は1以上の整数です: {v}"),
            )
            .with("usage", endpoint_usage(endpoint))),
        },
    }
}

pub(crate) fn truncate<T>(list: &mut Vec<T>, limit: Option<usize>) {
    if let Some(limit) = limit {
        list.truncate(limit);
    }
}

const MAX_SUGGESTIONS: usize = 5;

/// 近い候補を返す(前方一致が先、残りは編集距離の近い順。上限・重複除去・順序はテストが見る)。
///
/// 入力は認証なしのクエリ/パスそのもので長さに上限が無いため、文字数の差(編集距離の下限)が
/// 閾値を超える候補は編集距離を計算せずに落とす。結果は変わらず、計算量は入力長ではなく
/// 候補側の長さで抑えられる(長大な入力でワーカースレッドを占有させないため)。
pub(crate) fn suggest<'a>(
    input: &str,
    candidates: impl IntoIterator<Item = &'a str>,
) -> Vec<String> {
    let query = input.to_lowercase();
    let query_len = query.chars().count();
    let threshold = (query_len / 2).max(2);
    let mut scored: Vec<(usize, usize, &str)> = candidates
        .into_iter()
        .filter_map(|candidate| {
            let lower = candidate.to_lowercase();
            let distance = if !query.is_empty() && lower.starts_with(&query) {
                0
            } else if query_len.abs_diff(lower.chars().count()) > threshold {
                return None;
            } else {
                levenshtein(&query, &lower)
            };
            (distance <= threshold).then_some((distance, candidate.chars().count(), candidate))
        })
        .collect();
    scored.sort();
    scored.dedup_by(|a, b| a.2 == b.2);
    scored
        .into_iter()
        .take(MAX_SUGGESTIONS)
        .map(|(_, _, c)| c.to_string())
        .collect()
}

fn levenshtein(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            let cost = usize::from(ca != *cb);
            cur[j + 1] = (prev[j] + cost).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}

/// skillのzipをリクエストごとにディスクから組み立てる。
/// SKILL.mdを直しても再ビルド不要で、配布物が古くなることも無い。
fn build_skill_zip(skill_name: &str, md_path: &str) -> std::io::Result<Vec<u8>> {
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;
    use zip::CompressionMethod;

    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let data = std::fs::read(md_path)?;
    writer
        .start_file(format!("{skill_name}/SKILL.md"), options)
        .map_err(std::io::Error::other)?;
    writer.write_all(&data)?;
    Ok(writer.finish().map_err(std::io::Error::other)?.into_inner())
}

/// skill の zip（`{skill_name}/SKILL.md` だけを入れたもの）を返す。
pub(crate) fn skill_zip_response(skill_name: &str, md_path: &str) -> Response {
    match build_skill_zip(skill_name, md_path) {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "application/zip".to_string()),
                (
                    header::CONTENT_DISPOSITION,
                    format!("attachment; filename=\"{skill_name}.zip\""),
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(e) => {
            // デプロイ事故（ファイル欠落等）を黙って隠さない。
            eprintln!("{skill_name} の skill.zip の組み立てに失敗しました: {e}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to build skill.zip",
            )
                .into_response()
        }
    }
}
