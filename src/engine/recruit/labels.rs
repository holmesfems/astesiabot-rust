use super::matcher::TagLang;
use super::Error;
use std::collections::BTreeMap;

/// タグを見せる言語。読み取った画面の言語に合わせる。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayLang {
    Ja,
    En,
    Zh,
}

impl DisplayLang {
    /// 読み取り結果から決める。言語が混ざって読めたときは日本語で見せるが、中国語が多い（大陸版として
    /// 計算する）ときは中国語で見せる。タイトルから大陸版かどうかを読み戻すのに、中国語のタグが要るため。
    pub fn from_match(lang: TagLang, is_global: bool) -> Self {
        match lang {
            TagLang::Ja => Self::Ja,
            TagLang::En => Self::En,
            TagLang::Zh => Self::Zh,
            TagLang::Mixed if is_global => Self::Ja,
            TagLang::Mixed => Self::Zh,
        }
    }
}

/// タグの正式名（日本語）⇔ 英語・中国語の表示名。OCR 用の辞書（tagEnToJa / tagZhToJa）から作る。
pub struct TagLabels {
    en: BTreeMap<String, String>,
    zh: BTreeMap<String, String>,
}

impl TagLabels {
    pub fn load() -> Result<Self, Error> {
        let en: BTreeMap<String, String> =
            serde_saphyr::from_str(&std::fs::read_to_string("data/recruitment/tagEnToJa.yaml")?)?;
        let zh: BTreeMap<String, String> =
            serde_saphyr::from_str(&std::fs::read_to_string("data/recruitment/tagZhToJa.yaml")?)?;
        Self::from_dicts(&en, &zh)
    }

    /// 引数は「表示名 → 正式名」。1つの正式名に表示名が2つあると、どちらで見せるか決まらないのでエラー。
    fn from_dicts(
        en: &BTreeMap<String, String>,
        zh: &BTreeMap<String, String>,
    ) -> Result<Self, Error> {
        Ok(Self {
            en: invert(en)?,
            zh: invert(zh)?,
        })
    }

    /// 正式名を lang の表示名にする。その言語の名前が無ければ正式名のまま。
    pub fn display(&self, tag: &str, lang: DisplayLang) -> String {
        let map = match lang {
            DisplayLang::Ja => return tag.to_string(),
            DisplayLang::En => &self.en,
            DisplayLang::Zh => &self.zh,
        };
        map.get(tag).cloned().unwrap_or_else(|| tag.to_string())
    }

    /// 英語・中国語の表示名を正式名に戻す（英字の大文字・小文字は区別しない）。どちらでもなければ None。
    /// 日本語と中国語で同じ字のタグ（`支援` など）は中国語として返すので、正式名かどうかを先に確かめること。
    pub fn to_official(&self, label: &str) -> Option<(String, DisplayLang)> {
        let find = |map: &BTreeMap<String, String>| {
            map.iter()
                .find(|(_, l)| l.eq_ignore_ascii_case(label))
                .map(|(official, _)| official.clone())
        };
        find(&self.zh)
            .map(|t| (t, DisplayLang::Zh))
            .or_else(|| find(&self.en).map(|t| (t, DisplayLang::En)))
    }
}

/// 「表示名 → 正式名」を「正式名 → 表示名」にする。
fn invert(dict: &BTreeMap<String, String>) -> Result<BTreeMap<String, String>, Error> {
    let mut out = BTreeMap::new();
    for (label, official) in dict {
        if let Some(prev) = out.insert(official.clone(), label.clone()) {
            return Err(format!("{official} の表示名が2つある: {prev} / {label}").into());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dict(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    #[test]
    fn loads_real_dictionaries() {
        let labels = TagLabels::load().unwrap();
        assert_eq!(
            labels.display("上級エリート", DisplayLang::En),
            "Top Operator"
        );
        assert_eq!(
            labels.display("上級エリート", DisplayLang::Zh),
            "高级资深干员"
        );
        assert_eq!(
            labels.display("上級エリート", DisplayLang::Ja),
            "上級エリート"
        );
        assert_eq!(
            labels.to_official("Top Operator"),
            Some(("上級エリート".to_string(), DisplayLang::En))
        );
        assert_eq!(
            labels.to_official("近战位"),
            Some(("近距離".to_string(), DisplayLang::Zh))
        );
        assert_eq!(labels.to_official("近距離"), None);
    }

    #[test]
    fn display_falls_back_to_official_name() {
        let labels = TagLabels::from_dicts(&dict(&[]), &dict(&[])).unwrap();
        assert_eq!(labels.display("新タグ", DisplayLang::Zh), "新タグ");
    }

    #[test]
    fn two_labels_for_one_tag_is_an_error() {
        let zh = dict(&[("治疗", "治療"), ("治疔", "治療")]);
        assert!(TagLabels::from_dicts(&dict(&[]), &zh).is_err());
    }

    #[test]
    fn mixed_match_is_shown_in_chinese_only_when_computed_as_mainland() {
        assert_eq!(
            DisplayLang::from_match(TagLang::Mixed, true),
            DisplayLang::Ja
        );
        assert_eq!(
            DisplayLang::from_match(TagLang::Mixed, false),
            DisplayLang::Zh
        );
        assert_eq!(DisplayLang::from_match(TagLang::En, true), DisplayLang::En);
    }
}
