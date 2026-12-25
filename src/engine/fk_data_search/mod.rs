pub mod dto;
pub mod search;

pub use dto::{FkLookup, FkSearchResult, FkSkillView, SkillCandidate};

use super::external_source::fk_data::FkSheetData;
use super::external_source::operator_combat::OperatorCombat;
use super::external_source::operator_data::OperatorData;
use super::external_source::skill_data::SkillData;
use super::external_source::ExternalSourceRegistry;
use chrono::{DateTime, Utc};
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};

/// FK情報スプレッドシートの鮮度管理（TTLチェック付き）。
/// `ExternalSourceRegistry::refresh_all`（日次バッチ）とは別軸で、読み取り駆動で1時間毎に
/// 再fetchする。
pub struct FkDataSearchEngine {
    last_checked: Arc<RwLock<DateTime<Utc>>>,
    /// 取り直しを同時に1本だけにする（公開 API から同時に読まれても多重に取りに行かない）。
    refreshing: Arc<Mutex<()>>,
}

const TTL_HOURS: i64 = 1;

impl FkDataSearchEngine {
    pub fn new() -> Self {
        Self::checked_at(Utc::now())
    }

    fn checked_at(at: DateTime<Utc>) -> Self {
        Self {
            last_checked: Arc::new(RwLock::new(at)),
            refreshing: Arc::new(Mutex::new(())),
        }
    }

    /// 最新のスナップショットを返す。前回チェックから1時間以上経っていれば裏で取り直しを始めるが、
    /// 待たずに直前の値で答える。再fetchに失敗した場合は`Source::refresh`の方針どおり直前のメモリを
    /// 保持し続ける。
    pub async fn snapshot(
        &self,
        external_source: &Arc<ExternalSourceRegistry>,
    ) -> Arc<FkSheetData> {
        let source = external_source.clone();
        self.refresh_in_background_if_stale(async move {
            source.fk_data.refresh().await;
        })
        .await;
        external_source.fk_data.get().await
    }

    /// 古ければ、取り直しが走っていないときだけ `refresh` を裏のタスクで走らせる。ロックは
    /// そのタスクが持つので、読んだ側が途中で切断してもロックが残らない。
    async fn refresh_in_background_if_stale<F>(&self, refresh: F)
    where
        F: std::future::Future<Output = ()> + Send + 'static,
    {
        let stale =
            Utc::now() - *self.last_checked.read().await > chrono::Duration::hours(TTL_HOURS);
        if !stale {
            return;
        }
        let Ok(guard) = self.refreshing.clone().try_lock_owned() else {
            return;
        };
        let last_checked = self.last_checked.clone();
        tokio::spawn(async move {
            refresh.await;
            *last_checked.write().await = Utc::now();
            drop(guard);
        });
    }

    /// 検索1回分の材料（FKの表は [`Self::snapshot`] と同じく鮮度を確かめてから読む）。
    pub async fn view(&self, external_source: &Arc<ExternalSourceRegistry>) -> FkDataView {
        FkDataView {
            fk_data: self.snapshot(external_source).await,
            operator_data: external_source.operator_data.get().await,
            operator_combat: external_source.operator_combat.get().await,
            skill_data: external_source.skill_data.get().await,
        }
    }
}

impl Default for FkDataSearchEngine {
    fn default() -> Self {
        Self::new()
    }
}

/// 検索・オートコンプリートに必要な情報一式のスナップショット。
pub struct FkDataView {
    pub fk_data: Arc<FkSheetData>,
    pub operator_data: Arc<OperatorData>,
    /// 名前の照合（別名・異格など）に使う。
    pub operator_combat: Arc<OperatorCombat>,
    pub skill_data: Arc<SkillData>,
}

impl FkDataView {
    /// 名前を照合してから引く（`/fksearch`・`/api/fk/search` で共通）。
    pub fn lookup(&self, operator_name: &str, skill_num: &str) -> FkLookup {
        search::lookup(
            &self.fk_data,
            &self.operator_data,
            &self.operator_combat,
            &self.skill_data,
            operator_name,
            skill_num,
        )
    }

    /// オペレーター名のオートコンプリート。TTLチェックは行わず、
    /// 保持中の`fk_data`を直接見るだけで鮮度更新をトリガーしない。
    pub fn autocomplete(&self, partial: &str, limit: usize) -> Vec<String> {
        search::autocomplete(&self.fk_data, partial, limit)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 取り直しの数を数え、`release` が鳴るまで終わらない取り直し。
    fn counting_refresh(
        count: &Arc<std::sync::atomic::AtomicUsize>,
        release: &Arc<tokio::sync::Notify>,
    ) -> impl std::future::Future<Output = ()> + Send + 'static {
        let count = count.clone();
        let release = release.clone();
        async move {
            count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            release.notified().await;
        }
    }

    async fn until(cond: impl Fn() -> bool) {
        for _ in 0..200 {
            if cond() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        panic!("条件が満たされなかった");
    }

    #[tokio::test]
    async fn only_one_refresh_runs_at_a_time_and_readers_do_not_wait() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let engine = FkDataSearchEngine::checked_at(Utc::now() - chrono::Duration::hours(2));
        let count = Arc::new(AtomicUsize::new(0));
        let release = Arc::new(tokio::sync::Notify::new());
        for _ in 0..5 {
            // 取り直しが終わっていなくても、ここで待たされない。
            engine
                .refresh_in_background_if_stale(counting_refresh(&count, &release))
                .await;
        }
        until(|| count.load(Ordering::SeqCst) == 1).await;
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        assert_eq!(count.load(Ordering::SeqCst), 1);

        release.notify_one();
        until(|| engine.refreshing.try_lock().is_ok()).await;
        engine
            .refresh_in_background_if_stale(counting_refresh(&count, &release))
            .await;
        assert_eq!(count.load(Ordering::SeqCst), 1, "取り直した直後は古くない");

        // また古くなれば、次の取り直しができる（ロックが残っていない）。
        *engine.last_checked.write().await = Utc::now() - chrono::Duration::hours(2);
        engine
            .refresh_in_background_if_stale(counting_refresh(&count, &release))
            .await;
        until(|| count.load(Ordering::SeqCst) == 2).await;
        release.notify_one();
    }

    #[tokio::test]
    async fn fresh_data_is_not_refreshed() {
        let engine = FkDataSearchEngine::new();
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let release = Arc::new(tokio::sync::Notify::new());
        engine
            .refresh_in_background_if_stale(counting_refresh(&count, &release))
            .await;
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 0);
    }
    use crate::engine::external_source::{fk_data, operator_combat, operator_data, skill_data};

    /// 実ネットワークで実際のFKスプレッドシート+ゲームデータを突き合わせ、
    /// スキルを1つしか持たないオペレーターがskill_num省略で解決できることを確認する。
    #[tokio::test]
    #[ignore = "実ネットワークから取得する"]
    async fn resolves_real_single_skill_operator() {
        dotenvy::dotenv().ok();
        let fk_sheet = fk_data::fetch()
            .await
            .expect("fk_data fetch should succeed against real network");
        let op_data = operator_data::fetch()
            .await
            .expect("operator_data fetch should succeed against real network");
        let sk_data = skill_data::fetch()
            .await
            .expect("skill_data fetch should succeed against real network");
        let view = FkDataView {
            fk_data: Arc::new(fk_sheet),
            operator_data: Arc::new(op_data),
            operator_combat: Arc::new(
                operator_combat::fetch()
                    .await
                    .expect("operator_combat fetch should succeed against real network"),
            ),
            skill_data: Arc::new(sk_data),
        };
        match view.lookup("アイリス", "").result {
            FkSearchResult::Found(v) => {
                assert_eq!(v.fk_num, "1");
                println!(
                    "resolved skill_name={:?} fk_err={:?}",
                    v.skill_name, v.fk_err
                );
            }
            FkSearchResult::OperatorNotFound | FkSearchResult::AmbiguousOperator { .. } => {
                panic!("expected Found, got OperatorNotFound")
            }
            FkSearchResult::NeedsSkillSelection { .. } => {
                panic!("expected Found, got NeedsSkillSelection")
            }
            FkSearchResult::SkillNotFound { .. } => panic!("expected Found, got SkillNotFound"),
        }
    }

    /// 実データでの複数スキル分岐の検証（スキル未指定+複数候補、
    /// および指定スキルでの解決の両方を1件の実オペレーターで確認する）。
    #[tokio::test]
    #[ignore = "実ネットワークから取得する"]
    async fn needs_selection_for_real_multi_skill_operator() {
        dotenvy::dotenv().ok();
        let fk_sheet = fk_data::fetch()
            .await
            .expect("fk_data fetch should succeed against real network");
        let op_data = operator_data::fetch()
            .await
            .expect("operator_data fetch should succeed against real network");
        let sk_data = skill_data::fetch()
            .await
            .expect("skill_data fetch should succeed against real network");
        let view = FkDataView {
            fk_data: Arc::new(fk_sheet),
            operator_data: Arc::new(op_data),
            operator_combat: Arc::new(
                operator_combat::fetch()
                    .await
                    .expect("operator_combat fetch should succeed against real network"),
            ),
            skill_data: Arc::new(sk_data),
        };
        match view.lookup("Ela", "").result {
            FkSearchResult::NeedsSkillSelection { choices } => {
                println!(
                    "choices={:?}",
                    choices.iter().map(|c| &c.skill_num).collect::<Vec<_>>()
                );
                assert_eq!(choices.len(), 2);
            }
            _ => panic!("expected NeedsSkillSelection"),
        }
        match view.lookup("Ela", "2").result {
            FkSearchResult::Found(v) => println!("Ela skill2 fk_num={}", v.fk_num),
            _ => panic!("expected Found for skill_num=2"),
        }
    }
}
