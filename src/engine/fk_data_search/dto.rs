/// FK情報の検索結果。
pub enum FkSearchResult {
    /// 指定のオペレーターのFK情報が見つからない。
    OperatorNotFound,
    /// 名前の書き方で引けるFKの表のオペレーターが複数いる（表の名前）。
    AmbiguousOperator { candidates: Vec<String> },
    /// スキル未指定かつ複数のFKスキルを持つため、選択を促す必要がある。
    NeedsSkillSelection { choices: Vec<SkillCandidate> },
    /// 指定されたスキルがFK情報として見つからない。候補一覧を提示する。
    SkillNotFound { candidates: Vec<SkillCandidate> },
    /// 解決成功。
    Found(FkSkillView),
}

/// 照合した名前（FKの表の名前）と検索結果。名前が決まらなければ `operator` は入力のまま。
pub struct FkLookup {
    pub operator: String,
    pub result: FkSearchResult,
}

pub struct SkillCandidate {
    /// FKの表のスキル指定の生値（`1`・`素質1` など）。そのまま呼び直しに使える。
    pub skill_num: String,
    /// 解決できたスキル名。解決できなければ空文字列。
    pub skill_name: String,
}

pub struct FkSkillView {
    /// 解決後のスキル指定（FKの表の生値）。スキルを省略して1つに決まったときもその値が入る。
    pub skill_num: String,
    /// 解決できたスキル名。解決できなければ空文字列。
    pub skill_name: String,
    pub fk_num: String,
    pub fk_err: String,
    pub detail: String,
}
