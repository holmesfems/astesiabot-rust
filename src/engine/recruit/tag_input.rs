//! タグを1つずつ渡す入口（REST・MCP）。OCR の全文を読む `match_tag` と同じ辞書で読む。
//!
//! 言語（＝日本版か大陸版か）は全部をつないだ文で `match_tag` に決めさせ、1つずつの対応は
//! タグごとに `match_tag` に通して取る。新しい照合の規則は持たない（OCR の読み違いの補正もそのまま効く）。
//! OCR と違って人や AI が打つので、英語の大文字・小文字の違いと、日本語の正式名（`狙撃`。画面では
//! `狙撃タイプ`）だけは、先に画面の表記に直してから読む。

use super::labels::DisplayLang;
use super::RecruitEngine;

/// 渡された1つ分の読み取り結果。
#[derive(Debug, Clone, PartialEq)]
pub struct TagReading {
    /// 渡されたままの文字（前後の空白だけ除く）。
    pub input: String,
    /// 正式名（日本語）。読めなかった・2つ以上のタグに読めたときは None。
    pub tag: Option<String>,
}

#[derive(Debug, Clone)]
pub struct TagInput {
    pub readings: Vec<TagReading>,
    pub is_global: bool,
    /// 読み取った言語。タグを画面と同じ表示名で返すのに使う。
    pub lang: DisplayLang,
}

impl TagInput {
    /// 読めたタグの正式名（渡された順・重複なし）。
    pub fn tags(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for tag in self.readings.iter().filter_map(|r| r.tag.as_ref()) {
            if !out.contains(tag) {
                out.push(tag.clone());
            }
        }
        out
    }

    pub fn unknown(&self) -> Vec<&str> {
        self.readings
            .iter()
            .filter(|r| r.tag.is_none())
            .map(|r| r.input.as_str())
            .collect()
    }
}

impl RecruitEngine {
    /// タグの一覧を読む。空の要素は捨てる。
    pub fn read_tag_list(&self, inputs: &[String]) -> TagInput {
        let inputs: Vec<&str> = inputs
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        let screen: Vec<String> = inputs.iter().map(|s| self.screen_label(s)).collect();
        let whole = self.matcher.match_tag(&screen.join("\n"));
        let readings = inputs
            .iter()
            .zip(&screen)
            .map(|(input, screen)| {
                let matched = self.matcher.match_tag(screen).matches;
                // 1つの要素から2つ読めた（「近距離 範囲攻撃」のように区切り忘れ）ときは、
                // どれを指したか決めずに読めなかった扱いにして、区切り直してもらう。
                let tag = (matched.len() == 1)
                    .then(|| matched.into_iter().next())
                    .flatten();
                TagReading {
                    input: input.to_string(),
                    tag,
                }
            })
            .collect();
        TagInput {
            readings,
            is_global: whole.is_global,
            lang: DisplayLang::from_match(whole.lang, whole.is_global),
        }
    }

    /// 画面の表記に直す。直せないものはそのまま（辞書の補正に任せる）。
    fn screen_label(&self, input: &str) -> String {
        if input.is_ascii() {
            if let Some((official, lang)) = self.labels.to_official(input) {
                return self.labels.display(&official, lang);
            }
        } else if self.data.is_known_tag(input) {
            if let Some(label) = self.matcher.ja_label(input) {
                return label.to_string();
            }
        }
        input.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(inputs: &[&str]) -> TagInput {
        static ENGINE: std::sync::OnceLock<RecruitEngine> = std::sync::OnceLock::new();
        let engine = ENGINE.get_or_init(RecruitEngine::load_from_seed);
        let inputs: Vec<String> = inputs.iter().map(|s| s.to_string()).collect();
        engine.read_tag_list(&inputs)
    }

    #[test]
    fn japanese_tags_are_read_as_global() {
        let input = read(&["狙撃タイプ", "範囲攻撃", "弱化", "遠距離", "上級エリート"]);
        assert!(input.unknown().is_empty(), "{input:?}");
        assert_eq!(
            input.tags(),
            ["狙撃", "範囲攻撃", "弱化", "遠距離", "上級エリート"]
        );
        assert!(input.is_global);
        assert_eq!(input.lang, DisplayLang::Ja);
    }

    #[test]
    fn english_tags_ignore_case_and_are_global() {
        let input = read(&["sniper", "AoE", "debuff", "RANGED", "Top Operator"]);
        assert!(input.unknown().is_empty(), "{input:?}");
        assert_eq!(
            input.tags(),
            ["狙撃", "範囲攻撃", "弱化", "遠距離", "上級エリート"]
        );
        assert!(input.is_global);
        assert_eq!(input.lang, DisplayLang::En);
    }

    #[test]
    fn five_chinese_tags_are_read_as_mainland() {
        let input = read(&["狙击干员", "群攻", "削弱", "远程位", "高级资深干员"]);
        assert!(input.unknown().is_empty(), "{input:?}");
        assert!(!input.is_global);
        assert_eq!(input.lang, DisplayLang::Zh);
    }

    #[test]
    fn japanese_official_names_count_as_the_japanese_screen() {
        let input = read(&["狙撃", "範囲攻撃", "弱化", "遠距離", "上級エリート"]);
        assert!(input.unknown().is_empty(), "{input:?}");
        assert!(input.is_global);
        assert_eq!(input.lang, DisplayLang::Ja);
    }

    #[test]
    fn unknown_duplicate_and_blank_inputs() {
        let input = read(&["狙撃", " 狙撃 ", "", "かっこいい"]);
        assert_eq!(input.tags(), ["狙撃"]);
        assert_eq!(input.unknown(), ["かっこいい"]);
        assert_eq!(input.readings.len(), 3);
    }

    #[test]
    fn two_tags_in_one_input_are_not_guessed() {
        let input = read(&["近距離 範囲攻撃"]);
        assert_eq!(input.unknown(), ["近距離 範囲攻撃"]);
    }
}
