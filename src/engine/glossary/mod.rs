//! 用語・名前の日中対訳の検索。中国語でも日本語でも引ける。
//!
//! 名前のほかに、用語（term）だけは中身の説明文からも引ける（「重量」で「反重力」が出る）。使用例の文は
//! 引かない（同じ語が何件も当たって、訳を探せなくなるため）。

#[cfg(test)]
mod tests;

use crate::engine::external_source::glossary::{Glossary, GlossaryEntry, GlossaryKind};
use crate::engine::operator_name::normalize;

/// 当たった1件。
pub struct GlossaryHit<'a> {
    pub entry: &'a GlossaryEntry,
    /// 名前には無く、用語の説明文に当たったか。
    pub by_description: bool,
}

/// 検索の結果。
pub struct GlossaryHits<'a> {
    /// 当たった件数（`hits` に入らなかったものも含む）。
    pub total: usize,
    /// 名前の完全一致 → 前方一致 → 部分一致 → 説明文の順。同じ段の中は種類・名前の短い順。
    pub hits: Vec<GlossaryHit<'a>>,
}

/// 1件の名前（中国語・日本語・仮訳）。
fn names(entry: &GlossaryEntry) -> impl Iterator<Item = &str> {
    [&entry.zh, &entry.ja, &entry.ja_provisional]
        .into_iter()
        .filter_map(|name| name.as_deref())
}

/// 説明文に当たったものの段（名前に当たったどの段よりも後）。
const DESCRIPTION_STAGE: u8 = 3;

fn description_has(entry: &GlossaryEntry, query: &str) -> bool {
    entry.kind == GlossaryKind::Term
        && [&entry.description_zh, &entry.description_ja]
            .into_iter()
            .flatten()
            .any(|text| normalize(text).contains(query))
}

/// 名前がクエリにどれだけ近いか（小さいほど近い。当たらなければ None）。
fn rank(name: &str, query: &str) -> Option<(u8, usize)> {
    let name = normalize(name);
    let stage = match name.find(query)? {
        0 if name.len() == query.len() => 0,
        0 => 1,
        _ => 2,
    };
    Some((stage, name.chars().count()))
}

pub fn search<'a>(
    glossary: &'a Glossary,
    query: &str,
    kind: Option<GlossaryKind>,
    limit: usize,
) -> GlossaryHits<'a> {
    let query = normalize(query);
    // 記号だけのクエリは空になり、全件に当たってしまう。
    if query.is_empty() {
        return GlossaryHits {
            total: 0,
            hits: Vec::new(),
        };
    }
    let mut hits: Vec<_> = glossary
        .entries
        .iter()
        .filter(|e| kind.is_none_or(|k| e.kind == k))
        .filter_map(|e| {
            let (stage, len) = names(e)
                .filter_map(|n| rank(n, &query))
                .min()
                .or_else(|| description_has(e, &query).then_some((DESCRIPTION_STAGE, 0)))?;
            Some(((stage, e.kind, len, &e.id), e))
        })
        .collect();
    hits.sort_by_key(|(key, _)| *key);
    GlossaryHits {
        total: hits.len(),
        hits: hits
            .into_iter()
            .take(limit)
            .map(|((stage, ..), entry)| GlossaryHit {
                entry,
                by_description: stage == DESCRIPTION_STAGE,
            })
            .collect(),
    }
}

/// 近い候補を探す相手の名前（全部）。
pub fn all_names(
    glossary: &Glossary,
    kind: Option<GlossaryKind>,
) -> impl Iterator<Item = &str> + '_ {
    glossary
        .entries
        .iter()
        .filter(move |e| kind.is_none_or(|k| e.kind == k))
        .flat_map(names)
}
