use super::reply_target::{self, Resolution};
use crate::bot::data::{Data, Error};
use crate::bot::reply::{EmbedReply, MsgType};
use crate::engine::recruit::edit::{self, EditError};
use crate::engine::recruit::format;
use poise::serenity_prelude as serenity;

/// テキストを含むメッセージの処理。対象embedのタグをリプライ本文で編集し、再計算する。
pub async fn build(
    ctx: &serenity::Context,
    msg: &serenity::Message,
    data: &Data,
) -> Result<Option<EmbedReply>, Error> {
    let engine_data = data.state.recruit.data();
    let labels = &data.state.recruit.labels;

    let parsed = match reply_target::resolve(ctx, msg, &engine_data, labels).await? {
        Resolution::Ignore => return Ok(None),
        Resolution::Ready(parsed) => parsed,
    };

    let tags = match edit::apply_edit_commands(&engine_data, labels, &parsed.tags, &msg.content) {
        Ok(tags) => tags,
        Err(EditError::UnknownTags(tags)) => {
            return Ok(Some(EmbedReply::error(&format!(
                "{}のタグが分かりませんわ。どのタグを指してるのかしら？タグの正式名称を入力してくれると嬉しいわ。",
                tags.join(", ")
            ))))
        }
        Err(EditError::TooManyTags(_)) => {
            return Ok(Some(EmbedReply::error(
                "タグが多すぎるわ。8件ぐらいまでにしてちょうだい。",
            )))
        }
    };

    let results = engine_data.calculate(&tags, parsed.is_global, 4, None);
    // embedの色分け用: 各組み合わせの確定レアリティ（"-> ★n"の表示に対応するmin_star）
    // のうち最高のもの（該当結果が無ければ0）。star_setには確定レア以外の高レア
    // オペレーターも含まれてしまう（例: ★4確定タグでも★5が混在）ため、それを
    // 使うと実際の表示内容より高いレアリティ色になってしまう。
    let max_star = results.iter().map(|m| m.min_star).max().unwrap_or(0);
    let sorted_input = engine_data.normalize_names(&tags);
    let label = |t: &str| labels.display(t, parsed.lang);
    let title = format::make_title(&sorted_input, label, true);
    let chunks = if results.is_empty() {
        vec!["★4以上になる組み合わせはありません".to_string()]
    } else {
        format::display_chunks(results, label)
    };
    Ok(Some(EmbedReply {
        title,
        chunks,
        msg_type: MsgType::Rarity(max_star),
        reply_marker: None,
    }))
}
