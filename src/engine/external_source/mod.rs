pub mod ark_matrix;
pub mod ark_stages;
pub mod base_skills;
pub mod cache;
mod combat_detail;
pub mod enemy_data;
pub mod fk_data;
pub mod formulas;
pub mod glossary;
pub mod http;
pub mod item_names;
pub mod jp_first_seen;
pub mod mainland_only;
pub mod operator_birthdays;
pub mod operator_combat;
pub mod operator_data;
pub mod recruit_pool;
pub mod skill_data;
pub mod stage_enemies;
pub mod zones;

pub use cache::{BoxFuture, FetchError, Source};

/// 外部サイトから取得する情報をまとめて保持するレジストリ（bot にも api にも
/// 依存しない）。起動時に [`ExternalSourceRegistry::load`] で一括fetchし、以後は
/// 各情報源の [`Source`] がメモリに保持する値を機能側が参照する。
///
/// 新しい情報源を足す手順:
/// 1. `external_source/` 配下に新規モジュールを作り、対象データ型
///    （`Serialize + DeserializeOwned`）と
///    `pub fn fetch() -> BoxFuture<'static, Result<T, FetchError>>` を定義する
///    （中身は `operator_data.rs` を参照）。HTTP fetchは `http::client()` /
///    `http::fetch_json_with_retry()`（7sタイムアウト・最大3回リトライ、
///    全情報源共通）を使う。
/// 2. Seedで代替したいなら `pub const SEED_PATH: &str = "data/seed/xxx.json";`
///    と `pub fn update_seed() -> BoxFuture<'static, Result<(), FetchError>>`
///    （中身は `fetch()` を呼んで `cache::write_seed_file` に渡すだけ）を足し、
///    下の [`SEED_JOBS`] に1エントリ追加する（`regen_seeds` バイナリが使う）。
/// 3. このstructにフィールドを足し、[`ExternalSourceRegistry::load`] に1行追加する。
///    ゲームデータのように変化が遅いものは [`Source::from_seed`]（Seed だけ。毎日の自動 PR で更新）。
///    実行時に取り直したいものだけ [`Source::load`] にして、更新のタイミングを決める
///    （日次なら [`ExternalSourceRegistry::refresh_all`] に足す）。
pub struct ExternalSourceRegistry {
    /// オペレーターの中国語→日本語名変換 + 昇進/スキル特化/モジュール消費素材データ
    /// （character_table.json / uniequip_table.json / char_patch_table.json を1回のfetchで
    /// まとめて構築する。旧`operator_names`はこれに統合済み）。
    pub operator_data: Source<operator_data::OperatorData>,
    /// フレームキル計算機用のオペレーター戦闘生データ（元ATK/潜在ATK/モジュールATK加算値）。
    /// `operator_data`とは意図的に別ソース（消費素材ドメインと戦闘ドメインを分離するため）。
    pub operator_combat: Source<operator_combat::OperatorCombat>,
    /// スキルID→表示名+説明文（最大レベルの説明文をヘッダ込みで組み立て済み）。
    pub skill_data: Source<skill_data::SkillData>,
    pub item_names: Source<item_names::ItemNames>,
    pub zones: Source<zones::Zones>,
    pub ark_stages: Source<ark_stages::ArkStages>,
    pub ark_matrix: Source<ark_matrix::ArkMatrix>,
    pub formulas: Source<formulas::Formulas>,
    /// FK情報スプレッドシートの生データ。1時間毎の鮮度管理は
    /// `engine::fk_data_search::FkDataSearchEngine` が読み取り駆動で行うため、
    /// ここでの日次一括更新（[`refresh_all`](Self::refresh_all)）の対象には含めない。
    pub fk_data: Source<fk_data::FkSheetData>,
    /// 公開求人のプール（JPの募集可能一覧 + CNで先に追加された分）。
    pub recruit_pool: Source<recruit_pool::RecruitPool>,
    /// オペレーターの誕生日（bot の誕生日お祝い用。プロフィールの「生日」から作る）。
    pub operator_birthdays: Source<operator_birthdays::OperatorBirthdays>,
    /// オペレーターの基地スキル（最大育成の段だけ）。
    pub base_skills: Source<base_skills::BaseSkills>,
}

impl ExternalSourceRegistry {
    /// 起動時に情報源を読み込む。ゲームデータ（オペレーター・スキル・アイテム名・合成レシピ・
    /// 公開求人・誕生日・基地スキル）は Seed を読むだけ（[`Source::from_seed`]）。速く変わる penguin-stats の
    /// ステージ・ドロップ・区分名と FK のシートだけを fetch する。fetch 失敗時の扱いは
    /// [`Source::load`] を参照（Seedがあればそれで代替、無ければpanic）。
    ///
    /// `debug`がtrueなら（`--debug`起動時）fetchを一切行わず、常にSeedを使う。
    /// 以後の再fetch（[`refresh_all`](Self::refresh_all)や
    /// 各機能側のTTL駆動更新）も同様にno-opになる（[`Source::refresh`]参照）。
    pub async fn load(debug: bool) -> Self {
        Self {
            operator_data: Source::from_seed(
                "operator_data",
                operator_data::SEED_PATH,
                operator_data::fetch,
            ),
            operator_combat: Source::from_seed(
                "operator_combat",
                operator_combat::SEED_PATH,
                operator_combat::fetch,
            ),
            skill_data: Source::from_seed("skill_data", skill_data::SEED_PATH, skill_data::fetch),
            item_names: Source::from_seed("item_names", item_names::SEED_PATH, item_names::fetch),
            zones: Source::load("zones", Some(zones::SEED_PATH), zones::fetch, debug).await,
            ark_stages: Source::load(
                "ark_stages",
                Some(ark_stages::SEED_PATH),
                ark_stages::fetch,
                debug,
            )
            .await,
            ark_matrix: Source::load(
                "ark_matrix",
                Some(ark_matrix::SEED_PATH),
                ark_matrix::fetch,
                debug,
            )
            .await,
            formulas: Source::from_seed("formulas", formulas::SEED_PATH, formulas::fetch),
            fk_data: Source::load("fk_data", Some(fk_data::SEED_PATH), fk_data::fetch, debug).await,
            recruit_pool: Source::from_seed(
                "recruit_pool",
                recruit_pool::SEED_PATH,
                recruit_pool::fetch,
            ),
            operator_birthdays: Source::from_seed(
                "operator_birthdays",
                operator_birthdays::SEED_PATH,
                operator_birthdays::fetch,
            ),
            base_skills: Source::from_seed(
                "base_skills",
                base_skills::SEED_PATH,
                base_skills::fetch,
            ),
        }
    }

    /// 日次の再fetch。ゲームデータは Seed だけで持つので対象外。penguin-stats のステージと
    /// ドロップは `RiseiCalculatorEngine::refresh` が2時間ごとに、FK のシートは
    /// `FkDataSearchEngine` が読み取り駆動で取り直すので、ここでは区分名だけ。
    pub async fn refresh_all(&self) {
        self.zones.refresh().await;
    }
}

/// Seedを作り直すジョブ1件（名前・保存先・実行方法）。
pub struct SeedJob {
    pub name: &'static str,
    pub path: &'static str,
    pub update: fn() -> BoxFuture<'static, Result<(), FetchError>>,
    /// 実行時に取りに行かず Seed だけで持つ情報源か。true のものは毎日作り直す
    /// （`regen_seeds -- --seed-only`）。false のものは実行時にも取り直していて Seed は
    /// 起動に失敗したときの予備なので、週1で足りる。
    pub seed_only: bool,
}

/// Seedを持つ情報源の一覧。`cargo run --bin regen_seeds` がこれを順に実行する。
/// 新しい情報源にSeedを持たせたら、ここに1エントリ追加すること。
pub const SEED_JOBS: &[SeedJob] = &[
    SeedJob {
        name: "operator_data",
        path: operator_data::SEED_PATH,
        update: operator_data::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "operator_combat",
        path: operator_combat::SEED_PATH,
        update: operator_combat::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "skill_data",
        path: skill_data::SEED_PATH,
        update: skill_data::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "item_names",
        path: item_names::SEED_PATH,
        update: item_names::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "zones",
        path: zones::SEED_PATH,
        update: zones::update_seed,
        seed_only: false,
    },
    SeedJob {
        name: "ark_stages",
        path: ark_stages::SEED_PATH,
        update: ark_stages::update_seed,
        seed_only: false,
    },
    SeedJob {
        name: "ark_matrix",
        path: ark_matrix::SEED_PATH,
        update: ark_matrix::update_seed,
        seed_only: false,
    },
    SeedJob {
        name: "formulas",
        path: formulas::SEED_PATH,
        update: formulas::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "fk_data",
        path: fk_data::SEED_PATH,
        update: fk_data::update_seed,
        seed_only: false,
    },
    SeedJob {
        name: "recruit_pool",
        path: recruit_pool::SEED_PATH,
        update: recruit_pool::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "operator_birthdays",
        path: operator_birthdays::SEED_PATH,
        update: operator_birthdays::update_seed,
        seed_only: true,
    },
    SeedJob {
        name: "base_skills",
        path: base_skills::SEED_PATH,
        update: base_skills::update_seed,
        seed_only: true,
    },
    // Source ではない（実行時はfetchしない）。JPに初めて現れた日の記録を差分だけ追記する。
    SeedJob {
        name: "jp_first_seen",
        path: jp_first_seen::SEED_PATH,
        update: jp_first_seen::update_seed,
        seed_only: true,
    },
    // Source ではない（実行時はfetchしない）。大陸版にあって日本版に無い素材・本編ステージ。
    SeedJob {
        name: "mainland_only",
        path: mainland_only::SEED_PATH,
        update: mainland_only::update_seed,
        seed_only: true,
    },
    // Source ではない（実行時はfetchしない）。敵のステータスと図鑑。
    SeedJob {
        name: "enemy_data",
        path: enemy_data::SEED_PATH,
        update: enemy_data::update_seed,
        seed_only: true,
    },
    // Source ではない（実行時はfetchしない）。ステージに出る敵と、ステージごとの補正。
    SeedJob {
        name: "stage_enemies",
        path: stage_enemies::SEED_PATH,
        update: stage_enemies::update_seed,
        seed_only: true,
    },
    // Source ではない（実行時はfetchしない）。用語・名前の日中対訳。
    SeedJob {
        name: "glossary",
        path: glossary::SEED_PATH,
        update: glossary::update_seed,
        seed_only: true,
    },
];
