//! ツールにする REST API の一覧と、ツールの引数から同じ REST をプロセス内で呼ぶ部品。
//!
//! ツールの名前・説明・引数は各 API の `EndpointSpec` から作る。呼ばれたら同じ API を
//! プロセスの中で GET して、応答の JSON をそのまま返す。引数のチェック・`did_you_mean`・
//! `usage` は REST と同じものになる。
//!
//! ツールにする API 群は [`GROUPS`] だけに書く。ツールの一覧（MCP・会話・案内ページ）と
//! 公開 REST のルーター（`run_api`）はどちらもここから作るので、片方にだけ足すことはできない。

#[cfg(test)]
mod tests;

use crate::api::rest_common::{EndpointSpec, ParamKind, ParamSpec};
use crate::api::{enemies, fk, glossary, operators, recruit_api, risei};
use crate::engine::external_source::ExternalSourceRegistry;
use crate::engine::fk_data_search::FkDataSearchEngine;
use crate::engine::recruit::RecruitEngine;
use crate::engine::risei_calculator_engine::RiseiCalculatorEngine;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde_json::{json, Map, Value};
use std::sync::Arc;
use tower::ServiceExt;

/// MCP の instructions の前置き（外のクライアント向けの言い方。会話には入れない）。
const MCP_OVERVIEW: &str = "アークナイツ（明日方舟 / Arknights）の理性効率・理性価値・オペレーターの育成コスト（risei_* / operator_*）、オペレーターの性能（operator_profile）・基地スキル（base_skills）、敵のステータス（enemy_*）、公開求人のタグ計算（recruit_*）、フレームキル（FK）の情報（fk_search）、用語・名前の日中対訳（term_search）を返す。Discord bot astesiabot と同じ計算結果。結果だけを返すので、どれを選ぶかは自分で決める。";

/// ツールの使い方。MCP の instructions と会話（占い館・メンション会話）の instructions で共用する。
pub(crate) const TOOL_GUIDE: &str = "- アークナイツの効率・素材・敵の数値は、記憶や Wiki の知識で答えず、必ずツールで調べる。
- 名前の引数は日本語名（オペレーター・素材カテゴリ・敵）。素材カテゴリ名や効率表の種類が分からなければ、推測せず risei_info を、敵の数値や状態異常の名前は enemy_info を見る。
- オペレーターの性能・スキル・素質・モジュールの数値も記憶で答えず operator_profile で調べる。特化やモジュールの比較は skill_levels / module_levels にレベルを並べ、必要な項目だけ include で絞る。
- 基地スキルは base_skills で調べる（記憶で答えない）。シフトを組むときは手持ちを operators に並べ、施設の数・交代の回数はユーザーに確かめる。スキルの条件は説明文と terms（用語の中身）を読んで判断する。
- 公開求人のタグは、画面の表示どおりの文字で recruit_calc に渡す（翻訳しない。言語で日本版か大陸版かを判別する）。応答の tags で読み方を確かめる。
- フレームキル（FK）の数は fk_search で調べる。スキルが複数あれば choices の skill で呼び直す。
- 中国語の用語・名前の日本語訳（その逆も）は、自分で訳さず term_search で調べる。ja_status が 仮訳（ja_provisional）・未訳 のときは、公式訳ではないと伝える。他のツールに渡す日本語名が分からないときもこれで引く。
- 間違った引数には {error, did_you_mean?, usage?} が返る。did_you_mean の候補で呼び直す。
- 効率・ドロップ率などの比率は 1.0 = 100%。理性価値は penguin-stats のドロップデータから120分ごとに再計算され、updated_at（UTC）が計算時刻。数値を引用するときはこの日時も添える。
- server=global は日本版（グローバル版）基準、mainland は大陸版基準（新ステージ・新素材込み）。
- enemy_find / enemy_search / enemy_detail の数値は敵の基本値で、ステージごとの補正は入らない。ステージでの値（強襲の倍率込み）と数は enemy_stage、敵が出るステージの逆引きは enemy_stages で調べる（入らないものは応答の note）。";

/// MCP の instructions。
pub(crate) fn mcp_instructions() -> String {
    format!("{MCP_OVERVIEW}\n{TOOL_GUIDE}")
}

/// ツールにする API が読む状態。`AppState` は渡さない（`AppState` がツールを持つので循環する）。
#[derive(Clone)]
pub struct ToolDeps {
    pub risei: Arc<RiseiCalculatorEngine>,
    pub external_source: Arc<ExternalSourceRegistry>,
    pub recruit: Arc<RecruitEngine>,
    pub fk_data_search: Arc<FkDataSearchEngine>,
}

/// ツールにする API 群1つ: エンドポイントの定義と、それを受けるルーター。
struct ToolGroup {
    endpoints: fn() -> &'static [&'static EndpointSpec],
    router: fn(&ToolDeps) -> Router,
}

fn risei_router(deps: &ToolDeps) -> Router {
    risei::router(risei::RiseiApiState {
        risei: deps.risei.clone(),
        external_source: deps.external_source.clone(),
    })
}

fn operators_router(deps: &ToolDeps) -> Router {
    operators::router(deps.external_source.clone())
}

fn enemies_router(_: &ToolDeps) -> Router {
    enemies::router()
}

fn recruit_router(deps: &ToolDeps) -> Router {
    recruit_api::router(deps.recruit.clone())
}

fn fk_router(deps: &ToolDeps) -> Router {
    fk::router(deps.fk_data_search.clone(), deps.external_source.clone())
}

fn glossary_router(_: &ToolDeps) -> Router {
    glossary::router()
}

/// ツールにする API 群の唯一の一覧（ツールの並び順もこの順）。
const GROUPS: &[ToolGroup] = &[
    ToolGroup {
        endpoints: risei::endpoints,
        router: risei_router,
    },
    ToolGroup {
        endpoints: operators::endpoints,
        router: operators_router,
    },
    ToolGroup {
        endpoints: enemies::endpoints,
        router: enemies_router,
    },
    ToolGroup {
        endpoints: recruit_api::endpoints,
        router: recruit_router,
    },
    ToolGroup {
        endpoints: fk::endpoints,
        router: fk_router,
    },
    ToolGroup {
        endpoints: glossary::endpoints,
        router: glossary_router,
    },
];

/// ツールに出すエンドポイント（ツールの並び順もこの順）。
pub(crate) fn tool_endpoints() -> impl Iterator<Item = &'static EndpointSpec> {
    GROUPS
        .iter()
        .flat_map(|group| (group.endpoints)().iter().copied())
}

pub(crate) fn find_endpoint(tool: &str) -> Option<&'static EndpointSpec> {
    tool_endpoints().find(|e| e.mcp_tool == tool)
}

/// ツールの定義（HTTP の都合のパスなどは持たない）。MCP と会話がここからスキーマを作る。
pub(crate) struct ToolDef {
    pub(crate) name: &'static str,
    pub(crate) description: &'static str,
    /// パスに入る引数が先、クエリの引数が後。
    pub(crate) params: Vec<ParamDef>,
}

pub(crate) struct ParamDef {
    pub(crate) name: &'static str,
    pub(crate) description: &'static str,
    pub(crate) required: bool,
    pub(crate) kind: ParamKind,
}

fn tool_def(endpoint: &EndpointSpec) -> ToolDef {
    let param = |p: &ParamSpec| ParamDef {
        name: p.name,
        description: p.description,
        required: p.required,
        kind: p.kind,
    };
    ToolDef {
        name: endpoint.mcp_tool,
        description: endpoint.description,
        params: endpoint
            .path_params
            .iter()
            .chain(endpoint.params)
            .map(param)
            .collect(),
    }
}

/// 全ツールの定義（並びは [`GROUPS`] の順）。
pub(crate) fn tool_defs() -> Vec<ToolDef> {
    tool_endpoints().map(tool_def).collect()
}

/// JSON Schema の型名と、決まった値（あれば）。
fn json_type(kind: ParamKind) -> (&'static str, Option<&'static [&'static str]>) {
    match kind {
        ParamKind::Text => ("string", None),
        ParamKind::Integer => ("integer", None),
        ParamKind::Number => ("number", None),
        ParamKind::Boolean => ("boolean", None),
        ParamKind::Choice(values) => ("string", Some(values)),
    }
}

fn object_schema(
    properties: Map<String, Value>,
    required: Option<Vec<&str>>,
) -> Map<String, Value> {
    let mut schema = Map::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), Value::Object(properties));
    if let Some(required) = required {
        schema.insert("required".into(), json!(required));
    }
    schema.insert("additionalProperties".into(), json!(false));
    schema
}

/// MCP のツールの inputSchema。任意の引数は required に入れない（必須が無ければ required を書かない）。
pub(crate) fn mcp_input_schema(def: &ToolDef) -> Map<String, Value> {
    let properties = def
        .params
        .iter()
        .map(|p| {
            let (ty, values) = json_type(p.kind);
            let mut schema = json!({ "type": ty });
            if let Some(values) = values {
                schema["enum"] = json!(values);
            }
            schema["description"] = json!(p.description);
            (p.name.to_string(), schema)
        })
        .collect();
    let required: Vec<&str> = def
        .params
        .iter()
        .filter(|p| p.required)
        .map(|p| p.name)
        .collect();
    object_schema(properties, (!required.is_empty()).then_some(required))
}

/// OpenAI の function calling（strict）の parameters。strict は全部の引数を required に入れる決まりなので、
/// 任意の引数は型に null を足して「省略」を null で受ける（null は [`arg_to_string`] が省略として扱う）。
pub(crate) fn openai_strict_parameters(def: &ToolDef) -> Map<String, Value> {
    let properties = def
        .params
        .iter()
        .map(|p| {
            let (ty, values) = json_type(p.kind);
            let mut schema = if p.required {
                json!({ "type": ty })
            } else {
                json!({ "type": [ty, "null"] })
            };
            if let Some(values) = values {
                let mut values: Vec<Value> = values.iter().map(|v| json!(v)).collect();
                if !p.required {
                    values.push(Value::Null);
                }
                schema["enum"] = Value::Array(values);
            }
            schema["description"] = json!(p.description);
            (p.name.to_string(), schema)
        })
        .collect();
    let required = def.params.iter().map(|p| p.name).collect();
    object_schema(properties, Some(required))
}

/// 引数の値を REST のクエリの文字列にする。配列はカンマ区切り（`affected_by` などがその形）。
fn arg_to_string(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(s) => Some(s.clone()),
        Value::Array(items) => Some(
            items
                .iter()
                .filter_map(arg_to_string)
                .collect::<Vec<_>>()
                .join(","),
        ),
        other => Some(other.to_string()),
    }
}

/// RFC 3986 の unreserved（英数字と `-` `.` `_` `~`）以外を符号化する。
const QUERY_VALUE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

fn encode(s: &str) -> String {
    utf8_percent_encode(s, QUERY_VALUE).to_string()
}

/// ツールの引数から REST の URI（パス＋クエリ）を組み立てる。
///
/// パスの `{name}` に入らなかった引数は全部クエリに回す。知らない引数も捨てずに渡し、
/// REST 側の「未知の引数は400＋did_you_mean」に任せる。
pub(crate) fn build_uri(
    endpoint: &EndpointSpec,
    args: &Map<String, Value>,
) -> Result<String, Value> {
    let mut path = endpoint.path.to_string();
    for param in endpoint.path_params {
        let value = args
            .get(param.name)
            .and_then(arg_to_string)
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| json!({ "error": format!("必須引数 {} がありません", param.name) }))?;
        path = path.replace(&format!("{{{}}}", param.name), &encode(value.trim()));
    }
    let query: Vec<String> = args
        .iter()
        .filter(|(key, _)| !endpoint.path_params.iter().any(|p| p.name == key.as_str()))
        .filter_map(|(key, value)| {
            arg_to_string(value).map(|v| format!("{}={}", encode(key), encode(&v)))
        })
        .collect();
    if !query.is_empty() {
        path.push('?');
        path.push_str(&query.join("&"));
    }
    Ok(path)
}

/// ツールにする API 群の REST ルーター（公開 REST もこれ。[`ToolInvoker::rest_router`]）。
fn rest_router(deps: &ToolDeps) -> Router {
    GROUPS.iter().fold(Router::new(), |router, group| {
        router.merge((group.router)(deps))
    })
}

/// `api` に GET して (状態, 本文) を返す。失敗は内部エラーの文。
async fn get(api: &Router, uri: &str) -> Result<(StatusCode, String), String> {
    let request = Request::get(uri)
        .body(Body::empty())
        .map_err(|e| e.to_string())?;
    let response = api
        .clone()
        .oneshot(request)
        .await
        .unwrap_or_else(|infallible| match infallible {});
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .map_err(|e| e.to_string())?;
    // 本文は読み込み直さずにそのまま渡す。serde_json の既定の f64 の読み込みは最後の1桁が
    // ずれることがあり、読んで書き直すと REST と値が変わる。
    let body = match String::from_utf8(bytes.to_vec()) {
        Ok(text) if serde_json::from_str::<serde::de::IgnoredAny>(&text).is_ok() => text,
        _ => json!({ "error": String::from_utf8_lossy(&bytes) }).to_string(),
    };
    Ok((status, body))
}

/// ツールの呼び出しの結果。`body` は REST の本文そのもの（読み直さない）。
#[derive(Debug)]
pub struct ToolOutput {
    /// REST が 2xx を返したか。
    pub ok: bool,
    pub body: String,
}

/// 知らないツール名。
#[derive(Debug)]
pub struct UnknownTool(pub String);

/// ツールを名前と引数で呼ぶ。MCP と会話が同じものを使う（`AppState.tools`）。
#[derive(Clone)]
pub struct ToolInvoker {
    api: Router,
}

impl ToolInvoker {
    pub fn new(deps: &ToolDeps) -> Self {
        Self {
            api: rest_router(deps),
        }
    }

    /// ツールが呼ぶのと同じルーター。`run_api` はこれを公開 REST として載せる。
    pub fn rest_router(&self) -> Router {
        self.api.clone()
    }

    pub async fn call(
        &self,
        name: &str,
        args: &Map<String, Value>,
    ) -> Result<ToolOutput, UnknownTool> {
        let Some(endpoint) = find_endpoint(name) else {
            return Err(UnknownTool(name.to_string()));
        };
        let uri = match build_uri(endpoint, args) {
            Ok(uri) => uri,
            Err(body) => {
                return Ok(ToolOutput {
                    ok: false,
                    body: body.to_string(),
                })
            }
        };
        Ok(match get(&self.api, &uri).await {
            Ok((status, body)) => ToolOutput {
                ok: status.is_success(),
                body,
            },
            Err(e) => ToolOutput {
                ok: false,
                body: json!({ "error": e }).to_string(),
            },
        })
    }
}

/// Seed だけ（ネットワーク無し）で組み立てた状態をテスト間で共有する（初期計算が重いため）。
#[cfg(test)]
pub(crate) async fn test_deps() -> ToolDeps {
    static DEPS: tokio::sync::OnceCell<ToolDeps> = tokio::sync::OnceCell::const_new();
    DEPS.get_or_init(|| async {
        let external_source = Arc::new(ExternalSourceRegistry::load(true).await);
        let risei = Arc::new(
            RiseiCalculatorEngine::load(&external_source)
                .await
                .expect("seedから理性価値表を計算できる"),
        );
        ToolDeps {
            risei,
            external_source,
            recruit: Arc::new(RecruitEngine::load_from_seed()),
            fk_data_search: Arc::new(FkDataSearchEngine::new()),
        }
    })
    .await
    .clone()
}
