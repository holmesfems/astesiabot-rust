use super::Error;
use fancy_regex::Regex;
use std::collections::{BTreeMap, HashSet};

/// どの言語の辞書で 5 個以上取れたか（どれも 5 個に届かないフォールバックは Mixed）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TagLang {
    Ja,
    En,
    Zh,
    Mixed,
}

/// マッチング結果。matches とグローバル版フラグ、取れた言語。
pub struct MatchResult {
    pub matches: HashSet<String>,
    pub is_global: bool,
    pub lang: TagLang,
}

/// 3言語の辞書とextra辞書を保持。起動時に一度読み込む。
pub struct Matcher {
    ja: BTreeMap<String, String>,
    en: BTreeMap<String, String>,
    zh: BTreeMap<String, String>,
    ja_extra: Vec<(Regex, String)>,
    zh_extra: Vec<(Regex, String)>,
    replace: Vec<(Regex, String)>,
    clear: Regex,
}

impl Matcher {
    pub fn load() -> Result<Self, Error> {
        let ja: BTreeMap<String, String> =
            serde_saphyr::from_str(&std::fs::read_to_string("data/recruitment/tagJaToJa.yaml")?)?;
        let en: BTreeMap<String, String> =
            serde_saphyr::from_str(&std::fs::read_to_string("data/recruitment/tagEnToJa.yaml")?)?;
        let zh: BTreeMap<String, String> =
            serde_saphyr::from_str(&std::fs::read_to_string("data/recruitment/tagZhToJa.yaml")?)?;

        // ja_extra。順序が意味を持つので Vec で保持。
        // 怪しいやつは後ろに置く。
        let ja_extra = compile_pairs(&[
            (r"範[围圍囲困匯田]攻[擊撃]", "範囲攻撃"),
            (r"医療...?", "医療"),
            (r"補助...?", "補助"),
            (r"狙撃...?", "狙撃"),
            (r"前衛...?", "前衛"),
            // iOS のスクショで「COST回復」が COSTELE / COSTEE と読まれる例あり
            (r"COST[OEL]{0,3}", "COST回復"),
            (r"防御.", "防御"),
            (r"重装...?", "重装"),
            (r"上級エリード", "上級エリート"),
            (r"エリード", "エリート"),
            (r"特殊..?.?", "特殊"),
            (r"、弁】", "爆発力"),
            (r"[匠近]距[离離]", "近距離"),
            (r"[攴支][扶援]", "支援"),
            (r"[術市]師...?", "術師"),
            (r"上級..?ー下", "上級エリート"),
            (r"(?!上級)(..?)?ー下", "エリート"),
            (r"[35]{2}1[6t]", "弱化"),
        ])?;

        let zh_extra = compile_pairs(&[(r"費用回复", "COST回復"), (r"治疔", "治療")])?;

        // replacedict（誤字修正）
        let replace = compile_pairs(&[
            (r"工", "エ"),
            (r"夕", "タ"),
            (r"一", "ー"),
            (r"卜", "ト"),
            (r"り", "リ"),
            (r"ブ", "プ"),
            (r"カ", "力"),
            (r"口", "ロ"),
            (r"エ[丿ノ刂]ート", "エリート"),
            (r"[于千]员", "干员"),
        ])?;

        let clear = Regex::new(r"[．•་.,·・´`‧˙。¸Ⓡ【®:「、]+|^[-]+|[-]+$")?;

        Ok(Self {
            ja,
            en,
            zh,
            ja_extra,
            zh_extra,
            replace,
            clear,
        })
    }

    /// 正式名の、日本版の画面での表記（`狙撃` → `狙撃タイプ`）。辞書に無ければ None。
    pub fn ja_label(&self, official: &str) -> Option<&str> {
        self.ja
            .iter()
            .find(|(_, tag)| *tag == official)
            .map(|(label, _)| label.as_str())
    }

    /// OCR全文テキストからタグ集合を判定。
    pub fn match_tag(&self, result: &str) -> MatchResult {
        // 改行で分割 → strip → clear正規表現除去 → 誤字置換
        let mut lines: Vec<String> = result
            .split('\n')
            .map(|s| s.trim().to_string())
            .map(|s| self.clear.replace_all(&s, "").to_string())
            .collect();
        for (re, rep) in &self.replace {
            lines = lines
                .iter()
                .map(|l| re.replace_all(l, rep.as_str()).to_string())
                .collect();
        }

        let jp = Self::match_core(&lines, &self.ja, Some(&self.ja_extra));
        if jp.len() >= 5 {
            return MatchResult {
                matches: jp,
                is_global: true,
                lang: TagLang::Ja,
            };
        }
        let en = Self::match_core(&lines, &self.en, None);
        if en.len() >= 5 {
            return MatchResult {
                matches: en,
                is_global: true,
                lang: TagLang::En,
            };
        }
        let zh = Self::match_core(&lines, &self.zh, Some(&self.zh_extra));
        if zh.len() >= 5 {
            return MatchResult {
                matches: zh,
                is_global: false,
                lang: TagLang::Zh,
            };
        }
        // フォールバック：日中結合
        let jpzh: HashSet<String> = jp.union(&zh).cloned().collect();
        if jpzh.len() >= en.len() {
            return MatchResult {
                matches: jpzh,
                is_global: jp.len() >= zh.len(),
                lang: TagLang::Mixed,
            };
        }
        MatchResult {
            matches: en,
            is_global: true,
            lang: TagLang::Mixed,
        }
    }

    /// 完全一致 or 空白split一致 → extraで正規表現補正。
    fn match_core(
        result: &[String],
        base: &BTreeMap<String, String>,
        extra: Option<&[(Regex, String)]>,
    ) -> HashSet<String> {
        let mut ret = HashSet::new();
        for (key, value) in base {
            if ret.contains(value) {
                continue;
            }
            let hit = result
                .iter()
                .any(|text| key == text || text.split(' ').any(|part| part == key));
            if hit {
                ret.insert(value.clone());
            }
        }
        let extra = match extra {
            Some(e) if ret.len() != 5 => e,
            _ => return ret,
        };
        for (re, value) in extra {
            if ret.len() >= 5 {
                break;
            }
            if ret.contains(value) {
                continue;
            }
            let hit = result.iter().any(|text| {
                matches_fully(re, text) || text.split(' ').any(|part| matches_fully(re, part))
            });
            if hit {
                ret.insert(value.clone());
            }
        }
        ret
    }
}

/// 完全一致判定。fancy-regex では find の結果が文字列全体を覆っているかで
/// 判定する。エラー時は false 扱い。
fn matches_fully(re: &Regex, text: &str) -> bool {
    matches!(re.find(text), Ok(Some(m)) if m.start() == 0 && m.end() == text.len())
}

/// (パターン文字列, 置換先) の配列をコンパイル済みペアに変換。
fn compile_pairs(pairs: &[(&str, &str)]) -> Result<Vec<(Regex, String)>, Error> {
    let mut out = Vec::new();
    for (pat, rep) in pairs {
        out.push((Regex::new(pat)?, rep.to_string()));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cost_recovery_ocr_typos() {
        let m = Matcher::load().unwrap();
        for typo in ["COST", "COSTO", "COSTE", "COSTEE", "COSTELE"] {
            let text = format!("狙撃タイプ\n火力\n減速\n範囲攻撃\n{typo}");
            let r = m.match_tag(&text);
            assert!(r.matches.contains("COST回復"), "{typo}: {:?}", r.matches);
        }
    }

    #[test]
    fn lang_is_reported() {
        let m = Matcher::load().unwrap();
        let ja = m.match_tag("近距離\n遠距離\n治療\n火力\n牽制");
        assert_eq!(
            (ja.lang, ja.matches.len(), ja.is_global),
            (TagLang::Ja, 5, true)
        );
        let zh = m.match_tag("近战位\n远程位\n治疗\n输出\n支援");
        assert_eq!(
            (zh.lang, zh.is_global),
            (TagLang::Zh, false),
            "{:?}",
            zh.matches
        );
        let none = m.match_tag("hello");
        assert_eq!(none.lang, TagLang::Mixed);
    }

    #[test]
    fn mixed_fallback_is_global_only_when_japanese_tags_are_not_fewer_than_chinese() {
        let m = Matcher::load().unwrap();
        let more_ja = m.match_tag("近距離\n遠距離\n治疗");
        assert_eq!(more_ja.lang, TagLang::Mixed);
        assert_eq!(more_ja.matches.len(), 3);
        assert!(more_ja.is_global);
        let more_zh = m.match_tag("近距離\n远程位\n治疗");
        assert_eq!(more_zh.lang, TagLang::Mixed);
        assert_eq!(more_zh.matches.len(), 3);
        assert!(!more_zh.is_global);
        let equal = m.match_tag("近距離\n治疗");
        assert_eq!(equal.matches.len(), 2);
        assert!(equal.is_global);
    }

    #[test]
    fn mixed_fallback_returns_english_tags_when_they_outnumber_japanese_and_chinese() {
        let m = Matcher::load().unwrap();
        let r = m.match_tag("Vanguard\nGuard\nSniper\nDefender");
        assert_eq!(r.lang, TagLang::Mixed);
        assert!(r.is_global);
        assert!(r.matches.contains("狙撃"), "{:?}", r.matches);
        assert_eq!(r.matches.len(), 4);
    }

    #[test]
    fn match_core_finds_a_tag_that_is_one_word_of_a_line() {
        let base: BTreeMap<String, String> = [("火力".to_string(), "火力".to_string())]
            .into_iter()
            .collect();
        let lines = vec!["abc 火力 def".to_string()];
        assert!(Matcher::match_core(&lines, &base, None).contains("火力"));
    }

    #[test]
    fn match_core_extra_patterns_match_one_word_of_a_line() {
        let m = Matcher::load().unwrap();
        let lines = vec!["狙撃タイプ xyz".to_string()];
        let r = Matcher::match_core(&lines, &BTreeMap::new(), Some(&m.ja_extra));
        assert!(r.contains("狙撃"), "{r:?}");
    }
}
