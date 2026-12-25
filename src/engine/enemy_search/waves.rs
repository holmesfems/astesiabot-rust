//! Wave ごとの「最後に出る敵」。倒すと次の Wave へ進む（最後の Wave ならステージが終わる）敵の候補。
//!
//! 分かるのは出る順番だけで、先に出た敵が生き残っていれば、最後に倒すのはその敵になる。
//! 倒されたときに別の敵を出す敵や、途中で分岐するステージも考えていない。

use super::stages::{swapped, swaps, varies};
use crate::engine::external_source::stage_enemies::{EnemyRune, StageLevel};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WaveLast {
    pub enemy: String,
    /// 抽選や条件で、最後にならないことがある。
    pub varies: bool,
}

/// `mask` はステージの難度のビット。その難度で敵が出ない Wave は数えない。
pub fn last_of_waves(level: &StageLevel, mask: u8) -> Vec<Vec<WaveLast>> {
    let active: Vec<&EnemyRune> = level.runes.iter().filter(|r| r.mask & mask != 0).collect();
    let swaps = swaps(&active);
    let mut waves = Vec::new();
    for wave in &level.waves {
        let mut lasts: Vec<WaveLast> = Vec::new();
        for tier in &wave.tail {
            // これより後に出るかもしれない敵がいれば、この組は最後とは限らない。
            let after_uncertain = !lasts.is_empty();
            let mut settled = false;
            for spawn in tier {
                let Some(uncertain) =
                    varies(level, &active, spawn.group.as_deref(), spawn.conditional)
                else {
                    continue;
                };
                settled |= !uncertain;
                let enemy = swapped(&swaps, &spawn.enemy);
                let varies = uncertain || after_uncertain;
                match lasts.iter_mut().find(|l| l.enemy == enemy) {
                    Some(known) => known.varies &= varies,
                    None => lasts.push(WaveLast {
                        enemy: enemy.to_string(),
                        varies,
                    }),
                }
            }
            if settled {
                break;
            }
        }
        if !lasts.is_empty() {
            waves.push(lasts);
        }
    }
    waves
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::external_source::stage_enemies::StageDifficulty;

    fn lasts(waves: &str, runes: &str, difficulty: StageDifficulty) -> Vec<Vec<(String, bool)>> {
        let level: StageLevel = serde_json::from_str(&format!(
            r#"{{"server":"global","enemies":[],"spawns":[],"waves":{waves},"runes":{runes}}}"#
        ))
        .unwrap();
        last_of_waves(&level, difficulty.mask())
            .into_iter()
            .map(|wave| wave.into_iter().map(|l| (l.enemy, l.varies)).collect())
            .collect()
    }

    fn one(enemy: &str, varies: bool) -> (String, bool) {
        (enemy.to_string(), varies)
    }

    #[test]
    fn enemies_that_appear_together_are_all_last() {
        let waves = r#"[{"tail":[[{"enemy":"a"},{"enemy":"b"}]]},{"tail":[[{"enemy":"c"}]]}]"#;
        assert_eq!(
            lasts(waves, "[]", StageDifficulty::Normal),
            vec![
                vec![one("a", false), one("b", false)],
                vec![one("c", false)]
            ]
        );
    }

    #[test]
    fn group_of_another_difficulty_is_skipped() {
        let waves = r#"[{"tail":[[{"enemy":"a","group":"g"}],[{"enemy":"b"}]]},
                        {"tail":[[{"enemy":"a","group":"g"}]]}]"#;
        let runes = r#"[{"mask":2,"key":"level_hidden_group_enable","values":[{"key":"key","value":0.0,"value_str":"g"}]}]"#;
        assert_eq!(
            lasts(waves, runes, StageDifficulty::Normal),
            vec![vec![one("b", false)]]
        );
        assert_eq!(
            lasts(waves, runes, StageDifficulty::Challenge),
            vec![vec![one("a", false)], vec![one("a", false)]]
        );
    }

    #[test]
    fn everything_down_to_the_certain_one_varies() {
        let waves = r#"[{"tail":[[{"enemy":"a","conditional":true}],[{"enemy":"b"}]]}]"#;
        assert_eq!(
            lasts(waves, "[]", StageDifficulty::Normal),
            vec![vec![one("a", true), one("b", true)]]
        );
    }

    #[test]
    fn replaced_enemy_takes_the_place() {
        let waves = r#"[{"tail":[[{"enemy":"a"}]]}]"#;
        let runes = r#"[{"mask":2,"key":"level_enemy_replace","values":[
            {"key":"key","value":0.0,"value_str":"a"},{"key":"value","value":0.0,"value_str":"a_2"}]}]"#;
        assert_eq!(
            lasts(waves, runes, StageDifficulty::Challenge),
            vec![vec![one("a_2", false)]]
        );
    }
}
