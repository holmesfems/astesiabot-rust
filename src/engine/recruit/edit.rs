use super::calc::{RecruitData, MAX_TAG_COUNT};
use super::labels::{DisplayLang, TagLabels};
use std::collections::HashSet;

/// embedタイトルから逆算したタグ集合。
pub struct ParsedTitle {
    /// 正式名（日本語）。
    pub tags: Vec<String>,
    pub is_global: bool,
    /// タイトルのタグの言語。編集後もこの言語で見せる。
    pub lang: DisplayLang,
}

/// リプライ編集で起き得るエラー。
/// 各バリアントは、ユーザーへ返すエラーメッセージに対応する。
#[derive(Debug)]
pub enum EditError {
    /// コマンド中に tagList.json に無いタグ名が含まれていた。
    UnknownTags(Vec<String>),
    /// 編集後のタグ数が MAX_TAG_COUNT を超えた。
    TooManyTags(usize),
}

/// リプライ元メッセージのタイトルから既存のタグを復元する。
/// `format::make_title` の出力形式（タグの表示名をスペース区切りで結合し、
/// タグ不足/タグ過多の装飾を付加したもの）を逆変換する。
/// 中国語のタグが1つでもあれば大陸版。日本語と中国語で同じ字のタグ（`支援` など）だけのタイトルは
/// 日本版として読む。
/// タイトルに未知のトークンが1つでも混ざっていれば None（呼び出し側は無視する）。
pub fn parse_title(data: &RecruitData, labels: &TagLabels, title: &str) -> Option<ParsedTitle> {
    // (タグ不足)/(タグ過多) はスペース無しで直前のタグ名に結合され得るため、
    // 空白分割の前に取り除く。
    let s = title.replace("(タグ不足)", "").replace("(タグ過多)", "");

    let mut tags = Vec::new();
    let mut lang = DisplayLang::Ja;
    for token in s.split_whitespace() {
        if data.is_known_tag(token) {
            tags.push(token.to_string());
            continue;
        }
        let (tag, token_lang) = labels.to_official(&token.replace('_', " "))?;
        if !data.is_known_tag(&tag) {
            return None;
        }
        // 中国語を英語より優先する（大陸版かどうかが計算を変えるため）
        if lang != DisplayLang::Zh {
            lang = token_lang;
        }
        tags.push(tag);
    }
    if tags.is_empty() {
        return None;
    }
    Some(ParsedTitle {
        tags,
        is_global: lang != DisplayLang::Zh,
        lang,
    })
}

/// タグの略称→正式名。
const ABBREVIATIONS: &[(&str, &str)] = &[
    ("上エリ", "上級エリート"),
    ("エリ", "エリート"),
    ("COST", "COST回復"),
    ("コスト", "COST回復"),
    ("コスト回復", "COST回復"),
];

/// 入力コマンドをタグ名に整形する。末尾の「タイプ」除去→大文字化→略称展開。
fn format_to_tag(command: &str) -> String {
    let normalized = command.replace("タイプ", "").to_uppercase();
    ABBREVIATIONS
        .iter()
        .find(|(k, _)| *k == normalized)
        .map(|(_, v)| v.to_string())
        .unwrap_or(normalized)
}

/// コマンドの1語をタグ名にする。日本語の書き方（略称など）で分からなければ英語・中国語の表示名として読む。
/// どちらでもなければ日本語の書き方のまま返す（呼び出し側が未知のタグとして弾く）。
fn command_to_tag(data: &RecruitData, labels: &TagLabels, command: &str) -> String {
    let tag = format_to_tag(command);
    if data.is_known_tag(&tag) {
        return tag;
    }
    labels
        .to_official(&command.replace('_', " "))
        .map_or(tag, |(official, _)| official)
}

/// コマンドを "->" または "→" で分割する。
/// "→" を "->" に置き換えてから分割することで、同じ分割位置を再現する。
fn split_arrow(command: &str) -> Vec<String> {
    command
        .replace('→', "->")
        .split("->")
        .map(str::to_string)
        .collect()
}

/// コマンド適用ループ。
/// existing（parse_title で復元した既存タグ）にリプライ本文のコマンドを適用し、
/// 編集後のタグ集合を返す。
/// タグはタイトルと同じ英語・中国語の表示名（空白は `_`）でも打てる。
pub fn apply_edit_commands(
    data: &RecruitData,
    labels: &TagLabels,
    existing: &[String],
    command_text: &str,
) -> Result<Vec<String>, EditError> {
    let mut result_tags: Vec<String> = existing.to_vec();

    for command in command_text.split_whitespace() {
        let command_tags: Vec<String> = split_arrow(command)
            .iter()
            .map(|t| command_to_tag(data, labels, t))
            .collect();

        let illegal: Vec<String> = command_tags
            .iter()
            .filter(|t| !t.trim().is_empty() && !data.is_known_tag(t))
            .cloned()
            .collect();
        if !illegal.is_empty() {
            return Err(EditError::UnknownTags(illegal));
        }

        match command_tags.as_slice() {
            [single] => result_tags.push(single.clone()),
            [old, new] => {
                for item in result_tags.iter_mut() {
                    if item == old {
                        *item = new.clone();
                    }
                }
            }
            _ => {} // 3要素以上は意図的にチェックせず素通り
        }
    }

    result_tags.retain(|t| !t.trim().is_empty());
    let mut seen = HashSet::new();
    result_tags.retain(|t| seen.insert(t.clone()));

    if result_tags.len() > MAX_TAG_COUNT {
        return Err(EditError::TooManyTags(result_tags.len()));
    }
    Ok(result_tags)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::recruit::model::TagList;

    fn make_data() -> RecruitData {
        RecruitData::for_test(TagList {
            elite_tags: vec!["エリート".to_string(), "上級エリート".to_string()],
            job_tags: vec!["前衛".to_string(), "狙撃".to_string()],
            position_tags: vec!["近距離".to_string()],
            other_tags: vec![
                "COST回復".to_string(),
                "特殊".to_string(),
                "支援".to_string(),
            ],
        })
    }

    fn labels() -> TagLabels {
        TagLabels::load().unwrap()
    }

    #[test]
    fn parse_title_reads_japanese_and_strips_tag_loss() {
        let data = make_data();
        let parsed = parse_title(&data, &labels(), "前衛 狙撃 COST回復(タグ不足)").unwrap();
        assert!(parsed.is_global);
        assert_eq!(parsed.lang, DisplayLang::Ja);
        assert_eq!(parsed.tags, vec!["前衛", "狙撃", "COST回復"]);
    }

    #[test]
    fn parse_title_reads_chinese_as_mainland() {
        let data = make_data();
        let parsed = parse_title(&data, &labels(), "近卫干员 支援 费用回复(タグ不足)").unwrap();
        assert!(!parsed.is_global);
        assert_eq!(parsed.lang, DisplayLang::Zh);
        assert_eq!(parsed.tags, vec!["前衛", "支援", "COST回復"]);
    }

    #[test]
    fn parse_title_reads_english_with_underscore() {
        let data = make_data();
        let parsed = parse_title(&data, &labels(), "Guard Top_Operator DP-Recovery").unwrap();
        assert!(parsed.is_global);
        assert_eq!(parsed.lang, DisplayLang::En);
        assert_eq!(parsed.tags, vec!["前衛", "上級エリート", "COST回復"]);
    }

    #[test]
    fn parse_title_reads_tags_shared_with_chinese_as_japanese() {
        let data = make_data();
        let parsed = parse_title(&data, &labels(), "支援").unwrap();
        assert!(parsed.is_global);
        assert_eq!(parsed.lang, DisplayLang::Ja);
    }

    #[test]
    fn parse_title_rejects_unknown_token() {
        let data = make_data();
        assert!(parse_title(&data, &labels(), "前衛 未知タグ").is_none());
        // 辞書にはあっても計算用データに無いタグも弾く
        assert!(parse_title(&data, &labels(), "前衛 Healing").is_none());
        assert!(parse_title(&data, &labels(), "エラー").is_none());
    }

    #[test]
    fn apply_edit_commands_accepts_english_and_chinese_labels() {
        let data = make_data();
        let result = apply_edit_commands(
            &data,
            &labels(),
            &["前衛".to_string()],
            "近卫干员->top_operator 狙击干员",
        )
        .unwrap();
        assert_eq!(result, vec!["上級エリート", "狙撃"]);
    }

    #[test]
    fn apply_edit_commands_adds_single_tag() {
        let data = make_data();
        let result =
            apply_edit_commands(&data, &labels(), &["前衛".to_string()], "狙撃タイプ").unwrap();
        assert_eq!(result, vec!["前衛", "狙撃"]);
    }

    #[test]
    fn apply_edit_commands_replaces_with_arrow() {
        let data = make_data();
        let result = apply_edit_commands(
            &data,
            &labels(),
            &["前衛".to_string(), "狙撃".to_string()],
            "前衛->近距離",
        )
        .unwrap();
        assert_eq!(result, vec!["近距離", "狙撃"]);
    }

    #[test]
    fn apply_edit_commands_expands_abbreviation() {
        let data = make_data();
        let result = apply_edit_commands(&data, &labels(), &[], "上エリ").unwrap();
        assert_eq!(result, vec!["上級エリート"]);
    }

    #[test]
    fn apply_edit_commands_rejects_unknown_tag() {
        let data = make_data();
        let err = apply_edit_commands(&data, &labels(), &[], "存在しないタグ").unwrap_err();
        assert!(matches!(err, EditError::UnknownTags(_)));
    }

    #[test]
    fn apply_edit_commands_rejects_too_many_tags() {
        let data = RecruitData::for_test(TagList {
            elite_tags: vec!["エリート".to_string(), "上級エリート".to_string()],
            job_tags: vec!["前衛".to_string(), "狙撃".to_string()],
            position_tags: vec!["近距離".to_string(), "遠距離".to_string()],
            other_tags: vec![
                "COST回復".to_string(),
                "特殊".to_string(),
                "医療".to_string(),
            ],
        });
        let existing: Vec<String> = vec![
            "前衛".to_string(),
            "狙撃".to_string(),
            "近距離".to_string(),
            "遠距離".to_string(),
            "COST回復".to_string(),
            "特殊".to_string(),
            "エリート".to_string(),
            "上級エリート".to_string(),
        ];
        assert_eq!(existing.len(), MAX_TAG_COUNT);
        // ちょうど上限(8件)まではOK
        let ok = apply_edit_commands(&data, &labels(), &existing, "").unwrap();
        assert_eq!(ok.len(), MAX_TAG_COUNT);
        // 新規タグを1件追加して9件になるとNG
        let err = apply_edit_commands(&data, &labels(), &existing, "医療タイプ").unwrap_err();
        assert!(matches!(err, EditError::TooManyTags(9)));
    }
}
