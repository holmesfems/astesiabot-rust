//! 基地スキルの絞り込み（施設・手持ちのオペレーター・キーワード）。
//! シフトの組み立てはしない（スキルごとの独自のルールを読むのは呼び出し側）。

pub mod dto;
#[cfg(test)]
mod tests;

use crate::engine::external_source::base_skills::BaseSkills;
use crate::engine::external_source::operator_combat::OperatorCombat;
use dto::*;
use std::collections::BTreeMap;

/// 基地の施設。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Room {
    Control,
    Power,
    Manufacture,
    Trading,
    Meeting,
    Hire,
    Dormitory,
    Training,
    Workshop,
}

impl Room {
    pub const ALL: [Room; 9] = [
        Room::Control,
        Room::Power,
        Room::Manufacture,
        Room::Trading,
        Room::Meeting,
        Room::Hire,
        Room::Dormitory,
        Room::Training,
        Room::Workshop,
    ];

    /// 既定の施設（交代で回すもの）。宿舎・訓練室・加工所はシフトにしないので入れない。
    pub const SHIFT: [Room; 6] = [
        Room::Control,
        Room::Power,
        Room::Manufacture,
        Room::Trading,
        Room::Meeting,
        Room::Hire,
    ];

    /// ゲームデータの `roomType`。
    pub fn key(self) -> &'static str {
        match self {
            Room::Control => "CONTROL",
            Room::Power => "POWER",
            Room::Manufacture => "MANUFACTURE",
            Room::Trading => "TRADING",
            Room::Meeting => "MEETING",
            Room::Hire => "HIRE",
            Room::Dormitory => "DORMITORY",
            Room::Training => "TRAINING",
            Room::Workshop => "WORKSHOP",
        }
    }

    /// 日本版の施設名。
    pub fn name(self) -> &'static str {
        match self {
            Room::Control => "制御中枢",
            Room::Power => "発電所",
            Room::Manufacture => "製造所",
            Room::Trading => "貿易所",
            Room::Meeting => "応接室",
            Room::Hire => "事務室",
            Room::Dormitory => "宿舎",
            Room::Training => "訓練室",
            Room::Workshop => "加工所",
        }
    }

    /// 施設名・略称・`roomType`（大文字小文字は問わない）から。
    pub fn parse(input: &str) -> Option<Room> {
        let input = input.trim();
        let aliases: &[(&str, Room)] = &[
            ("中枢", Room::Control),
            ("制御", Room::Control),
            ("発電", Room::Power),
            ("電力", Room::Power),
            ("製造", Room::Manufacture),
            ("貿易", Room::Trading),
            ("応接", Room::Meeting),
            ("事務", Room::Hire),
            ("人事", Room::Hire),
            ("訓練", Room::Training),
            ("加工", Room::Workshop),
        ];
        Self::ALL
            .into_iter()
            .find(|r| r.name() == input || r.key().eq_ignore_ascii_case(input))
            .or_else(|| {
                aliases
                    .iter()
                    .find(|(alias, _)| *alias == input)
                    .map(|(_, r)| *r)
            })
    }

    /// 受け付ける書き方の一覧（近い候補の提案用）。
    pub fn names() -> impl Iterator<Item = &'static str> {
        Self::ALL.into_iter().map(Room::name)
    }

    fn from_key(key: &str) -> Option<Room> {
        Self::ALL.into_iter().find(|r| r.key() == key)
    }
}

#[derive(Clone, Debug)]
pub struct BaseSkillQuery {
    /// 手持ちのオペレーターの char_id。None なら全員。
    pub operators: Option<Vec<String>>,
    pub rooms: Vec<Room>,
    /// スキル名・説明文・用語の名前と中身のどれかに含まれる文字。
    pub keyword: Option<String>,
    /// 日本版にいないオペレーターも入れるか。
    pub include_mainland: bool,
}

impl Default for BaseSkillQuery {
    fn default() -> Self {
        Self {
            operators: None,
            rooms: Room::SHIFT.to_vec(),
            keyword: None,
            include_mainland: false,
        }
    }
}

/// 条件に合うスキルを持つオペレーター（★の高い順、同じ★は id 順）と、出てきた用語。
pub fn search(
    base: &BaseSkills,
    combat: &OperatorCombat,
    query: &BaseSkillQuery,
) -> BaseSkillResult {
    let keyword = query
        .keyword
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty())
        .map(str::to_lowercase);
    let matches_keyword = |skill: &crate::engine::external_source::base_skills::BaseSkill| {
        let Some(keyword) = &keyword else {
            return true;
        };
        let term_texts = skill
            .terms
            .iter()
            .filter_map(|id| base.terms.get(id))
            .flat_map(|t| [&t.name, &t.description]);
        [&skill.name, &skill.description]
            .into_iter()
            .chain(term_texts)
            .any(|text| text.to_lowercase().contains(keyword.as_str()))
    };

    let mut operators = Vec::new();
    let mut terms = BTreeMap::new();
    for (id, entry) in &base.operators {
        if !query.include_mainland && !entry.in_global {
            continue;
        }
        if let Some(roster) = &query.operators {
            if !roster.contains(id) {
                continue;
            }
        }
        let skills: Vec<BaseSkillView> = entry
            .skills
            .iter()
            .filter_map(|skill| {
                let room = Room::from_key(&skill.room)?;
                (query.rooms.contains(&room) && matches_keyword(skill)).then(|| BaseSkillView {
                    id: skill.id.clone(),
                    room: room.name(),
                    name: skill.name.clone(),
                    description: skill.description.clone(),
                    terms: skill.terms.clone(),
                    phase: skill.phase,
                    level: skill.level,
                })
            })
            .collect();
        if skills.is_empty() {
            continue;
        }
        for term_id in skills.iter().flat_map(|s| &s.terms) {
            if let Some(term) = base.terms.get(term_id) {
                terms.entry(term_id.clone()).or_insert_with(|| TermView {
                    name: term.name.clone(),
                    description: term.description.clone(),
                });
            }
        }
        let op = combat.operators.get(id);
        operators.push(OperatorBaseSkills {
            id: id.clone(),
            name: op.map_or_else(|| id.clone(), |o| o.name.clone()),
            rarity: op.map_or(0, |o| o.detail.rarity),
            in_global: entry.in_global,
            skills,
        });
    }
    operators.sort_by(|a, b| b.rarity.cmp(&a.rarity).then_with(|| a.id.cmp(&b.id)));
    BaseSkillResult {
        rooms: query.rooms.iter().map(|r| r.name()).collect(),
        operator_count: operators.len(),
        operators,
        terms,
    }
}
