//! 会話（占い館・メンション会話）の AI に渡すツール。
//!
//! function は全部 `api::tool_catalog` のツール（MCP と同じもの・同じ結果）で、ここに関数は書かない。
//! ツールを足すときは REST の `EndpointSpec` を足すだけで会話にも出る。

use crate::api::tool_catalog::{
    openai_strict_parameters, tool_defs, ToolDef, ToolInvoker, UnknownTool,
};
use serde_json::{json, Value};

/// ツールの応答の上限（字）。超えたら途中で切らずに絞り直しを頼む（途中で切った JSON は
/// AI が数字を読み違える）。token は日本語だとバイト数より字数に近いので字で数える。
pub const MAX_TOOL_OUTPUT_CHARS: usize = 20_000;

/// 組み込みツールのうち、画像を使えない会話で外すもの。
pub const IMAGE_GENERATION: &str = "image_generation";

/// Responses API の `tools`。並びは固定（OpenAI の prompt cache が効くように）で、
/// カタログのツール → web_search → image_generation（外すことがあるので最後）。
pub fn chat_tool_definitions() -> Vec<Value> {
    let mut tools: Vec<Value> = tool_defs()
        .iter()
        .map(|def| {
            json!({
                "type": "function",
                "name": def.name,
                "description": def.description,
                "parameters": Value::Object(openai_strict_parameters(def)),
                "strict": true,
            })
        })
        .collect();
    tools.push(json!({ "type": "web_search" }));
    tools.push(json!({ "type": IMAGE_GENERATION }));
    tools
}

/// AI の function call を実行して、`function_call_output` に入れる文字列を返す。
///
/// 失敗（400 など）の本文はそのまま渡す（`did_you_mean`・`usage` を見て AI が呼び直せる）。
/// strict の任意の引数の `null` はカタログが「省略」として扱うので、ここでは消さない。
pub async fn dispatch(name: &str, arguments_json: &str, tools: &ToolInvoker) -> String {
    let args = match serde_json::from_str::<Value>(arguments_json) {
        Ok(Value::Object(map)) => map,
        _ => {
            return json!({ "error": "引数が JSON のオブジェクトではありません" }).to_string();
        }
    };
    match tools.call(name, &args).await {
        Ok(output) => limit_size(name, output.body),
        Err(UnknownTool(name)) => {
            json!({ "error": format!("不明なツールです: {name}") }).to_string()
        }
    }
}

fn limit_size(name: &str, body: String) -> String {
    let chars = body.chars().count();
    if chars <= MAX_TOOL_OUTPUT_CHARS {
        return body;
    }
    let def = tool_defs().into_iter().find(|d| d.name == name);
    json!({
        "error": format!(
            "応答が大きすぎます（{chars}字）。usage の引数（limit・include など）で絞って呼び直してください"
        ),
        "usage": def.as_ref().map(usage),
    })
    .to_string()
}

/// そのツールが実際に持つ引数（絞れる引数が無いツールで無理な指示をしないため）。
fn usage(def: &ToolDef) -> Value {
    json!({
        "tool": def.name,
        "params": def
            .params
            .iter()
            .map(|p| json!({ "name": p.name, "required": p.required, "description": p.description }))
            .collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests;
