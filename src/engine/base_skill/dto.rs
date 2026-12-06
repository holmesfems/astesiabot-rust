//! 基地スキルの絞り込み結果の DTO。API はこれをそのまま JSON にする。

use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize)]
pub struct BaseSkillResult {
    /// 絞り込んだ施設（日本版の施設名）。
    pub rooms: Vec<&'static str>,
    pub operator_count: usize,
    pub operators: Vec<OperatorBaseSkills>,
    /// 説明文に出てくる用語の id → 中身（ゲームでは押すと出る、対象の施設・スキル・オペレーターの一覧）。
    pub terms: BTreeMap<String, TermView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OperatorBaseSkills {
    pub id: String,
    pub name: String,
    pub rarity: u8,
    /// false なら日本版に未実装（説明文は中国語）。
    pub in_global: bool,
    pub skills: Vec<BaseSkillView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BaseSkillView {
    /// 同じ id なら同じ効果。
    pub id: String,
    pub room: &'static str,
    pub name: String,
    pub description: String,
    /// 説明文に出てくる用語の id（`terms` で引く）。
    pub terms: Vec<String>,
    /// 解放条件の昇進とレベル。
    pub phase: u8,
    pub level: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct TermView {
    pub name: String,
    pub description: String,
}
