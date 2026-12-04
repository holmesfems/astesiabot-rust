use crate::engine::external_source::mainland_only::MainlandOnly;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 大陸版(CN)基準かグローバル版基準かの計算軸
/// （bool blindness を避けるためboolでなくenumにした）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Server {
    Global,
    Mainland,
}

/// 理性価値表の計算対象アイテム（中国語名）。表示順はこの並びに従う。
/// 大陸版にだけある素材も書いてよい（グローバル版では [`MainlandOnly`] で外れる）。
pub const VALUE_TARGET: &[&str] = &[
    "基础作战记录",
    "初级作战记录",
    "中级作战记录",
    "高级作战记录",
    "赤金",
    "龙门币1000",
    "源岩",
    "固源岩",
    "固源岩组",
    "提纯源岩",
    "破损装置",
    "装置",
    "全新装置",
    "改量装置",
    "酯原料",
    "聚酸酯",
    "聚酸酯组",
    "聚酸酯块",
    "代糖",
    "糖",
    "糖组",
    "糖聚块",
    "异铁碎片",
    "异铁",
    "异铁组",
    "异铁块",
    "双酮",
    "酮凝集",
    "酮凝集组",
    "酮阵列",
    "扭转醇",
    "白马醇",
    "轻锰矿",
    "三水锰矿",
    "研磨石",
    "五水研磨石",
    "RMA70-12",
    "RMA70-24",
    "凝胶",
    "聚合凝胶",
    "炽合金",
    "炽合金块",
    "晶体元件",
    "晶体电路",
    "半自然溶剂",
    "精炼溶剂",
    "化合切削液",
    "切削原液",
    "转质盐组",
    "转质盐聚块",
    "褐素纤维",
    "固化纤维板",
    "环烃聚质",
    "环烃预制体",
    "类凝结核",
    "手性屈光体",
    "聚合剂",
    "双极纳米片",
    "D32钢",
    "晶体电子单元",
    "烧结核凝晶",
    "重相位对映体",
    "技巧概要·卷1",
    "技巧概要·卷2",
    "技巧概要·卷3",
    "电极单元",
    "聚能动力单元",
    "液化高能气体",
    "液化醚吸聚体",
];

/// 初級資格証(te2list)の対象アイテム。
pub const ITEM_RARITY2: &[&str] = &[
    "固源岩组",
    "全新装置",
    "聚酸酯组",
    "糖组",
    "异铁组",
    "酮凝集组",
    "扭转醇",
    "轻锰矿",
    "研磨石",
    "RMA70-12",
    "凝胶",
    "炽合金",
    "晶体元件",
    "半自然溶剂",
    "化合切削液",
    "转质盐组",
    "褐素纤维",
    "环烃聚质",
    "类凝结核",
    "电极单元",
    "液化高能气体",
];

/// 上級資格証(te3list)の対象アイテム。
pub const ITEM_RARITY3: &[&str] = &[
    "提纯源岩",
    "改量装置",
    "聚酸酯块",
    "糖聚块",
    "异铁块",
    "酮阵列",
    "白马醇",
    "三水锰矿",
    "五水研磨石",
    "RMA70-24",
    "聚合凝胶",
    "炽合金块",
    "晶体电路",
    "精炼溶剂",
    "切削原液",
    "转质盐聚块",
    "固化纤维板",
    "环烃预制体",
    "手性屈光体",
    "聚能动力单元",
    "液化醚吸聚体",
];

/// 上級素材(Item_rarity4)。中級換算(`rare3and4ToRare2`)専用で、資格証効率表には出てこない。
pub const ITEM_RARITY4: &[&str] = &[
    "聚合剂",
    "双极纳米片",
    "D32钢",
    "晶体电子单元",
    "烧结核凝晶",
    "重相位对映体",
];

/// グローバル版では、日本版にまだ無い素材を外す。
fn available_items(
    list: &[&'static str],
    server: Server,
    mainland_only: &MainlandOnly,
) -> Vec<&'static str> {
    list.iter()
        .copied()
        .filter(|zh| server == Server::Mainland || !mainland_only.items.contains(*zh))
        .collect()
}

pub fn value_target(server: Server) -> Vec<&'static str> {
    available_items(VALUE_TARGET, server, MainlandOnly::embedded())
}

pub fn item_rarity2(server: Server) -> Vec<&'static str> {
    available_items(ITEM_RARITY2, server, MainlandOnly::embedded())
}

pub fn item_rarity3(server: Server) -> Vec<&'static str> {
    available_items(ITEM_RARITY3, server, MainlandOnly::embedded())
}

pub fn item_rarity4(server: Server) -> Vec<&'static str> {
    available_items(ITEM_RARITY4, server, MainlandOnly::embedded())
}

/// グローバル版の計算から外す本編ステージか（日本版にまだ無いもの）。
pub fn is_mainland_only_stage(stage_id: &str, server: Server) -> bool {
    stage_excluded(stage_id, server, MainlandOnly::embedded())
}

fn stage_excluded(stage_id: &str, server: Server, mainland_only: &MainlandOnly) -> bool {
    server == Server::Global && mainland_only.stages.contains(stage_id)
}

/// `data/risei/stage_category.json` の1カテゴリ分。
#[derive(Debug, Clone, Deserialize)]
pub struct StageCategoryInfo {
    #[serde(rename = "Stages")]
    pub stages: Vec<String>,
    #[serde(rename = "Items")]
    pub items: Vec<String>,
    #[serde(rename = "MainItem")]
    pub main_item: String,
    pub to_ja: String,
    #[serde(rename = "SubItem", default)]
    pub sub_item: Vec<String>,
    #[serde(rename = "SubOrder", default)]
    pub sub_order: Vec<i64>,
}

#[derive(Debug, Deserialize)]
pub struct StageCategoryFile {
    pub main: BTreeMap<String, StageCategoryInfo>,
}

pub const STAGE_CATEGORY_PATH: &str = "data/risei/stage_category.json";

pub fn load_stage_category_file(
) -> Result<StageCategoryFile, crate::engine::risei_calculator_engine::Error> {
    let s = std::fs::read_to_string(STAGE_CATEGORY_PATH)?;
    Ok(serde_json::from_str(&s)?)
}

/// サーバに応じたカテゴリ辞書。グローバル版では、日本版にまだ無い素材を含むカテゴリを外す
/// （素材だけ外してカテゴリを残すと、理性価値の連立方程式が正方行列にならない）。
pub fn stage_category_dict(
    file: &StageCategoryFile,
    server: Server,
) -> BTreeMap<String, StageCategoryInfo> {
    categories_for(file, server, MainlandOnly::embedded())
}

/// 大陸版にしか無いカテゴリか（グローバル版では計算から外れているもの）。
pub fn is_mainland_only_category(file: &StageCategoryFile, key: &str) -> bool {
    file.main.contains_key(key) && !stage_category_dict(file, Server::Global).contains_key(key)
}

fn categories_for(
    file: &StageCategoryFile,
    server: Server,
    mainland_only: &MainlandOnly,
) -> BTreeMap<String, StageCategoryInfo> {
    file.main
        .iter()
        .filter(|(_, info)| {
            server == Server::Mainland
                || !info.items.iter().any(|zh| mainland_only.items.contains(zh))
        })
        .map(|(key, info)| (key.clone(), info.clone()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    /// 日本版に17章と新素材がまだ無かったころの状態。
    fn before_chapter17_in_jp() -> MainlandOnly {
        MainlandOnly {
            items: BTreeSet::from([
                "电极单元".to_string(),
                "聚能动力单元".to_string(),
                "液化高能气体".to_string(),
                "液化醚吸聚体".to_string(),
            ]),
            stages: BTreeSet::from(["main_17-10".to_string()]),
        }
    }

    fn category(items: &[&str]) -> StageCategoryInfo {
        StageCategoryInfo {
            stages: vec![],
            items: items.iter().map(|s| s.to_string()).collect(),
            main_item: items[0].to_string(),
            to_ja: String::new(),
            sub_item: vec![],
            sub_order: vec![],
        }
    }

    #[test]
    fn global_drops_items_missing_from_jp_and_mainland_keeps_them() {
        let mainland_only = before_chapter17_in_jp();

        let global = available_items(VALUE_TARGET, Server::Global, &mainland_only);
        assert!(!global.contains(&"电极单元"));
        assert!(global.contains(&"固源岩"));
        assert_eq!(global.len(), VALUE_TARGET.len() - 4);

        let mainland = available_items(VALUE_TARGET, Server::Mainland, &mainland_only);
        assert_eq!(mainland, VALUE_TARGET.to_vec());
    }

    #[test]
    fn global_drops_categories_containing_items_missing_from_jp() {
        let file = StageCategoryFile {
            main: BTreeMap::from([
                ("源岩".to_string(), category(&["固源岩", "提纯源岩"])),
                ("电极".to_string(), category(&["电极单元", "聚能动力单元"])),
            ]),
        };
        let mainland_only = before_chapter17_in_jp();

        let global: Vec<String> = categories_for(&file, Server::Global, &mainland_only)
            .into_keys()
            .collect();
        assert_eq!(global, ["源岩"]);

        let mainland = categories_for(&file, Server::Mainland, &mainland_only);
        assert_eq!(mainland.len(), 2);
    }

    #[test]
    fn global_excludes_stages_missing_from_jp() {
        let mainland_only = before_chapter17_in_jp();
        assert!(stage_excluded("main_17-10", Server::Global, &mainland_only));
        assert!(!stage_excluded(
            "main_01-07",
            Server::Global,
            &mainland_only
        ));
        assert!(!stage_excluded(
            "main_17-10",
            Server::Mainland,
            &mainland_only
        ));
    }
}
