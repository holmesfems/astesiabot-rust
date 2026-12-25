//! ステージに出る敵と、ステージごとの補正（ステージの上書き・強襲などの rune）。
//!
//! Source ではない（実行時は fetch しない）。`regen_seeds` だけが JP/CN のゲームデータから作り直し、
//! 実行時は `include_str!` で埋め込んだ Seed を読むだけ。元はステージごとの JSON で数千個・数百MB
//! あるので、1つずつ HTTP で取らずに git の部分取得（blob を後から取る浅い clone）で必要なフォルダだけ取る。
//! 補正の計算はしない（`engine/enemy_search`）。

use super::cache::write_seed_file;
use super::enemy_data::{
    list_or_empty, Blackboard, EnemyOverride, EnemyServer, RawEnemyData, RawValues,
};
use super::http::{client, fetch_typed_with_retry};
use super::{BoxFuture, FetchError};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

const STAGE_TABLE_URL_JP: &str = "https://raw.githubusercontent.com/ArknightsAssets/ArknightsGamedata/refs/heads/master/jp/gamedata/excel/stage_table.json";
const STAGE_TABLE_URL_CN: &str = "https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/stage_table.json";
const REPO_JP: (&str, &str) = (
    "https://github.com/ArknightsAssets/ArknightsGamedata.git",
    "jp/gamedata/levels/",
);
const REPO_CN: (&str, &str) = (
    "https://github.com/Kengxxiao/ArknightsGameData.git",
    "zh_CN/gamedata/levels/",
);

pub const SEED_PATH: &str = "data/seed/stage_enemies.json";
const EMBEDDED_JSON: &str = include_str!("../../../data/seed/stage_enemies.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StageEnemies {
    /// id 順。
    pub stages: Vec<Stage>,
    /// ステージのファイル。強襲などは通常と同じファイルを使うので、ステージとは別に持つ。
    pub levels: BTreeMap<String, StageLevel>,
}

/// ステージの難度の種類。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StageDifficulty {
    Normal,
    /// 強襲
    Challenge,
    /// 低難度の版（stageId が easy_ のもの）
    Easy,
    /// 高難度の版（stageId が tough_ のもの）
    Tough,
    SixStar,
}

impl StageDifficulty {
    /// rune の対象の難度を表すビット（[`EnemyRune::mask`]）。
    pub fn mask(self) -> u8 {
        match self {
            Self::Normal | Self::Tough => NORMAL,
            Self::Challenge => FOUR_STAR,
            Self::Easy => EASY,
            Self::SixStar => SIX_STAR,
        }
    }
}

const NORMAL: u8 = 1;
const FOUR_STAR: u8 = 2;
const EASY: u8 = 4;
const SIX_STAR: u8 = 8;
const ALL: u8 = NORMAL | FOUR_STAR | EASY | SIX_STAR;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Stage {
    pub id: String,
    /// 例: 5-10
    pub code: String,
    pub name: String,
    /// JP の表に無いステージ（日本版に未実装）は Mainland で、名前も中国語のまま。
    pub server: EnemyServer,
    pub zone_id: String,
    /// MAIN / SUB / ACTIVITY / CLIMB_TOWER など（ゲームデータのまま）
    pub stage_type: String,
    pub difficulty: StageDifficulty,
    pub ap_cost: i64,
    /// [`StageEnemies::levels`] のキー。
    pub level: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StageLevel {
    /// どちらのゲームデータのファイルか。JP の表にあってもファイルが無ければ CN で補う。
    pub server: EnemyServer,
    pub enemies: Vec<StageEnemy>,
    pub spawns: Vec<Spawn>,
    /// 倒さないと次へ進まない敵が出る Wave だけ。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waves: Vec<Wave>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub runes: Vec<EnemyRune>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StageEnemy {
    pub id: String,
    /// enemy_database に無いステージ専用の敵が、元にしている敵の id。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_id: Option<String>,
    /// enemy_database のどのレベルを使うか。
    pub level: u32,
    #[serde(
        default,
        rename = "override",
        skip_serializing_if = "EnemyOverride::is_empty"
    )]
    pub overrides: EnemyOverride,
}

/// 同じ条件の出現をまとめた数。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Spawn {
    pub enemy: String,
    pub count: u32,
    /// rune（level_hidden_group_enable）で有効になったときだけ出るグループ。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// 出るかどうかが抽選や条件（ステージの仕掛け・分岐）で変わる。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub conditional: bool,
}

/// Wave の終わりごろの出現。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Wave {
    /// 遅く出る順。同時に出るものは1つの組にする。必ず出る敵のいる組まで持つ
    /// （それより前の敵は、難度や抽選がどうなっても最後にならない）。
    pub tail: Vec<Vec<WaveSpawn>>,
}

/// `group` と `conditional` の意味は [`Spawn`] と同じ。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaveSpawn {
    pub enemy: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub conditional: bool,
}

/// 敵に関わる rune（強襲・難度・ステージ固有の補正）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnemyRune {
    /// 効く難度のビット（[`StageDifficulty::mask`]）。
    pub mask: u8,
    pub key: String,
    pub values: Vec<Blackboard>,
}

impl StageEnemies {
    /// ビルド時に埋め込んだ Seed。プロセス内で1回だけパースする。
    pub fn embedded() -> &'static Self {
        static CELL: OnceLock<StageEnemies> = OnceLock::new();
        CELL.get_or_init(|| {
            serde_json::from_str(EMBEDDED_JSON).expect("data/seed/stage_enemies.json should parse")
        })
    }
}

// ---- ゲームデータの生の形 ----

#[derive(Deserialize)]
struct RawStageTable {
    stages: HashMap<String, RawStage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStage {
    level_id: Option<String>,
    code: Option<String>,
    name: Option<String>,
    zone_id: String,
    stage_type: String,
    difficulty: String,
    #[serde(default)]
    diff_group: Option<String>,
    #[serde(default)]
    ap_cost: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLevelFile {
    #[serde(default, deserialize_with = "list_or_empty")]
    enemy_db_refs: Vec<RawEnemyRef>,
    #[serde(default, deserialize_with = "list_or_empty")]
    runes: Vec<RawRune>,
    #[serde(default, deserialize_with = "list_or_empty")]
    waves: Vec<RawWave>,
    /// 中身が無いときは null か空の配列・オブジェクト。
    #[serde(default)]
    branches: serde_json::Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEnemyRef {
    #[serde(default = "yes")]
    use_db: bool,
    id: String,
    #[serde(default)]
    level: u32,
    #[serde(default)]
    overwritten_data: Option<RawEnemyData>,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRune {
    difficulty_mask: NameOrNumber,
    key: String,
    #[serde(default)]
    blackboard: Option<RawValues>,
}

/// CN のデータには、列挙値が名前でなく数で入っているファイルがある。
#[derive(Deserialize)]
#[serde(untagged)]
enum NameOrNumber {
    Number(u32),
    Name(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawWave {
    #[serde(default)]
    pre_delay: f64,
    #[serde(default, deserialize_with = "list_or_empty")]
    fragments: Vec<RawActions>,
}

#[derive(Deserialize)]
struct RawBranch {
    #[serde(default, deserialize_with = "list_or_empty")]
    phases: Vec<RawActions>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawActions {
    #[serde(default)]
    pre_delay: f64,
    #[serde(default, deserialize_with = "list_or_empty")]
    actions: Vec<RawAction>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAction {
    action_type: NameOrNumber,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    count: u32,
    #[serde(default)]
    pre_delay: f64,
    #[serde(default)]
    interval: f64,
    /// 倒さなくても次の Wave へ進む。
    #[serde(default)]
    dont_block_wave: bool,
    /// 倒したものとして最初から数えられる。
    #[serde(default)]
    is_unharmful_and_always_count_as_killed: bool,
    #[serde(default)]
    hidden_group: Option<String>,
    #[serde(default)]
    random_spawn_group_key: Option<String>,
    #[serde(default)]
    random_spawn_group_pack_key: Option<String>,
}

impl RawAction {
    fn is_spawn(&self) -> bool {
        match &self.action_type {
            NameOrNumber::Number(n) => *n == 0,
            NameOrNumber::Name(name) => name == "SPAWN",
        }
    }

    fn group(&self) -> Option<&str> {
        self.hidden_group.as_deref().filter(|g| !g.is_empty())
    }

    fn is_random(&self) -> bool {
        let set = |s: &Option<String>| s.as_deref().is_some_and(|s| !s.is_empty());
        set(&self.random_spawn_group_key) || set(&self.random_spawn_group_pack_key)
    }

    /// 最後の1体が出る、起点からの秒数。
    fn last_at(&self) -> f64 {
        self.pre_delay + f64::from(self.count.saturating_sub(1)) * self.interval
    }
}

// ---- 組み立て ----

pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>> {
    Box::pin(async {
        let data = fetch().await?;
        write_seed_file(SEED_PATH, &data)
    })
}

async fn fetch() -> Result<StageEnemies, FetchError> {
    let client = client();
    let jp: RawStageTable = fetch_typed_with_retry(&client, STAGE_TABLE_URL_JP).await?;
    let cn: RawStageTable = fetch_typed_with_retry(&client, STAGE_TABLE_URL_CN).await?;
    if jp.stages.is_empty() || cn.stages.is_empty() {
        return Err("stage_table が空です".into());
    }
    tokio::task::spawn_blocking(move || {
        let work = WorkDir::new()?;
        let jp_files = LevelFiles::checkout(&work.0.join("jp"), REPO_JP)?;
        let cn_files = LevelFiles::checkout(&work.0.join("cn"), REPO_CN)?;
        build(jp.stages, cn.stages, &jp_files, &cn_files)
    })
    .await?
}

/// 作業用の一時フォルダ。使い終わったら消す。
struct WorkDir(PathBuf);

impl WorkDir {
    fn new() -> Result<Self, FetchError> {
        let dir = std::env::temp_dir().join(format!("astesiabot-levels-{}", std::process::id()));
        std::fs::create_dir(&dir)?;
        Ok(Self(dir))
    }
}

impl Drop for WorkDir {
    fn drop(&mut self) {
        // git のオブジェクトは読み取り専用で、Windows では外さないと消せない。
        make_writable(&self.0);
        if let Err(e) = std::fs::remove_dir_all(&self.0) {
            eprintln!(
                "[stage_enemies] 一時フォルダを消せませんでした: {}: {e}",
                self.0.display()
            );
        }
    }
}

#[cfg(windows)]
fn make_writable(dir: &Path) {
    for path in files_under(dir) {
        if let Ok(meta) = std::fs::metadata(&path) {
            let mut permissions = meta.permissions();
            #[allow(
                clippy::permissions_set_readonly_false,
                reason = "Windows だけで動き、読み取り専用の属性を外すだけ"
            )]
            permissions.set_readonly(false);
            let _ = std::fs::set_permissions(&path, permissions);
        }
    }
}

#[cfg(not(windows))]
fn make_writable(_: &Path) {}

fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut dirs = vec![dir.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            match entry.file_type() {
                Ok(t) if t.is_dir() => dirs.push(entry.path()),
                Ok(_) => files.push(entry.path()),
                Err(_) => {}
            }
        }
    }
    files
}

fn git(args: &[&str]) -> Result<(), FetchError> {
    let output = Command::new("git")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()?;
    if output.status.success() {
        return Ok(());
    }
    Err(format!(
        "git {} に失敗しました: {}",
        args.join(" "),
        String::from_utf8_lossy(&output.stderr).trim()
    )
    .into())
}

/// ステージのファイルの置き場所。stage_table の levelId とファイル名は大文字小文字が揃っていないので、
/// 小文字にした相対パスで引く。
struct LevelFiles(HashMap<String, PathBuf>);

impl LevelFiles {
    fn checkout(dir: &Path, (url, folder): (&str, &str)) -> Result<Self, FetchError> {
        let dir_str = dir
            .to_str()
            .ok_or("一時フォルダのパスが UTF-8 ではありません")?;
        #[rustfmt::skip]
        git(&["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--no-checkout", "--config", "core.longpaths=true", url, dir_str])?;
        #[rustfmt::skip]
        git(&["-C", dir_str, "sparse-checkout", "set", "--no-cone", folder])?;
        git(&["-C", dir_str, "checkout", "--quiet"])?;
        let root = dir.join(folder);
        let files: HashMap<String, PathBuf> = files_under(&root)
            .into_iter()
            .filter_map(|path| {
                let rel = path.strip_prefix(&root).ok()?.to_str()?.replace('\\', "/");
                Some((rel.to_lowercase(), path))
            })
            .collect();
        if files.is_empty() {
            return Err(format!("{url} の {folder} にファイルがありません").into());
        }
        Ok(Self(files))
    }

    /// 専用のファイルが無い低難度の版は、通常の版のファイルに EASY の rune が入っている。
    fn find(&self, level_id: &str) -> Option<(String, &Path)> {
        let own = format!("{}.json", level_id.to_lowercase());
        let main = own.replace("/level_easy_", "/level_main_");
        [own, main]
            .into_iter()
            .find_map(|key| self.0.get(&key).map(|path| (key, path.as_path())))
    }
}

fn build(
    jp: HashMap<String, RawStage>,
    cn: HashMap<String, RawStage>,
    jp_files: &LevelFiles,
    cn_files: &LevelFiles,
) -> Result<StageEnemies, FetchError> {
    let mut levels: BTreeMap<String, StageLevel> = BTreeMap::new();
    let mut stages = Vec::new();
    let jp_ids: BTreeSet<String> = jp.keys().cloned().collect();
    let cn_only = cn.into_iter().filter(|(id, _)| !jp_ids.contains(id));
    let all = jp
        .into_iter()
        .map(|(id, raw)| (id, raw, EnemyServer::Global))
        .chain(cn_only.map(|(id, raw)| (id, raw, EnemyServer::Mainland)));
    for (id, raw, server) in all {
        // 話だけのステージなどは levelId が無い。
        let Some(level_id) = raw.level_id.as_deref().filter(|s| !s.is_empty()) else {
            continue;
        };
        let jp_file = || jp_files.find(level_id).map(|f| (f, EnemyServer::Global));
        let cn_file = || cn_files.find(level_id).map(|f| (f, EnemyServer::Mainland));
        let found = match server {
            EnemyServer::Global => jp_file().or_else(cn_file),
            EnemyServer::Mainland => cn_file(),
        };
        let Some(((path_key, path), level_server)) = found else {
            continue;
        };
        let key = match level_server {
            EnemyServer::Global => format!("jp/{path_key}"),
            EnemyServer::Mainland => format!("cn/{path_key}"),
        };
        if !levels.contains_key(&key) {
            let file: RawLevelFile = serde_json::from_slice(&std::fs::read(path)?)
                .map_err(|e| format!("{key} を読めませんでした: {e}"))?;
            let level = build_level(file, level_server)
                .map_err(|e| format!("{key} を読めませんでした: {e}"))?;
            levels.insert(key.clone(), level);
        }
        if levels[&key].enemies.is_empty() {
            continue;
        }
        stages.push(Stage {
            difficulty: stage_difficulty(&raw)
                .ok_or_else(|| format!("{id}: 知らない難度です: {}", raw.difficulty))?,
            id,
            code: raw.code.unwrap_or_default(),
            name: raw.name.unwrap_or_default(),
            server,
            zone_id: raw.zone_id,
            stage_type: raw.stage_type,
            ap_cost: raw.ap_cost,
            level: key,
        });
    }
    levels.retain(|_, level| !level.enemies.is_empty());
    if !stages.iter().any(|s| s.server == EnemyServer::Global) {
        return Err("日本版のステージの敵を1つも読めませんでした".into());
    }
    stages.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(StageEnemies { stages, levels })
}

fn stage_difficulty(raw: &RawStage) -> Option<StageDifficulty> {
    Some(match (raw.difficulty.as_str(), raw.diff_group.as_deref()) {
        ("FOUR_STAR", _) => StageDifficulty::Challenge,
        ("SIX_STAR", _) => StageDifficulty::SixStar,
        ("NORMAL", Some("EASY")) => StageDifficulty::Easy,
        ("NORMAL", Some("TOUGH")) => StageDifficulty::Tough,
        ("NORMAL", _) => StageDifficulty::Normal,
        _ => return None,
    })
}

fn build_level(file: RawLevelFile, server: EnemyServer) -> Result<StageLevel, FetchError> {
    let enemies: Vec<StageEnemy> = file
        .enemy_db_refs
        .into_iter()
        .map(|raw| StageEnemy {
            base_id: raw
                .overwritten_data
                .as_ref()
                .filter(|_| !raw.use_db)
                .and_then(|data| data.prefab_key())
                .map(str::to_string),
            level: raw.level,
            overrides: raw
                .overwritten_data
                .map(|data| data.to_override())
                .unwrap_or_default(),
            id: raw.id,
        })
        .collect();

    let branches: Vec<RawBranch> = match file.branches {
        serde_json::Value::Object(map) => map
            .into_values()
            .map(serde_json::from_value)
            .collect::<Result<_, _>>()?,
        _ => Vec::new(),
    };
    let in_waves = file
        .waves
        .iter()
        .flat_map(|wave| &wave.fragments)
        .map(|f| (f, false));
    let in_branches = branches.iter().flat_map(|b| &b.phases).map(|p| (p, true));
    let ids: BTreeSet<&str> = enemies.iter().map(|e| e.id.as_str()).collect();
    let mut counts: BTreeMap<(&str, Option<&str>, bool), u32> = BTreeMap::new();
    for (actions, in_branch) in in_waves.chain(in_branches) {
        for action in actions.actions.iter().filter(|a| a.is_spawn()) {
            let Some(enemy) = action.key.as_deref().filter(|k| ids.contains(k)) else {
                continue;
            };
            let conditional = in_branch || action.is_random();
            *counts
                .entry((enemy, action.group(), conditional))
                .or_default() += action.count;
        }
    }
    let spawns = counts
        .into_iter()
        .map(|((enemy, group, conditional), count)| Spawn {
            enemy: enemy.to_string(),
            count,
            group: group.map(str::to_string),
            conditional,
        })
        .collect();

    let waves = file
        .waves
        .iter()
        .filter_map(|wave| build_wave(wave, &ids))
        .collect();

    let mut runes = Vec::new();
    for raw in file.runes {
        let values = raw
            .blackboard
            .map(|v| v.to_blackboard())
            .unwrap_or_default();
        if is_enemy_rune(&raw.key, &values) {
            runes.push(EnemyRune {
                mask: difficulty_mask(&raw.difficulty_mask)?,
                key: raw.key,
                values,
            });
        }
    }
    Ok(StageLevel {
        server,
        enemies,
        spawns,
        waves,
        runes,
    })
}

/// 同時に出たとみなす秒数の差。
const SAME_TIME: f64 = 0.01;

/// 倒さないと次へ進まない敵が1体も出ない Wave は None。
fn build_wave(wave: &RawWave, ids: &BTreeSet<&str>) -> Option<Wave> {
    let mut start = wave.pre_delay;
    let mut spawns: Vec<(f64, WaveSpawn)> = Vec::new();
    for fragment in &wave.fragments {
        start += fragment.pre_delay;
        for action in fragment.actions.iter().filter(|a| a.is_spawn()) {
            let Some(enemy) = action.key.as_deref().filter(|k| ids.contains(k)) else {
                continue;
            };
            if action.count == 0
                || action.dont_block_wave
                || action.is_unharmful_and_always_count_as_killed
            {
                continue;
            }
            spawns.push((
                start + action.last_at(),
                WaveSpawn {
                    enemy: enemy.to_string(),
                    group: action.group().map(str::to_string),
                    conditional: action.is_random(),
                },
            ));
        }
        // 次の fragment は、この fragment の動作が全部終わってから始まる。
        start += fragment
            .actions
            .iter()
            .map(RawAction::last_at)
            .fold(0.0, f64::max);
    }
    spawns.sort_by(|a, b| b.0.total_cmp(&a.0));

    let mut tail: Vec<Vec<WaveSpawn>> = Vec::new();
    let mut tier_at = f64::INFINITY;
    for (at, spawn) in spawns {
        if tier_at - at >= SAME_TIME {
            let certain = |s: &WaveSpawn| s.group.is_none() && !s.conditional;
            if tail.last().is_some_and(|tier| tier.iter().any(certain)) {
                break;
            }
            tail.push(Vec::new());
            tier_at = at;
        }
        let tier = tail.last_mut()?;
        if !tier.contains(&spawn) {
            tier.push(spawn);
        }
    }
    (!tail.is_empty()).then_some(Wave { tail })
}

/// 敵の値・出方に関わる rune か。ステージの仕掛け（env_gbuff_*）は、敵を名指しするものだけ。
fn is_enemy_rune(key: &str, values: &[Blackboard]) -> bool {
    if key.starts_with("env_gbuff") {
        return values.iter().any(|v| v.key == "enemy");
    }
    key.starts_with("enemy_")
        || key.starts_with("ebuff_")
        || key.starts_with("level_hidden_group_")
        || key == "level_enemy_replace"
        || key == "global_enemy_taunt_level_pow"
}

fn difficulty_mask(raw: &NameOrNumber) -> Result<u8, FetchError> {
    match raw {
        NameOrNumber::Number(n) => Ok((*n & u32::from(ALL)) as u8),
        NameOrNumber::Name(name) => match name.as_str() {
            "NONE" => Ok(0),
            "NORMAL" => Ok(NORMAL),
            "FOUR_STAR" => Ok(FOUR_STAR),
            "EASY" => Ok(EASY),
            "SIX_STAR" => Ok(SIX_STAR),
            "ALL" => Ok(ALL),
            _ => Err(format!("知らない difficultyMask です: {name}").into()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn level(json: &str) -> StageLevel {
        build_level(serde_json::from_str(json).unwrap(), EnemyServer::Global).unwrap()
    }

    #[test]
    fn overrides_keep_only_defined_fields_and_base_of_stage_only_enemies() {
        let l = level(
            r#"{"enemyDbRefs":[
                {"useDb":true,"id":"a","level":1,"overwrittenData":null},
                {"useDb":false,"id":"b_x","level":0,"overwrittenData":{
                    "prefabKey":{"m_defined":true,"m_value":"b"},
                    "name":{"m_defined":true,"m_value":"B改"},
                    "attributes":{"maxHp":{"m_defined":true,"m_value":500},
                                  "atk":{"m_defined":false,"m_value":0},
                                  "stunImmune":{"m_defined":true,"m_value":false}},
                    "talentBlackboard":{}}}]}"#,
        );
        assert!(l.enemies[0].overrides.is_empty());
        assert_eq!((l.enemies[0].level, &l.enemies[0].base_id), (1, &None));
        let b = &l.enemies[1];
        assert_eq!(b.base_id.as_deref(), Some("b"));
        assert_eq!(b.overrides.name.as_deref(), Some("B改"));
        assert_eq!(
            b.overrides.stats,
            BTreeMap::from([("max_hp".to_string(), 500.0)])
        );
        assert_eq!(b.overrides.immunities.get("stun"), Some(&false));
        assert_eq!(b.overrides.talents, Some(vec![]));
    }

    #[test]
    fn spawns_are_summed_by_condition_and_accept_numeric_action_types() {
        let l = level(
            r#"{"enemyDbRefs":[{"id":"a"}],
                "waves":[{"fragments":[{"actions":[
                    {"actionType":"SPAWN","key":"a","count":2},
                    {"actionType":0,"key":"a","count":3},
                    {"actionType":"SPAWN","key":"trap","count":1},
                    {"actionType":"STORY","key":"a","count":1},
                    {"actionType":"SPAWN","key":"a","count":4,"hiddenGroup":"g"},
                    {"actionType":"SPAWN","key":"a","count":5,"randomSpawnGroupKey":"r"}]}]}],
                "branches":{"x":{"phases":[{"actions":[{"actionType":"SPAWN","key":"a","count":6}]}]}}}"#,
        );
        let got: Vec<(u32, Option<&str>, bool)> = l
            .spawns
            .iter()
            .map(|s| (s.count, s.group.as_deref(), s.conditional))
            .collect();
        assert_eq!(
            got,
            vec![(5, None, false), (11, None, true), (4, Some("g"), false)]
        );
    }

    #[test]
    fn wave_tail_goes_back_to_the_latest_enemy_that_always_appears() {
        let l = level(
            r#"{"enemyDbRefs":[{"id":"a"},{"id":"b"},{"id":"c"},{"id":"d"}],
                "waves":[
                  {"preDelay":5,"fragments":[
                    {"preDelay":0,"actions":[
                      {"actionType":"SPAWN","key":"d","count":1,"preDelay":0},
                      {"actionType":"SPAWN","key":"a","count":10,"preDelay":0,"interval":3}]},
                    {"preDelay":1,"actions":[
                      {"actionType":"SPAWN","key":"b","count":1,"preDelay":2},
                      {"actionType":0,"key":"c","count":2,"preDelay":0,"interval":2},
                      {"actionType":"SPAWN","key":"d","count":1,"preDelay":4,"hiddenGroup":"g"},
                      {"actionType":"SPAWN","key":"a","count":1,"preDelay":6,"randomSpawnGroupKey":"r"},
                      {"actionType":"SPAWN","key":"a","count":1,"preDelay":90,"dontBlockWave":true},
                      {"actionType":"SPAWN","key":"a","count":1,"preDelay":90,"isUnharmfulAndAlwaysCountAsKilled":true},
                      {"actionType":"SPAWN","key":"trap","count":1,"preDelay":90}]}]},
                  {"fragments":[{"actions":[{"actionType":"STORY","key":"x","count":1}]}]}]}"#,
        );
        let spawn = |enemy: &str, group: Option<&str>, conditional| WaveSpawn {
            enemy: enemy.to_string(),
            group: group.map(str::to_string),
            conditional,
        };
        assert_eq!(
            l.waves,
            vec![Wave {
                tail: vec![
                    vec![spawn("a", None, true)],
                    vec![spawn("d", Some("g"), false)],
                    vec![spawn("b", None, false), spawn("c", None, false)],
                ]
            }]
        );
    }

    #[test]
    fn next_fragment_starts_after_the_previous_one_ends() {
        let l = level(
            r#"{"enemyDbRefs":[{"id":"a"},{"id":"b"}],
                "waves":[{"fragments":[
                    {"actions":[{"actionType":"SPAWN","key":"a","count":5,"interval":10}]},
                    {"actions":[{"actionType":"SPAWN","key":"b","count":1,"preDelay":1}]}]}]}"#,
        );
        assert_eq!(l.waves[0].tail[0][0].enemy, "b");
    }

    #[test]
    fn runes_accept_both_shapes_and_drop_the_ones_unrelated_to_enemies() {
        let l = level(
            r#"{"enemyDbRefs":[{"id":"a"}],"runes":[
                {"difficultyMask":"FOUR_STAR","key":"ebuff_attribute","blackboard":[{"key":"atk","value":1.1}]},
                {"difficultyMask":1,"key":"enemy_attribute_mul","blackboard":{"enemy":"a","def":2.0}},
                {"difficultyMask":"ALL","key":"gbuff_lifepoint","blackboard":[{"key":"value","value":1}]},
                {"difficultyMask":"ALL","key":"env_gbuff_new","blackboard":[{"key":"key","valueStr":"x"}]}]}"#,
        );
        let got: Vec<(u8, &str)> = l.runes.iter().map(|r| (r.mask, r.key.as_str())).collect();
        assert_eq!(
            got,
            vec![(2, "ebuff_attribute"), (1, "enemy_attribute_mul")]
        );
        assert_eq!(l.runes[1].values[1].value_str.as_deref(), Some("a"));
    }

    #[test]
    fn unknown_difficulty_mask_is_an_error() {
        let file = serde_json::from_str(
            r#"{"runes":[{"difficultyMask":"NEW","key":"ebuff_attribute","blackboard":[]}]}"#,
        )
        .unwrap();
        assert!(build_level(file, EnemyServer::Global).is_err());
    }

    #[test]
    fn easy_stage_falls_back_to_the_normal_file() {
        let files = LevelFiles(HashMap::from([(
            "obt/main/level_main_10-01.json".to_string(),
            PathBuf::from("x"),
        )]));
        let (key, _) = files.find("Obt/Main/level_easy_10-01").unwrap();
        assert_eq!(key, "obt/main/level_main_10-01.json");
        assert!(files.find("Obt/Main/level_tough_10-01").is_none());
    }

    #[test]
    fn embedded_seed_is_consistent() {
        let data = StageEnemies::embedded();
        assert!(data.stages.len() > 1000);
        assert!(data
            .stages
            .iter()
            .all(|s| data.levels.contains_key(&s.level)));
        for server in [EnemyServer::Global, EnemyServer::Mainland] {
            assert!(data.stages.iter().any(|s| s.server == server));
        }
    }
}
