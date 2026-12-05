use super::cache::write_seed_file;
use super::http::{client, fetch_json_with_retry};
use super::{BoxFuture, FetchError};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

mod description;
mod raw;

pub use description::render_template;

use raw::RawSkillLevel;

const SKILL_TABLE_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/skill_table.json";
const SKILL_TABLE_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/skill_table.json";

pub const SEED_PATH: &str = "data/seed/skill_data.json";

/// スキル1件分。
#[derive(Serialize, Deserialize, Default, Clone)]
pub struct SkillItem {
    pub name: String,
    /// 最大レベルの説明文（ヘッダ込みで組み立て済み）。説明文が無いスキルは空文字列。
    pub description: String,
    /// 最大レベルのblackboard（キー→値。`value`が`None`の項目は除外済み）。
    /// フレームキル計算機がスキル倍率等の数値をそのまま参照するための生データで、
    /// `description`の文字列組み立てとは独立に持つ。`IndexMap`はJSON上の元の並び順を
    /// 保持するため（挿入順保持が必要な他ソースとの一貫性。厳密な順序依存は今のところ無い）。
    pub blackboard: IndexMap<String, f64>,
    /// レベル1〜(データに存在する数だけ)のblackboard一覧（フレームキル計算機の
    /// 「条件付きバフ」がスキルLv/特化段階から値を機械抽出するために使う。`blackboard`
    /// (最大レベルのみ)とは独立に持つ。既存の`get_blackboard`のAPIは変えない）。
    #[serde(default)]
    pub blackboard_by_level: Vec<IndexMap<String, f64>>,
    /// フレームキル計算機の「弾薬スキル」タグ判定用（machine-only）。
    /// `durationType == "AMMO"`かどうか（`raw.rs::RawSkillLevel::duration_type`参照）。
    #[serde(default)]
    pub is_ammo_skill: bool,
    /// 以下は性能まとめ（`engine/operator_profile`）用。最大レベルの `skillType`
    /// （"AUTO" / "MANUAL" / "PASSIVE"）・`spData.spType`・`durationType`。
    #[serde(default)]
    pub skill_type: String,
    #[serde(default)]
    pub sp_type: String,
    #[serde(default)]
    pub duration_type: String,
    /// 説明文の原文（プレースホルダ入り）。レベル間で同じ文は1つにまとめ、`levels[].template` で指す。
    #[serde(default)]
    pub templates: Vec<String>,
    /// レベル1〜(データに存在する数だけ)。値は `blackboard_by_level` の同じ位置と組で使う。
    #[serde(default)]
    pub levels: Vec<SkillLevelInfo>,
}

/// スキル1レベル分の数値（説明文の値は `SkillItem::blackboard_by_level`）。
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
pub struct SkillLevelInfo {
    pub template: usize,
    pub sp_cost: i64,
    pub init_sp: i64,
    /// 秒。持続の無いスキルは0以下。
    pub duration: f64,
    pub range_id: String,
}

/// スキルID→名前/説明文。
#[derive(Serialize, Deserialize, Default)]
pub struct SkillData {
    id_to_item: HashMap<String, SkillItem>,
}

impl SkillData {
    /// idから名前を解決する。無ければ"Missing"。
    pub fn get_str(&self, id: &str) -> &str {
        self.id_to_item
            .get(id)
            .map(|item| item.name.as_str())
            .unwrap_or("Missing")
    }

    /// idから説明文を解決する。無ければ空文字列。
    pub fn get_description(&self, id: &str) -> &str {
        self.id_to_item
            .get(id)
            .map(|item| item.description.as_str())
            .unwrap_or("")
    }

    /// idから最大レベルのblackboardを解決する。無ければ`None`。
    pub fn get_blackboard(&self, id: &str) -> Option<&IndexMap<String, f64>> {
        self.id_to_item.get(id).map(|item| &item.blackboard)
    }

    /// idからレベル1〜(データに存在する数だけ)のblackboard一覧を解決する。無ければ`None`。
    /// フレームキル計算機の「条件付きバフ」がスキルLv/特化段階から値を機械抽出するために使う。
    pub fn get_blackboard_by_level(&self, id: &str) -> Option<&Vec<IndexMap<String, f64>>> {
        self.id_to_item
            .get(id)
            .map(|item| &item.blackboard_by_level)
    }

    /// idが「弾薬スキル」(`durationType == "AMMO"`)かどうか。無ければfalse。
    pub fn is_ammo_skill(&self, id: &str) -> bool {
        self.id_to_item
            .get(id)
            .map(|item| item.is_ammo_skill)
            .unwrap_or(false)
    }

    /// idからスキル1件を丸ごと引く。無ければ`None`。
    pub fn get(&self, id: &str) -> Option<&SkillItem> {
        self.id_to_item.get(id)
    }

    #[cfg(test)]
    pub fn empty_for_test() -> Self {
        Self::default()
    }
}

pub fn fetch() -> BoxFuture<'static, Result<SkillData, FetchError>> {
    Box::pin(fetch_impl())
}

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch_impl().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

async fn fetch_impl() -> Result<SkillData, FetchError> {
    let client = client();
    let (cn_table, jp_table) = tokio::try_join!(
        fetch_json_with_retry(&client, SKILL_TABLE_URL_CN),
        fetch_json_with_retry(&client, SKILL_TABLE_URL_JP),
    )?;

    let mut id_to_item = HashMap::new();
    if let Value::Object(cn_map) = &cn_table {
        for (id, cn_value) in cn_map {
            let jp_value = jp_table.get(id.as_str());
            let source = jp_value.unwrap_or(cn_value);
            // 最大レベル(`levels`の末尾)のデータから名前/説明文を組み立てる。
            let Some(levels) = source.get("levels").and_then(Value::as_array) else {
                continue;
            };
            let Some(last_level) = levels.last() else {
                continue;
            };
            let Ok(level) = serde_json::from_value::<RawSkillLevel>(last_level.clone()) else {
                continue;
            };
            let description = description::build_description(&level);
            // `value`が`None`の項目は除外する。
            let blackboard: IndexMap<String, f64> = level
                .blackboard
                .iter()
                .filter_map(|item| item.value.map(|v| (item.key.clone(), v)))
                .collect();
            let is_ammo_skill = level.duration_type == "AMMO";
            // レベル1〜(データに存在する数だけ)のblackboardも保持する。1レベルでも
            // deserialize/構造が壊れているものは黙って空blackboardのまま積む
            // （name/description解決自体は最大レベルのみに依存するため、ここで丸ごと
            // スキップして`id_to_item`への挿入自体を諦める必要は無い）。
            let blackboard_by_level: Vec<IndexMap<String, f64>> = levels
                .iter()
                .map(|lv| {
                    serde_json::from_value::<RawSkillLevel>(lv.clone())
                        .map(|parsed| {
                            parsed
                                .blackboard
                                .iter()
                                .filter_map(|item| item.value.map(|v| (item.key.clone(), v)))
                                .collect()
                        })
                        .unwrap_or_default()
                })
                .collect();
            let mut templates: Vec<String> = Vec::new();
            let level_infos: Vec<SkillLevelInfo> = levels
                .iter()
                .map(|lv| {
                    let parsed = serde_json::from_value::<RawSkillLevel>(lv.clone()).ok();
                    let text = parsed
                        .as_ref()
                        .and_then(|p| p.description.clone())
                        .unwrap_or_default();
                    let template = match templates.iter().position(|t| *t == text) {
                        Some(i) => i,
                        None => {
                            templates.push(text);
                            templates.len() - 1
                        }
                    };
                    let Some(p) = parsed else {
                        return SkillLevelInfo {
                            template,
                            ..Default::default()
                        };
                    };
                    SkillLevelInfo {
                        template,
                        sp_cost: p.sp_data.sp_cost,
                        init_sp: p.sp_data.init_sp,
                        duration: p.duration,
                        range_id: p.range_id.unwrap_or_default(),
                    }
                })
                .collect();
            id_to_item.insert(
                id.clone(),
                SkillItem {
                    skill_type: level.skill_type.clone(),
                    sp_type: level.sp_data.sp_type.clone(),
                    duration_type: level.duration_type.clone(),
                    name: level.name,
                    description,
                    blackboard,
                    blackboard_by_level,
                    is_ammo_skill,
                    templates,
                    levels: level_infos,
                },
            );
        }
    }
    Ok(SkillData { id_to_item })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 実ネットワークでスキル名/説明文を取得できるかの疎通確認。`cargo test -- --ignored` で明示実行する。
    #[tokio::test]
    #[ignore = "実ネットワークから取得する"]
    async fn fetch_gets_real_gamedata() {
        let data = fetch()
            .await
            .expect("fetch should succeed against real network");
        assert!(!data.id_to_item.is_empty());
        let has_description = data
            .id_to_item
            .values()
            .any(|item| !item.description.is_empty());
        assert!(
            has_description,
            "at least some skills should have a non-empty description"
        );
    }
}
