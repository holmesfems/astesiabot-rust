// Seed の取得先（上流のゲームデータのリポジトリ）が、ゲームの更新に追いついているかを見る。
// ゲーム側の resVersion（リソースの版。先頭が更新の日時）から STALE_DAYS 日たっても、
// 上流のその版（jp/、zh_CN/）に それより新しい commit が無ければ、メンテが止まった恐れとして失敗する。
// 見るのは版のフォルダ全体で、gamedata/excel だけではない。excel が変わらない更新（lua や
// battle だけの更新）もあり、上流がその版に追いついても excel には commit が付かないため
// （2026-12-16 の大陸版の更新がそうで、excel だけを見ていて誤って失敗した）。
// 上流の data_version.txt には resVersion が載らないので、版の番号ではなく日時で比べる。
// 前回の値を残さずに判定できるので、状態のファイルも commit も要らない。
//
// 使い方: node .github/scripts/upstream_watch.mjs
//   環境変数 GITHUB_TOKEN があれば GitHub API に付ける（無いと 60回/時 の制限）。
//   NOW（ISO 8601）で今の時刻を差し替えられる（手元で遅れの判定を試すため）。

import { appendFileSync } from "node:fs";

const STALE_DAYS = 3;

const TARGETS = [
  {
    name: "日本版",
    versionUrl: "https://ark-jp-static-online.yo-star.com/assetbundle/official/Android/version",
    repo: "ArknightsAssets/ArknightsGamedata",
    path: "jp",
  },
  {
    name: "大陸版",
    versionUrl: "https://ak-conf.hypergryph.com/config/prod/official/Android/version",
    repo: "Kengxxiao/ArknightsGameData",
    path: "zh_CN",
  },
];

// resVersion は "26-12-02-09-30-43_0b971b" のように 年-月-日-時-分-秒 で始まる。タイムゾーンは書かれていない。
// 中国時間か日本時間のはずなので、早いほう（日本時間）として読む。実際より早く読む分には、
// 「上流の commit が更新より前」と誤って判定することはない。
function parseResVersion(resVersion) {
  const m = /^(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/.exec(resVersion);
  if (!m) throw new Error(`resVersion の形が想定外: ${resVersion}`);
  const [, yy, mo, dd, hh, mi, ss] = m;
  return new Date(`20${yy}-${mo}-${dd}T${hh}:${mi}:${ss}+09:00`);
}

function judge({ released, upstream, now }) {
  const caughtUp = upstream >= released;
  const deadline = new Date(released.getTime() + STALE_DAYS * 24 * 60 * 60 * 1000);
  return { caughtUp, stale: !caughtUp && now > deadline, deadline };
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function latestCommitDate({ repo, path }) {
  const headers = { Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const commits = await getJson(
    `https://api.github.com/repos/${repo}/commits?path=${path}&per_page=1`,
    headers,
  );
  if (!commits.length) throw new Error(`${repo}/${path}: commit が無い`);
  return new Date(commits[0].commit.committer.date);
}

const fmt = (d) => d.toISOString().replace(".000Z", "Z");

async function main() {
  const now = process.env.NOW ? new Date(process.env.NOW) : new Date();
  const lines = [];
  let failed = false;
  for (const t of TARGETS) {
    const { resVersion, clientVersion } = await getJson(t.versionUrl);
    const released = parseResVersion(resVersion);
    const upstream = await latestCommitDate(t);
    const { caughtUp, stale, deadline } = judge({ released, upstream, now });
    const state = caughtUp ? "追いついている" : stale ? "遅れている" : `待ち（${fmt(deadline)} まで）`;
    if (stale) failed = true;
    lines.push(
      `- ${t.name}: ${state}。ゲーム ${resVersion}（${fmt(released)}、client ${clientVersion}）／` +
        `上流 ${t.repo} の ${t.path} の最新 commit ${fmt(upstream)}`,
    );
  }
  const head = failed
    ? `上流のゲームデータが、ゲームの更新から${STALE_DAYS}日たっても更新されていない（メンテが止まった恐れ）。Seed も古いまま。`
    : "上流のゲームデータは止まっていない。";
  const text = [head, ...lines].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
  if (failed) process.exit(1);
}

await main();
