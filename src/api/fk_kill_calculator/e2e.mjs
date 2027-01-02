// フレームキル計算機の表現層（ブラウザ実機）を Playwright で検証するスクリプト。
// verify.mjs（計算層。DOM非依存）と対になる。ef_recipe_calculator/e2e.mjs などと同じ枠組み。
//
// 実行方法（node は PATH に無いが実体は存在する。絶対パスで呼ぶこと）:
//   "C:\Program Files\nodejs\node.exe" src/api/fk_kill_calculator/e2e.mjs
//
// このスクリプトは自分で `cargo run --quiet --bin serve_web` を spawn し、
// bot も ExternalSourceRegistry も起こさない dev サーバーに対して Playwright で検証する。
// 後始末（サーバー停止）は正常・異常・例外いずれの経路でも必ず行う。

import { openBaseForm } from "./e2e_base.mjs";
import { runCompanionScenario } from "./e2e_companions.mjs";
import { runSummonScenario } from "./e2e_summons.mjs";
import { runWorkspaceScenario } from "./e2e_workspace.mjs";
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolvePlaywright } from '../e2e_playwright.mjs';
import { getFreePort, killProcessTree, waitForHealth } from '../e2e_server.mjs';
import { verifySharedBuffs } from './e2e_buffs.mjs';
import { verifyHitGroups, runHitGroupScenario } from './e2e_hit_groups.mjs';
import { runBuffCardScenario, runInspireNavigationScenario, runPreviewScenario } from './e2e_preview.mjs';
import { runReceivingScenario } from './e2e_receiving.mjs';
import { runAttackPickerScenario, runFollowUpScenario, runRosterScenario, runRosterTouchScenario } from './e2e_roster.mjs';
import { verifyPassiveGrowth, runPassiveGrowthScenario } from './e2e_passive_growth.mjs';
import { verifyEnemyStatus, runEnemyScenario } from './e2e_enemy_status.mjs';
import { runEnemyBookScenario } from './e2e_enemy_book.mjs';
import { runObservatoryScenario } from './e2e_observatory.mjs';
import { runMobileScenario } from './e2e_mobile.mjs';
import { runComparisonScenario, runGlobalImpactScenario, runPersonalScenario } from './e2e_comparison.mjs';
import { attackEntries, BASIC_ATTACK, computeTotal, dropStaleRows, isSummonAttack, makeDefaultExtraParts, makeDefaultRow, resolveEntryValues } from './static/engine.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// このファイルは src/api/fk_kill_calculator/e2e.mjs なので、リポジトリルートは3階層上。
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

let fail = 0;
function ok(name, cond, extra) {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra !== undefined ? '  -> ' + extra : ''));
  if (!cond) fail++;
  return cond;
}

/* ========================================================================= *
 * 1. playwright の解決（ブラウザの入っている版を選ぶ。../e2e_playwright.mjs）
 * ========================================================================= */
const playwright = resolvePlaywright();

/* ========================================================================= *
 * 2. テスト本体
 * ========================================================================= */
async function selectEntryByLabel(page, substring) {
  const select = page.locator('select[data-field="entryIdx"]');
  const labels = await select.locator('option').allTextContents();
  const idx = labels.findIndex((l) => l.includes(substring));
  if (idx < 0) throw new Error(`entry containing "${substring}" not found in [${labels.join(', ')}]`);
  await select.selectOption({ index: idx });
}

async function addOperator(page, name, entrySubstring) {
  await page.click('#add-row-btn');
  await page.waitForTimeout(50);
  const nameInput = page.locator('[data-field="opName"]');
  await nameInput.fill(name);
  await nameInput.press('Tab');
  await page.waitForTimeout(100);
  if (entrySubstring) await selectEntryByLabel(page, entrySubstring);
  await page.waitForTimeout(100);
}

// 展開中の行の「スキルの値」(自動入力)<details>を開く。中の欄は閉じていると見えず操作できないので、
// 倍率・ダメージ種別・セルフ・防御無視などを触る前に呼ぶ。開閉はrenderを跨いで保たれる。
async function openAuto(page) {
  const d = page.locator('.row-expanded details[data-role="row-auto"]');
  if (!(await d.evaluate((el) => el.open))) await d.locator('summary').click();
}

// 敵の欄は、HPが入っているときに札を押すと閉じる。閉じていると中の欄を触れないので、触る前に開く。
async function openEnemy(page) {
  if ((await page.getAttribute('#enemy-plate', 'aria-expanded')) !== 'true') await page.click('#enemy-plate');
}

async function fillEnemy(page, selector, value) {
  await openEnemy(page);
  await page.fill(selector, value);
}

async function openBuffs(page) {
  if ((await page.locator('#global-buffs-section').count()) === 0) await page.click('#buff-tile');
}

async function openRow(page, idx) {
  await page.locator('.op-tile').nth(idx).click();
  await page.waitForSelector(`.row-expanded[data-idx="${idx}"]`, { timeout: 5000 });
}

const tileTitle = (page, idx) => page.locator('.op-tile').nth(idx).getAttribute('title');
const buffTileText = (page) => page.locator('#buff-tile').innerText();

async function runMainScenario(browser, baseUrl) {
  const consoleErrors = [];
  const pageErrors = [];
  // 「共有URLをコピー」の中身をクリップボードから読んで検証するため権限を付ける。
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(String(err && err.stack ? err.stack : err)));

  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });

    ok('page has title', (await page.title()).includes('星詠みの作戦室'));

    // --- カタログ読み込み ---
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });
    ok('catalog loaded (operator datalist has options)',
      (await page.locator('#operator-datalist option').count()) > 50);

    // --- 開いた直後(未入力)はURLに#state=を書かない（ページ自体を共有しやすくするため） ---
    await page.waitForTimeout(500); // saveToHashのデバウンス(300ms)より長く待つ
    const hashOnLoad = await page.evaluate(() => location.hash);
    ok('URL has no #state= right after opening (empty state)', hashOnLoad === '', hashOnLoad);
    ok('URL has no trailing "#" either', !(await page.evaluate(() => location.href)).endsWith('#'));
    // --- HP未入力(0)では「撃破できる」と出さず入力を促す ---
    const verdictEmpty = await page.locator('#verdict-text').innerText();
    ok('verdict asks for enemy HP while HP is 0 (not "撃破できる")',
      verdictEmpty.includes('敵のHPを入力してください') && !verdictEmpty.includes('撃破できる'), verdictEmpty);

    // --- Ash を追加してS3/400%を選び、敵HPを設定すると判定が更新される ---
    await addOperator(page, 'Ash', '400%');
    await fillEnemy(page, '#enemy-hp', '5000');
    await fillEnemy(page, '#enemy-def', '0');
    await page.waitForTimeout(150);
    const verdict1 = await page.locator('#verdict-text').innerText();
    ok('verdict updates after enemy hp/def input', verdict1.includes('撃破できる') || verdict1.includes('足りない'), verdict1);

    // --- 判定の読み上げ用 #verdict-live は、デバウンス(600ms)後に判定と同じ内容の平文になる ---
    await page.waitForTimeout(900);
    const live1 = await page.locator('#verdict-live').textContent();
    ok('verdict-live mirrors the verdict as plain text (no emoji) after debounce',
      (verdict1.includes('撃破できる') ? live1.startsWith('撃破できる') : live1.startsWith('あと'))
        && !/[✅❌]/.test(live1) && live1.includes('%'), live1);

    // --- 実キー入力: 1打鍵ずつ打っても桁順が保たれ、途中の0も打てる ---
    // （fill()は値を一括で流し込むため、打鍵ごとの再描画でカーソルが先頭へ戻る不具合を
    // 検出できない。ここは必ず実キー入力で確認する）
    await fillEnemy(page, '#enemy-def', '');
    await page.locator('#enemy-def').pressSequentially('110');
    ok('typing "110" key by key into enemy def yields 110', (await page.inputValue('#enemy-def')) === '110',
      await page.inputValue('#enemy-def'));
    await fillEnemy(page, '#enemy-hp', '');
    await page.locator('#enemy-hp').pressSequentially('100');
    ok('typing "100" key by key (containing 0s) into enemy hp yields 100', (await page.inputValue('#enemy-hp')) === '100',
      await page.inputValue('#enemy-hp'));
    await page.waitForTimeout(100);
    ok('verdict reflects key-by-key typed hp', (await page.locator('#verdict-numbers').innerText()).includes('HP 100 '),
      await page.locator('#verdict-numbers').innerText());
    // 打鍵中は読み上げ文を更新せず（デバウンス）、止まって600ms後に最新の判定(HP 100)になる
    await page.waitForTimeout(900);
    ok('verdict-live follows the final typed hp after debounce',
      (await page.locator('#verdict-live').textContent()).includes('HP 100'),
      await page.locator('#verdict-live').textContent());
    await page.locator('input[data-field="hits"]').fill('');
    await page.locator('input[data-field="hits"]').pressSequentially('10');
    ok('typing "10" key by key into an expanded row field yields 10', (await page.locator('input[data-field="hits"]').inputValue()) === '10',
      await page.locator('input[data-field="hits"]').inputValue());
    ok('expanded row formula updates live while typing', (await page.locator('.row-formula').innerText()).includes('× 10Hit'),
      await page.locator('.row-formula').innerText());
    await page.locator('input[data-field="hits"]').fill('1');
    await fillEnemy(page, '#enemy-hp', '5000');
    await fillEnemy(page, '#enemy-def', '0');
    await page.waitForTimeout(150);

    // --- 手入力 基礎攻撃力+: 打鍵中にフォーミュラ行へ(atk+150)が反映される ---
    const flatInput = page.locator('input[data-field="buffFlat"]');
    ok('expanded row has the buffFlat input', (await flatInput.count()) === 1);
    await flatInput.fill('');
    await flatInput.pressSequentially('150');
    await page.waitForTimeout(100);
    const flatFormula = await page.locator('.row-formula').innerText();
    ok('typing buffFlat=150 shows "+150" in the formula line', flatFormula.includes('+150'), flatFormula);
    await flatInput.fill('0');
    await page.waitForTimeout(100);
    ok('buffFlat=0 removes the "+150" from the formula line', !(await page.locator('.row-formula').innerText()).includes('+150'),
      await page.locator('.row-formula').innerText());

    // --- 判定に応じた画面縁のグロー(body class) ---
    const bodyClass = () => page.evaluate(() => document.body.className);
    await fillEnemy(page, '#enemy-hp', '1');
    await page.waitForTimeout(100);
    ok('killable verdict adds body.verdict-glow-ok (and not -ng)',
      (await bodyClass()).includes('verdict-glow-ok') && !(await bodyClass()).includes('verdict-glow-ng'), await bodyClass());
    await fillEnemy(page, '#enemy-hp', '99999999');
    await page.waitForTimeout(100);
    ok('unkillable verdict adds body.verdict-glow-ng (and not -ok)',
      (await bodyClass()).includes('verdict-glow-ng') && !(await bodyClass()).includes('verdict-glow-ok'), await bodyClass());
    await fillEnemy(page, '#enemy-hp', '');
    await page.waitForTimeout(100);
    ok('pending verdict (no HP) has neither glow class', !(await bodyClass()).includes('verdict-glow'), await bodyClass());
    await fillEnemy(page, '#enemy-hp', '5000');
    await page.waitForTimeout(150);

    // --- 敵の行: 押すたびに、すぐ下の敵の欄が開閉する ---
    ok('enemy drawer is open while editing the enemy', await page.locator('#enemy-hp').isVisible());
    const plateBox = await page.locator('#enemy-plate').boundingBox();
    const drawerBox = await page.locator('#enemy-drawer').boundingBox();
    ok('enemy drawer opens right below the enemy plate', Math.abs(plateBox.y + plateBox.height - drawerBox.y) <= 1, JSON.stringify({ plateBox, drawerBox }));
    await page.click('#enemy-plate');
    ok('pressing the plate closes the drawer and the plate still shows the values',
      !(await page.locator('#enemy-hp').isVisible()) && (await page.locator('#enemy-plate').innerText()).includes('5,000'));
    ok('the operator panel stays open under the enemy drawer', (await page.locator('.row-expanded').count()) === 1);

    // --- 札: 名前・スキル・ダメージ。2人目を追加しても1人目の札が見えたまま ---
    const firstTile = await page.locator('.op-tile').first().innerText();
    ok('tile shows the name and the short skill ref (S3/400%), not the skill display name',
      firstTile.includes('Ash') && firstTile.includes('S3/400%') && !firstTile.includes('ブリーチング弾'), firstTile);
    const firstDamageText = await page.locator('.op-tile .tile-value').first().innerText();
    ok('tile shows the damage of the row', /^[0-9,]+$/.test(firstDamageText.trim()), firstDamageText);

    await addOperator(page, 'ブレイズ', null);
    await page.waitForTimeout(100);

    ok('2 tiles after adding second operator', (await page.locator('.op-tile').count()) === 2);
    ok('the added operator is the selected tile',
      (await page.locator('.op-tile[aria-pressed="true"]').innerText()).includes('ブレイズ') && (await page.locator('.tile[aria-pressed="true"]').count()) === 1);
    ok('stacked bar has 2 segments', (await page.locator('.bar-seg').count()) === 2);
    ok('tile color matches its bar segment (the tiles are the legend)', await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('.op-tile')].map((el) => getComputedStyle(el).borderTopColor);
      const segs = [...document.querySelectorAll('.bar-seg')].map((el) => getComputedStyle(el).backgroundColor);
      return tiles.length === segs.length && tiles.every((c, i) => c === segs[i]);
    }));

    // --- 行を展開してフィールドを変更 -> 補正バッジ/↺リセットボタンのaria-label ---
    await openRow(page, 0);
    await openAuto(page);
    const multiplierInput = page.locator('[data-field="multiplier"]');
    await multiplierInput.fill('999'); // 倍率は%表記(999% = 9.99)
    await page.waitForTimeout(150);
    const resetBtn = page.locator('[data-action="reset-field"][data-field="multiplier"]').first();
    ok('changed field shows a ↺ reset button', (await resetBtn.count()) === 1);
    const resetAriaLabel = await resetBtn.getAttribute('aria-label');
    ok('↺ reset button has a non-empty aria-label', !!resetAriaLabel && resetAriaLabel.trim().length > 0, resetAriaLabel);
    await resetBtn.click();
    await page.waitForTimeout(100);
    const multiplierAfterReset = await page.locator('[data-field="multiplier"]').inputValue();
    ok('clicking ↺ resets the field back to the catalog default', Number(multiplierAfterReset) !== 999, multiplierAfterReset);

    // --- 展開ビューの組み替え: 行の合計・スキルの値(自動入力)・倍率の%表記 ---
    const autoDetails = page.locator('.row-expanded details[data-role="row-auto"]');
    ok('「スキルの値」details exists, without 「変更あり」 at the catalog defaults',
      (await autoDetails.count()) === 1 && (await autoDetails.locator('[data-role="row-auto-changed"]').count()) === 0);
    ok('個別バフ chips are a labelled group (not an orphan <label>)',
      (await page.locator('.row-expanded [role="group"][aria-labelledby]').count()) === 1 && (await page.locator('.row-expanded label:text-is("個別バフ（この行だけに掛けるもの）")').count()) === 0);
    const totalEl = page.locator('.op-tile[aria-pressed="true"] .tile-value');
    ok('row total is shown on the selected tile',
      (await totalEl.count()) === 1 && /^[0-9,]+$/.test((await totalEl.innerText()).trim()), await totalEl.innerText());
    const totalBefore = await totalEl.innerText();
    // 開いたまま値を打つ: 倍率230%がそのまま式に出て、札の合計・今の値・「変更あり」が打鍵で追従する
    const multInput = page.locator('.row-expanded input[data-field="multiplier"]'); // ↺ボタンも同じdata-fieldを持つのでinputに絞る
    await multInput.fill('');
    await multInput.pressSequentially('230');
    await page.waitForTimeout(150);
    const formula230 = await page.locator('.row-formula').innerText();
    ok('typing 230 into the multiplier computes with 230% (formula shows 230%)', formula230.includes('230%'), formula230);
    const total230 = await totalEl.innerText();
    ok('row total follows typing and equals the formula result',
      total230 !== totalBefore && Number(total230.replace(/,/g, '')) === lastEqualsNumber(formula230), `${totalBefore} -> ${total230} / ${formula230}`);
    ok('multiplier input keeps showing 230 (no float noise)', (await multInput.inputValue()) === '230');
    ok('「変更あり」 appears in the summary when a value differs from the catalog default',
      (await autoDetails.locator('[data-role="row-auto-changed"]').count()) === 1);
    // render が走る操作(個別バフのチップ)をしても開いたまま
    await page.locator('.row-expanded .chip[data-action="toggle-row-buff"]').first().click();
    await page.waitForTimeout(100);
    ok('「スキルの値」stays open after a render-triggering action (chip)', await page.locator('.row-expanded details[data-role="row-auto"]').evaluate((el) => el.open));
    await page.locator('.row-expanded .chip[data-action="toggle-row-buff"]').first().click(); // 元に戻す
    await page.waitForTimeout(100);
    // 閉じると今の値が1行で見える(打鍵に追従している)
    await page.locator('.row-expanded details[data-role="row-auto"] summary').click();
    await page.waitForTimeout(100);
    const nowEl = page.locator('.row-expanded [data-role="row-auto-now"]');
    ok('closing shows the current values in one line (倍率 230%)', (await nowEl.isVisible()) && (await nowEl.innerText()).includes('倍率 230%'), await nowEl.innerText());
    ok('「変更あり」 stays visible while closed', await page.locator('.row-expanded [data-role="row-auto-changed"]').isVisible());
    await page.locator('.row-expanded details[data-role="row-auto"] summary').click();
    await page.waitForTimeout(100);
    await page.locator('[data-action="reset-field"][data-field="multiplier"]').first().click();
    await page.waitForTimeout(100);
    ok('「変更あり」 disappears after resetting to the catalog default', (await page.locator('.row-expanded [data-role="row-auto-changed"]').count()) === 0);
    await page.waitForTimeout(100);

    // --- 未選択の行は名前欄だけ。展開ビューの「× この行を削除」で行が消える ---
    const rowsBeforeBlank = await page.locator('.op-tile').count();
    await page.click('#add-row-btn');
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    ok('blank row shows only the name field (no other inputs/selects)',
      (await page.locator('.row-expanded input, .row-expanded select').count()) === 1
        && (await page.locator('.row-expanded input[data-field="opName"]').count()) === 1);
    ok('blank row shows the empty hint', (await page.locator('.row-expanded .empty-hint').innerText()).includes('オペレーターを選ぶと'));
    ok('blank row has no total and no 「スキルの値」', (await page.locator('.op-tile[aria-pressed="true"] .tile-value, .row-expanded details[data-role="row-auto"]').count()) === 0);
    await page.locator('.row-expanded .rowfoot [data-action="del-row"]').click();
    await page.waitForTimeout(100);
    ok('「削除」 removes the row and selects the neighbouring tile',
      (await page.locator('.op-tile').count()) === rowsBeforeBlank && (await page.locator('.op-tile').last().getAttribute('aria-pressed')) === 'true');

    // --- 撃破提案の現実性キャップ: 非現実的な提案の代わりに諦めメッセージが出る ---
    await fillEnemy(page, '#enemy-hp', '99999999');
    await page.waitForTimeout(150);
    const capMsg = await page.locator('#verdict-suggestions').innerText();
    ok('unrealistic deficits show the "現実的な補正では届きません" fallback instead of absurd suggestions',
      capMsg.includes('現実的な補正では届きません'), capMsg);
    await fillEnemy(page, '#enemy-hp', '5000'); // 以降のシナリオに影響しないよう戻す
    await page.waitForTimeout(150);

    // --- 撃破提案は上部固定の判定欄で既定では折りたたまれ、開いた状態は再描画後も保たれる ---
    // (与ダメ合計の1.2倍のHPにして、現実的な提案が出る状態を作る)
    const verdictNow = await page.locator('#verdict-numbers').innerText();
    const totalNow = Number((verdictNow.match(/与ダメ\s*([\d,]+)/) || [])[1]?.replace(/,/g, '') || 0);
    await fillEnemy(page, '#enemy-hp', String(Math.round(totalNow * 1.2) || 5000));
    await page.waitForTimeout(150);
    const suggestDetails = page.locator('details#verdict-suggestions');
    if (await suggestDetails.count()) {
      ok('suggestions are collapsed by default in the pinned verdict', !(await suggestDetails.evaluate((el) => el.open)));
      await suggestDetails.locator('summary').click();
      await page.waitForTimeout(100);
      await fillEnemy(page, '#enemy-hp', String(Math.round(totalNow * 1.2) + 1));
      await page.waitForTimeout(150);
      ok('opened suggestions stay open after a re-render', await page.locator('details#verdict-suggestions').evaluate((el) => el.open));
    } else {
      ok('suggestions exist when HP is 1.2x the total (needed to test collapsing)', false, verdictNow);
    }
    await fillEnemy(page, '#enemy-hp', '5000');
    await page.waitForTimeout(150);

    // --- 複製して削除 ---
    const beforeDup = await page.locator('.op-tile').count();
    await page.locator('[data-action="dup-row"]').first().click();
    await page.waitForTimeout(100);
    ok('row count +1 after duplicate', (await page.locator('.op-tile').count()) === beforeDup + 1);
    await page.locator('[data-action="del-row"]').first().click();
    await page.waitForTimeout(100);
    ok('row count back to before after delete', (await page.locator('.op-tile').count()) === beforeDup);

    // --- 入力しても URL は書き換わらない（状態はlocalStorageに保存） ---
    await page.waitForTimeout(500); // 保存のデバウンス(300ms)より長く待つ
    ok('URL stays without #state= while editing', (await page.evaluate(() => location.hash)) === '');

    // --- リロード -> localStorageから同じ状態に戻る ---
    const rowsBefore = await page.locator('.op-tile').count();
    const verdictBefore = await page.locator('#verdict-text').innerText();
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    ok('row count identical after reload (localStorage)', (await page.locator('.op-tile').count()) === rowsBefore);
    ok('verdict text identical after reload (localStorage)',
      (await page.locator('#verdict-text').innerText()) === verdictBefore);

    // --- 共有URLをコピー: #state=付きURLがクリップボードに入り、アドレスバーは変わらない ---
    await page.click('[data-action="share"]');
    await page.waitForTimeout(150);
    const sharedUrl = await page.evaluate(() => navigator.clipboard.readText());
    ok('share copies a URL with #state=', sharedUrl.startsWith(baseUrl + '/FrameKillCalculator#state='), sharedUrl.slice(0, 80));
    ok('share does not change the address bar', (await page.evaluate(() => location.hash)) === '');

    // --- 共有URLを別環境(localStorage空)で開く -> 同じ状態が復元され、#state=は消える ---
    const otherContext = await browser.newContext();
    try {
      const other = await otherContext.newPage();
      await other.setViewportSize({ width: 420, height: 900 });
      await openBaseForm(other, sharedUrl, { waitUntil: 'networkidle' });
      await other.waitForTimeout(300);
      ok('shared URL restores the same rows in a fresh browser', (await other.locator('.op-tile').count()) === rowsBefore);
      ok('shared URL restores the same verdict', (await other.locator('#verdict-text').innerText()) === verdictBefore);
      ok('#state= is removed from the address bar after loading a shared URL',
        (await other.evaluate(() => location.hash)) === '');
      ok('toast tells the shared state was loaded',
        (await other.locator('.toast').allTextContents()).some((t) => t.includes('共有URLの内容を読み込みました')));
    } finally {
      await otherContext.close();
    }

    // --- 420px幅で横スクロールが出ない ---
    const hasHScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    ok('no horizontal scroll at 420px width', !hasHScroll);

    // --- 敵の行・判定・札はスクロール後も画面内に留まる(上部にsticky) ---
    // ページを確実にスクロールできる長さにするため、#appの中に一時的な余白要素を足してから検証する
    // (stickyは親の内容領域の中でだけ効くので、paddingではなく中身として足す)。
    await page.evaluate(() => {
      const spacer = document.createElement('div');
      spacer.id = 'e2e-scroll-spacer';
      spacer.style.height = '2000px';
      document.getElementById('app').appendChild(spacer);
    });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(100);
    const verdictVisible = await page.locator('#verdict-section').isVisible();
    const box = await page.locator('#hud').boundingBox();
    const viewportHeight = 900;
    ok('verdict section still visible after scrolling to bottom', verdictVisible);
    ok('pinned area stays within viewport after scroll', box && box.y + box.height <= viewportHeight + 2, box);
    const navBottom = await page.evaluate(() => {
      const nav = document.querySelector('.toolnav-bar');
      return nav ? nav.getBoundingClientRect().bottom : 0;
    });
    ok('pinned area sits right below the tool nav bar after scroll (not hidden behind it)',
      box && Math.abs(box.y - navBottom) <= 2, JSON.stringify({ box, navBottom }));
    await page.evaluate(() => document.getElementById('e2e-scroll-spacer')?.remove());
    // 共有ボタンは判定欄ではなくページ末尾(オペレーター欄より後)にある。
    const shareInVerdict = await page.locator('#verdict-section #share-url-btn').count();
    const shareAfterRows = await page.evaluate(() => {
      const share = document.getElementById('share-url-btn');
      const rows = document.getElementById('add-row-btn');
      return !!share && !!rows && !!(rows.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    ok('share button lives in the page footer (after the tiles), not in the pinned verdict', shareInVerdict === 0 && shareAfterRows);

    ok('no pageerror events', pageErrors.length === 0, pageErrors.join(' | '));
    ok('no console.error events', consoleErrors.length === 0, consoleErrors.join(' | '));
  } catch (e) {
    fail++;
    console.log(`FAIL  main scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_main.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

async function runStaleRowScenario(browser, baseUrl) {
  // 存在しないopIdを含む状態をURLに埋め込んで開くと、トーストを出しつつ行を除去すること。
  const bootstrapContext = await browser.newContext();
  const bootstrapPage = await bootstrapContext.newPage();
  let hashValue;
  try {
    await openBaseForm(bootstrapPage, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    hashValue = await bootstrapPage.evaluate(() => {
      const state = {
        v: 1,
        enemy: { hp: 100, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 },
        rows: [{
          opId: 'char_does_not_exist', entryIdx: 0, dmgType: 'physical', potential: true,
          moduleId: null, moduleLv: 3, multiplier: 1, selfPct: 0, hits: 1, buffPct: 0, dmgMult: 1, ignoreDef: 0,
        }],
      };
      return 'state=' + window.LZString.compressToEncodedURIComponent(JSON.stringify(state));
    });
  } finally {
    await bootstrapContext.close();
  }

  // 同一ドキュメント内でのhash変更(goto->goto)は再ロードにならずinitUi()が再実行され
  // ないため、hash込みの完全なURLへ最初から(新しいコンテキストで)遷移する。
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator#' + hashValue, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    ok('stale row is dropped on load', (await page.locator('.op-tile').count()) === 0);
    const toastTexts = await page.locator('.toast').allTextContents();
    ok('toast is shown for the dropped stale row', toastTexts.some((t) => t.includes('取り除きました')), toastTexts);
  } catch (e) {
    fail++;
    console.log(`FAIL  stale row scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
  } finally {
    await context.close();
  }
}

// 悪意ある共有URL(extraPartsが{"length":0}、巨大な数値)でも、ページが固まらず・壊れた状態を
// localStorageへ書かないこと。
async function runHostileShareLinkScenario(browser, baseUrl) {
  const bootstrapContext = await browser.newContext();
  const bootstrapPage = await bootstrapContext.newPage();
  let hashValue;
  try {
    await openBaseForm(bootstrapPage, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    hashValue = await bootstrapPage.evaluate(() => {
      const state = {
        v: 1,
        enemy: { hp: 5e17, def: 9e17, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 },
        rows: [{
          opId: 'char_456_ash', entryIdx: 0, dmgType: 'physical', potential: 5,
          moduleId: null, moduleLv: 3, multiplier: 1, selfPct: 0, hits: 1, buffPct: 0, buffFlat: 1e18, dmgMult: 1, ignoreDef: 0,
          extraParts: { length: 0 },
        }],
      };
      return 'state=' + window.LZString.compressToEncodedURIComponent(JSON.stringify(state));
    });
  } finally {
    await bootstrapContext.close();
  }

  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator#' + hashValue, { waitUntil: 'networkidle' });
    await page.waitForTimeout(800); // 保存のデバウンス(300ms)より長く待つ
    ok('hostile share link: page renders the row', (await page.locator('.op-tile').count()) === 1);
    ok('hostile share link: verdict is shown', (await page.locator('#verdict-text').innerText()).length > 0);
    const saved = await page.evaluate(() => localStorage.getItem('fkc-state-v1'));
    const parsed = saved ? JSON.parse(saved) : null;
    ok('hostile share link: persisted extraParts is an array',
      !parsed || parsed.rows.every((r) => Array.isArray(r.extraParts)), saved && saved.slice(0, 200));
    ok('hostile share link: persisted numbers are clamped',
      !parsed || (parsed.enemy.def <= 1e9 && parsed.rows.every((r) => r.buffFlat <= 1e9)), saved && saved.slice(0, 200));

    // 既に壊れた状態がlocalStorageにあっても、ページが立ち上がること。
    await page.evaluate(() => {
      localStorage.setItem('fkc-state-v1', JSON.stringify({
        v: 1, enemy: { hp: 1 }, rows: [{ opId: 'char_456_ash', entryIdx: 0, extraParts: { length: 0 } }],
      }));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    ok('poisoned localStorage: page still renders', (await page.locator('#verdict-text').count()) === 1);
  } catch (e) {
    fail++;
    console.log(`FAIL  hostile share link scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
  } finally {
    await context.close();
  }
}

// 個別バフ/条件付きバフ/特殊強化トグルの表現層テスト。
// ブレイズ(S3のみのFKエントリ。特殊強化「待機ボーナス」を持つ)とAsh(S3/400%、狙撃=非近距離)を
// 使い、個別バフチップ・全体バフ(条件付き)チップ・特殊強化チェックボックス・single_target警告
// ・効いている条件付きバフの✓表示・buffN件バッジ・localStorage/共有URLでの永続化を検証する。
async function runBuffScenario(browser, baseUrl) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    // --- ブレイズを追加(entrySubstring指定なし。S3が唯一のFKエントリ)。
    //     addRow()は追加直後の行を展開状態にするため、ここでは編集ボタンを押す必要は無い。 ---
    await addOperator(page, 'ブレイズ', null);
    await page.waitForSelector('.row-expanded', { timeout: 5000 });

    // --- 特殊強化チェックボックス: デフォルトONで、トグルすると加算系
    //     ボーナス(「待機ボーナス6%」)がフォーミュラ行に出たり消えたりする。selfPct自体は
    //     もう変わらない(0.712固定。バグ込みの実測値として常に適用されるため)。---
    const specialCheckbox = page.locator('[data-field="specialOn"]');
    ok('special checkbox (待機ボーナス) is present', (await specialCheckbox.count()) === 1);
    ok('special checkbox is checked by default', await specialCheckbox.isChecked());
    const selfPctInput = page.locator('[data-field="selfPct"]');
    const selfPctBefore = await selfPctInput.inputValue();
    const formulaOn = await page.locator('.row-formula').innerText();
    ok('formula line shows the additive special bonus while ON', formulaOn.includes('待機ボーナス6%'), formulaOn);
    await specialCheckbox.uncheck();
    await page.waitForTimeout(100);
    const selfPctAfterUncheck = await page.locator('[data-field="selfPct"]').inputValue();
    ok(
      'unchecking special toggle does NOT change the selfPct input (fixed 0.712 always)',
      selfPctAfterUncheck === selfPctBefore,
      `${selfPctBefore} -> ${selfPctAfterUncheck}`,
    );
    const formulaOff = await page.locator('.row-formula').innerText();
    ok('formula line hides the additive special bonus while OFF', !formulaOff.includes('待機ボーナス6%'), formulaOff);
    await page.locator('[data-field="specialOn"]').check();
    await page.waitForTimeout(100);
    const formulaRestored = await page.locator('.row-formula').innerText();
    ok('re-checking special toggle restores the bonus in the formula', formulaRestored.includes('待機ボーナス6%'), formulaRestored);

    // --- ⓘボタン: 説明文のトグル(aria-expanded) ---
    const infoBtn = page.locator('.special-info-btn');
    ok('ⓘ info button is present next to the special checkbox', (await infoBtn.count()) === 1);
    ok('ⓘ button starts collapsed (aria-expanded=false)', (await infoBtn.getAttribute('aria-expanded')) === 'false');
    ok('special description is hidden before clicking ⓘ', (await page.locator('.special-desc').count()) === 0);
    await infoBtn.click();
    await page.waitForTimeout(100);
    ok('ⓘ button expands (aria-expanded=true) after click', (await page.locator('.special-info-btn').getAttribute('aria-expanded')) === 'true');
    const descText = await page.locator('.special-desc').innerText();
    ok('special description shows the current effective value (現在: +6%)', descText.includes('現在: +6%'), descText);
    await page.locator('.special-info-btn').click();
    await page.waitForTimeout(100);
    ok('ⓘ button collapses again after a 2nd click', (await page.locator('.special-info-btn').getAttribute('aria-expanded')) === 'false');
    ok('special description is hidden again after collapsing', (await page.locator('.special-desc').count()) === 0);

    // --- モジュールを切り替えるとチェックボックス/ヒントが出し分けられる。
    //     ブレイズの特殊強化はモジュールX限定なので、モジュールYへ切り替えるとヒントに
    //     変わり、Xへ戻すとチェックボックスに戻る。 ---
    const moduleSelect = page.locator('select[data-field="moduleId"]');
    const moduleLabels = await moduleSelect.locator('option').allTextContents();
    const yModuleIdx = moduleLabels.findIndex((l) => l.startsWith('Y '));
    const xModuleIdx = moduleLabels.findIndex((l) => l.startsWith('X '));
    ok('module select has both X and Y options for ブレイズ', yModuleIdx >= 0 && xModuleIdx >= 0, moduleLabels);
    if (yModuleIdx >= 0) {
      // moduleOptionsのoption valueはモジュールの実IDなのでindexで選ぶ(entryIdxのような
      // 連番valueではない)。
      await moduleSelect.selectOption({ index: yModuleIdx });
      await page.waitForTimeout(100);
      ok('switching to a non-required module (Y) hides the checkbox', (await page.locator('[data-field="specialOn"]').count()) === 0);
      const hintText = await page.locator('.special-hint').innerText();
      ok('a hint is shown instead, mentioning the required module', hintText.includes('モジュールX'), hintText);
      await moduleSelect.selectOption({ index: xModuleIdx });
      await page.waitForTimeout(100);
      ok('switching back to module X restores the checkbox', (await page.locator('[data-field="specialOn"]').count()) === 1);
    }

    // --- 個別バフチップ(血漿 +90%)をON: フォーミュラ行の「個別」項に反映される ---
    const plasmaChip = page.locator('.chip[data-buff-id="plasma"]');
    ok('individual buff chip for 血漿(plasma) exists', (await plasmaChip.count()) === 1);
    await plasmaChip.click();
    await page.waitForTimeout(100);
    ok('individual buff chip shows aria-pressed=true after click', (await plasmaChip.getAttribute('aria-pressed')) === 'true');
    const formulaWithPlasma = await page.locator('.row-formula').innerText();
    ok('formula line reflects the individual buff pct (個別90%)', formulaWithPlasma.includes('個別90%'), formulaWithPlasma);

    // --- single_targetバフ(アS3/durian)を
    //     2行で選ぶと⚠が出る ---
    const durianChip1 = page.locator('.chip[data-buff-id="durian"]');
    ok('single_target chip (アS3/durian) exists', (await durianChip1.count()) === 1);
    await durianChip1.click();
    await page.waitForTimeout(100);
    ok('no ⚠ warning yet for durian (selected on only 1 row)', (await durianChip1.locator('.chip-warn').count()) === 0);

    // addOperator直後は新しい行(2人目)が展開済み(addRow()の仕様)なので、
    // 編集ボタンを押し直す必要は無い。
    await addOperator(page, 'Ash', '400%');
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    const durianChip2 = page.locator('.row-expanded .chip[data-buff-id="durian"]');
    await durianChip2.click();
    await page.waitForTimeout(100);
    ok('durian ⚠ warning appears once the same buff is chosen on a 2nd row',
      (await page.locator('.row-expanded .chip-warn').count()) === 1);
    await durianChip2.click(); // 以降のシナリオに影響しないよう元に戻す(Ash側)
    await page.waitForTimeout(100);
    await openRow(page, 0);
    await page.locator('.row-expanded .chip[data-buff-id="durian"]').click(); // ブレイズ側も元に戻す
    await page.waitForTimeout(100);

    // --- single_targetバフ(エクシア)は対象人数の拡張(max_targets_by_module)の対象:
    //     育成設定の既定(モジュールX Lv2以上)では2行選んでも⚠が出ない ---
    await openRow(page, 0);
    const exusiaiChip1 = page.locator('.row-expanded .chip[data-buff-id="exusiai"]');
    ok('single_target chip (エクシア) exists', (await exusiaiChip1.count()) === 1);
    await exusiaiChip1.click();
    await page.waitForTimeout(100);
    ok('no ⚠ warning yet (selected on only 1 row)', (await exusiaiChip1.locator('.chip-warn').count()) === 0);

    await openRow(page, 1);
    const exusiaiChip2 = page.locator('.row-expanded .chip[data-buff-id="exusiai"]');
    await exusiaiChip2.click();
    await page.waitForTimeout(100);
    ok('with the default growth setting (module X Lv2+), 2 rows do NOT trigger the ⚠ warning (max_targets_by_module=2)',
      (await page.locator('.row-expanded .chip-warn').count()) === 0);

    // --- 3行目でエクシアを選ぶと上限(2)を超えるので⚠が出る ---
    await addOperator(page, 'ブレイズ', null);
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    const exusiaiChip3 = page.locator('.row-expanded .chip[data-buff-id="exusiai"]');
    await exusiaiChip3.click();
    await page.waitForTimeout(100);
    ok('⚠ appears once a 3rd row selects エクシア (exceeds max_targets_by_module=2)',
      (await page.locator('.row-expanded .chip-warn').count()) === 1);
    await exusiaiChip3.click(); // 3行目の選択を戻してから削除する
    await page.waitForTimeout(100);
    await page.locator('[data-action="del-row"]').last().click(); // 3行目(検証用に追加したブレイズ)を削除
    await page.waitForTimeout(100);
    ok('back to 2 rows after removing the 3rd', (await page.locator('.op-tile').count()) === 2);

    // --- 選んだ個別バフの育成カード(チップのすぐ下): エクシアのモジュールを「なし」にすると対象人数の上限が
    //     1に戻り、2行選択でも⚠が出るようになる ---
    const exusiaiLevelCard = page.locator('.row-expanded .buff-levels .cond-source-card[data-buff-id="exusiai"]');
    ok('individual buff growth settings section shows a card for エクシア (checked on 2 rows)', (await exusiaiLevelCard.count()) === 1);
    const exusiaiValueBefore = (await exusiaiLevelCard.locator('.cond-source-value').innerText()).trim();
    ok('エクシア default resolved value is +10% (E2/潜在6/モジュールXLv3)', exusiaiValueBefore === '+10%', exusiaiValueBefore);
    const exusiaiModuleSelect = exusiaiLevelCard.locator('select[data-field="moduleId"]');
    await exusiaiModuleSelect.selectOption({ label: 'なし' });
    await page.waitForTimeout(100);
    await openRow(page, 1);
    ok('⚠ appears on the 2nd row once エクシア growth module is set to なし (limit falls back to 1)',
      (await page.locator('.row-expanded .chip-warn').count()) === 1);
    await exusiaiModuleSelect.selectOption({ label: 'X' }); // 元に戻す
    await page.waitForTimeout(100);
    await openRow(page, 1);
    ok('⚠ disappears again once module X is reselected', (await page.locator('.row-expanded .chip-warn').count()) === 0);

    // --- 全体バフ(条件付き。Castle 近距離+20%)をON: 近距離(ブレイズ)には適用、
    //     非近距離(Ash=狙撃)には適用されない ---
    await openBuffs(page);
    const castleChip = page.locator('.chip[data-buff-id="castle3"]');
    ok('global conditional buff chip (Castle) exists', (await castleChip.count()) === 1);
    await castleChip.click();
    await page.waitForTimeout(150);
    const buffTile = await buffTileText(page);
    ok('buff tile shows "1件" after toggling Castle on', buffTile.includes('1件'), buffTile);

    await openRow(page, 0);
    const condBlaze = await page.locator('.row-conditional-status').innerText();
    ok('Castle applies (✓) to ブレイズ(近距離)', condBlaze.includes('✓') && condBlaze.includes('Castle'), condBlaze);

    await openRow(page, 1);
    ok('Castle is not listed for Ash(狙撃/非近距離), which it does not apply to', (await page.locator('.row-conditional-status').count()) === 0);

    // --- Castle(source付き。潜在のみ変化・昇進/モジュールは変わらない)は、
    //     ONにするとインラインの潜在セレクトだけが出て、選択を変えると解決値が変わる ---
    await openBuffs(page);
    const castleCard = page.locator('.cond-source-card[data-buff-id="castle3"]');
    ok('Castle card has a potential select (potential varies)',
      (await castleCard.locator('select[data-field="potential"]').count()) === 1);
    ok('Castle card has no elite select (elite does not vary; PHASE_0 only)',
      (await castleCard.locator('select[data-field="elite"]').count()) === 0);
    ok('Castle card has no module select (no talent-overriding module)',
      (await castleCard.locator('select[data-field="moduleId"]').count()) === 0);
    const castleValueBefore = (await castleCard.locator('.cond-source-value').innerText()).trim();
    ok('Castle default value is +20% (潜在6)', castleValueBefore === '+20%', castleValueBefore);
    await castleCard.locator('select[data-field="potential"]').selectOption('0');
    await page.waitForTimeout(100);
    const castleValueAfter = (await castleCard.locator('.cond-source-value').innerText()).trim();
    ok('changing potential to 潜在1 updates the resolved value to +10%', castleValueAfter === '+10%', castleValueAfter);
    await castleCard.locator('select[data-field="potential"]').selectOption('5'); // 元(潜在6)に戻す
    await page.waitForTimeout(100);

    // --- 潜在の選択肢は値が変わる境目だけ(エイヤは潜在1-5/潜在6) ---
    const ayaChip = page.locator('.chip[data-buff-id="aya"]');
    const ayaWasOn = (await ayaChip.getAttribute('aria-pressed')) === 'true';
    if (!ayaWasOn) { await ayaChip.click(); await page.waitForTimeout(100); }
    const ayaPotOpts = await page.locator('.cond-source-card[data-buff-id="aya"] select[data-field="potential"] option').allInnerTexts();
    ok('エイヤ potential options are grouped to 潜在1-5/潜在6', JSON.stringify(ayaPotOpts) === JSON.stringify(['潜在1-5', '潜在6']), JSON.stringify(ayaPotOpts));
    if (!ayaWasOn) { await page.locator('.chip[data-buff-id="aya"]').click(); await page.waitForTimeout(100); }

    // --- 前衛アーミヤ: 「全員」に効き、toggle(スキル中は効果2倍)で解決値が変わる。
    //     通常/スキル中は1エントリ(amiya_guard)+toggleで表す ---
    const amiyaChip = page.locator('.chip[data-buff-id="amiya_guard"]');
    await amiyaChip.click();
    await page.waitForTimeout(100);
    ok('前衛アーミヤ turns on', (await amiyaChip.getAttribute('aria-pressed')) === 'true');
    const amiyaCard = page.locator('.cond-source-card[data-buff-id="amiya_guard"]');
    const amiyaToggle = amiyaCard.locator('input[data-field="toggleOn"]');
    ok('前衛アーミヤ card has a "スキル中" toggle checkbox', (await amiyaToggle.count()) === 1);
    ok('the toggle is unchecked by default', !(await amiyaToggle.isChecked()));
    const amiyaValueNormal = (await amiyaCard.locator('.cond-source-value').innerText()).trim();
    await amiyaToggle.check();
    await page.waitForTimeout(100);
    const amiyaValueSkill = (await amiyaCard.locator('.cond-source-value').innerText()).trim();
    ok('checking the toggle doubles the resolved value', amiyaValueSkill !== amiyaValueNormal, `${amiyaValueNormal} -> ${amiyaValueSkill}`);
    await openRow(page, 1);
    const condAshAmiya = await page.locator('.row-conditional-status').innerText();
    ok('前衛アーミヤ(全員) applies (✓) to Ash(狙撃)', /✓\s*前衛アーミヤ/.test(condAshAmiya), condAshAmiya);
    await openBuffs(page);
    await amiyaChip.click(); // 以降の「1件」前提のシナリオに影響しないようOFFに戻す
    await page.waitForTimeout(100);

    // --- 札のtitleにバフの件数が出る ---
    ok('tile title shows "バフN" for rows with buffs', /バフ\d+/.test(await tileTitle(page, 0)), await tileTitle(page, 0));

    // --- リロードでバフ状態が保持される(localStorage) ---
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    ok('global buff ON state survives reload (localStorage)', (await buffTileText(page)).includes('1件'), await buffTileText(page));
    ok('row buffs survive reload', /バフ\d+/.test(await tileTitle(page, 0)), await tileTitle(page, 0));
    const exusiaiCardAfterReload = page.locator('.row-expanded .buff-levels .cond-source-card[data-buff-id="exusiai"]');
    ok('individual buff growth settings section persists after reload (エクシア card still shown)', (await exusiaiCardAfterReload.count()) === 1);
    ok('エクシア resolved value survives reload (+10%, module X restored)',
      (await exusiaiCardAfterReload.locator('.cond-source-value').innerText()).trim() === '+10%',
      await exusiaiCardAfterReload.locator('.cond-source-value').innerText());

    // --- 共有URLにもバフ状態が含まれる ---
    await page.click('[data-action="share"]');
    await page.waitForTimeout(150);
    const sharedUrl = await page.evaluate(() => navigator.clipboard.readText());
    const otherContext = await browser.newContext();
    try {
      const other = await otherContext.newPage();
      await other.setViewportSize({ width: 420, height: 900 });
      await openBaseForm(other, sharedUrl, { waitUntil: 'networkidle' });
      await other.waitForTimeout(300);
      ok('shared URL restores the global buff ON state', (await buffTileText(other)).includes('1件'), await buffTileText(other));
      ok('shared URL restores the row buffs', /バフ\d+/.test(await tileTitle(other, 0)), await tileTitle(other, 0));
      const otherExusiaiCard = other.locator('.row-expanded .buff-levels .cond-source-card[data-buff-id="exusiai"]');
      ok('shared URL restores the individual buff growth settings (エクシア card present)', (await otherExusiaiCard.count()) === 1);
    } finally {
      await otherContext.close();
    }
  } catch (e) {
    fail++;
    console.log(`FAIL  buff scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_buff.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// 鼓舞(インスパイア)ソース(濁心スカジ)の表現層テスト。ONにすると鼓舞量が表示され
// 判定が変わること、スキル切替、モジュール条件によるチェックボックス/ヒントの出し分け、
// 行の鼓舞トグル、折りたたみバッジ、手入力バフ+%欄のキー入力、single_target⚠が
// 行と鼓舞ソースを跨いで検出されること、リロード/共有URLでの永続化を検証する。
async function runInspireScenario(browser, baseUrl) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    // --- Ashを追加してS3/400%、敵HPを設定(鼓舞ONで撃破に変わる値にする) ---
    await addOperator(page, 'Ash', '400%');
    await fillEnemy(page, '#enemy-hp', '7000');
    await fillEnemy(page, '#enemy-def', '0');
    await page.waitForTimeout(150);
    const verdictBeforeInspire = await page.locator('#verdict-text').innerText();
    ok('verdict before enabling inspire is "足りない" (7000 > Ash単体の6910)', verdictBeforeInspire.includes('足りない'), verdictBeforeInspire);

    // --- 効いていないものは出さない: 式の0の項と、鼓舞ソースが無い間の鼓舞トグル ---
    const formulaPlain = await page.locator('.row-formula').innerText();
    ok('formula line has no zero terms when no buff applies', /^\d[\d,]* × 400% = /.test(formulaPlain), formulaPlain);
    ok('row inspire toggle is hidden while no inspire source is ON', (await page.locator('input[data-field="inspireOn"]').count()) === 0);

    // --- 全体バフの札を押し、鼓舞ソース(濁心スカジ)のトグルチップをON ---
    await openBuffs(page);
    await page.waitForTimeout(50);
    const skadiChip = page.locator('.chip[data-source-id="skadi2"]');
    ok('inspire source toggle chip (濁心スカジ) exists', (await skadiChip.count()) === 1);
    await skadiChip.click();
    await page.waitForTimeout(100);
    ok('inspire source card expands after enabling (skill select appears)',
      (await page.locator('select[data-source-id="skadi2"][data-field="skillNum"]').count()) === 1);

    // --- 鼓舞量が表示され、判定が変わる ---
    const resultLineOn = await page.locator('.inspire-result').innerText();
    ok('inspire result line shows a positive amount', /→\s*鼓舞\s*\+\d/.test(resultLineOn), resultLineOn);
    await page.waitForTimeout(150);
    const verdictAfterInspire = await page.locator('#verdict-text').innerText();
    ok('verdict changes after enabling inspire (still shown, value differs)', verdictAfterInspire !== verdictBeforeInspire, `${verdictBeforeInspire} -> ${verdictAfterInspire}`);

    // --- 札のtitleに「鼓舞」が出る ---
    ok('tile title says "鼓舞" once inspire applies', (await tileTitle(page, 0)).includes('鼓舞'), await tileTitle(page, 0));

    // --- スキル切替(S2/S3)で鼓舞量が変わる ---
    const skillSelect = page.locator('select[data-source-id="skadi2"][data-field="skillNum"]');
    await skillSelect.selectOption('2');
    await page.waitForTimeout(100);
    const amountS2 = await page.locator('.inspire-result').innerText();
    await skillSelect.selectOption('3');
    await page.waitForTimeout(100);
    const amountS3 = await page.locator('.inspire-result').innerText();
    ok('switching skill S2 -> S3 changes the inspire amount', amountS2 !== amountS3, `${amountS2} / ${amountS3}`);

    // --- モジュール条件: X未選択では「範囲に他オペ2名以上」はヒント表示、X選択でチェックボックスに変わる ---
    const moduleSelect = page.locator('select[data-source-id="skadi2"][data-field="moduleId"]');
    const moduleLabels = await moduleSelect.locator('option').allTextContents();
    const xIdx = moduleLabels.findIndex((l) => l.startsWith('X '));
    const yIdx = moduleLabels.findIndex((l) => l.startsWith('Y '));
    ok('module select has both X and Y options for 濁心スカジ', xIdx >= 0 && yIdx >= 0, moduleLabels);
    ok('condition part (module_x_two_ops) shows a hint before X is selected',
      (await page.locator('.inspire-source-card .special-hint').count()) >= 1);
    await moduleSelect.selectOption({ index: xIdx });
    await page.waitForTimeout(100);
    ok('selecting module X reveals the condition checkbox instead of the hint',
      (await page.locator('input[data-source-id="skadi2"][data-field^="part:"]').count()) >= 1);

    // --- 潜在セレクト(攻撃凸と素質凸を1つにまとめたもの)。濁心スカジは
    //     ATK潜在(潜在4)と素質凸(潜在5)の2つの境目を持つため潜在1-3/潜在4/潜在5-6の3択 ---
    const potentialSelect = page.locator('select[data-source-id="skadi2"][data-field="potential"]');
    ok('inspire source card has a potential select', (await potentialSelect.count()) === 1);
    const potentialOpts = await potentialSelect.locator('option').allInnerTexts();
    ok('potential options are grouped to 潜在1-3/潜在4/潜在5-6', JSON.stringify(potentialOpts) === JSON.stringify(['潜在1-3', '潜在4', '潜在5-6']), JSON.stringify(potentialOpts));
    ok('potential defaults to 潜在5-6 (rank5=潜在6)', (await potentialSelect.inputValue()) === '5', await potentialSelect.inputValue());
    const amountBeforePotential = await page.locator('.inspire-result').innerText();
    await potentialSelect.selectOption('3'); // 潜在4: ATK潜在は乗るが素質凸(潜在5)は未解放
    await page.waitForTimeout(100);
    const amountAfterPotential = await page.locator('.inspire-result').innerText();
    ok('changing potential to 潜在4 changes the inspire amount (talent bonus drops)',
      amountAfterPotential !== amountBeforePotential, `${amountBeforePotential} -> ${amountAfterPotential}`);
    await potentialSelect.selectOption('5'); // 元に戻す
    await page.waitForTimeout(100);

    // --- 行の鼓舞トグル: OFFにするとその行だけ鼓舞が外れる ---
    await openRow(page, 0);
    const rowInspireCheckbox = page.locator('input[data-field="inspireOn"]');
    ok('row inspire toggle checkbox is present and checked by default', await rowInspireCheckbox.isChecked());
    const formulaWithInspire = await page.locator('.row-formula').innerText();
    ok('row formula line includes 鼓舞 while row inspire toggle is ON', formulaWithInspire.includes('鼓舞'), formulaWithInspire);
    // 鼓舞は倍率の前に足すので「(ATK×(1+…) + 鼓舞N) × 倍率」と外側を括弧で囲む
    ok('row formula wraps "ATK×(…) + 鼓舞" in parentheses before the multiplier',
      /^\(\d[\d,]*( ×\(1 \+ .*\))? \+ 鼓舞[\d,]+\) × /.test(formulaWithInspire), formulaWithInspire);
    await rowInspireCheckbox.uncheck();
    await page.waitForTimeout(100);
    const formulaWithoutInspire = await page.locator('.row-formula').innerText();
    ok('row formula line drops 鼓舞 once the row toggle is OFF', !formulaWithoutInspire.includes('鼓舞'), formulaWithoutInspire);
    ok('row inspire toggle stays while a source is ON, so it can be turned back on', await rowInspireCheckbox.isVisible());
    await rowInspireCheckbox.check();
    await page.waitForTimeout(100);

    // --- 手入力バフ+%欄: 1打鍵ずつ打っても桁順が保たれる(renderLive経由) ---
    await openBuffs(page);
    const sourceBuffPctInput = page.locator('input[data-source-id="skadi2"][data-field="buffPct"]');
    await sourceBuffPctInput.fill('');
    await sourceBuffPctInput.pressSequentially('10');
    ok('typing "10" key by key into the source manual buff field yields 10', (await sourceBuffPctInput.inputValue()) === '10',
      await sourceBuffPctInput.inputValue());
    const resultAfterTyping = await page.locator('.inspire-result').innerText();
    ok('inspire result updates live while typing the manual buff field', /→\s*鼓舞\s*\+\d/.test(resultAfterTyping), resultAfterTyping);
    await sourceBuffPctInput.fill('0');
    await page.waitForTimeout(100);

    // --- ⓘ内訳の展開 ---
    const infoBtn = page.locator('.inspire-result-wrap .special-info-btn');
    ok('ⓘ breakdown button is present on the inspire result line', (await infoBtn.count()) === 1);
    await infoBtn.click();
    await page.waitForTimeout(100);
    const breakdownText = await page.locator('.inspire-result-wrap .special-desc').innerText();
    ok('breakdown text mentions the skill ratio formula', breakdownText.includes('×') && breakdownText.includes('='), breakdownText);

    // --- 個別バフ(血漿)を鼓舞ソースへ追加すると量が増える ---
    const beforePlasma = await page.locator('.inspire-result').innerText();
    const plasmaChip = page.locator('.inspire-source-card .chip[data-buff-id="plasma"]');
    ok('individual buff chip (血漿) exists on the inspire source card', (await plasmaChip.count()) === 1);
    await plasmaChip.click();
    await page.waitForTimeout(100);
    const afterPlasma = await page.locator('.inspire-result').innerText();
    ok('adding 血漿(individual buff) to the inspire source raises the amount', afterPlasma !== beforePlasma, `${beforePlasma} -> ${afterPlasma}`);
    await plasmaChip.click(); // 元に戻す(後続シナリオへの影響を避ける)
    await page.waitForTimeout(100);

    // --- single_target(アS3/durian)⚠: 鼓舞ソースと行の両方で選ぶと両方に⚠が出る
    //     (durianはmax_targets_by_moduleを持たないので上限は常に1のまま) ---
    const sourceDurianChip = page.locator('.inspire-source-card .chip[data-buff-id="durian"]');
    await sourceDurianChip.click();
    await page.waitForTimeout(100);
    ok('no ⚠ yet (durian selected only on the inspire source)', (await sourceDurianChip.locator('.chip-warn').count()) === 0);
    await openRow(page, 0);
    const rowDurianChip = page.locator('.row-expanded .chip[data-buff-id="durian"]');
    await rowDurianChip.click();
    await page.waitForTimeout(100);
    ok('⚠ appears on the row once the same single_target buff is also selected on the inspire source',
      (await page.locator('.row-expanded .chip-warn').count()) === 1);
    await openBuffs(page);
    ok('⚠ also appears on the inspire source chip', (await sourceDurianChip.locator('.chip-warn').count()) === 1);
    await openRow(page, 0);
    await rowDurianChip.click(); // 元に戻す
    await page.waitForTimeout(100);
    await openBuffs(page);
    await sourceDurianChip.click();
    await page.waitForTimeout(100);

    // --- エクシア(max_targets_by_module=2): 育成設定が既定(モジュールX Lv2以上)の間は
    //     ソース+行の合計2箇所選んでも⚠が出ない ---
    const sourceExusiaiChip = page.locator('.inspire-source-card .chip[data-buff-id="exusiai"]');
    await sourceExusiaiChip.click();
    await page.waitForTimeout(100);
    ok('the growth card appears on the inspire source card, right where the buff was chosen',
      (await page.locator('.inspire-source-card .buff-levels .cond-source-card[data-buff-id="exusiai"]').count()) === 1);
    await openRow(page, 0);
    const rowExusiaiChip = page.locator('.row-expanded .chip[data-buff-id="exusiai"]');
    await rowExusiaiChip.click();
    await page.waitForTimeout(100);
    ok('no ⚠ for エクシア with source+row=2 selections (max_targets_by_module=2 by default)',
      (await page.locator('.row-expanded .chip-warn').count()) === 0);
    await openBuffs(page);
    ok('no ⚠ for エクシア on the inspire source either', (await sourceExusiaiChip.locator('.chip-warn').count()) === 0);
    await openRow(page, 0);
    await rowExusiaiChip.click(); // 元に戻す
    await page.waitForTimeout(100);
    await openBuffs(page);
    await sourceExusiaiChip.click();
    await page.waitForTimeout(100);

    // --- リロードで鼓舞の設定が保持される(localStorage) ---
    await page.waitForTimeout(500);
    const summaryBeforeReload = await buffTileText(page);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const summaryAfterReload = await buffTileText(page);
    await openBuffs(page);
    ok('inspire ON state survives reload (localStorage)', summaryAfterReload === summaryBeforeReload, `${summaryBeforeReload} / ${summaryAfterReload}`);
    ok('inspire source settings are still there after reload',
      (await page.locator('select[data-source-id="skadi2"][data-field="skillNum"]').count()) === 1);

    // --- 共有URLにも鼓舞の設定が含まれる ---
    await page.click('[data-action="share"]');
    await page.waitForTimeout(150);
    const sharedUrl = await page.evaluate(() => navigator.clipboard.readText());
    const otherContext = await browser.newContext();
    try {
      const other = await otherContext.newPage();
      await other.setViewportSize({ width: 420, height: 900 });
      await openBaseForm(other, sharedUrl, { waitUntil: 'networkidle' });
      await other.waitForTimeout(300);
      const otherSummary = await buffTileText(other);
      await openBuffs(other);
      ok('shared URL restores the inspire ON state', otherSummary.includes('鼓舞'), otherSummary);
      ok('shared URL restores the expanded inspire source card',
        (await other.locator('select[data-source-id="skadi2"][data-field="skillNum"]').count()) === 1);
    } finally {
      await otherContext.close();
    }
  } catch (e) {
    fail++;
    console.log(`FAIL  inspire scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_inspire.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// 条件付きバフの動的値解決(昇進/潜在/モジュール/スキルLv)のインライン選択UIの
// 表現層テスト。スズラン(モジュール限定。未装備時はヒント)・ズィマー(スキルLv選択)・
// 選択のlocalStorage永続化を検証する。
async function runConditionalSourceScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });
    await openBuffs(page);
    await page.waitForTimeout(50);

    // --- スズラン: デフォルト(最大成長)はモジュールX Lv3が最初から選ばれた状態で+9%。
    //     モジュールを「なし」に戻すとヒント表示(+0%、base has no atk key)に切り替わる ---
    const suzuranChip = page.locator('.chip[data-buff-id="suzuran"]');
    ok('suzuran chip exists', (await suzuranChip.count()) === 1);
    await suzuranChip.click();
    await page.waitForTimeout(100);
    const suzuranCard = page.locator('.cond-source-card[data-buff-id="suzuran"]');
    ok('suzuran defaults to module X selected already (max-growth default) with a level select',
      (await suzuranCard.locator('select[data-field="moduleLevel"]').count()) === 1 && (await suzuranCard.locator('.special-hint').count()) === 0);
    const suzuranValueDefault = (await suzuranCard.locator('.cond-source-value').innerText()).trim();
    ok('suzuran default resolved value is +9% (module X Lv3)', suzuranValueDefault === '+9%', suzuranValueDefault);
    const suzuranModuleSelect = suzuranCard.locator('select[data-field="moduleId"]');
    const suzuranModuleLabels = await suzuranModuleSelect.locator('option').allTextContents();
    ok('suzuran module select offers なし and X', suzuranModuleLabels.some((l) => l.trim() === 'X') && suzuranModuleLabels.some((l) => l.trim() === 'なし'), suzuranModuleLabels);
    await suzuranModuleSelect.selectOption({ label: 'なし' });
    await page.waitForTimeout(100);
    ok('switching module to なし shows the hint instead of a level select (base has no atk key)',
      (await suzuranCard.locator('.special-hint').count()) === 1 && (await suzuranCard.locator('select[data-field="moduleLevel"]').count()) === 0);
    const suzuranValueNoModule = (await suzuranCard.locator('.cond-source-value').innerText()).trim();
    ok('suzuran resolved value is +0% without a module', suzuranValueNoModule === '+0%', suzuranValueNoModule);
    await suzuranModuleSelect.selectOption({ label: 'X' });
    await page.waitForTimeout(100);
    ok('selecting module X again reveals the level select and hides the hint',
      (await suzuranCard.locator('select[data-field="moduleLevel"]').count()) === 1 && (await suzuranCard.locator('.special-hint').count()) === 0);
    const suzuranValueAfter = (await suzuranCard.locator('.cond-source-value').innerText()).trim();
    ok('suzuran resolved value is +9% again with module X at its default level (Lv3)', suzuranValueAfter === '+9%', suzuranValueAfter);
    await suzuranCard.locator('select[data-field="moduleLevel"]').selectOption('2');
    await page.waitForTimeout(100);
    const suzuranValueLv2 = (await suzuranCard.locator('.cond-source-value').innerText()).trim();
    ok('switching module X to Lv2 changes the resolved value to +6%', suzuranValueLv2 === '+6%', suzuranValueLv2);

    // --- ズィマー: スキルLv別blackboard由来。Lvセレクトを変えると解決値が変わる ---
    const zimaChip = page.locator('.chip[data-buff-id="zima"]');
    await zimaChip.click();
    await page.waitForTimeout(100);
    const zimaCard = page.locator('.cond-source-card[data-buff-id="zima"]');
    const zimaSkillSelect = zimaCard.locator('select[data-field="skillLevel"]');
    ok('zima card has a skill level select', (await zimaSkillSelect.count()) === 1);
    const zimaLabels = await zimaSkillSelect.locator('option').allTextContents();
    ok('zima skill level select has 10 levels labelled SLv1..SLv7 + 特化1..3',
      JSON.stringify(zimaLabels) === JSON.stringify(['SLv1', 'SLv2', 'SLv3', 'SLv4', 'SLv5', 'SLv6', 'SLv7', '特化1', '特化2', '特化3']), zimaLabels);
    ok('zima chip is labelled ズィマーS2', (await zimaChip.innerText()).includes('ズィマーS2'), await zimaChip.innerText());
    const zimaValueDefault = (await zimaCard.locator('.cond-source-value').innerText()).trim();
    ok('zima default (特化3) resolves to +60%', zimaValueDefault === '+60%', zimaValueDefault);
    await zimaSkillSelect.selectOption('1');
    await page.waitForTimeout(100);
    const zimaValueLv1 = (await zimaCard.locator('.cond-source-value').innerText()).trim();
    ok('switching zima to skill level 1 resolves to +25%', zimaValueLv1 === '+25%', zimaValueLv1);

    // --- リロードで選択(モジュールLv2・スキルLv1)が保持される(localStorage) ---
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await openBuffs(page);
    const suzuranValueReloaded = (await page.locator('.cond-source-card[data-buff-id="suzuran"] .cond-source-value').innerText()).trim();
    ok('suzuran module Lv2 selection survives reload (localStorage)', suzuranValueReloaded === '+6%', suzuranValueReloaded);
    const zimaValueReloaded = (await page.locator('.cond-source-card[data-buff-id="zima"] .cond-source-value').innerText()).trim();
    ok('zima skill level 1 selection survives reload (localStorage)', zimaValueReloaded === '+25%', zimaValueReloaded);
  } catch (e) {
    fail++;
    console.log(`FAIL  conditional-source scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_conditional_source.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// 個別バフの動的値解決(talent×scale/base_pct×scale/stage)と育成カードの
// 表現層テスト。何も選んでいない間は無く、行でバフを選ぶとチップの下にカードが
// 現れること・軸の表示/非表示(scaleのvaries)・段階セレクト・トグル(装置2台)・
// リロードでの永続化を検証する。
async function runIndividualBuffLevelsScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    // --- 何も選んでいない間は育成カードが無い ---
    const section = page.locator('.row-expanded .buff-levels');
    ok('no growth cards while no individual buff is checked',
      (await section.count()) === 0);

    // --- ステインレスS1をチェックするとカードが現れ、トグル(装置2台)で解決値が変わる ---
    await addOperator(page, 'Ash', '400%');
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    await page.locator('.row-expanded .chip[data-buff-id="stainless_s1"]').click();
    await page.waitForTimeout(100);
    const stainlessCard = section.locator('.cond-source-card[data-buff-id="stainless_s1"]');
    ok('ステインレスS1 card appears once checked on a row', (await stainlessCard.count()) === 1);
    const stainlessValueBefore = (await stainlessCard.locator('.cond-source-value').innerText()).trim();
    ok('ステインレスS1 default resolved value is +48% (base_pct 0.12 × scale Lv10=4)', stainlessValueBefore === '+48%', stainlessValueBefore);
    const stainlessToggle = stainlessCard.locator('input[data-field="toggleOn"]');
    ok('ステインレスS1 card has a "装置2台" toggle checkbox, unchecked by default', (await stainlessToggle.count()) === 1 && !(await stainlessToggle.isChecked()));
    await stainlessToggle.check();
    await page.waitForTimeout(100);
    const stainlessValueAfter = (await stainlessCard.locator('.cond-source-value').innerText()).trim();
    ok('checking "装置2台" doubles the resolved value to +96%', stainlessValueAfter === '+96%', stainlessValueAfter);
    // 行のチップ表示も連動して更新される。
    const stainlessChipText = await page.locator('.row-expanded .chip[data-buff-id="stainless_s1"]').innerText();
    ok('the row chip label also reflects the toggled value (+96%)', stainlessChipText.includes('96%'), stainlessChipText);

    // --- 育成設定を変えてもスクロール位置が動かない(render後のフォーカス復元が同じ
    //     data-fieldの別カードへ飛んでスクロールしていた不具合の回帰テスト) ---
    await stainlessCard.scrollIntoViewIfNeeded();
    const scrollResult = await page.evaluate(async () => {
      const el = document.querySelector('.row-expanded .buff-levels .cond-source-card[data-buff-id="stainless_s1"] input[data-field="toggleOn"]');
      const before = window.scrollY;
      el.focus({ preventScroll: true });
      el.click();
      await new Promise((r) => setTimeout(r, 200));
      el.ownerDocument.querySelector('.row-expanded .buff-levels .cond-source-card[data-buff-id="stainless_s1"] input[data-field="toggleOn"]').click();
      await new Promise((r) => setTimeout(r, 200));
      return { before, after: window.scrollY, activeBuff: document.activeElement && document.activeElement.dataset.buffId };
    });
    ok('toggling a growth setting keeps the scroll position and focus on the same card',
      scrollResult.before === scrollResult.after && scrollResult.activeBuff === 'stainless_s1', JSON.stringify(scrollResult));
    ok('changing an individual growth setting does not switch to the global buff panel',
      (await page.locator('#global-buffs-section').count()) === 0 && (await page.locator('.row-expanded').count()) === 1);

    // --- スワイヤーS1(scale固定値なのでスキルLv軸は非表示)/S2(scaleが変化するので表示) ---
    ok('swire has moved out of individual buffs', !await page.locator('.row-expanded .chip[data-buff-id="swire_s1"]').count());
    await openBuffs(page);
    const buffs = page.locator('#global-buffs-section');
    await buffs.locator('.chip[data-buff-id="swire_s1"]').click();
    const swireS1Card = buffs.locator('.cond-source-card[data-buff-id="swire_s1"]');
    const swireS2Card = buffs.locator('.cond-source-card[data-buff-id="swire_s2"]');
    ok('swire_s1 card has elite/potential selects (talent varies) but no skill level select (scale is constant 2.0)',
      (await swireS1Card.locator('select[data-field="elite"]').count()) === 1 &&
        (await swireS1Card.locator('select[data-field="potential"]').count()) === 1 &&
        (await swireS1Card.locator('select[data-field="skillLevel"]').count()) === 0);
    await buffs.locator('.chip[data-buff-id="swire_s2"]').click();
    ok('swire S2 replaces S1', !await swireS1Card.count());
    ok('swire_s2 card DOES have a skill level select (scale varies 2.1〜3.0)',
      (await swireS2Card.locator('select[data-field="skillLevel"]').count()) === 1);
    const swireS2ValueBefore = (await swireS2Card.locator('.cond-source-value').innerText()).trim();
    ok('swire_s2 default resolved value is +36%', swireS2ValueBefore === '+36%', swireS2ValueBefore);
    await swireS2Card.locator('select[data-field="skillLevel"]').selectOption('1');
    await page.waitForTimeout(100);
    const swireS2ValueLv1 = (await swireS2Card.locator('.cond-source-value').innerText()).trim();
    ok('switching swire_s2 to skill level 1 changes the resolved value to +25.2%', swireS2ValueLv1 === '+25.2%', swireS2ValueLv1);
    await openRow(page, 0);

    // --- ナスティS3: 段階セレクト(1段階/2段階/3段階) ---
    await page.locator('.row-expanded .chip[data-buff-id="nasty_s3"]').click();
    await page.waitForTimeout(100);
    const nastyCard = section.locator('.cond-source-card[data-buff-id="nasty_s3"]');
    const nastyStageSelect = nastyCard.locator('select[data-field="stageIndex"]');
    ok('nasty_s3 card has a stage select', (await nastyStageSelect.count()) === 1);
    const nastyStageLabels = await nastyStageSelect.locator('option').allTextContents();
    ok('nasty_s3 stage select offers 1段階/2段階/3段階', JSON.stringify(nastyStageLabels) === JSON.stringify(['1段階', '2段階', '3段階']), nastyStageLabels);
    const nastyValueBefore = (await nastyCard.locator('.cond-source-value').innerText()).trim();
    ok('nasty_s3 default (3段階) resolves to +60%', nastyValueBefore === '+60%', nastyValueBefore);
    await nastyStageSelect.selectOption('1');
    await page.waitForTimeout(100);
    const nastyValueLv1 = (await nastyCard.locator('.cond-source-value').innerText()).trim();
    ok('switching nasty_s3 to 1段階 resolves to +20%', nastyValueLv1 === '+20%', nastyValueLv1);

    // --- リロードで育成設定(トグル/スキルLv/段階)が保持される(localStorage) ---
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const stainlessValueReloaded = (await page.locator('.row-expanded .buff-levels .cond-source-card[data-buff-id="stainless_s1"] .cond-source-value').innerText()).trim();
    ok('stainless_s1 toggle survives reload (+96%)', stainlessValueReloaded === '+96%', stainlessValueReloaded);
    const nastyValueReloaded = (await page.locator('.row-expanded .buff-levels .cond-source-card[data-buff-id="nasty_s3"] .cond-source-value').innerText()).trim();
    ok('nasty_s3 stage selection survives reload (+20%)', nastyValueReloaded === '+20%', nastyValueReloaded);
    await openBuffs(page);
    const swireS2ValueReloaded = (await swireS2Card.locator('.cond-source-value').innerText()).trim();
    ok('swire_s2 skill level selection survives reload (+25.2%)', swireS2ValueReloaded === '+25.2%', swireS2ValueReloaded);
  } catch (e) {
    fail++;
    console.log(`FAIL  individual-buff-levels scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_individual_buff_levels.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// buffIds/specialOn/globalBuffIds を持たない古い形の localStorage state がそのまま読み込めること。
async function runOldShapeLocalStorageScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      // buffIds/specialOn/globalBuffIds を持たない古い形のstate。
      const oldState = {
        v: 1,
        enemy: { hp: 5000, def: 0, res: 0, defFlat: 0, defPct: 0, resFlat: 0, vulnPct: 0 },
        rows: [{
          opId: 'char_456_ash', entryIdx: 0, dmgType: 'physical', potential: true,
          moduleId: null, moduleLv: 3, multiplier: 3, selfPct: 0, hits: 1, buffPct: 0, dmgMult: 1, ignoreDef: 0,
        }],
      };
      localStorage.setItem('fkc-state-v1', JSON.stringify(oldState));
    });
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    ok('old-shaped localStorage state loads without error (1 row)', (await page.locator('.op-tile').count()) === 1);
    const verdictText = await page.locator('#verdict-text').innerText();
    ok('old-shaped localStorage state computes a verdict',
      verdictText.includes('撃破できる') || verdictText.includes('足りない'), verdictText);

    // --- boolean形式のpotential(true)は移行せず既定値(5=潜在6)へ
    //     リセットされる(詳細はengine.jsのdropStaleRowsコメント参照) ---
    await openRow(page, 0);
    const potentialSelect = page.locator('select[data-field="potential"][data-idx="0"]');
    ok('old boolean potential falls back to the default 潜在6(rank5)', (await potentialSelect.inputValue()) === '5', await potentialSelect.inputValue());
  } catch (e) {
    fail++;
    console.log(`FAIL  old-shape localStorage scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
  } finally {
    await context.close();
  }
}

// 行/鼓舞ソースの潜在セレクト(攻撃凸・素質凸を1つにまとめたもの)。
async function runPotentialScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    // --- ATK潜在を持つオペレーター(Ash。潜在4で+27の1段階のみ)は潜在セレクトが出て、
    //     値が変わる境目だけが選択肢になる(潜在1-3/潜在4-6) ---
    await addOperator(page, 'Ash', '400%');
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    const potentialSelect = page.locator('select[data-field="potential"][data-idx="0"]');
    ok('row potential select is present for an operator with ATK potential (Ash)', (await potentialSelect.count()) === 1);
    const potentialOpts = await potentialSelect.locator('option').allInnerTexts();
    ok('Ash potential options are grouped to 潜在1-3/潜在4-6', JSON.stringify(potentialOpts) === JSON.stringify(['潜在1-3', '潜在4-6']), JSON.stringify(potentialOpts));
    ok('Ash potential defaults to 潜在4-6 (rank5=潜在6)', (await potentialSelect.inputValue()) === '5', await potentialSelect.inputValue());

    const formulaBefore = await page.locator('.row-formula').innerText();
    await potentialSelect.selectOption('2'); // 潜在1-3(ATK潜在が乗らない)
    await page.waitForTimeout(100);
    const formulaAfter = await page.locator('.row-formula').innerText();
    ok('changing the potential select updates the row damage total', formulaAfter !== formulaBefore, `${formulaBefore} -> ${formulaAfter}`);
    await potentialSelect.selectOption('5'); // 元に戻す
    await page.waitForTimeout(100);

    // --- ATK潜在を持たないオペレーター(Fuze)は潜在セレクト自体が出ない(隠す仕様) ---
    await addOperator(page, 'Fuze', null);
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    const noPotentialSelect = page.locator('select[data-field="potential"][data-idx="1"]');
    ok('row potential select is hidden for an operator without ATK potential (Fuze)', (await noPotentialSelect.count()) === 0);

    // --- リロード/共有URLでも選択が保持される ---
    await openRow(page, 0);
    await page.locator('select[data-field="potential"][data-idx="0"]').selectOption('2');
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await openRow(page, 0);
    ok('potential selection survives reload (localStorage)',
      (await page.locator('select[data-field="potential"][data-idx="0"]').inputValue()) === '2');
  } catch (e) {
    fail++;
    console.log(`FAIL  potential scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_potential.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// 特殊強化(乗算系mulMultiplier)が固定値ではなく行自身の昇進/潜在に
// 追従すること(ファイヤーウォッチS2「遠距離特効」)。verify.mjsの計算結果(潜在4は×1.5、
// E2/潜在6/モジュールYLv3は×1.55、E0は素質未解放で×1[ヒント])を表現層で確認する。
async function runFwSpecialScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    await addOperator(page, 'ファイヤーウォッチ', null);
    await page.waitForSelector('.row-expanded', { timeout: 5000 });

    // --- 既定(E2・潜在6・モジュールYLv3)ではチェックボックスが出て、ⓘ現在値は×1.55 ---
    const specialCheckbox = page.locator('[data-field="specialOn"]');
    ok('special checkbox (遠距離特効) is present at E2/潜在6', (await specialCheckbox.count()) === 1);
    const infoBtn = page.locator('.special-info-btn');
    await infoBtn.click();
    await page.waitForTimeout(100);
    const descAtDefault = await page.locator('.special-desc').innerText();
    ok('special description shows the default current value (現在: ×1.55)', descAtDefault.includes('現在: ×1.55'), descAtDefault);
    await infoBtn.click();
    await page.waitForTimeout(100);

    // --- 潜在セレクトの選択肢は「潜在1-3/潜在4/潜在5-6」の3択(ATK潜在境目+素質境目の和) ---
    const potentialSelect = page.locator('select[data-field="potential"][data-idx="0"]');
    const potentialOpts = await potentialSelect.locator('option').allInnerTexts();
    ok(
      'FW potential options are grouped to 潜在1-3/潜在4/潜在5-6',
      JSON.stringify(potentialOpts) === JSON.stringify(['潜在1-3', '潜在4', '潜在5-6']),
      JSON.stringify(potentialOpts),
    );

    // --- 潜在4へ変えるとⓘ現在値が×1.5になり、合計ダメージも変わる ---
    const formulaBefore = await page.locator('.row-formula').innerText();
    await potentialSelect.selectOption('3'); // 潜在4
    await page.waitForTimeout(100);
    await page.locator('.special-info-btn').click();
    await page.waitForTimeout(100);
    const descAtPot4 = await page.locator('.special-desc').innerText();
    ok(
      'changing potential to 潜在4 changes the ⓘ current value to ×1.5',
      descAtPot4.includes('現在: ×1.5') && !descAtPot4.includes('現在: ×1.55'),
      descAtPot4,
    );
    const formulaAfter = await page.locator('.row-formula').innerText();
    ok('changing potential to 潜在4 changes the row total', formulaAfter !== formulaBefore, `${formulaBefore} -> ${formulaAfter}`);
    await page.locator('.special-info-btn').click();
    await page.waitForTimeout(100);
    await potentialSelect.selectOption('5'); // 元(潜在6)へ戻す
    await page.waitForTimeout(100);

    // --- 昇進をE0まで下げると素質未解放になり、チェックボックスの代わりにヒントが出る ---
    const eliteSelect = page.locator('select[data-field="elite"][data-idx="0"]');
    await eliteSelect.selectOption('0');
    await page.waitForTimeout(100);
    ok('at E0 the special checkbox disappears (talent not unlocked)', (await page.locator('[data-field="specialOn"]').count()) === 0);
    // E0では他の警告(スキル解放/モジュール装備可否)も.special-hintを共有するため、
    // 複数件から目的のテキストを含むものを探す(elite/level/trustシナリオと同じ手法)。
    const hintTexts = await page.locator('.row-expanded .special-hint').allInnerTexts();
    ok('E0 shows the talent-unlock hint (素質が昇進1で解放)', hintTexts.some((t) => t.includes('素質が昇進1で解放')), hintTexts);
    await eliteSelect.selectOption('2');
    await page.waitForTimeout(100);
    ok('switching back to E2 restores the checkbox', (await page.locator('[data-field="specialOn"]').count()) === 1);
  } catch (e) {
    fail++;
    console.log(`FAIL  FW special scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_fw_special.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// 昇進(elite)/レベル(level)/信頼度(trust)コントロール。
async function runEliteLevelTrustScenario(browser, baseUrl) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    await addOperator(page, 'Ash', '400%');
    const eliteSelect = page.locator('.row-expanded select[data-field="elite"]');
    const levelInput = page.locator('.row-expanded input[data-field="level"]');
    const trustInput = page.locator('.row-expanded input[data-field="trust"]');

    // --- 既定値: E2・そのオペレーターの最大レベル(90)・信頼度100% ---
    ok('elite/level/trust controls appear on the expanded row',
      (await eliteSelect.count()) === 1 && (await levelInput.count()) === 1 && (await trustInput.count()) === 1);
    ok('default elite is E2', (await eliteSelect.inputValue()) === '2', await eliteSelect.inputValue());
    ok('default level is the operator max (90)', (await levelInput.inputValue()) === '90', await levelInput.inputValue());
    ok('default trust is 100', (await trustInput.inputValue()) === '100', await trustInput.inputValue());

    // --- 昇進を変えるとレベルがその昇進の最大値へリセットされ、スキル解放警告が出る ---
    await eliteSelect.selectOption('1');
    await page.waitForTimeout(100);
    ok('changing elite to E1 resets level to that phase max (80)', (await levelInput.inputValue()) === '80', await levelInput.inputValue());
    const warningText = (await page.locator('.row-expanded .special-hint').first().innerText()).trim();
    ok('skill unlock warning shown for S3 while at E1 (S3 unlocks at E2)', warningText.includes('S3は昇進2で解放'), warningText);

    await eliteSelect.selectOption('2');
    await page.waitForTimeout(100);
    ok('level resets back to the E2 max (90) after returning to E2', (await levelInput.inputValue()) === '90');
    ok('skill unlock warning disappears once back at E2',
      !(await page.locator('.row-expanded .special-hint').allInnerTexts()).some((t) => t.includes('は昇進')));

    // --- 実キー入力でレベルを打てる(1打鍵ずつでも桁順が保たれる) ---
    await levelInput.fill('');
    await levelInput.pressSequentially('60');
    ok('typing "60" key by key into level yields 60', (await levelInput.inputValue()) === '60', await levelInput.inputValue());
    await page.waitForTimeout(150);

    // --- モジュール装備可否のヒント: Ashのモジュールは昇進2 Lv60以上で装備可能 ---
    // (デフォルトのLv90では既に装備可能なので、Lv59まで下げて初めてヒントが出ることを確認する)
    await levelInput.fill('');
    await levelInput.pressSequentially('59');
    await page.waitForTimeout(150);
    const hintAt59 = (await page.locator('.module-hint-wrap').first().innerText()).trim();
    ok('module-unusable hint appears once level drops below the unlock level (59 < 60)',
      hintAt59.includes('昇進2 Lv60以上で装備可能'), hintAt59);
    const formulaAt59 = await page.locator('.row-formula').innerText();
    const atkAt59 = Number(formulaAt59.match(/^([\d,]+)/)[1].replace(/,/g, ''));

    await levelInput.fill('');
    await levelInput.pressSequentially('60');
    await page.waitForTimeout(150);
    ok('module-unusable hint disappears once level reaches the unlock level (60)',
      (await page.locator('.module-hint-wrap').first().innerText()).trim() === '');
    const formulaAt60 = await page.locator('.row-formula').innerText();
    const atkAt60 = Number(formulaAt60.match(/^([\d,]+)/)[1].replace(/,/g, ''));
    ok('ATK increases once the module becomes usable again', atkAt60 > atkAt59, `${atkAt59} -> ${atkAt60}`);

    // --- 信頼度を下げると合計(ATK)が下がる ---
    await trustInput.fill('');
    await trustInput.pressSequentially('50');
    await page.waitForTimeout(150);
    const formulaTrust50 = await page.locator('.row-formula').innerText();
    const atkTrust50 = Number(formulaTrust50.match(/^([\d,]+)/)[1].replace(/,/g, ''));
    ok('lowering trust decreases ATK (and the total)', atkTrust50 < atkAt60, `${atkAt60} -> ${atkTrust50}`);
    await trustInput.fill('');
    await trustInput.pressSequentially('100');
    await page.waitForTimeout(150);

    // --- 札のtitle ("E2 Lv60"。信頼度100%は省略) ---
    await page.waitForTimeout(100);
    const eliteBadgeText = await tileTitle(page, 0);
    ok('tile title shows "E2 Lv60" (trust 100% omitted)', eliteBadgeText.includes(' E2 Lv60 S3'), eliteBadgeText);

    // --- 信頼度が100%でない時はラベルに付け足される ---
    await openRow(page, 0);
    await page.waitForTimeout(100);
    await page.locator('.row-expanded input[data-field="trust"]').fill('');
    await page.locator('.row-expanded input[data-field="trust"]').pressSequentially('60');
    await page.waitForTimeout(150);
    await page.waitForTimeout(100);
    const eliteBadgeTrust = await tileTitle(page, 0);
    ok('tile title appends trust when it is not 100%', eliteBadgeTrust.includes(' E2 Lv60 信頼60% S3'), eliteBadgeTrust);

    // --- リロードしても昇進/レベル/信頼度が保持される(localStorage) ---
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const eliteBadgeReloaded = await tileTitle(page, 0);
    ok('elite/level/trust survive reload', eliteBadgeReloaded.includes(' E2 Lv60 信頼60% S3'), eliteBadgeReloaded);

    // --- 共有URLでも同じ状態が復元される ---
    await page.click('[data-action="share"]');
    await page.waitForTimeout(100);
    const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
    const page2 = await context.newPage();
    await page2.goto(shareUrl, { waitUntil: 'networkidle' });
    await page2.waitForTimeout(300);
    const eliteBadgeShared = await tileTitle(page2, 0);
    ok('shared URL restores elite/level/trust', eliteBadgeShared.includes(' E2 Lv60 信頼60% S3'), eliteBadgeShared);
    await page2.close();

    // --- 鼓舞ソース(濁心スカジ)にも同じ昇進/レベル/信頼度コントロールがある ---
    await openBuffs(page);
    await page.waitForTimeout(100);
    await page.locator('.chip[data-action="toggle-inspire-source"][data-source-id="skadi2"]').click();
    await page.waitForTimeout(100);
    const sourceCard = page.locator('.inspire-source-card[data-source-id="skadi2"]');
    ok('inspire source card has its own elite/level/trust controls',
      (await sourceCard.locator('select[data-field="elite"]').count()) === 1 &&
        (await sourceCard.locator('input[data-field="level"]').count()) === 1 &&
        (await sourceCard.locator('input[data-field="trust"]').count()) === 1);
  } catch (e) {
    fail++;
    console.log(`FAIL  elite/level/trust scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_elite_level_trust.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// スキルLv(SLv1〜7+特化1〜3)コントロール。
// row-formula の2行目("→ 実ダメ ... = <b>合計</b> ...")から合計ダメージを取り出す。
// テキスト中に"="が複数回出る(1行目のfinal算出にも"="がある)ので、最後の"="の後の数値を使う。
function lastEqualsNumber(text) {
  const matches = [...text.matchAll(/=\s*([\d,]+)/g)];
  return Number(matches[matches.length - 1][1].replace(/,/g, ''));
}

async function runSkillLevelScenario(browser, baseUrl) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    await addOperator(page, 'Ash', '400%');
    const skillLevelSelect = page.locator('.row-expanded select[data-field="skillLevel"]');
    const eliteSelect = page.locator('.row-expanded select[data-field="elite"]');

    // --- 既定値: 特化3(10) ---
    ok('skill level select appears on the expanded row', (await skillLevelSelect.count()) === 1);
    ok('default skill level is 特化3 (value 10)', (await skillLevelSelect.inputValue()) === '10', await skillLevelSelect.inputValue());
    const selectedLabel = await skillLevelSelect.locator('option:checked').innerText();
    ok('default skill level label reads 特化3', selectedLabel === '特化3', selectedLabel);

    const formulaAtLv10 = await page.locator('.row-formula').innerText();
    const totalAtLv10 = lastEqualsNumber(formulaAtLv10);

    // --- スキルLvを下げると倍率(400%バリアントのnot_hitwall_scale)が下がり、合計も下がる ---
    await skillLevelSelect.selectOption('1');
    await page.waitForTimeout(100);
    await openAuto(page);
    const multiplierInput = page.locator('.row-expanded input[data-field="multiplier"]');
    ok('lowering skill level to SLv1 re-snaps the multiplier input to 300% (400% variant at L1)',
      (await multiplierInput.inputValue()) === '300', await multiplierInput.inputValue());
    const formulaAtLv1 = await page.locator('.row-formula').innerText();
    const totalAtLv1 = lastEqualsNumber(formulaAtLv1);
    ok('total damage decreases when skill level is lowered (lower multiplier)', totalAtLv1 < totalAtLv10, `${totalAtLv10} -> ${totalAtLv1}`);

    // --- FK対象を切り替えてもスキルLvは保たれる(バリアント違い400%→800%。別スキルへの
    //     切り替えは末尾のウァン(S2→S3)で確認する) ---
    await selectEntryByLabel(page, '800%');
    await page.waitForTimeout(100);
    ok('switching to another variant of the same skill keeps the skill level (SLv1)',
      (await skillLevelSelect.inputValue()) === '1', await skillLevelSelect.inputValue());
    ok('the 800% variant at SLv1 re-snaps the multiplier to 600% (hitwall_scale L1)',
      (await multiplierInput.inputValue()) === '600', await multiplierInput.inputValue());
    await selectEntryByLabel(page, '400%');
    await page.waitForTimeout(100);

    // --- 昇進不足で特化を選ぶと警告が出る(計算は続行される) ---
    await eliteSelect.selectOption('0');
    await page.waitForTimeout(100);
    await skillLevelSelect.selectOption('8');
    await page.waitForTimeout(100);
    const warningText = (await page.locator('.row-expanded .special-hint').allInnerTexts()).join(' / ');
    ok('warning shown when 特化1 is selected at E0 (特化 needs E2)', warningText.includes('特化は昇進2で解放'), warningText);

    await eliteSelect.selectOption('2');
    await page.waitForTimeout(100);
    await skillLevelSelect.selectOption('7');
    await page.waitForTimeout(100);

    // --- 札のtitleに非既定のスキルLvが付け足される ---
    await page.waitForTimeout(100);
    const eliteBadgeText = await tileTitle(page, 0);
    ok('tile title appends skill level when not 特化3 (e.g. "SLv7")', eliteBadgeText.includes(' SLv7 '), eliteBadgeText);

    // --- リロードしてもスキルLvが保持される ---
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const eliteBadgeReloaded = await tileTitle(page, 0);
    ok('skill level survives reload', eliteBadgeReloaded.includes(' SLv7 '), eliteBadgeReloaded);

    // --- 共有URLでも同じ状態が復元される ---
    await page.click('[data-action="share"]');
    await page.waitForTimeout(100);
    const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
    const page2 = await context.newPage();
    await page2.goto(shareUrl, { waitUntil: 'networkidle' });
    await page2.waitForTimeout(300);
    const eliteBadgeShared = await tileTitle(page2, 0);
    ok('shared URL restores skill level', eliteBadgeShared.includes(' SLv7 '), eliteBadgeShared);
    await page2.close();

    // --- 鼓舞ソース(濁心スカジ)にもスキルLvセレクトがある ---
    await openBuffs(page);
    await page.waitForTimeout(100);
    await page.locator('.chip[data-action="toggle-inspire-source"][data-source-id="skadi2"]').click();
    await page.waitForTimeout(100);
    const sourceCard = page.locator('.inspire-source-card[data-source-id="skadi2"]');
    const sourceSkillLevelSelect = sourceCard.locator('select[data-field="skillLevel"]');
    ok('inspire source card has its own skill level select', (await sourceSkillLevelSelect.count()) === 1);
    ok('inspire source default skill level is 特化3 (value 10)', (await sourceSkillLevelSelect.inputValue()) === '10');

    const resultAtLv10 = (await sourceCard.locator('.inspire-result').innerText()).trim();
    await sourceSkillLevelSelect.selectOption('1');
    await page.waitForTimeout(100);
    const resultAtLv1 = (await sourceCard.locator('.inspire-result').innerText()).trim();
    ok('changing the inspire source skill level changes its result', resultAtLv1 !== resultAtLv10, `${resultAtLv10} -> ${resultAtLv1}`);
    // 鼓舞ソースのスキルを切り替えてもスキルLvは保たれる
    await sourceCard.locator('select[data-field="skillNum"]').selectOption('3');
    await page.waitForTimeout(100);
    ok('switching the inspire source skill keeps its skill level (SLv1)',
      (await page.locator('.inspire-source-card[data-source-id="skadi2"] select[data-field="skillLevel"]').inputValue()) === '1');

    // --- 別スキルのFK対象へ切り替えてもスキルLvは保たれる(ウァン S2→S3。オーナー実機報告) ---
    await addOperator(page, 'ウァン', 'S2');
    const wanSkillLevel = page.locator('.row-expanded select[data-field="skillLevel"]');
    await wanSkillLevel.selectOption('7');
    await page.waitForTimeout(100);
    await selectEntryByLabel(page, 'S3');
    await page.waitForTimeout(100);
    ok('switching the FK target to a different skill (ウァン S2→S3) keeps the skill level (SLv7)',
      (await wanSkillLevel.inputValue()) === '7', await wanSkillLevel.inputValue());
  } catch (e) {
    fail++;
    console.log(`FAIL  skill level scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_skill_level.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

// ウァン S3: Hit数欄の代わりに碁石盤が出て、置き方から総ダメージを出す。
// 盤面はオーナー確認のもの(術耐性50で41,012)。中央の敵マスは赤で、押しても置けない。
async function runStoneBoardScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });
    await page.locator('#enemy-res').fill('50');
    await addOperator(page, 'ウァン', 'S3');

    const cell = (n) => page.locator(`.row-expanded [data-action="toggle-stone"][data-cell="${n}"]`);
    const formula = () => page.locator('.row-expanded .row-formula').innerText();
    ok('stone board has 24 buttons and the red tile', (await page.locator('.row-expanded [data-action="toggle-stone"]').count()) === 24
      && (await page.locator('.row-expanded .stone-red-tile').count()) === 1);
    ok('hits input is replaced by the board', (await page.locator('.row-expanded [data-field="hits"]').count()) === 0);
    const redTileBg = await page.locator('.row-expanded .stone-red-tile').evaluate((el) => getComputedStyle(el).backgroundColor);
    ok('red tile is filled red', redTileBg === 'rgb(217, 58, 58)', redTileBg);
    ok('red tile is labelled', (await page.locator('.row-expanded .stone-red-tile').innerText()).trim() === '赤マス');
    ok('red tile is not a button', (await page.locator('.row-expanded button.stone-red-tile').count()) === 0);
    const clearBg = await page.locator('.row-expanded .stone-clear').evaluate((el) => getComputedStyle(el).backgroundColor);
    ok('clear button follows the dark theme', clearBg === 'rgba(0, 0, 0, 0)', clearBg);
    ok('empty board explains why there is no damage', (await formula()).includes('発動する碁石がありません'));

    for (const n of [2, 6, 7, 8, 10, 11, 13, 14, 16, 17, 18, 22]) await cell(n).click();
    const text = await formula();
    ok('owner board total is 41,012', text.includes('41,012'), text);
    ok('formula shows both stack groups', text.includes('2スタック') && text.includes('3スタック') && text.includes('実効術耐性11'), text);
    ok('stacks are drawn on the stones', (await cell(7).innerText()).trim() === '3' && (await cell(2).innerText()).trim() === '2');

    // 向かい合う2個は赤マスで切れるので未起動
    await page.locator('.row-expanded [data-action="clear-stones"]').click();
    await cell(11).click();
    await cell(13).click();
    ok('stones split by the red tile stay inactive', (await page.locator('.row-expanded .stone-idle').count()) === 2
      && (await formula()).includes('発動する碁石がありません'));

    // 角の碁石は線の数にだけ入る
    await page.locator('.row-expanded [data-action="clear-stones"]').click();
    for (const n of [0, 1, 2]) await cell(n).click();
    ok('out-of-range stones only count for the line', (await page.locator('.row-expanded .stone-line').count()) === 2
      && (await page.locator('.row-expanded .stone-fire').count()) === 1);

    // リロードしても盤面が残る
    await page.waitForTimeout(600);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    ok('board survives reload', (await page.locator('.row-expanded .stone-fire').count()) === 1);

    // S2には盤面が出ない
    await selectEntryByLabel(page, 'S2');
    await page.waitForTimeout(100);
    ok('other skills keep the hits input', (await page.locator('.row-expanded .stone-board').count()) === 0
      && (await page.locator('.row-expanded [data-field="hits"]').count()) === 1);
  } catch (e) {
    fail++;
    console.log(`FAIL  stone board scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
  } finally {
    await context.close();
  }
}

// 「ホルン」を行に追加すると、そのオペレーターをsourceに持つ条件付きバフ「ホルン」
// (素質「軍事要塞」)が自動でONになり、育成設定(昇進/潜在/モジュール)はカード自身の
// セレクトではなく行の設定にリンクされることを検証する。手動でOFFにした後は行の他
// フィールド変更で再ONにならないこと・行を削除するとカードが自分のセレクトに戻ること・
// リロード後もリンク表示が保たれることも確認する。
// 注: ホルンのモジュールはX(素質「軍事要塞」を強化。Lv3で+31%)とY(素質は強化しないが
// ATK自体はXより高い)の2種がある。汎用の既定モジュールはATKが最大の方(Y)だが、ホルンは
// overrides.yamlの`default_module`でXを初期値にしている(実効ATKはXの方が高い)。そのため
// リンクの既定値は+31%で、Yへ切り替えると素質が強化されないベースE2の値(+23%)になる
// (「モジュールを選んでいてもこのバフには影響しない実効値」のケース)ことも確認する。
async function runLinkedBuffScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    const selectRowModuleByType = async (typeSuffix) => {
      await openRow(page, 0);
      const select = page.locator('.row-expanded select[data-field="moduleId"]');
      const options = await select.locator('option').all();
      for (const opt of options) {
        const label = (await opt.innerText()).trim();
        if (label.startsWith(`${typeSuffix} `)) {
          await select.selectOption(await opt.getAttribute('value'));
          return;
        }
      }
      throw new Error(`module option starting with ${typeSuffix} not found`);
    };

    // --- ホルンを追加すると「ホルン」バフが自動でONになる(行は追加直後から展開状態) ---
    await addOperator(page, 'ホルン', null);
    await page.waitForSelector('.row-expanded', { timeout: 5000 });
    await fillEnemy(page, '#enemy-hp', '100');
    await fillEnemy(page, '#enemy-def', '0');
    await page.waitForTimeout(150);
    await openBuffs(page);
    const hornChip = page.locator('.chip[data-buff-id="horn"]');
    ok('adding a ホルン row auto-enables the ホルン buff chip',
      (await hornChip.getAttribute('aria-pressed')) === 'true');
    const hornCard = page.locator('.cond-source-card[data-buff-id="horn"]');
    ok('ホルン buff card is visible (ON)', (await hornCard.count()) === 1);
    const hornHintText = (await hornCard.locator('.special-hint').innerText()).trim();
    ok('buff card shows "FK行（ホルン）の設定を使用" instead of axis selects',
      hornHintText.includes('FK行（ホルン）の設定を使用'), hornHintText);
    ok('linked buff card has no elite/potential/module selects of its own',
      (await hornCard.locator('select[data-field="elite"]').count()) === 0 &&
      (await hornCard.locator('select[data-field="potential"]').count()) === 0 &&
      (await hornCard.locator('select[data-field="moduleId"]').count()) === 0);
    const hornValueDefault = (await hornCard.locator('.cond-source-value').innerText()).trim();
    ok('ホルン row defaults to module X (overrides default_module) and the buff resolves to +31%',
      hornValueDefault === '+31%', hornValueDefault);

    // --- 行のモジュールをYへ切り替えると、素質「軍事要塞」は強化されず+23%になる ---
    const totalAtModuleX = (await page.locator('#verdict-numbers').innerText()).trim();
    await selectRowModuleByType('Y');
    await page.waitForTimeout(150);
    await openBuffs(page);
    const hornValueModuleY = (await hornCard.locator('.cond-source-value').innerText()).trim();
    ok('switching the row module to Y changes the linked buff value to +23%', hornValueModuleY === '+23%', hornValueModuleY);
    const totalAtModuleY = (await page.locator('#verdict-numbers').innerText()).trim();
    ok('switching the row module also changes the overall verdict total',
      totalAtModuleX !== totalAtModuleY, { totalAtModuleX, totalAtModuleY });
    await selectRowModuleByType('X');
    await page.waitForTimeout(150);

    // --- 行の昇進をE1に落とすと、モジュール未装備扱い(昇進2未満)になりベースE1の値(+13%)になる ---
    await openRow(page, 0);
    await page.locator('.row-expanded select[data-field="elite"]').selectOption('1'); // E1
    await page.waitForTimeout(150);
    await openBuffs(page);
    const hornValueE1 = (await hornCard.locator('.cond-source-value').innerText()).trim();
    ok('dropping the row elite to E1 changes the linked buff value to +13% (module unusable below E2)',
      hornValueE1 === '+13%', hornValueE1);

    // --- ユーザーが手動でOFFにした後は、行の他フィールド変更で再ONにならない ---
    await hornChip.click();
    await page.waitForTimeout(100);
    ok('turning the buff off manually works', (await hornChip.getAttribute('aria-pressed')) === 'false');
    await openRow(page, 0);
    await page.locator('.row-expanded select[data-field="elite"]').selectOption('2'); // 昇進を戻す
    await page.waitForTimeout(150);
    await openBuffs(page);
    ok('changing a row field again does not re-enable the manually-disabled buff (auto-on fires once)',
      (await hornChip.getAttribute('aria-pressed')) === 'false');

    // --- 行を削除すると、カードは自分のセレクトに戻る(リンク解除) ---
    await hornChip.click(); // 再度ON(削除後の比較用)
    await page.waitForTimeout(100);
    await page.waitForTimeout(100);
    await openRow(page, 0);
    await page.locator('[data-action="del-row"]').click();
    await page.waitForTimeout(100);
    await openBuffs(page);
    const hornCardAfterRemove = page.locator('.cond-source-card[data-buff-id="horn"]');
    ok('after removing the ホルン row, the card no longer shows the linked hint',
      (await hornCardAfterRemove.locator('.special-hint').count()) === 0);
    ok('after removing the ホルン row, the card shows its own elite/potential selects again',
      (await hornCardAfterRemove.locator('select[data-field="elite"]').count()) === 1 &&
      (await hornCardAfterRemove.locator('select[data-field="potential"]').count()) === 1);

    // --- 状態はlocalStorageで永続化される(リロード後もリンク表示が保たれる) ---
    await addOperator(page, 'ホルン', null);
    await page.waitForTimeout(500); // 保存のデバウンス(300ms)より長く待つ
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    await openBuffs(page);
    const hornCardReloaded = page.locator('.cond-source-card[data-buff-id="horn"]');
    const hornHintReloaded = (await hornCardReloaded.locator('.special-hint').innerText()).trim();
    ok('after reload, the ホルン row + linked buff are both restored',
      hornHintReloaded.includes('FK行（ホルン）の設定を使用'), hornHintReloaded);
  } catch (e) {
    fail++;
    console.log(`FAIL  linked-buff scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_linked_buff.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

async function runDatalistPickScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });
    await page.click('#add-row-btn');
    await page.waitForTimeout(50);
    const nameInput = page.locator('[data-field="opName"]');

    // --- 手打ちで名前が完全一致しただけでは確定しない(blur/Enterを待つ) ---
    await nameInput.focus();
    await page.keyboard.type('Ash');
    await page.waitForTimeout(100);
    ok('typing an exact operator name does not confirm the row yet',
      (await page.locator('select[data-field="entryIdx"]:not([disabled])').count()) === 0);

    // --- datalistのサジェスト選択(insertReplacementText)は即確定する ---
    // (ネイティブのdatalistポップアップはPlaywrightから操作できないので、選択時に
    // ブラウザが投げるのと同じInputEventを直接投げて模擬する)
    await nameInput.evaluate((el) => {
      el.value = 'ホルン';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
    });
    await page.waitForTimeout(100);
    ok('picking a datalist suggestion confirms the row immediately',
      (await page.locator('select[data-field="entryIdx"]:not([disabled])').count()) === 1
        && (await page.locator('[data-field="opName"]').inputValue()) === 'ホルン');
    ok('focus stays on the operator name input after the pick',
      await page.evaluate(() => document.activeElement && document.activeElement.dataset.field === 'opName'));
  } finally {
    await context.close();
  }
}

// 混合スキル(物理+術。ホルンS2)。FK対象の選択肢が「物理+術」1つにまとまっていること、
// パーツ欄が2ブロック(見出し=物理/術)出ること、共通のHit数を打鍵で変えると合計
// (式表示の"合計 = N")が更新されること、昇進を変えると両パーツ(共有ATK)に効くことを検証する。
async function runMixedSkillPartsScenario(browser, baseUrl) {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    await page.waitForSelector('#add-row-btn', { timeout: 5000 });

    // --- FK対象の選択肢は「物理」「術」の2つではなく「物理+術」1つにまとまっている ---
    await addOperator(page, 'ホルン', '物理+術');
    const entryLabels = await page.locator('.row-expanded select[data-field="entryIdx"] option').allTextContents();
    const s2Labels = entryLabels.filter((l) => l.includes('テンペストオーダー'));
    ok('Horn S2 has exactly one FK target option (merged 物理+術, not two separate variants)',
      s2Labels.length === 1 && s2Labels[0].includes('物理+術'), entryLabels);

    await fillEnemy(page, '#enemy-hp', '100');
    await fillEnemy(page, '#enemy-def', '0');
    await page.waitForTimeout(150);

    // --- パーツ欄が2ブロック(見出し=物理/術)出る。倍率候補セレクトは出ない ---
    await openAuto(page);
    const partBlocks = page.locator('.row-expanded .row-part-block');
    ok('two damage-part blocks are rendered', (await partBlocks.count()) === 2);
    const headings = await page.locator('.row-expanded .row-part-heading').allInnerTexts();
    ok('part headings are 物理/術', JSON.stringify(headings) === JSON.stringify(['物理', '術']), headings);
    ok('multiplier-candidate select is hidden for parts entries',
      (await page.locator('.row-expanded select[data-field="multiplierCandidate"]').count()) === 0);

    // --- ダメージ種別はパーツ見出しで自明なので選ばせない ---
    ok('damage-type select is hidden for parts entries',
      (await page.locator('.row-expanded select[data-field="dmgType"]').count()) === 0);

    // --- Hit数は全パーツ共通の1欄だけ。打鍵で変えると合計(式表示の"合計 = N")が更新される ---
    const hitsInputs = page.locator('.row-expanded input[data-field="hits"]');
    ok('exactly one shared hits input (no per-part hits)', (await hitsInputs.count()) === 1);
    ok('the shared hits input has no data-part attribute',
      (await page.locator('.row-expanded input[data-field="hits"][data-part]').count()) === 0);
    const damageBeforeHits = lastEqualsNumber(await page.locator('.row-formula').innerText());
    await hitsInputs.fill('');
    await hitsInputs.pressSequentially('9');
    await page.waitForTimeout(150);
    const damageAfterHits = lastEqualsNumber(await page.locator('.row-formula').innerText());
    ok('typing into the shared hits field updates the combined total', damageAfterHits > damageBeforeHits, `${damageBeforeHits} -> ${damageAfterHits}`);
    const formulaAfterHits = await page.locator('.row-formula').innerText();
    ok('both part lines use the shared hit count (×9Hit twice)',
      (formulaAfterHits.match(/× 9Hit/g) || []).length === 2, formulaAfterHits);

    // --- 昇進を変えると両パーツ(共有ATK)に効く ---
    await page.locator('.row-expanded select[data-field="elite"]').selectOption('1'); // E2 -> E1
    await page.waitForTimeout(150);
    const damageAfterElite = lastEqualsNumber(await page.locator('.row-formula').innerText());
    ok('lowering elite changes the combined total (shared atk affects both parts)',
      damageAfterElite !== damageAfterHits, `${damageAfterHits} -> ${damageAfterElite}`);
    const formulaText = await page.locator('.row-formula').innerText();
    ok('formula shows per-part lines (物理/術) plus a combined total (合計)',
      formulaText.includes('物理') && formulaText.includes('術') && formulaText.includes('合計'), formulaText);
  } catch (e) {
    fail++;
    console.log(`FAIL  mixed-skill-parts scenario unexpected exception -> ${e && e.stack ? e.stack : e}`);
    try {
      const shotPath = path.join(HERE, 'e2e_fail_mixed_skill_parts.png');
      await page.screenshot({ path: shotPath, fullPage: true });
      console.log(`  screenshot saved: ${shotPath}`);
    } catch (shotErr) {
      console.log(`  screenshot failed: ${shotErr}`);
    }
  } finally {
    await context.close();
  }
}

/* ========================================================================= *
 * main
 * ========================================================================= */
let serverProc = null;
async function runStagePickerScenario(browser, baseUrl) {
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const pageErrors = [];
  const requests = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('request', (r) => requests.push(r.url()));
  const enemyValues = async () => [await page.inputValue('#enemy-hp'), await page.inputValue('#enemy-def'), await page.inputValue('#enemy-res')].join('/');
  const candidates = page.locator('[data-action="pick-stage"]');
  const enemies = page.locator('[data-action="pick-enemy"]');
  const picked = page.locator('#stage-picked');

  try {
    await page.setViewportSize({ width: 420, height: 900 });
    await openBaseForm(page, baseUrl + '/FrameKillCalculator', { waitUntil: 'networkidle' });
    ok('stage: list is not fetched before the field is touched', !requests.some((u) => u.includes('stages.json')));

    // --- 検索 → Enter で先頭の候補 ---
    await page.locator('#stage-query').pressSequentially('5-10');
    await candidates.first().waitFor();
    const first = await candidates.first().innerText();
    ok('stage: exact code comes first with its difficulties', first.includes('5-10 長夜の黎明') && first.includes('通常 / 強襲'), first);
    ok('stage: typing keeps the text', (await page.inputValue('#stage-query')) === '5-10');
    await page.locator('#stage-query').press('Enter');
    await enemies.first().waitFor();
    ok('stage: picking a stage alone does not change the enemy', (await enemyValues()) === '0/0/0', await enemyValues());
    const listed = await enemies.evaluateAll((els) => els.map((el) => ({ last: !!el.closest('.is-last'), text: el.innerText })));
    ok('stage: the last enemies of the waves come first with a mark, then bosses',
      listed[0].last && listed[0].text.includes('最後') && listed.find((e) => !e.last).text.includes('ボス')
        && listed.findIndex((e) => !e.last) === listed.filter((e) => e.last).length, JSON.stringify(listed));

    // --- 敵を選ぶ → 難度を変える ---
    await fillEnemy(page, '#enemy-hp', '1');
    await page.locator('#enemy-debuffs summary').click();
    await page.fill('[data-role="enemy"][data-field="defFlat"]', '100');
    await enemies.filter({ hasText: 'メフィスト' }).click();
    ok('stage: picked enemy fills hp/def/res', (await enemyValues()) === '28000/200/60', await enemyValues());
    ok('stage: debuffs are kept', (await page.inputValue('[data-role="enemy"][data-field="defFlat"]')) === '100');
    ok('stage: list closes after picking', (await enemies.count()) === 0);
    await page.locator('[data-action="stage-difficulty"]', { hasText: '強襲' }).click();
    await picked.getByText('HP×1.5×3').waitFor();
    ok('stage: changing difficulty keeps the enemy and swaps the values', (await enemyValues()) === '126000/500/60', await enemyValues());
    ok('stage: verdict uses the picked hp', (await page.locator('#verdict-numbers').innerText()).includes('126,000'));

    ok('stage: the enemy plate shows the stage and the enemy name', (await page.locator('.plate-name').innerText()) === '5-10 メフィスト', await page.locator('.plate-name').innerText());

    // --- 手で直す → 戻す ---
    ok('stage: no edited badge right after picking', (await picked.locator('.badge-changed').count()) === 0);
    await fillEnemy(page, '#enemy-hp', '');
    await page.locator('#enemy-hp').pressSequentially('100000');
    ok('stage: editing shows the badge without breaking typing',
      (await picked.locator('.badge-changed').count()) === 1 && (await page.inputValue('#enemy-hp')) === '100000');
    await page.click('[data-action="reset-enemy"]');
    ok('stage: reset restores the picked values', (await enemyValues()) === '126000/500/60' && (await picked.locator('.badge-changed').count()) === 0, await enemyValues());

    // --- 共有 URL・再読み込み ---
    await page.click('#share-url-btn');
    await page.locator('.toast').filter({hasText:'URLをコピーしました'}).waitFor();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    const other = await context.newPage();
    await other.goto(url, { waitUntil: 'networkidle' });
    await openEnemy(other);
    await other.locator('#stage-picked').getByText('メフィスト').waitFor();
    ok('stage: shared url restores the enemy name and the difficulty',
      (await other.locator('[data-action="stage-difficulty"][aria-pressed="true"]').innerText()) === '強襲');
    await other.close();
    await page.route('**/stage.json*', (r) => r.abort());
    await page.waitForTimeout(500);
    await page.reload({ waitUntil: 'networkidle' });
    ok('stage: values survive even if the stage cannot be fetched', (await enemyValues()) === '126000/500/60', await enemyValues());
    await page.unroute('**/stage.json*');
    await openEnemy(page);

    // --- 同じ番号・名前で中身の違うステージ、敵が多いステージ ---
    await page.fill('#stage-query', 'TN-4 理念の戦');
    await candidates.first().waitFor();
    const same = await candidates.allInnerTexts();
    ok('stage: same-named different stages show their ids', same.length > 1 && same.every((t) => t.includes('act1bossrush_')), same.join(' | '));
    await page.fill('#stage-query', 'IG-S-4');
    await candidates.first().click();
    await enemies.first().waitFor();
    ok('stage: long enemy list is cut to 10 besides the last enemies', (await page.locator('li:not(.is-last) > [data-action="pick-enemy"]').count()) === 10);
    const cut = await enemies.count();
    await page.click('[data-action="show-all-enemies"]');
    ok('stage: "もっと見る" shows the rest', (await enemies.count()) > cut, await enemies.count());
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok('stage: no horizontal scroll at 420px', overflow <= 0, overflow);

    // --- 選択を外しても値は残る ---
    await page.click('[data-action="clear-stage"]');
    ok('stage: clearing keeps the values', (await enemyValues()) === '126000/500/60' && (await picked.innerText()).trim() === '', await enemyValues());
    ok('stage: no page errors', pageErrors.length === 0, pageErrors.join('\n'));
  } finally {
    await context.close();
  }
}

async function runSkillCatalogScenario(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  const field = (name) => page.locator(`.row-expanded [data-role="row"][data-field="${name}"]`);
  const value = (name) => field(name).inputValue();
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator');
    await page.waitForSelector('#add-row-btn');
    await addOperator(page, 'シルバーアッシュ', '真銀斬');
    ok('non-FK skill has self ATK and does not multiply by target count',
      await value('selfPct') === '200' && await value('hits') === '1' && await page.locator('.row-fkinfo').count() === 0);
    await field('skillLevel').selectOption('7');
    ok('skill self ATK follows level', await value('selfPct') === '140');
    await field('slashMode').selectOption('add');
    await selectEntryByLabel(page, '通常攻撃');
    ok('basic attack clears self ATK but preserves slashes', await value('selfPct') === '0' && await value('slashMode') === 'add');
    await addOperator(page, 'アーミヤ', 'ソウルブースト');
    ok('Amiya S2 defaults to 8 attacks at M3', await value('hits') === '8' && await value('multiplier') === '60');
    await field('skillLevel').selectOption('1');
    ok('Amiya S2 restores hits and multiplier on level change', await value('hits') === '6' && await value('multiplier') === '33');
    await page.locator('.skill-info summary').click();
    const description = page.locator('.skill-info');
    await description.getByText(/33%.*6回連続攻撃/).waitFor({ timeout: 5000 });
    ok('skill description matches SLv1', (await description.innerText()).includes('SLv1'));
    await field('skillLevel').selectOption('10');
    ok('open skill description follows level changes', (await description.innerText()).includes('8回連続攻撃'));
    await addOperator(page, 'クルース', 'S1 ');
    ok('three star skill caps at Lv7', await value('skillLevel') === '7'
      && await field('skillLevel').locator('option').count() === 7 && await value('hits') === '2');
    await addOperator(page, 'パインコーン', 'S1 ');
    ok('Pinecone S1 uses fixed DEF ignore', await value('ignoreDef') === '250');
    await field('skillLevel').selectOption('1');
    ok('DEF ignore follows level', await value('ignoreDef') === '150');
    await selectEntryByLabel(page, '4回目以降');
    ok('switching skill clears DEF ignore', await value('ignoreDef') === '0');
    await field('skillLevel').selectOption('10');
    ok('Pinecone S2 stacked effect', await value('selfPct') === '120');
    await addOperator(page, 'チェン', '物理+術');
    ok('Chen S2 includes both parts', await field('multiplier').count() === 2 && await page.locator('.row-fkinfo').count() === 1);
    await field('skillLevel').selectOption('1');
    ok('both multipliers track skill level', await field('multiplier').nth(0).inputValue() === '330'
      && await field('multiplier').nth(1).inputValue() === '330');
    await selectEntryByLabel(page, 'S3 ');
    ok('switching from a mixed attack clears extra parts', await field('multiplier').count() === 1 && await value('hits') === '10');
    await addOperator(page, 'テキサス', 'S1 ');
    ok('DP recovery starts at zero hits', await value('hits') === '0');
    await addOperator(page, '血掟テキサス', 'S3 ');
    ok('Texas S3 landing uses 165% twice', await value('hits') === '2' && await value('multiplier') === '165');
    await selectEntryByLabel(page, '剣雨');
    ok('Texas S3 separate periodic part', await value('hits') === '1' && await value('multiplier') === '130'
      && await page.locator('.row-fkinfo').count() === 0);
    ok('skill view fits 375px', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const initialBuffs = await buffTileText(page);
    await addOperator(page, 'ズィマー', 'S1 ');
    ok('Zima S1 does not grant the S2 buff', await buffTileText(page) === initialBuffs);
    await selectEntryByLabel(page, 'S2 ');
    ok('Zima S2 grants its buff once', await buffTileText(page) !== initialBuffs && await value('selfPct') === '0');
    await selectEntryByLabel(page, 'S1 ');
    ok('leaving Zima S2 clears only its automatic buff', await buffTileText(page) === initialBuffs);
    ok('no skill page errors', errors.length === 0, errors);
  } finally {
    await page.close();
  }
}

async function runSlashScenario(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  const field = (name) => page.locator(`.row-expanded [data-role="row"][data-field="${name}"]`);
  const total = async () => Number((await page.locator('#verdict-numbers b, .verdict-pending .verdict-diff b').first().textContent()).replaceAll(',', ''));
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator');
    await page.waitForSelector('#add-row-btn');
    const catalog = await (await page.request.get(baseUrl + '/FrameKillCalculator/catalog.json')).json();
    verifySharedBuffs(catalog);
    verifyHitGroups(catalog);
    verifyPassiveGrowth(catalog);
    verifyEnemyStatus(catalog);
    ok('shared buffs: recipients, slash, inspire, stacking, links and old saves', true);
    const names = await page.locator('#operator-datalist option').evaluateAll((options) => options.map((o) => o.value));
    ok('all operators are selectable by distinct names', names.length === catalog.operators.length && new Set(names).size === names.length, names.length);
    // 実カタログ全件。FK固有の混合パーツや盤面が付与攻撃を重複させないことも確認。
    const enemy = { hp: 1, def: 1000, res: 50, defPct: 0, defFlat: 0, resFlat: 0, vulnPct: 0 };
    const bad = [];
    for (const op of catalog.operators) {
      const entries = attackEntries(op);
      for (const idx of [BASIC_ATTACK, ...entries.keys()]) {
        const base = makeDefaultRow(op, idx);
        const entry = entries[idx];
        const levels = entry?.skill ? entry.multiplierByLevel.map((_, i) => i + 1) : [base.skillLevel];
        for (const level of levels) {
          const row = entry?.skill ? { ...base, skillLevel: level, ...resolveEntryValues(entry, level),
            extraParts: makeDefaultExtraParts(entry, level) } : base;
          const own = computeTotal(catalog, [row], enemy).total;
          for (const slashMode of ['off', 'only', 'add']) {
            const v = { ...row, slashMode, slashCount: 2 };
            const r = computeTotal(catalog, [v], enemy).results[0];
            const { state } = dropStaleRows({ v: 1, enemy, rows: [v] }, catalog);
            // 旧ケルシーの素質2/Xだけは攻撃主体を子へ移行する。FKのキーと全モードの合計は不変。
            const moved = isSummonAttack(op,entry);
            const restored = state.rows[moved ? 1 : 0];
            const sameAttack = moved
              ? state.rows[0]?.opId === op.id && restored?.opId === op.summons[0].id && restored.entryKey === v.entryKey
              : restored?.entryIdx === idx;
            if (r.slashes.length !== (slashMode === 'off' ? 0 : 2) || !Number.isFinite(r.rowDamage)
              || r.ownDamage !== (slashMode === 'only' ? 0 : own)
              || !sameAttack || restored?.skillLevel !== level
              || computeTotal(catalog, state.rows, enemy).total !== r.rowDamage) bad.push([op.name, idx, level, slashMode]);
          }
        }
      }
    }
    ok('all basic, FK and skill attacks support slashes and restore correctly', bad.length === 0, JSON.stringify(bad));
    await addOperator(page, 'シルバーアッシュ');
    ok('basic attack has no FK metadata or skill level', await field('entryIdx').inputValue() === '-1'
      && await field('skillLevel').count() === 0 && await page.locator('.row-fkinfo').count() === 0);
    // 潜在6・X3のカリスマ+27%。領主Xの追加術10%は付与斬撃の参照値に含めない。
    const atk = (763 + 26 + 70) * 1.27;
    ok('basic physical hit and Lord X extra arts are separate', await total() === Math.round(atk * 1.1), await total());
    ok('no HP needed for damage total', (await page.locator('#verdict-text').innerText()).includes('ダメージ合計'));
    ok('basic physical attack has nonzero damage', atk > 0, atk);
    await field('slashMode').selectOption('only');
    ok('one granted slash, recipient ATK', await total() === Math.round(atk * 3.8), await total());
    await field('slashCount').selectOption('2');
    await fillEnemy(page, '#enemy-def', '1000');
    await fillEnemy(page, '#enemy-hp', '13200');
    await field('slashAtk1').fill('2000');
    await field('slashAtk2').fill('2000');
    ok('two hits pass exact HP check', await total() === 13200 && (await page.locator('#verdict-text').innerText()).includes('撃破できる'));
    await field('slashLevel').selectOption('1');
    await field('slashAtk2').fill('3000');
    ok('separate 33F/48F snapshots at Lv1', await total() === 8000 && (await page.locator('.slash-result').innerText()).includes('48F'));
    await field('slashMode').selectOption('add');
    await field('hits').fill('3');
    const combined = 8000 + (Math.max(atk * 0.05, atk - 1000) + atk * 0.1) * 3;
    ok('only recipient attack repeats', await total() === Math.round(combined), await total());
    ok('no horizontal overflow with slash controls', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('fkc-state-v1'))?.rows[0]?.hits === 3);
    const sharedUrl = await page.evaluate(() => location.href + '#state=' + window.LZString.compressToEncodedURIComponent(localStorage.getItem('fkc-state-v1')));
    await page.reload();
    await page.locator('.op-tile').first().click();
    ok('basic attack and slash survive reload', await field('slashAtk2').inputValue() === '3000' && await total() === Math.round(combined));
    await field('slashAtk2').fill('');
    await field('slashMode').selectOption('only');
    ok('empty snapshot returns to auto', await total() === 3000 + Math.round(Math.max(atk * 0.1, atk * 2 - 1000)));
    await field('slashMode').selectOption('off');
    ok('turning slashes off restores original hits', await field('hits').inputValue() === '3' && await page.locator('.slash-result').count() === 0);
    await page.goto('about:blank');
    await page.goto(sharedUrl);
    ok('shared URL restores mode, level and both snapshots', await field('slashMode').inputValue() === 'add'
      && await field('slashLevel').inputValue() === '1' && await field('slashAtk1').inputValue() === '2000'
      && await field('slashAtk2').inputValue() === '3000' && await total() === Math.round(combined));
    await addOperator(page, 'ホルン', '物理+術');
    await field('slashMode').selectOption('only');
    ok('mixed skill can also use slash only', await field('hits').count() === 0 && (await page.locator('.row-formula').innerText()).includes('斬撃 33F'));
    await selectEntryByLabel(page, '通常攻撃');
    ok('basic attack selectable alongside FK', await field('entryIdx').inputValue() === '-1' && await page.locator('.row-fkinfo').count() === 0);
    await addOperator(page, 'スルト', '通常攻撃');
    ok('arts fighter uses arts even though class is guard', await field('dmgType').inputValue() === 'arts');
    for (const name of ['シャイニング', 'ソラ']) {
      await addOperator(page, name, '手入力');
      const before = await total();
      ok(name + ' starts at zero hits', await field('hits').inputValue() === '0');
      await field('slashMode').selectOption('add');
      await field('slashAtk1').fill('2000');
      ok(name + ' adds a single physical slash without own damage', await total() === before + 6600);
    }
    ok('no slash page errors', errors.length === 0, errors);
  } finally {
    await page.close();
  }
}

async function runPassiveScenario(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 340, height: 910 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const field = (name) => page.locator(`.row-expanded [data-role="row"][data-field="${name}"]`);
  const toggle = (key) => page.locator(`input[data-passive="${key}"]`);
  const count = (key) => page.locator(`select[data-passive="${key}"]`);
  const total = async () => Number((await page.locator('#verdict-numbers b, .verdict-pending .verdict-diff b').first().textContent()).replaceAll(',', ''));
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator');
    await page.waitForSelector('#add-row-btn');
    await fillEnemy(page, '#enemy-def', '1000');
    await addOperator(page, '予願アンジェリーナ', '通常攻撃');
    ok('passives: physical floor and innate 30% arts', await total() === Math.round(869 * 0.35), await total());
    const openTrait = () => page.locator('.passive-group summary').first().click();
    const form = page.locator('form[data-group="trait"]');
    await openTrait();
    await form.locator('[name="stat"]').selectOption('atkFlat');
    await form.locator('input').fill('100');
    await fillEnemy(page, '#enemy-weight', '3');
    await fillEnemy(page, '#enemy-def', '1001');
    ok('passives: pending editor survives toggles and live enemy updates',
      await form.isVisible() && await form.locator('input').inputValue() === '100' &&
      await form.locator('select').inputValue() === 'atkFlat');
    await fillEnemy(page, '#enemy-def', '1000');
    await fillEnemy(page, '#enemy-weight', '4');
    await form.locator('button').first().click();
    ok('passives: manual adjustment to a read-only trait', await total() === Math.round(969 * 0.35), await total());
    await toggle('trait:custom').uncheck();
    ok('passives: manual adjustment can be switched off', await total() === Math.round(869 * 0.35), await total());
    await openTrait();
    await form.locator('[name="clear"]').click();
    ok('passives: manual adjustment can be removed', !await toggle('trait:custom').count());
    const target = page.locator('.passive-panel [data-action="focus-enemy"][data-target="weight"]');
    await target.click();
    ok('passives: weight comes from enemy settings', await page.locator('#enemy-weight:focus').count() === 1 &&
      !await toggle('talent1:extraArts').count());
    await page.fill('#enemy-weight', '3');
    ok('passives: weight condition replaces 30% with 45%', await total() === Math.round(869 * 0.5), await total());
    const flight = page.locator('[data-role="receiving"][data-buff-id="angelina_alter"]');
    await flight.check();
    ok('passives: airborne buffs both components', await total() === Math.round(869 * 1.18 * 0.5), await total());
    await field('slashMode').selectOption('only');
    ok('passives: slash inherits only ATK', await total() === Math.round(869 * 1.18 * 3.8 - 1000), await total());
    await field('slashMode').selectOption('off');
    await field('potential').selectOption('1');
    ok('passives: potential 1-2 applies 35% and 13%', await total() === Math.round(836 * 1.13 * 0.4), await total());
    await field('elite').selectOption('0');
    ok('passives: promotion locks both talents', await page.locator('.passive-group.is-locked').count() === 2 && !await flight.count());
    await field('elite').selectOption('2');
    ok('passives: choices return on promotion', (await target.innerText()).includes('35%') && await flight.isChecked());
    await page.click('[data-action="dup-row"]');
    await flight.uncheck();
    await openRow(page, 0);
    ok('passives: duplicate is independent', await flight.isChecked());
    await addOperator(page, 'ウルピアヌス', '錨');
    await count('talent2:atkFlat').selectOption('8');
    await toggle('talent2:atkFlat').uncheck();
    await toggle('talent2:atkFlat').check();
    ok('passives: re-enabling restores previous stacks', await count('talent2:atkFlat').inputValue() === '8');
    ok('passives: module Y3 eight kills before skill bonus', (await page.locator('.passive-result').innerText()).includes('7,733'));
    await field('moduleLv').selectOption('1');
    ok('passives: Y1 uses base 30 instead of 38', (await page.locator('.passive-result').innerText()).includes('7,322'), await page.locator('.passive-result').innerText());
    await field('level').fill('59');
    ok('passives: below module unlock, module effects disappear live', !await toggle('trait:damageScale').count());
    await field('level').fill('60');
    ok('passives: module effect returns at Lv60', await toggle('trait:damageScale').count() === 1);
    await toggle('trait:damageScale').check();
    const before = await total();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('fkc-state-v1'))?.rows[2]?.passiveSettings?.['trait:damageScale'] === 1);
    const url = await page.evaluate(() => location.href + '#state=' + window.LZString.compressToEncodedURIComponent(localStorage.getItem('fkc-state-v1')));
    await page.goto('about:blank');
    await page.goto(url);
    await page.waitForSelector('.op-tile');
    if (!await count('talent2:atkFlat').count()) await openRow(page, 2);
    ok('passives: URL restores stacks, toggles and totals', await count('talent2:atkFlat').inputValue() === '8'
      && await toggle('trait:damageScale').isChecked() && await total() === before);
    await addOperator(page, 'エイヤフィヤトラ', '通常攻撃');
    const linked = page.locator('.passive-link[data-buff-id="aya"]');
    const on = await total();
    await linked.click();
    ok('passives: global talent is linked and counted once', await linked.getAttribute('aria-pressed') === 'false' && (await total()) < on);
    await linked.click();
    ok('passives: no double counting after reactivation', await total() === on);
    await addOperator(page, '聖約イグゼキュター', 'S1');
    await field('moduleId').selectOption('uniequip_002_excu2');
    await toggle('talent1:extraHit').check();
    const followup = await page.locator('.row-formula').innerText();
    ok('passives: extra 300 DEF ignore is restricted to the follow-up hit', followup.includes('実効防御600') && followup.includes('実効防御300'));
    await addOperator(page, 'ゴールデングロー', 'S3');
    await count('trait:units').selectOption('3');
    await count('trait:drone').selectOption('5');
    const drone = await page.locator('.row-formula').innerText();
    ok('passives: Goldenglow S3 attacks with drones only', drone.includes('浮遊ユニット') && drone.includes('× 3Hit') && !drone.includes('合計 ='));
    await addOperator(page, 'ムリナール', '通常攻撃');
    await selectEntryByLabel(page, 'S3');
    await count('trait:wait').selectOption('40');
    await count('trait:kills').selectOption('2');
    ok('passives: Mlynar wait and S3 kills', (await page.locator('.row-formula').innerText()).includes('素質・特性360%'));
    ok('passives: no overflow on narrow screens', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    ok('passives: no page errors', errors.length === 0, errors);
  } finally {
    await page.close();
  }
}

async function runSharedBuffScenario(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 340, height: 870 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const globalChip = (id) => page.locator(`[data-action="toggle-global-buff"][data-buff-id="${id}"]`);
  const search = page.locator('#buff-search');
  const status = () => page.locator('.row-conditional-status').innerText();
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  try {
    await openBaseForm(page, baseUrl + '/FrameKillCalculator');
    await page.waitForSelector('#add-row-btn');
    await addOperator(page, 'クロージャ', '通常攻撃');
    await addOperator(page, '予願アンジェリーナ', '通常攻撃');
    const fly = page.locator('[data-role="receiving"][data-buff-id="angelina_alter"]');
    ok('ground: Rhodes only', !(await fly.isChecked()) && (await status()).includes('クロージャ +8%') && !(await status()).includes('予願'));
    await fly.check();
    ok('air: Rhodes and airborne together', (await status()).includes('予願アンジェリーナ +18%') &&
      (await page.locator('.passive-result b').innerText()) === '1,095', await status());
    await addOperator(page, 'コントレイル', '通常攻撃');
    const ctrail = page.locator('input[data-passive="talent1:attackScale"]');
    ok('Contrail has one linked flight control', await ctrail.count() === 1 && !await fly.count());
    await ctrail.check();
    ok('Contrail airborne enables the allied talent without Rhodes', (await status()).includes('予願') && !(await status()).includes('クロージャ'));
    await page.locator('select[data-role="row"][data-field="elite"]').selectOption('0');
    await fly.check();
    ok('Contrail at E0 can receive the buff even without the personal talent', (await status()).includes('予願'));
    await addOperator(page, 'Ash', '通常攻撃');
    ok('unrelated operator has no airborne control or Rhodes buff', !await fly.count() && !await page.locator('.row-conditional-status').count());
    await openBuffs(page);
    await search.fill('ろどす');
    ok('search matches recipient in hiragana', await globalChip('closure').isVisible() && !await globalChip('angelina_alter').isVisible());
    await globalChip('closure').click();
    ok('search survives a full redraw', await search.inputValue() === 'ろどす' && !await globalChip('angelina_alter').isVisible());
    await search.fill('離陸');
    ok('search finds just airborne buff', await globalChip('angelina_alter').isVisible() &&
      await page.locator('[data-action="toggle-global-buff"]:visible').count() === 1);
    await search.fill('"><svg id="bad">');
    ok('unmatched search is plain text', !await page.locator('#bad').count() && await page.locator('#buff-search-result').textContent() === '該当なし');
    await search.fill('鼓舞');
    const heidi = page.locator('[data-action="toggle-inspire-source"][data-source-id="heidi"]');
    ok('inspire filter lists all five sources', await page.locator('[data-action="toggle-inspire-source"]:visible').count() >= 5);
    await heidi.click();
    await search.fill('ハイディ');
    ok('Heidi inspire activates linked S1 talent', (await globalChip('heidi_s1').getAttribute('aria-pressed')) === 'true' &&
      (await page.locator('.cond-source-card[data-buff-id="heidi_s1"]').innerText()).includes('鼓舞（ハイディ）'));
    await heidi.click();
    ok('removing the inspire source clears its automatic talent', await globalChip('heidi_s1').getAttribute('aria-pressed') === 'false');
    await search.fill('脆弱');
    await globalChip('suzuran_weak').click();
    await page.locator('[data-buff-id="suzuran_weak"][data-field="scaleOn"]').check();
    ok('Suzuran S3 doubles the increase only', await page.locator('.cond-source-card[data-buff-id="suzuran_weak"] .cond-source-value').innerText() === '脆弱+50%');
    await search.fill('');
    ok('all buff groups fit the narrow layout', await noOverflow());
    await page.waitForTimeout(420);
    await page.reload();
    await page.waitForSelector('#add-row-btn');
    await openRow(page, 1);
    ok('reload preserves selected recipient and explicit OFF', await fly.isChecked() &&
      (await status()).includes('予願') && !(await status()).includes('クロージャ') && (await status()).includes('脆弱+50%'));
    await page.locator('select[data-field="slashMode"]').selectOption('add');
    ok('the slash formula includes the effective enemy modifier', (await page.locator('.row-formula').innerText()).includes('1.5（敵側補正）'));
    ok('shared buffs have no page errors', errors.length === 0, errors);
  } finally {
    await page.close();
  }
}

let browser = null;
let cleanedUp = false;
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (serverProc && serverProc.pid) killProcessTree(serverProc.pid);
}
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  process.on(sig, () => {
    cleanup();
    process.exit(130);
  });
}

try {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`serve_web を起動します (WEB_UI_PORT=${port}, cwd=${REPO_ROOT})`);

  serverProc = spawn('cargo', ['run', '--quiet', '--bin', 'serve_web'], {
    cwd: REPO_ROOT,
    env: { ...process.env, WEB_UI_PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
    shell: process.platform === 'win32',
  });

  await waitForHealth(port, 240000);
  console.log('serve_web is up.');

  browser = await playwright.chromium.launch();

  await runWorkspaceScenario(browser, baseUrl);
  await runPassiveGrowthScenario(browser, baseUrl);
  await runSummonScenario(browser, baseUrl);
  await runCompanionScenario(browser, baseUrl);
  await runEnemyScenario(browser, baseUrl);
  await runHitGroupScenario(browser, baseUrl);
  await runPreviewScenario(browser, baseUrl);
  await runBuffCardScenario(browser, baseUrl);
  await runInspireNavigationScenario(browser, baseUrl);
  await runReceivingScenario(browser, baseUrl);
  await runRosterScenario(browser, baseUrl);
  await runFollowUpScenario(browser, baseUrl);
  await runAttackPickerScenario(browser, baseUrl);
  await runRosterTouchScenario(browser, baseUrl);
  await runComparisonScenario(browser, baseUrl);
  await runPersonalScenario(browser, baseUrl);
  await runGlobalImpactScenario(browser, baseUrl);
  await runEnemyBookScenario(browser, baseUrl);
  await runObservatoryScenario(browser, baseUrl);
  await runMobileScenario(browser, baseUrl);
  await runSlashScenario(browser, baseUrl);
  await runPassiveScenario(browser, baseUrl);
  await runSharedBuffScenario(browser, baseUrl);
  await runSkillCatalogScenario(browser, baseUrl);
  await runMainScenario(browser, baseUrl);
  await runStaleRowScenario(browser, baseUrl);
  await runHostileShareLinkScenario(browser, baseUrl);
  await runBuffScenario(browser, baseUrl);
  await runConditionalSourceScenario(browser, baseUrl);
  await runIndividualBuffLevelsScenario(browser, baseUrl);
  await runInspireScenario(browser, baseUrl);
  await runEliteLevelTrustScenario(browser, baseUrl);
  await runSkillLevelScenario(browser, baseUrl);
  await runOldShapeLocalStorageScenario(browser, baseUrl);
  await runPotentialScenario(browser, baseUrl);
  await runFwSpecialScenario(browser, baseUrl);
  await runLinkedBuffScenario(browser, baseUrl);
  await runDatalistPickScenario(browser, baseUrl);
  await runMixedSkillPartsScenario(browser, baseUrl);
  await runStoneBoardScenario(browser, baseUrl);
  await runStagePickerScenario(browser, baseUrl);
} catch (e) {
  fail++;
  console.log('FAIL  fatal -> ' + (e && e.stack ? e.stack : e));
} finally {
  if (browser) {
    try { await browser.close(); } catch { /* ignore */ }
  }
  cleanup();
}

console.log(fail === 0 ? '\nALL PASS' : '\n' + fail + ' FAILURES');
if (fail > 0) process.exit(1);
