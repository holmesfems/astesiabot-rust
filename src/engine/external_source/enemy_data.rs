//! 敵のステータス（`levels/enemydata/enemy_database.json`）と図鑑（`enemy_handbook_table.json`）。
//!
//! Source ではない（実行時は fetch しない）。`regen_seeds` だけが JP/CN のゲームデータから
//! 作り直し、実行時は `include_str!` で埋め込んだ Seed を読むだけ。元の JSON は1ファイル16MB
//! あり、変わるのも新しい敵が入るときくらいなので、起動のたびに取りに行かない。

use super::cache::write_seed_file;
use super::http::{client, fetch_typed_with_retry};
use super::{BoxFuture, FetchError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

const DB_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/levels/enemydata/enemy_database.json";
const DB_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/levels/enemydata/enemy_database.json";
const HANDBOOK_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/enemy_handbook_table.json";
const HANDBOOK_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/enemy_handbook_table.json";

pub const SEED_PATH: &str = "data/seed/enemy_data.json";
const EMBEDDED_JSON: &str = include_str!("../../../data/seed/enemy_data.json");

/// 敵の一覧と、図鑑の評価（SS〜E）を決める数値の範囲。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnemyData {
    /// 評価の高い順（SS が先頭）。
    pub grade_bands: Vec<GradeBand>,
    /// id 順。
    pub enemies: Vec<Enemy>,
}

/// 図鑑の評価1段分。どの項目も `min` 以上 `max` 未満（`max` が None なら上限なし）。
/// 攻撃速度だけは攻撃間隔（秒）の範囲で、短いほど評価が高い。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GradeBand {
    pub grade: String,
    pub max_hp: GradeRange,
    pub atk: GradeRange,
    pub def: GradeRange,
    pub magic_resistance: GradeRange,
    pub move_speed: GradeRange,
    pub attack_interval: GradeRange,
    pub ep_damage_resistance: GradeRange,
    pub ep_resistance: GradeRange,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct GradeRange {
    pub min: f64,
    pub max: Option<f64>,
}

impl GradeRange {
    pub fn contains(&self, value: f64) -> bool {
        value >= self.min && self.max.is_none_or(|max| value < max)
    }
}

/// どちらのゲームデータから取ったか。JP に無い敵（日本版に未実装）は CN から取り、名前も中国語のまま。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnemyServer {
    Global,
    Mainland,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Enemy {
    pub id: String,
    pub name: String,
    pub server: EnemyServer,
    /// 図鑑の番号（例: HS07）。図鑑に載らない敵（召喚物・装置など）は None。
    pub index: Option<String>,
    /// 図鑑に載るか。
    pub in_handbook: bool,
    /// ステージで見られる短い説明（色付けのタグは外してある）。
    pub description: String,
    /// 図鑑の「ステータス」欄の箇条書き。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub abilities: Vec<String>,
    /// 与えるダメージの種類（PHYSIC / MAGIC / HEAL / NO_DAMAGE など。ゲームデータのまま）。
    pub damage_types: Vec<String>,
    /// 一緒に出てくる・関係する敵の id。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub link_enemies: Vec<String>,
    /// レベル順。各レベルはレベル0に上書きを重ねた後の値。
    pub levels: Vec<EnemyLevel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnemyLevel {
    pub level: u32,
    /// NORMAL / ELITE / BOSS
    pub level_type: String,
    /// MELEE / RANGED / ALL / NONE
    pub apply_way: String,
    /// WALK / FLY
    pub motion: String,
    pub stats: EnemyStats,
    /// 効かない状態異常（stun / silence / sleep / frozen / levitate / disarmedCombat /
    /// feared / palsy / attract）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub immunities: Vec<String>,
    /// 素質の値（例: `Weakness.damage_resistance` = 0.8）。説明文の「大幅に」などの中身。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub talents: Vec<Blackboard>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnemyStats {
    pub max_hp: i64,
    pub atk: i64,
    pub def: i64,
    pub magic_resistance: f64,
    /// 損傷耐性
    pub ep_damage_resistance: f64,
    /// 元素耐性
    pub ep_resistance: f64,
    pub move_speed: f64,
    pub attack_speed: f64,
    pub base_attack_time: f64,
    /// 重量
    pub mass_level: i64,
    /// 攻撃範囲の半径（マス）。近接は -1 などゲームデータのまま。
    pub range_radius: f64,
    pub hp_recovery_per_sec: f64,
    /// 防衛ラインに入られたときに減る耐久値。
    pub life_point_reduce: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Blackboard {
    pub key: String,
    pub value: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value_str: Option<String>,
}

/// 敵の値の上書き（ステージのデータが敵ごとに持つ）。None の項目は元の値のまま。
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EnemyOverride {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apply_way: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motion: Option<String>,
    /// 数値の上書き。キーは [`EnemyStats`] の項目名。
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub stats: BTreeMap<String, f64>,
    /// 状態異常が効かないか（true）効くか（false）。
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub immunities: BTreeMap<String, bool>,
    /// 素質。あれば丸ごと置き換わる。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub talents: Option<Vec<Blackboard>>,
}

impl EnemyOverride {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

impl EnemyStats {
    /// 項目名で値を読む。知らない名前は None。
    pub fn get(&self, key: &str) -> Option<f64> {
        Some(match key {
            "max_hp" => self.max_hp as f64,
            "atk" => self.atk as f64,
            "def" => self.def as f64,
            "magic_resistance" => self.magic_resistance,
            "ep_damage_resistance" => self.ep_damage_resistance,
            "ep_resistance" => self.ep_resistance,
            "move_speed" => self.move_speed,
            "attack_speed" => self.attack_speed,
            "base_attack_time" => self.base_attack_time,
            "mass_level" => self.mass_level as f64,
            "range_radius" => self.range_radius,
            "hp_recovery_per_sec" => self.hp_recovery_per_sec,
            "life_point_reduce" => self.life_point_reduce as f64,
            _ => return None,
        })
    }

    /// 項目名で値を入れる。整数の項目は四捨五入する。知らない名前なら何もせず false。
    pub fn set(&mut self, key: &str, value: f64) -> bool {
        let int = value.round() as i64;
        match key {
            "max_hp" => self.max_hp = int,
            "atk" => self.atk = int,
            "def" => self.def = int,
            "magic_resistance" => self.magic_resistance = value,
            "ep_damage_resistance" => self.ep_damage_resistance = value,
            "ep_resistance" => self.ep_resistance = value,
            "move_speed" => self.move_speed = value,
            "attack_speed" => self.attack_speed = value,
            "base_attack_time" => self.base_attack_time = value,
            "mass_level" => self.mass_level = int,
            "range_radius" => self.range_radius = value,
            "hp_recovery_per_sec" => self.hp_recovery_per_sec = value,
            "life_point_reduce" => self.life_point_reduce = int,
            _ => return false,
        }
        true
    }
}

impl EnemyLevel {
    /// 上書きを重ねた値を返す。
    pub fn with_override(&self, over: &EnemyOverride) -> Self {
        let mut level = self.clone();
        for (slot, value) in [
            (&mut level.level_type, &over.level_type),
            (&mut level.apply_way, &over.apply_way),
            (&mut level.motion, &over.motion),
        ] {
            if let Some(value) = value {
                slot.clone_from(value);
            }
        }
        for (key, value) in &over.stats {
            level.stats.set(key, *value);
        }
        level
            .immunities
            .retain(|key| over.immunities.get(key) != Some(&false));
        for (key, _) in over.immunities.iter().filter(|(_, immune)| **immune) {
            if !level.immunities.contains(key) {
                level.immunities.push(key.clone());
            }
        }
        if let Some(talents) = &over.talents {
            level.talents.clone_from(talents);
        }
        level
    }
}

impl EnemyData {
    /// ビルド時に埋め込んだ Seed。プロセス内で1回だけパースする。
    pub fn embedded() -> &'static Self {
        static CELL: OnceLock<EnemyData> = OnceLock::new();
        CELL.get_or_init(|| {
            serde_json::from_str(EMBEDDED_JSON).expect("data/seed/enemy_data.json should parse")
        })
    }
}

// ---- ゲームデータの生の形 ----

/// enemy_database のフィールド。レベル0は値が全部入っていて、レベル1以上は
/// `m_defined` が true のものだけがレベル0を上書きする。
#[derive(Deserialize)]
struct Field<T> {
    #[serde(default)]
    m_defined: bool,
    #[serde(default = "none")]
    m_value: Option<T>,
}

fn none<T>() -> Option<T> {
    None
}

impl<T> Default for Field<T> {
    fn default() -> Self {
        Self {
            m_defined: false,
            m_value: None,
        }
    }
}

impl<T: Clone> Field<T> {
    fn defined(&self) -> Option<T> {
        self.m_value.clone().filter(|_| self.m_defined)
    }

    fn over(&self, base: &Field<T>) -> Option<T> {
        if self.m_defined {
            self.m_value.clone()
        } else {
            base.m_value.clone()
        }
    }
}

#[derive(Deserialize)]
struct RawLevel {
    level: u32,
    #[serde(rename = "enemyData")]
    enemy_data: RawEnemyData,
}

/// 敵1体分の生データ。ステージのファイルの `overwrittenData` も同じ形で、`m_defined` の項目だけが効く。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawEnemyData {
    #[serde(default)]
    prefab_key: Field<String>,
    #[serde(default)]
    name: Field<String>,
    #[serde(default)]
    description: Field<String>,
    #[serde(default)]
    attributes: RawAttributes,
    #[serde(default)]
    apply_way: Field<String>,
    #[serde(default)]
    motion: Field<String>,
    #[serde(default, deserialize_with = "level_type_field")]
    level_type: Field<String>,
    #[serde(default)]
    range_radius: Field<f64>,
    #[serde(default)]
    life_point_reduce: Field<f64>,
    #[serde(default)]
    talent_blackboard: Option<RawValues>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct RawAttributes {
    #[serde(default)]
    max_hp: Field<f64>,
    #[serde(default)]
    atk: Field<f64>,
    #[serde(default)]
    def: Field<f64>,
    #[serde(default)]
    magic_resistance: Field<f64>,
    #[serde(default)]
    ep_damage_resistance: Field<f64>,
    #[serde(default)]
    ep_resistance: Field<f64>,
    #[serde(default)]
    move_speed: Field<f64>,
    #[serde(default)]
    attack_speed: Field<f64>,
    #[serde(default)]
    base_attack_time: Field<f64>,
    #[serde(default)]
    mass_level: Field<f64>,
    #[serde(default)]
    hp_recovery_per_sec: Field<f64>,
    #[serde(default)]
    stun_immune: Field<bool>,
    #[serde(default)]
    silence_immune: Field<bool>,
    #[serde(default)]
    sleep_immune: Field<bool>,
    #[serde(default)]
    frozen_immune: Field<bool>,
    #[serde(default)]
    levitate_immune: Field<bool>,
    #[serde(default)]
    disarmed_combat_immune: Field<bool>,
    #[serde(default)]
    feared_immune: Field<bool>,
    #[serde(default)]
    palsy_immune: Field<bool>,
    /// 古いステージのデータでは項目ごと null。
    #[serde(default, deserialize_with = "null_as_default")]
    attract_immune: Field<bool>,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(super) struct RawBlackboard {
    pub(super) key: String,
    #[serde(default)]
    pub(super) value: f64,
    #[serde(default)]
    pub(super) value_str: Option<String>,
}

impl From<&RawBlackboard> for Blackboard {
    fn from(raw: &RawBlackboard) -> Self {
        Self {
            key: raw.key.clone(),
            value: raw.value,
            value_str: raw.value_str.clone(),
        }
    }
}

/// 名前つきの値の一覧。`{key, value}` の配列のほか、`{名前: 値}` の形のファイルがある
/// （中身の無い配列が `{}` になるのも同じ形として読める）。
#[derive(Deserialize)]
#[serde(untagged)]
pub(super) enum RawValues {
    List(Vec<RawBlackboard>),
    Map(BTreeMap<String, serde_json::Value>),
}

impl RawValues {
    pub(super) fn to_blackboard(&self) -> Vec<Blackboard> {
        match self {
            Self::List(list) => list.iter().map(Blackboard::from).collect(),
            Self::Map(map) => map
                .iter()
                .map(|(key, value)| Blackboard {
                    key: key.clone(),
                    value: value.as_f64().unwrap_or(0.0),
                    value_str: value.as_str().map(str::to_string),
                })
                .collect(),
        }
    }
}

/// JP のデータは中身の無い配列が `{}` になる。null も空とみなす。
pub(super) fn list_or_empty<'de, D, T>(deserializer: D) -> Result<Vec<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    match serde_json::Value::deserialize(deserializer)? {
        serde_json::Value::Null => Ok(Vec::new()),
        serde_json::Value::Object(map) if map.is_empty() => Ok(Vec::new()),
        value => serde_json::from_value(value).map_err(serde::de::Error::custom),
    }
}

fn null_as_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de> + Default,
{
    Ok(Option::deserialize(deserializer)?.unwrap_or_default())
}

/// CN には、levelType が名前でなく数で入っているファイルがある。
fn level_type_field<'de, D>(deserializer: D) -> Result<Field<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw = Field::<serde_json::Value>::deserialize(deserializer)?;
    let m_value = match raw.m_value {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(name)) => Some(name),
        Some(value) => Some(
            match value.as_u64() {
                Some(0) => "NORMAL",
                Some(1) => "ELITE",
                Some(2) => "BOSS",
                _ => {
                    return Err(serde::de::Error::custom(format!(
                        "知らない levelType です: {value}"
                    )))
                }
            }
            .to_string(),
        ),
    };
    Ok(Field {
        m_defined: raw.m_defined,
        m_value,
    })
}

impl RawEnemyData {
    /// ステージが元にする敵の id（データベースに無い敵が、どの敵を元にしているか）。
    pub(super) fn prefab_key(&self) -> Option<&str> {
        self.prefab_key.m_value.as_deref()
    }

    /// `m_defined` の項目だけを取り出す。
    pub(super) fn to_override(&self) -> EnemyOverride {
        let a = &self.attributes;
        EnemyOverride {
            name: self.name.defined(),
            level_type: self.level_type.defined(),
            apply_way: self.apply_way.defined(),
            motion: self.motion.defined(),
            stats: [
                ("max_hp", &a.max_hp),
                ("atk", &a.atk),
                ("def", &a.def),
                ("magic_resistance", &a.magic_resistance),
                ("ep_damage_resistance", &a.ep_damage_resistance),
                ("ep_resistance", &a.ep_resistance),
                ("move_speed", &a.move_speed),
                ("attack_speed", &a.attack_speed),
                ("base_attack_time", &a.base_attack_time),
                ("mass_level", &a.mass_level),
                ("range_radius", &self.range_radius),
                ("hp_recovery_per_sec", &a.hp_recovery_per_sec),
                ("life_point_reduce", &self.life_point_reduce),
            ]
            .into_iter()
            .filter_map(|(key, field)| Some((key.to_string(), field.defined()?)))
            .collect(),
            immunities: [
                ("stun", &a.stun_immune),
                ("silence", &a.silence_immune),
                ("sleep", &a.sleep_immune),
                ("frozen", &a.frozen_immune),
                ("levitate", &a.levitate_immune),
                ("disarmedCombat", &a.disarmed_combat_immune),
                ("feared", &a.feared_immune),
                ("palsy", &a.palsy_immune),
                ("attract", &a.attract_immune),
            ]
            .into_iter()
            .filter_map(|(key, field)| Some((key.to_string(), field.defined()?)))
            .collect(),
            talents: self
                .talent_blackboard
                .as_ref()
                .map(RawValues::to_blackboard),
        }
    }
}

/// JP の enemy_database は id → レベルの配列。
type RawDbJp = HashMap<String, Vec<RawLevel>>;

/// CN の enemy_database は `{"enemies": [{"Key": id, "Value": [レベル…]}]}`。
#[derive(Deserialize)]
struct RawDbCn {
    enemies: Vec<RawDbCnEntry>,
}

#[derive(Deserialize)]
struct RawDbCnEntry {
    #[serde(rename = "Key")]
    key: String,
    #[serde(rename = "Value")]
    value: Vec<RawLevel>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawHandbookTable {
    level_info_list: Vec<RawLevelInfo>,
    enemy_data: HashMap<String, RawHandbookEnemy>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLevelInfo {
    class_level: String,
    attack: RawRange,
    def: RawRange,
    magic_res: RawRange,
    #[serde(rename = "maxHP")]
    max_hp: RawRange,
    move_speed: RawRange,
    attack_speed: RawRange,
    enemy_damage_res: RawRange,
    enemy_res: RawRange,
}

/// `max` が -1 なら上限なし。
#[derive(Deserialize)]
struct RawRange {
    min: f64,
    max: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawHandbookEnemy {
    #[serde(default)]
    enemy_index: Option<String>,
    #[serde(default)]
    hide_in_handbook: bool,
    /// JP は中身が無いと `{}` になる（CN は `[]`）。
    #[serde(default)]
    ability_list: serde_json::Value,
    #[serde(default)]
    damage_type: Vec<String>,
    /// 中身が無いときは `{}`、あるときは id の配列。
    #[serde(default)]
    link_enemies: serde_json::Value,
}

// ---- 組み立て ----

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

async fn fetch() -> Result<EnemyData, FetchError> {
    let client = client();
    // 16MB の JSON を2つ同時に持たないよう、DB は1つずつ取る。
    let db_jp: RawDbJp = fetch_typed_with_retry(&client, DB_URL_JP).await?;
    let mut enemies = build_enemies(db_jp, EnemyServer::Global);
    let db_cn: RawDbCn = fetch_typed_with_retry(&client, DB_URL_CN).await?;
    let cn_only = db_cn
        .enemies
        .into_iter()
        .filter(|entry| !enemies.contains_key(&entry.key))
        .map(|entry| (entry.key, entry.value))
        .collect();
    enemies.extend(build_enemies(cn_only, EnemyServer::Mainland));

    let (handbook_jp, handbook_cn) = tokio::try_join!(
        fetch_typed_with_retry::<RawHandbookTable>(&client, HANDBOOK_URL_JP),
        fetch_typed_with_retry::<RawHandbookTable>(&client, HANDBOOK_URL_CN),
    )?;
    for enemy in enemies.values_mut() {
        let handbook = match enemy.server {
            EnemyServer::Global => &handbook_jp,
            EnemyServer::Mainland => &handbook_cn,
        };
        if let Some(entry) = handbook.enemy_data.get(&enemy.id) {
            apply_handbook(enemy, entry);
        }
    }
    if enemies.is_empty() {
        return Err("enemy_database から敵を1体も読めませんでした".into());
    }
    let grade_bands = build_grade_bands(&handbook_jp.level_info_list)?;
    Ok(EnemyData {
        grade_bands,
        enemies: enemies.into_values().collect(),
    })
}

fn build_enemies(
    raw: HashMap<String, Vec<RawLevel>>,
    server: EnemyServer,
) -> BTreeMap<String, Enemy> {
    raw.into_iter()
        .filter_map(|(id, levels)| build_enemy(id.clone(), levels, server).map(|e| (id, e)))
        .collect()
}

fn build_enemy(id: String, mut levels: Vec<RawLevel>, server: EnemyServer) -> Option<Enemy> {
    levels.sort_by_key(|l| l.level);
    let base = &levels.first()?.enemy_data;
    let name = base.name.m_value.clone().unwrap_or_else(|| id.clone());
    let description = strip_rich_text(&base.description.m_value.clone().unwrap_or_default());
    let merged = levels
        .iter()
        .map(|l| merge_level(base, l))
        .collect::<Vec<_>>();
    Some(Enemy {
        id,
        name,
        server,
        index: None,
        in_handbook: false,
        description,
        abilities: Vec::new(),
        damage_types: Vec::new(),
        link_enemies: Vec::new(),
        levels: merged,
    })
}

fn merge_level(base: &RawEnemyData, level: &RawLevel) -> EnemyLevel {
    let over = &level.enemy_data;
    let (a, b) = (&over.attributes, &base.attributes);
    let num = |o: &Field<f64>, b: &Field<f64>| o.over(b).unwrap_or(0.0);
    let int = |o: &Field<f64>, b: &Field<f64>| num(o, b).round() as i64;
    let immunities = [
        ("stun", &a.stun_immune, &b.stun_immune),
        ("silence", &a.silence_immune, &b.silence_immune),
        ("sleep", &a.sleep_immune, &b.sleep_immune),
        ("frozen", &a.frozen_immune, &b.frozen_immune),
        ("levitate", &a.levitate_immune, &b.levitate_immune),
        (
            "disarmedCombat",
            &a.disarmed_combat_immune,
            &b.disarmed_combat_immune,
        ),
        ("feared", &a.feared_immune, &b.feared_immune),
        ("palsy", &a.palsy_immune, &b.palsy_immune),
        ("attract", &a.attract_immune, &b.attract_immune),
    ]
    .into_iter()
    .filter(|(_, o, b)| o.over(b).unwrap_or(false))
    .map(|(name, _, _)| name.to_string())
    .collect();
    // 素質はフィールド単位の上書きではなく、レベル側にあれば丸ごと置き換わる。
    let talents = over
        .talent_blackboard
        .as_ref()
        .or(base.talent_blackboard.as_ref())
        .map(RawValues::to_blackboard)
        .unwrap_or_default();
    EnemyLevel {
        level: level.level,
        level_type: over
            .level_type
            .over(&base.level_type)
            .unwrap_or_else(|| "NORMAL".to_string()),
        apply_way: over
            .apply_way
            .over(&base.apply_way)
            .unwrap_or_else(|| "NONE".to_string()),
        motion: over
            .motion
            .over(&base.motion)
            .unwrap_or_else(|| "WALK".to_string()),
        stats: EnemyStats {
            max_hp: int(&a.max_hp, &b.max_hp),
            atk: int(&a.atk, &b.atk),
            def: int(&a.def, &b.def),
            magic_resistance: num(&a.magic_resistance, &b.magic_resistance),
            ep_damage_resistance: num(&a.ep_damage_resistance, &b.ep_damage_resistance),
            ep_resistance: num(&a.ep_resistance, &b.ep_resistance),
            move_speed: num(&a.move_speed, &b.move_speed),
            attack_speed: num(&a.attack_speed, &b.attack_speed),
            base_attack_time: num(&a.base_attack_time, &b.base_attack_time),
            mass_level: int(&a.mass_level, &b.mass_level),
            range_radius: num(&over.range_radius, &base.range_radius),
            hp_recovery_per_sec: num(&a.hp_recovery_per_sec, &b.hp_recovery_per_sec),
            life_point_reduce: int(&over.life_point_reduce, &base.life_point_reduce),
        },
        immunities,
        talents,
    }
}

fn apply_handbook(enemy: &mut Enemy, entry: &RawHandbookEnemy) {
    enemy.index = entry.enemy_index.clone().filter(|s| !s.is_empty());
    enemy.in_handbook = !entry.hide_in_handbook;
    enemy.abilities = array_of(&entry.ability_list)
        .filter_map(|a| a.get("text").and_then(|t| t.as_str()))
        .map(strip_rich_text)
        .filter(|t| !t.is_empty())
        .collect();
    enemy.damage_types = entry.damage_type.clone();
    enemy.link_enemies = array_of(&entry.link_enemies)
        .filter_map(|v| v.as_str().map(str::to_string))
        .collect();
}

/// 配列ならその要素、`{}` や null なら空。
fn array_of(value: &serde_json::Value) -> impl Iterator<Item = &serde_json::Value> {
    value.as_array().into_iter().flatten()
}

fn build_grade_bands(list: &[RawLevelInfo]) -> Result<Vec<GradeBand>, FetchError> {
    if list.is_empty() {
        return Err("enemy_handbook_table の levelInfoList が空です".into());
    }
    let range = |r: &RawRange| GradeRange {
        min: r.min,
        max: (r.max >= 0.0).then_some(r.max),
    };
    Ok(list
        .iter()
        .map(|info| GradeBand {
            grade: info.class_level.clone(),
            max_hp: range(&info.max_hp),
            atk: range(&info.attack),
            def: range(&info.def),
            magic_resistance: range(&info.magic_res),
            move_speed: range(&info.move_speed),
            attack_interval: range(&info.attack_speed),
            ep_damage_resistance: range(&info.enemy_damage_res),
            ep_resistance: range(&info.enemy_res),
        })
        .collect())
}

/// ゲーム内の色付けタグ（`<@eb.key>…</>`、`<$ba.xxx>…</>`）を外す。
fn strip_rich_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let is_tag = tail.starts_with("</>") || tail.starts_with("<@") || tail.starts_with("<$");
        match (is_tag, tail.find('>')) {
            (true, Some(end)) => rest = &tail[end + 1..],
            _ => {
                out.push('<');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out.replace("\\n", "\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn level(json: &str) -> RawLevel {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn higher_levels_override_only_defined_fields() {
        let base = level(
            r#"{"level":0,"enemyData":{"name":{"m_defined":true,"m_value":"A"},
                "levelType":{"m_defined":false,"m_value":"NORMAL"},
                "attributes":{"maxHp":{"m_defined":true,"m_value":1000},
                              "def":{"m_defined":true,"m_value":100},
                              "stunImmune":{"m_defined":true,"m_value":true}}}}"#,
        );
        let elite = level(
            r#"{"level":1,"enemyData":{"name":{"m_defined":false,"m_value":null},
                "levelType":{"m_defined":true,"m_value":"ELITE"},
                "attributes":{"maxHp":{"m_defined":true,"m_value":3000},
                              "def":{"m_defined":false,"m_value":0},
                              "stunImmune":{"m_defined":false,"m_value":false}}}}"#,
        );
        let enemy = build_enemy("e".into(), vec![elite, base], EnemyServer::Global).unwrap();
        assert_eq!(enemy.name, "A");
        let [lv0, lv1] = &enemy.levels[..] else {
            panic!("2 levels")
        };
        assert_eq!((lv0.level, lv0.stats.max_hp, lv0.stats.def), (0, 1000, 100));
        assert_eq!(lv0.level_type, "NORMAL");
        assert_eq!((lv1.level, lv1.stats.max_hp, lv1.stats.def), (1, 3000, 100));
        assert_eq!(lv1.level_type, "ELITE");
        assert_eq!(lv1.immunities, vec!["stun"]);
    }

    #[test]
    fn strip_rich_text_removes_color_tags_only() {
        assert_eq!(
            strip_rich_text("<@eb.key>無害</>なオリジムシ。<$ba.stun>スタン</>は 1<2"),
            "無害なオリジムシ。スタンは 1<2"
        );
    }

    #[test]
    fn grade_range_includes_min_and_excludes_max() {
        let r = GradeRange {
            min: 0.7,
            max: Some(0.9),
        };
        assert!(r.contains(0.7) && !r.contains(0.9));
        assert!(GradeRange {
            min: 5.0,
            max: None
        }
        .contains(1e9));
    }

    #[test]
    fn embedded_seed_parses_and_has_both_servers() {
        let data = EnemyData::embedded();
        assert!(data.enemies.len() > 1000);
        assert!(data.grade_bands.len() >= 5);
        assert!(data
            .enemies
            .iter()
            .any(|e| e.server == EnemyServer::Mainland));
        assert!(data.enemies.iter().all(|e| !e.levels.is_empty()));
    }

    #[tokio::test]
    #[ignore = "ネットワークに依存する"]
    async fn fetch_gets_real_enemy_data() {
        let data = fetch().await.unwrap();
        assert!(data.enemies.iter().any(|e| e.id == "enemy_1306_mhtrtl"));
    }
}
