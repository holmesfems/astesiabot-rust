//! オペレーター名の照合（表記ゆれ・別名・異格・アーミヤの職業違い）。
//!
//! 日本語名・中国語名・id・英語表記（appellation）のどれでも引ける。異格は「異格X」「X(異格)」
//! 「Xオルタ」でも、アーミヤの職業違いは「前衛アーミヤ」「ガードアーミヤ」「アーミヤ(前衛)」でも引ける。
//! 職業違いを持つ元の名前（「アーミヤ」）だけでは決めず、候補を返す。
//! ローマ字読み・音の近さでは照合しない（別人に当たる方が困るため。近い名前の提案は呼び出し側）。

use super::external_source::operator_combat::OperatorCombat;
use std::collections::HashMap;

/// 照合の結果。
#[derive(Debug, Clone, PartialEq)]
pub enum NameMatch {
    Found(String),
    /// 同じ書き方で引ける候補が複数ある（id の昇順ではなく照合用の一覧に入れた順）。
    Ambiguous(Vec<NameCandidate>),
    NotFound,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NameCandidate {
    pub id: String,
    pub name: String,
}

/// 照合用の索引。`OperatorCombat` から作る。
pub struct OperatorNameIndex {
    names: Vec<NameCandidate>,
    by_key: HashMap<String, Vec<usize>>,
}

const ALTER_WORDS: [&str; 4] = ["異格", "异格", "オルタ", "alter"];

/// 職業 → 呼び方（アーミヤの職業違いの照合用）。
const PROFESSION_WORDS: &[(&str, &[&str])] = &[
    ("WARRIOR", &["前衛", "ガード", "guard"]),
    ("SNIPER", &["狙撃", "スナイパー", "sniper"]),
    ("SPECIAL", &["特殊", "スペシャリスト", "specialist"]),
    ("SUPPORT", &["補助", "サポーター", "supporter"]),
    ("TANK", &["重装", "ディフェンダー", "defender"]),
    ("PIONEER", &["先鋒", "ヴァンガード", "vanguard"]),
    ("CASTER", &["術師", "キャスター", "caster"]),
    ("MEDIC", &["医療", "メディック", "medic"]),
];

/// 表記ゆれを吸収する: 全角英数を半角に、ひらがなをカタカナに、小文字にし、空白・中黒・
/// 記号・括弧を除く。
pub fn normalize(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '\u{3041}'..='\u{3096}' => char::from_u32(c as u32 + 0x60).unwrap_or(c),
            '\u{3000}' => ' ',
            _ => c,
        })
        .filter(|c| {
            !c.is_whitespace()
                && !matches!(
                    c,
                    '・' | '·'
                        | '･'
                        | '\''
                        | '’'
                        | '-'
                        | '.'
                        | ','
                        | '!'
                        | '('
                        | ')'
                        | '（'
                        | '）'
                        | '['
                        | ']'
                        | '「'
                        | '」'
                        | '【'
                        | '】'
                )
        })
        .flat_map(char::to_lowercase)
        .collect()
}

impl OperatorNameIndex {
    pub fn from_combat(combat: &OperatorCombat) -> Self {
        let mut index = Self {
            names: Vec::new(),
            by_key: HashMap::new(),
        };
        // 職業違い（char_patch_table）の元の名前。patch の名前は "元の名前(職業)"。
        let patch_base = |name: &str| -> Option<String> {
            let (base, rest) = name.split_once('(')?;
            rest.ends_with(')').then(|| base.to_string())
        };
        // id はどちらも char_ で始まるので、"元の名前(職業)" の元の名前が別のオペレーターとして
        // いるかで見分ける。
        let names: std::collections::HashSet<&str> = combat
            .operators
            .values()
            .map(|op| op.name.as_str())
            .collect();
        let patch_bases: Vec<String> = combat
            .operators
            .values()
            .filter_map(|op| patch_base(&op.name))
            .filter(|base| names.contains(base.as_str()))
            .collect();
        let profession_words = |profession: &str| -> &'static [&'static str] {
            PROFESSION_WORDS
                .iter()
                .find(|(p, _)| *p == profession)
                .map(|(_, w)| *w)
                .unwrap_or_default()
        };
        for op in combat.operators.values() {
            let i = index.names.len();
            index.names.push(NameCandidate {
                id: op.id.clone(),
                name: op.name.clone(),
            });
            let mut keys = vec![op.id.clone(), op.name.clone(), op.cn_name.clone()];
            if !op.detail.appellation.is_empty() {
                keys.push(op.detail.appellation.clone());
            }
            // 職業違いのあるオペレーターは、元の形も含めて「職業＋名前」で引けるようにする。
            let base_name = if patch_bases.contains(&op.name) {
                Some(op.name.clone())
            } else {
                patch_base(&op.name).filter(|base| patch_bases.contains(base))
            };
            if let Some(base) = base_name {
                keys.push(base.clone());
                let mut bases = vec![base];
                if !op.detail.appellation.is_empty() {
                    bases.push(op.detail.appellation.clone());
                }
                for b in &bases {
                    for w in profession_words(&op.profession) {
                        keys.push(format!("{w}{b}"));
                        keys.push(format!("{b}{w}"));
                    }
                }
            }
            if let Some(base) = combat.operators.get(&op.detail.alter_of) {
                let mut bases = vec![base.name.clone(), base.cn_name.clone()];
                if !base.detail.appellation.is_empty() {
                    bases.push(base.detail.appellation.clone());
                }
                for b in &bases {
                    for w in ALTER_WORDS {
                        keys.push(format!("{w}{b}"));
                        keys.push(format!("{b}{w}"));
                    }
                }
            }
            for key in keys {
                let key = normalize(&key);
                if key.is_empty() {
                    continue;
                }
                let slot = index.by_key.entry(key).or_default();
                if !slot.contains(&i) {
                    slot.push(i);
                }
            }
        }
        index
    }

    pub fn resolve(&self, query: &str) -> NameMatch {
        let Some(hits) = self.by_key.get(&normalize(query)) else {
            return NameMatch::NotFound;
        };
        match hits.as_slice() {
            [] => NameMatch::NotFound,
            [i] => NameMatch::Found(self.names[*i].id.clone()),
            many => NameMatch::Ambiguous(many.iter().map(|i| self.names[*i].clone()).collect()),
        }
    }

    /// 近い名前の提案に使う表示名の一覧。
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.names.iter().map(|c| c.name.as_str())
    }
}

#[cfg(test)]
mod tests;
