const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/';
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(base);
    await page.locator('#horseRows [data-id]').first().waitFor();
    const input = page.getByRole('combobox', { name: '搜索马名、页面或筛选' });
    for (const [term, expected] of [['Titleholder', 'タイトルホルダー'], ['アイコンＴ', 'アイコンテーラー'],
                                    ['ﾎﾟｹｯﾄﾛｹｯﾄ', 'ケルボヌール'], ['ソクちゃま', 'ソクラテス'], ['米','ミアネーロ'],['球','マスカレードボール'],['金闪','アロヒアリイ'],['螃','エネルジコ'],['更新履历', '更新履历']]) {
      await page.keyboard.press('Control+k');
      await input.fill(term);
      await page.getByRole('option').filter({ hasText: expected }).first().waitFor();
      if (['米','球','金闪','螃'].includes(term)) assert((await page.locator('#commandResults [role=option]').first().innerText()).includes(expected));
      if (term === 'Titleholder') {
        const match = page.locator('#commandResults [role=option]').filter({hasText:expected}).first();
        assert.match(await match.innerText(),/2018/);
        assert.match(await match.innerText(),/G1/);
      }
      await page.keyboard.press('Escape');
      await page.locator('dialog.command-palette').waitFor({ state: 'hidden' });
    }
    for (const [term, filter, value] of [['G1', 'quick', 'g1'], ['2022', 'year', '2022']]) {
      await page.locator('#commandOpen').click();
      await input.fill(term);
      await page.keyboard.press('Enter');
      await page.waitForURL(url => url.searchParams.get(filter) === value);
    }
    await page.keyboard.press('Control+k');
    await input.fill('赛马场');
    await page.keyboard.press('Enter');
    await page.waitForURL(url => url.searchParams.get('view') === 'racecourse');
    await page.locator('[data-atlas-region="japan"]').click();
    await page.locator('[data-course-name="東京"]').click();
    await page.locator('[data-course-list]').click();
    const indices = JSON.parse(fs.readFileSync(path.join(__dirname,'../data/analytics/racecourse_population.json')));
    const tokyo = indices.courses['東京'].horse_ids;
    await page.waitForURL(url => url.searchParams.get('course') === '東京');
    await page.waitForFunction(n => document.querySelector('#resultCount').textContent.includes(String(n)), tokyo.length);
    const ids = await page.locator('#horseRows [data-id]').evaluateAll(rows => rows.map(el => el.dataset.id));
    assert(ids.every(id => tokyo.includes(id)));
    await page.locator('.return-view').click();
    await page.waitForURL(url => url.searchParams.get('view') === 'racecourse');
    assert((await page.locator('.map-detail').innerText()).includes('東京'));
    await page.goto(base + '?horse=1&profile=full');
    const drill = page.locator('.profile-columns [data-profile-filter="breeder"]').first();
    await drill.scrollIntoViewIfNeeded();
    const scroll = await page.locator('#drawerPanel').evaluate(el => el.scrollTop);
    await drill.click();
    await page.locator('.return-view').click();
    await page.waitForURL(url => url.searchParams.get('horse') === '1' && url.searchParams.get('profile') === 'full');
    await page.locator('.profile-columns').waitFor();
    await page.waitForFunction(top => Math.abs(document.querySelector('#drawerPanel').scrollTop - top) < 50, scroll);
    console.log('PASS command navigation, filters, map population and return to map/profile');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
