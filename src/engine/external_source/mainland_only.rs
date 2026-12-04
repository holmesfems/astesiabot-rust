//! 大陸版のゲームデータにあって、日本版のゲームデータにまだ無いもの（素材・本編のステージ）。
//! グローバル版の理性価値計算から外すものをこれで決める。
//!
//! Source ではない（実行時は fetch しない）。`regen_seeds` だけが作り直し、実行時は
//! `include_str!` で埋め込んだ Seed を読むだけ。stage_table は1ファイル20MB を超えるので
//! 起動のたびに取りに行かない。素材とステージを同じ Seed から決めるので、片方だけが
//! 切り替わって理性価値の連立方程式が合わなくなることがない（合わなければ Seed の PR の
//! テストで落ちる）。

use super::cache::write_seed_file;
use super::http::{client, fetch_typed_with_retry};
use super::{BoxFuture, FetchError};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::sync::OnceLock;

const ITEM_TABLE_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/item_table.json";
const ITEM_TABLE_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/item_table.json";
const STAGE_TABLE_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/stage_table.json";
const STAGE_TABLE_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/stage_table.json";

pub const SEED_PATH: &str = "data/seed/mainland_only.json";
const EMBEDDED_JSON: &str = include_str!("../../../data/seed/mainland_only.json");

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MainlandOnly {
    /// 日本版に無い素材の中国語名（理性価値表の対象を中国語名で持っているため）。
    pub items: BTreeSet<String>,
    /// 日本版に無い本編（MAIN / SUB）のステージ ID（penguin-stats の stageId と同じ）。
    /// 常設化したサイドストーリーは日本版で ID が違うので対象にしない。
    pub stages: BTreeSet<String>,
}

impl MainlandOnly {
    /// ビルド時に埋め込んだ Seed。プロセス内で1回だけパースする。
    pub fn embedded() -> &'static Self {
        static CELL: OnceLock<MainlandOnly> = OnceLock::new();
        CELL.get_or_init(|| {
            serde_json::from_str(EMBEDDED_JSON).expect("data/seed/mainland_only.json should parse")
        })
    }
}

#[derive(Deserialize)]
struct RawItemTable<V> {
    items: HashMap<String, V>,
}

#[derive(Deserialize)]
struct RawCnItem {
    name: String,
    #[serde(rename = "itemType")]
    item_type: String,
}

#[derive(Deserialize)]
struct RawStageTable<V> {
    stages: HashMap<String, V>,
}

#[derive(Deserialize)]
struct RawCnStage {
    #[serde(rename = "stageType")]
    stage_type: String,
}

pub fn fetch() -> BoxFuture<'static, Result<MainlandOnly, FetchError>> {
    Box::pin(fetch_impl())
}

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

async fn fetch_impl() -> Result<MainlandOnly, FetchError> {
    let client = client();
    let (cn_items, jp_items) = tokio::try_join!(
        fetch_typed_with_retry::<RawItemTable<RawCnItem>>(&client, ITEM_TABLE_URL_CN),
        fetch_typed_with_retry::<RawItemTable<IgnoredAny>>(&client, ITEM_TABLE_URL_JP),
    )?;
    // stage_table は大きいので、同時に取らずに1つずつ取る（メモリと帯域を食い合わない）。
    let cn_stages: RawStageTable<RawCnStage> =
        fetch_typed_with_retry(&client, STAGE_TABLE_URL_CN).await?;
    let jp_stages: RawStageTable<IgnoredAny> =
        fetch_typed_with_retry(&client, STAGE_TABLE_URL_JP).await?;
    build(
        &cn_items.items,
        &jp_items.items,
        &cn_stages.stages,
        &jp_stages.stages,
    )
}

fn build<A, B>(
    cn_items: &HashMap<String, RawCnItem>,
    jp_items: &HashMap<String, A>,
    cn_stages: &HashMap<String, RawCnStage>,
    jp_stages: &HashMap<String, B>,
) -> Result<MainlandOnly, FetchError> {
    // 日本版の表が空（形が変わって読めなかった等）だと、大陸版の全部が「日本版に無い」になり
    // グローバル版の計算が空になる。黙って進めずに失敗にする。
    if jp_items.is_empty() || jp_stages.is_empty() {
        return Err("日本版の item_table か stage_table が空です".into());
    }
    let items = cn_items
        .iter()
        .filter(|(id, item)| item.item_type == "MATERIAL" && !jp_items.contains_key(*id))
        .map(|(_, item)| item.name.clone())
        .collect();
    let stages = cn_stages
        .iter()
        .filter(|(id, stage)| {
            matches!(stage.stage_type.as_str(), "MAIN" | "SUB") && !jp_stages.contains_key(*id)
        })
        .map(|(id, _)| id.clone())
        .collect();
    Ok(MainlandOnly { items, stages })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cn_item(name: &str, item_type: &str) -> RawCnItem {
        RawCnItem {
            name: name.to_string(),
            item_type: item_type.to_string(),
        }
    }

    fn cn_stage(stage_type: &str) -> RawCnStage {
        RawCnStage {
            stage_type: stage_type.to_string(),
        }
    }

    #[test]
    fn embedded_seed_parses() {
        MainlandOnly::embedded();
    }

    #[test]
    fn keeps_only_cn_materials_and_main_stages_missing_from_jp() {
        let cn_items = HashMap::from([
            ("31113".to_string(), cn_item("电极单元", "MATERIAL")),
            ("30012".to_string(), cn_item("固源岩", "MATERIAL")),
            ("furni_x".to_string(), cn_item("家具", "FURN")),
        ]);
        let jp_items = HashMap::from([("30012".to_string(), ())]);
        let cn_stages = HashMap::from([
            ("main_17-10".to_string(), cn_stage("MAIN")),
            ("sub_02-01".to_string(), cn_stage("SUB")),
            ("main_01-07".to_string(), cn_stage("MAIN")),
            ("act99side_01".to_string(), cn_stage("ACTIVITY")),
        ]);
        let jp_stages = HashMap::from([("main_01-07".to_string(), ())]);

        let got = build(&cn_items, &jp_items, &cn_stages, &jp_stages).unwrap();

        assert_eq!(got.items, BTreeSet::from(["电极单元".to_string()]));
        assert_eq!(
            got.stages,
            BTreeSet::from(["main_17-10".to_string(), "sub_02-01".to_string()])
        );
    }

    #[test]
    fn empty_jp_tables_are_an_error() {
        let cn_items = HashMap::from([("30012".to_string(), cn_item("固源岩", "MATERIAL"))]);
        let cn_stages = HashMap::from([("main_01-07".to_string(), cn_stage("MAIN"))]);
        let empty: HashMap<String, ()> = HashMap::new();
        let jp_items = HashMap::from([("30012".to_string(), ())]);
        let jp_stages = HashMap::from([("main_01-07".to_string(), ())]);

        assert!(build(&cn_items, &empty, &cn_stages, &jp_stages).is_err());
        assert!(build(&cn_items, &jp_items, &cn_stages, &empty).is_err());
    }
}
