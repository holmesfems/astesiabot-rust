use crate::api::AppState;
use crate::bot::data::{Context, Error};
use crate::bot::reply::{to_embed_batches, EmbedReply, MsgType};
use crate::engine::fk_data_search::{FkLookup, FkSearchResult};
use poise::serenity_prelude as serenity;

const BASE_TITLE: &str = "FK情報検索";
/// reply_dispatch がリプライ解決時にfooterから読む固有名。
pub const REPLY_MARKER_KEY: &str = "FKSEARCH";

fn display_name(skill_num: &str, skill_name: &str) -> String {
    if skill_name.is_empty() {
        skill_num.to_string()
    } else {
        skill_name.to_string()
    }
}

pub async fn fk_parse_payload_reply(state: &AppState, payload: &str, reply: &str) -> EmbedReply {
    let name = payload;
    let skill_num = reply.trim();
    println!("[fk_parse_payload_reply] operator_name={name:?} skill_num={skill_num:?}");
    fk_search_reply(state, name, skill_num).await
}

/// 検索結果の整形込み。
pub async fn fk_search_reply(state: &AppState, operator_name: &str, skill_num: &str) -> EmbedReply {
    let view = state.fk_data_search.view(&state.external_source).await;
    format_reply(view.lookup(operator_name, skill_num))
}

fn format_reply(lookup: FkLookup) -> EmbedReply {
    let operator_name = lookup.operator;
    match lookup.result {
        FkSearchResult::OperatorNotFound => EmbedReply {
            title: BASE_TITLE.to_string(),
            chunks: vec!["指定のオペレーターのFK情報は見つかりませんでした".to_string()],
            msg_type: MsgType::Err,
            reply_marker: None,
        },
        FkSearchResult::AmbiguousOperator { candidates } => EmbedReply {
            title: BASE_TITLE.to_string(),
            chunks: vec![format!(
                "当てはまるオペレーターが複数います。名前を正確に入れてください:
{}",
                candidates.join(
                    "
"
                )
            )],
            msg_type: MsgType::Err,
            reply_marker: None,
        },
        FkSearchResult::NeedsSkillSelection { choices } => {
            let list = choices
                .iter()
                .map(|c| {
                    format!(
                        "{}: {}",
                        c.skill_num,
                        display_name(&c.skill_num, &c.skill_name)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            EmbedReply {
                title: BASE_TITLE.to_string(),
                chunks: vec![
                    format!("複数のFKスキルがあります:\n{list}\n"),
                    "どのスキルか選んでください".to_string(),
                ],
                msg_type: MsgType::Err,
                reply_marker: Some(format!("{REPLY_MARKER_KEY}:{operator_name}")),
            }
        }
        FkSearchResult::SkillNotFound { candidates } => {
            let list = candidates
                .iter()
                .map(|c| {
                    format!(
                        "{}: {}",
                        c.skill_num,
                        display_name(&c.skill_num, &c.skill_name)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            EmbedReply {
                title: BASE_TITLE.to_string(),
                chunks: vec![format!(
                    "指定のスキルのFK情報は見つかりませんでした。以下の候補がありますので、一つ選択してください:\n{list}"
                )],
                msg_type: MsgType::Err,
                reply_marker: Some(format!("{REPLY_MARKER_KEY}:{operator_name}")),
            }
        }
        FkSearchResult::Found(skill) => {
            let header = if !skill.skill_name.is_empty() {
                format!("スキル名: {}\n", skill.skill_name)
            } else {
                format!("スキル指定: {}\n", skill.skill_num)
            };
            EmbedReply {
                title: BASE_TITLE.to_string(),
                chunks: vec![
                    header,
                    format!("最短FK数: {}\n", skill.fk_num),
                    format!("FK誤差: {}\n", skill.fk_err),
                    format!("詳細情報: \n```\n{}\n```", skill.detail),
                ],
                msg_type: MsgType::Ok,
                reply_marker: None,
            }
        }
    }
}

/// オペレーター名のオートコンプリート。TTLチェックは行わない
/// （補完のたびに鮮度更新をトリガーしないため）。
async fn autocomplete_operator_name(
    ctx: Context<'_>,
    partial: &str,
) -> Vec<serenity::AutocompleteChoice> {
    let state = &ctx.data().state;
    let fk_data = state.external_source.fk_data.get().await;
    crate::engine::fk_data_search::search::autocomplete(&fk_data, partial, 25)
        .into_iter()
        .map(|name| serenity::AutocompleteChoice::new(name.clone(), name))
        .collect()
}

/// embed 返信を送る。feature間の結合を避けるためここに複製している
/// （`bot/commands/operator_cost_calc/mod.rs`の同名関数を参照）。
async fn send_reply(ctx: Context<'_>, reply: EmbedReply) -> Result<(), Error> {
    for batch in to_embed_batches(&reply) {
        ctx.send(poise::CreateReply {
            embeds: batch,
            ..Default::default()
        })
        .await?;
    }
    Ok(())
}

/// オペレーターのFK情報を調べる。
#[poise::command(slash_command)]
pub async fn fksearch(
    ctx: Context<'_>,
    #[description = "オペレーターの名前、大陸先行オペレーターも日本語を入れてください"]
    #[autocomplete = "autocomplete_operator_name"]
    operator_name: String,
    #[description = "スキルは数字のみ(例:'1','2','3')、素質は'素質'+数字(例:'素質1')で入力してください。FKスキル一つしか持たないオペレーターのみ、空欄でもOK"]
    skill_num: Option<String>,
) -> Result<(), Error> {
    ctx.defer().await?;
    let state = ctx.data().state.clone();
    let reply = fk_search_reply(&state, &operator_name, skill_num.as_deref().unwrap_or("")).await;
    send_reply(ctx, reply).await
}
