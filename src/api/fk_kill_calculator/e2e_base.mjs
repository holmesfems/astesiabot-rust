// 共通フォーム単体のテスト用。公開ページを増やさず、星図の装飾を載せる前の段階で
// ui.js を起動する。カタログ、共通CSS、フォーム、保存・共有経路は本物を使う。
// 本番画面の検証（e2e_workspace.mjs など）ではこの関数を使わない。
export async function openBaseForm(page, url, options) {
  await page.context().route(/\/FrameKillCalculator\/static\/v\d+\/lab\/(full\.js|[\w-]+\.css)$/, route => {
    if (route.request().url().endsWith(".css")) {
      return route.fulfill({ contentType: "text/css", body: "" });
    }
    return route.fulfill({
      contentType: "text/javascript",
      body: 'import { initUi } from "../ui.js"; initUi();',
    });
  });
  await page.goto(url,options);
}

// 離陸中への自動バフと反重力の連動を見るテスト用。編成例の先頭を予願アンジェリーナに入れ替える。
export async function leadWithAngelina(page) {
  const name = "予願アンジェリーナ S3";
  await page.fill("[data-field=opName]",name);
  await page.click(`.quick-list [aria-label="${name}"]`);
  await page.locator(".op-tile").first().filter({hasText:"予願アンジェリーナ"}).waitFor();
}
