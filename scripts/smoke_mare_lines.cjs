const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/';
const output = process.env.TEST_OUTPUT_DIR || path.join(require('node:os').tmpdir(),'duramente-mare-lines');
const engine = process.env.TEST_BROWSER || 'chromium';
fs.mkdirSync(output,{recursive:true});

async function check(browser, width, theme) {
  const page = await browser.newPage({viewport:{width,height:width < 660 ? 844 : 1000},colorScheme:theme});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let requests = 0;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/famous_mare_lines.json')) requests++;
    return url.origin === new URL(base).origin ? route.continue() : route.abort();
  });
  const host = page.locator('#famousMareLines');
  const cards = host.locator('.mare-card');
  const scope = key => host.locator('#mareScope [value="' + key + '"]').click();
  const query = host.locator('input');
  const shot = async (name, target = host) => {
    await target.evaluate(el => el.scrollIntoView({block:el.closest('#drawerPanel') ? 'center' : 'start'}));
    await page.waitForTimeout(320);
    const overflow = await page.evaluate(() => [...document.querySelectorAll(
      'html, .mare-card, .mare-grid, .mare-path, .mare-membership, .mare-filters, .mare-foals'
    )].filter(el=>el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el=>el.className || el.tagName));
    assert.deepEqual(overflow, [], name + ' overflow ' + overflow.join(' '));
    await page.screenshot({path:path.join(output, 'families-' + engine + '-' + width + '-' + theme + '-' + name + '.png')});
  };
  try {
    await page.goto(base + '?view=pedigree');
    await page.locator('[data-pedigree-section="family"]').waitFor();
    assert.equal(requests,0);
    await page.locator('[data-pedigree-section="family"]').click();
    await cards.first().waitFor();
    assert.equal(await cards.count(),12);
    assert.match(await host.locator('[data-mare-count]').innerText(),/61 支 · 116 匹/);
    await shot('gallery');
    await host.locator('.mare-all').click();
    assert.equal(await cards.count(),61);
    assert.equal(await host.locator('.mare-record').count(),116);
    const rendered = await host.locator('.mare-record').evaluateAll(nodes =>
      nodes.map(n => Number(n.querySelector('[data-mare-horse]').dataset.mareHorse)));
    assert.equal(new Set(rendered).size,116);
    assert.equal(await host.locator('.mare-card').evaluateAll(cards =>
      cards.filter(c => !c.querySelector('.mare-foals button') || c.scrollWidth > c.clientWidth + 2).length),0);
    assert.equal(await host.locator('[data-family-id="shiraoki"]').count(),0);
    assert.equal(await host.locator('[data-family-id="florries-cup"] .mare-record').count(),11);
    await host.locator('.mare-all').click();
    await scope('japan');
    assert.match(await host.locator('[data-mare-count]').innerText(),/28 支 · 79 匹/);
    await query.fill('気槽xxxx');
    assert.equal(await cards.count(),0);
    await query.fill('气槽');
    const air = host.locator('[data-family-id="peroxide"]');
    await air.locator('summary').click();
    assert.match(await air.innerText(),/エアグルーヴ\s+S3×M4/);
    await query.fill('');
    await scope('overseas');
    assert.match(await host.locator('[data-mare-count]').innerText(),/38 支 · 46 匹/);
    for (const [region,n] of Object.entries({'法国':6,'南美':5,'北美':9,'英国与爱尔兰':7,'澳新':5,'德国':6})) {
      await host.locator('#mareRegion button[value="' + region + '"]').click();
      assert.equal(await cards.count(),n);
    }
    await shot('regions');
    await query.fill('牛柳');
    assert.equal(await cards.count(),1);
    assert.equal(await cards.first().getAttribute('data-family-id'),'salomina');
    await cards.locator('summary').click();
    assert.match(await cards.innerText(),/Schwarzgold/);
    await cards.locator('.mare-foals [data-mare-horse="223"]').click();
    const membership = page.locator('#drawer.open .mare-membership');
    await membership.locator('summary').click();
    assert.match(await membership.innerText(),/サリーチェ/);
    assert.match(await membership.innerText(),/Schwarzgold/);
    await shot('profile',page.locator('#drawer.open .mini-pedigree'));
    await membership.locator('a').click();
    await page.waitForURL(/mare=salomina/);
    await host.locator('[data-family-id="salomina"] details[open]').waitFor();
    assert.equal(await cards.count(),1);
    assert.equal(await host.locator('.mare-win .grade-pill').count(),1);
    assert.equal(await page.locator('#drawer.open').count(),0);
    await page.goBack();
    await membership.locator('summary').waitFor();
    assert.match(await page.locator('#drawerTitle').innerText(),/サリーチェ/);
    await page.goForward();
    await page.locator('#drawer.open').waitFor({state:'hidden'});
    await host.locator('.mare-focus button').click();
    await scope('shared');
    assert.equal(await cards.count(),3);
    for (const [id,n] of [['miesque',9],['schwarzgold',5],['baldwina',2]]) {
      assert.equal(await host.locator('[data-ancestor="'+id+'"] [data-mare-horse]').count(),n);
    }
    await shot('shared');
    await host.locator('[data-jump-line="atab"]').click();
    await host.locator('[data-family-id="atab"] details[open]').waitFor();
    assert.match(await cards.innerText(),/S4×M4/);
    assert.equal(requests,1);
    await page.goto(base + '?view=pedigree&pedigree=family&mare=astonishment');
    await host.locator('[data-family-id="astonishment"] details[open]').waitFor();
    assert.equal(await host.locator('.mare-path [aria-label="中间母系未完全记录"]').count(),2);
    await shot('path');
    await page.goto(base + '?horse=8');
    await page.locator('.mini-pedigree').waitFor();
    assert.equal(await page.locator('.mare-membership').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',engine,width,theme);
  } catch (e) {
    await page.screenshot({path:path.join(output,'families-error-'+engine+'-'+width+'.png')});
    console.error(page.url(),errors);
    throw e;
  } finally { await page.close(); }
}

(async () => {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch();
  try {
    for (const width of [1440,390]) for (const theme of ['light','dark']) await check(browser,width,theme);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
