use super::dto::{FkLookup, FkSearchResult, FkSkillView, SkillCandidate};
use crate::engine::external_source::fk_data::FkSheetData;
use crate::engine::external_source::operator_combat::OperatorCombat;
use crate::engine::external_source::operator_data::{OperatorData, RawOperatorCost};
use crate::engine::external_source::skill_data::SkillData;
use crate::engine::operator_name::{normalize, NameMatch, OperatorNameIndex};
use std::collections::HashMap;

/// skillNum(1始まりの文字列) -> skillId のマップを構築する
/// （`RawOperatorCost.skills`の並び順がスキル1,2,3...という前提）。
/// `engine::fk_kill_calc`からも同じロジックで
/// 再利用するため`pub(crate)`にして重複させない。
pub(crate) fn skill_id_by_num(op: &RawOperatorCost) -> HashMap<String, &str> {
    op.skills
        .iter()
        .enumerate()
        .map(|(i, s)| ((i + 1).to_string(), s.skill_id.as_str()))
        .collect()
}

/// オペレーター名・スキル指定からFK情報を解決する。`operator_name` はFKの表の名前そのもの
/// （表記ゆれの吸収は [`lookup`]）。スキル名は `game_name`（ゲームデータの名前）で引く。
pub fn resolve(
    fk_data: &FkSheetData,
    operator_data: &OperatorData,
    skill_data: &SkillData,
    operator_name: &str,
    game_name: &str,
    skill_num: &str,
) -> FkSearchResult {
    let Some(rows) = fk_data.by_operator.get(operator_name) else {
        return FkSearchResult::OperatorNotFound;
    };

    let skill_id_by_num: HashMap<String, &str> = operator_data
        .get_by_name(game_name)
        .map(skill_id_by_num)
        .unwrap_or_default();

    let resolve_name = |num: &str| -> String {
        skill_id_by_num
            .get(num)
            .map(|id| skill_data.get_str(id).to_string())
            .unwrap_or_default()
    };
    let candidates = || {
        rows.iter()
            .map(|r| SkillCandidate {
                skill_num: r.skill_num.clone(),
                skill_name: resolve_name(&r.skill_num),
            })
            .collect()
    };

    // 空かどうかはトリム後で判定し、実際の一致比較は生値で行う（意図的に非対称）
    // （ユーザーが空白混じりの値を入れた場合、空扱いにはならないが一致もしないという挙動）。
    let trimmed_empty = skill_num.trim().is_empty();
    if trimmed_empty && rows.len() != 1 {
        return FkSearchResult::NeedsSkillSelection {
            choices: candidates(),
        };
    }

    let chosen = if rows.len() == 1 && trimmed_empty {
        Some(&rows[0])
    } else {
        rows.iter().find(|r| r.skill_num == skill_num)
    };

    match chosen {
        None => FkSearchResult::SkillNotFound {
            candidates: candidates(),
        },
        Some(row) => FkSearchResult::Found(FkSkillView {
            skill_num: row.skill_num.clone(),
            skill_name: resolve_name(&row.skill_num),
            fk_num: row.fk_num.clone(),
            fk_err: row.fk_err.clone(),
            detail: row.detail.clone(),
        }),
    }
}

/// 名前の照合の結果（FKの表の名前で返す）。
#[derive(Debug, PartialEq)]
pub enum OperatorMatch {
    /// FKの表の名前と、スキル名を引くためのゲームデータの名前（無ければ表の名前）。
    Found {
        fk_name: String,
        game_name: String,
    },
    Ambiguous(Vec<String>),
    NotFound,
}

/// 入力の名前をFKの表の名前に決める。部分一致で黙って決めることはしない（「チェン」で
/// 「遊龍チェン」を返さない）。
///
/// 表の名前そのもの → 表記ゆれ（全角・空白・括弧など）だけの違い → ほかの API と同じ名前の
/// 照合（別名・異格・アーミヤの職業違い）で正式名に直して表に当てる、の順に試す。
/// 照合で候補が複数でも、表にいるのが1人ならその人に決まる。
pub fn resolve_operator(
    fk_data: &FkSheetData,
    combat: &OperatorCombat,
    query: &str,
) -> OperatorMatch {
    let query = query.trim();
    let game_name_of = |fk_name: &str| -> String {
        let key = normalize(fk_name);
        combat
            .operators
            .values()
            .find(|op| normalize(&op.name) == key)
            .map(|op| op.name.clone())
            .unwrap_or_else(|| fk_name.to_string())
    };
    let found = |fk_name: &str| OperatorMatch::Found {
        fk_name: fk_name.to_string(),
        game_name: game_name_of(fk_name),
    };
    if fk_data.by_operator.contains_key(query) {
        return found(query);
    }
    let fk_names_for = |name: &str| -> Vec<&str> {
        let key = normalize(name);
        fk_data
            .by_operator
            .keys()
            .filter(|k| normalize(k) == key)
            .map(String::as_str)
            .collect()
    };
    let decide = |names: Vec<&str>| -> OperatorMatch {
        let mut unique: Vec<&str> = Vec::new();
        for name in names {
            if !unique.contains(&name) {
                unique.push(name);
            }
        }
        match unique.as_slice() {
            [] => OperatorMatch::NotFound,
            [one] => found(one),
            many => OperatorMatch::Ambiguous(many.iter().map(|s| s.to_string()).collect()),
        }
    };
    let direct = fk_names_for(query);
    if !direct.is_empty() {
        return decide(direct);
    }
    let index = OperatorNameIndex::from_combat(combat);
    let game_names: Vec<String> = match index.resolve(query) {
        NameMatch::Found(id) => combat
            .operators
            .get(&id)
            .map(|op| vec![op.name.clone()])
            .unwrap_or_default(),
        NameMatch::Ambiguous(candidates) => candidates.into_iter().map(|c| c.name).collect(),
        NameMatch::NotFound => Vec::new(),
    };
    decide(game_names.iter().flat_map(|n| fk_names_for(n)).collect())
}

/// [`resolve_operator`] で名前を決めてから [`resolve`] する。
pub fn lookup(
    fk_data: &FkSheetData,
    operator_data: &OperatorData,
    combat: &OperatorCombat,
    skill_data: &SkillData,
    query: &str,
    skill_num: &str,
) -> FkLookup {
    match resolve_operator(fk_data, combat, query) {
        OperatorMatch::Found { fk_name, game_name } => FkLookup {
            result: resolve(
                fk_data,
                operator_data,
                skill_data,
                &fk_name,
                &game_name,
                skill_num,
            ),
            operator: fk_name,
        },
        OperatorMatch::Ambiguous(candidates) => FkLookup {
            operator: query.trim().to_string(),
            result: FkSearchResult::AmbiguousOperator { candidates },
        },
        OperatorMatch::NotFound => FkLookup {
            operator: query.trim().to_string(),
            result: FkSearchResult::OperatorNotFound,
        },
    }
}

/// 部分文字列一致でオペレーター名を絞り込む。
pub fn autocomplete(fk_data: &FkSheetData, partial: &str, limit: usize) -> Vec<String> {
    fk_data
        .by_operator
        .keys()
        .filter(|name| name.contains(partial))
        .take(limit)
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::external_source::fk_data::FkSheetRow;
    use indexmap::IndexMap;

    fn row(skill_num: &str, fk_num: &str) -> FkSheetRow {
        FkSheetRow {
            skill_num: skill_num.to_string(),
            fk_num: fk_num.to_string(),
            fk_err: "誤差".to_string(),
            detail: "詳細".to_string(),
            last_edited: "2024-01-01".to_string(),
            state: "済".to_string(),
        }
    }

    fn fk_data_with(operator: &str, rows: Vec<FkSheetRow>) -> FkSheetData {
        let mut by_operator = IndexMap::new();
        by_operator.insert(operator.to_string(), rows);
        FkSheetData { by_operator }
    }

    #[test]
    fn operator_not_found() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3")]);
        let operator_data = OperatorData::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let result = resolve(
            &fk_data,
            &operator_data,
            &skill_data,
            "存在しない子",
            "存在しない子",
            "1",
        );
        assert!(matches!(result, FkSearchResult::OperatorNotFound));
    }

    #[test]
    fn single_skill_defaults_when_skill_num_empty() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3")]);
        let operator_data = OperatorData::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let result = resolve(
            &fk_data,
            &operator_data,
            &skill_data,
            "アステシア",
            "アステシア",
            "",
        );
        match result {
            FkSearchResult::Found(view) => {
                assert_eq!(view.fk_num, "3");
                assert_eq!(view.skill_num, "1");
            }
            _ => panic!("expected Found"),
        }
    }

    #[test]
    fn multiple_skills_need_selection_when_skill_num_empty() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3"), row("2", "5")]);
        let operator_data = OperatorData::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let result = resolve(
            &fk_data,
            &operator_data,
            &skill_data,
            "アステシア",
            "アステシア",
            "",
        );
        match result {
            FkSearchResult::NeedsSkillSelection { choices } => {
                assert_eq!(choices.len(), 2);
                assert_eq!(choices[0].skill_num, "1");
            }
            _ => panic!("expected NeedsSkillSelection"),
        }
    }

    #[test]
    fn unknown_skill_num_returns_candidates() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3"), row("2", "5")]);
        let operator_data = OperatorData::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let result = resolve(
            &fk_data,
            &operator_data,
            &skill_data,
            "アステシア",
            "アステシア",
            "3",
        );
        match result {
            FkSearchResult::SkillNotFound { candidates } => {
                assert_eq!(candidates.len(), 2);
            }
            _ => panic!("expected SkillNotFound"),
        }
    }

    #[test]
    fn single_skill_is_not_chosen_when_a_different_skill_num_is_given() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3")]);
        let operator_data = OperatorData::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let result = resolve(
            &fk_data,
            &operator_data,
            &skill_data,
            "アステシア",
            "アステシア",
            "2",
        );
        match result {
            FkSearchResult::SkillNotFound { candidates } => assert_eq!(candidates.len(), 1),
            _ => panic!("expected SkillNotFound"),
        }
    }

    #[test]
    fn autocomplete_filters_by_substring() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3")]);
        let hits = autocomplete(&fk_data, "テシ", 25);
        assert_eq!(hits, vec!["アステシア".to_string()]);
    }

    /// Seed のFKの表とゲームデータで名前を照合する。
    fn seed_match(query: &str) -> OperatorMatch {
        use crate::engine::external_source::{fk_data, operator_combat};
        use std::sync::OnceLock;
        static DATA: OnceLock<(FkSheetData, OperatorCombat)> = OnceLock::new();
        let (fk, combat) = DATA.get_or_init(|| {
            let read = |path: &str| std::fs::read_to_string(path).unwrap();
            (
                serde_json::from_str(&read(fk_data::SEED_PATH)).unwrap(),
                serde_json::from_str(&read(operator_combat::SEED_PATH)).unwrap(),
            )
        });
        resolve_operator(fk, combat, query)
    }

    fn fk_name(query: &str) -> String {
        match seed_match(query) {
            OperatorMatch::Found { fk_name, .. } => fk_name,
            other => panic!("{query}: {other:?}"),
        }
    }

    #[test]
    fn exact_name_wins_over_longer_names_containing_it() {
        assert_eq!(fk_name("チェン"), "チェン");
        assert_eq!(fk_name(" チェン "), "チェン");
    }

    #[test]
    fn substring_alone_does_not_pick_an_operator() {
        assert_eq!(seed_match("遊龍"), OperatorMatch::NotFound);
        assert_eq!(seed_match("チェ"), OperatorMatch::NotFound);
    }

    #[test]
    fn spelling_variants_and_aliases_reach_the_sheet_name() {
        assert_eq!(fk_name("アーミヤ(前衛)"), "アーミヤ（前衛）");
        assert_eq!(fk_name("前衛アーミヤ"), "アーミヤ（前衛）");
        // 照合では候補が複数（術師・前衛・医療）でも、表にいるのは前衛だけ。
        assert_eq!(fk_name("アーミヤ"), "アーミヤ（前衛）");
        assert_eq!(fk_name("ちぇん"), "チェン");
    }

    #[test]
    fn skill_names_are_looked_up_by_the_game_name() {
        match seed_match("アーミヤ（前衛）") {
            OperatorMatch::Found { fk_name, game_name } => {
                assert_eq!(fk_name, "アーミヤ（前衛）");
                assert_eq!(game_name, "アーミヤ(前衛)");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn lookup_reports_the_resolved_name_and_skill() {
        let fk_data = fk_data_with("アステシア", vec![row("1", "3")]);
        let operator_data = OperatorData::empty_for_test();
        let combat = OperatorCombat::empty_for_test();
        let skill_data = SkillData::empty_for_test();
        let found = lookup(
            &fk_data,
            &operator_data,
            &combat,
            &skill_data,
            "あすてしあ",
            "",
        );
        assert_eq!(found.operator, "アステシア");
        assert!(matches!(found.result, FkSearchResult::Found(ref v) if v.skill_num == "1"));
        let missing = lookup(&fk_data, &operator_data, &combat, &skill_data, " だれ ", "");
        assert_eq!(missing.operator, "だれ");
        assert!(matches!(missing.result, FkSearchResult::OperatorNotFound));
    }

    #[test]
    fn several_sheet_names_for_one_spelling_are_ambiguous() {
        let mut by_operator = IndexMap::new();
        by_operator.insert("ファントム（主演）".to_string(), vec![row("1", "3")]);
        by_operator.insert("ファントム 主演".to_string(), vec![row("1", "3")]);
        let fk_data = FkSheetData { by_operator };
        let combat = OperatorCombat::empty_for_test();
        match resolve_operator(&fk_data, &combat, "ファントム主演") {
            OperatorMatch::Ambiguous(names) => assert_eq!(names.len(), 2),
            other => panic!("{other:?}"),
        }
    }
}
