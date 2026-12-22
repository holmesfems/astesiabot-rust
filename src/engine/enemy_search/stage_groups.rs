//! 難度違いを1つにまとめたステージの一覧。画面で「ステージを選ぶ → 難度を選ぶ」の順に出すため。

use super::stages::StageSearch;
use crate::engine::external_source::enemy_data::EnemyServer;
use crate::engine::external_source::stage_enemies::{Stage, StageDifficulty};
use std::collections::HashMap;

/// 難度違いをまとめたステージ1つ。
#[derive(Debug, Clone)]
pub struct StageGroup {
    pub code: String,
    pub name: String,
    pub server: EnemyServer,
    pub stage_type: String,
    /// 難度と、その難度のステージの id。
    pub variants: Vec<(StageDifficulty, String)>,
    /// 番号と名前が同じで中身の違うステージがほかにあり、id も出さないと見分けられない。
    pub ambiguous: bool,
}

/// 番号・名前・大陸版にだけあるステージか。
type Label<'a> = (&'a str, &'a str, bool);

fn label(stage: &Stage) -> Label<'_> {
    (
        &stage.code,
        &stage.name,
        stage.server == EnemyServer::Mainland,
    )
}

/// 難度違いで共通の id。難度は `main_05-10#f#` のような末尾か、`easy_` / `tough_` の頭で付く。
fn shared_id(id: &str) -> &str {
    let id = id.split('#').next().unwrap_or(id);
    ["main_", "easy_", "tough_"]
        .iter()
        .find_map(|prefix| id.strip_prefix(prefix))
        .unwrap_or(id)
}

fn difficulty_order(difficulty: StageDifficulty) -> u8 {
    match difficulty {
        StageDifficulty::Normal => 0,
        StageDifficulty::Challenge => 1,
        StageDifficulty::Easy => 2,
        StageDifficulty::Tough => 3,
        StageDifficulty::SixStar => 4,
    }
}

/// 日本版が先、大陸版にだけあるものが後。番号も名前も無いステージは選びようがないので入れない。
/// 番号・名前・出る敵が全部同じステージは最初の1つだけにする。
pub fn stage_groups(search: &StageSearch) -> Vec<StageGroup> {
    let mut groups: Vec<Vec<&Stage>> = Vec::new();
    let mut by_key: HashMap<(Label, &str), usize> = HashMap::new();
    for stage in search.stages() {
        if stage.code.is_empty() && stage.name.is_empty() {
            continue;
        }
        let key = (label(stage), shared_id(&stage.id));
        let index = *by_key.entry(key).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[index].push(stage);
    }
    for group in &mut groups {
        group.sort_by_key(|s| difficulty_order(s.difficulty));
    }

    let mut same_label: HashMap<Label, Vec<usize>> = HashMap::new();
    for (i, group) in groups.iter().enumerate() {
        same_label.entry(label(group[0])).or_default().push(i);
    }
    let mut keep = vec![true; groups.len()];
    let mut ambiguous = vec![false; groups.len()];
    for indexes in same_label.into_values().filter(|v| v.len() > 1) {
        let mut seen: Vec<(String, usize)> = Vec::new();
        for i in indexes {
            let contents = contents(search, &groups[i]);
            if seen.iter().any(|(c, _)| *c == contents) {
                keep[i] = false;
            } else {
                seen.push((contents, i));
            }
        }
        if seen.len() > 1 {
            for (_, i) in seen {
                ambiguous[i] = true;
            }
        }
    }

    let mut result: Vec<StageGroup> = groups
        .into_iter()
        .enumerate()
        .filter(|(i, _)| keep[*i])
        .map(|(i, group)| StageGroup {
            code: group[0].code.clone(),
            name: group[0].name.clone(),
            server: group[0].server,
            stage_type: group[0].stage_type.clone(),
            variants: group.iter().map(|s| (s.difficulty, s.id.clone())).collect(),
            ambiguous: ambiguous[i],
        })
        .collect();
    result.sort_by_key(|g| g.server == EnemyServer::Mainland);
    result
}

/// 出る敵・数・補正後の値を、難度ごとに並べた文字列。中身が同じかを比べるためだけに使う。
fn contents(search: &StageSearch, group: &[&Stage]) -> String {
    let views: Vec<_> = group
        .iter()
        .filter_map(|s| Some((s.difficulty, search.view_by_id(&s.id)?.enemies)))
        .collect();
    serde_json::to_string(&views).unwrap_or_default()
}
