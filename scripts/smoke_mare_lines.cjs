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
      'html, .mare-card, .mare-grid, .mare-path, .mare-membership, .mare-filters, .mare-foals, .mare-import, .mare-notables, .mare-original'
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
    assert.equal(await cards.count(),16);
    assert.equal(await host.locator('[data-mare-count]').innerText(),'16 支 · 74 匹产驹');
    assert.deepEqual(await host.locator('#mareScope button').allTextContents(),['全部','国际大系','日本名门']);
    assert.equal(await host.locator('#mareRegion, .mare-all, .mare-feature').count(),0);
    assert.deepEqual((await host.locator('h4').allTextContents()).slice(0,2),['Miesque 系','德国 Schwarzgold（S 系）']);
    assert.doesNotMatch((await host.locator('h4').allTextContents()).join(' '),/小岩井|母系/);
    assert.equal(await host.locator('.mare-record').count(),74);
    // Mixed-script headings, buttons, and ancestry chains must use the same type family.
    const textStyles = await host.evaluate(el => {
      const titles = [...el.querySelectorAll('h4')];
      const texts = el.querySelectorAll('h4,h5,.mare-original,.mare-card p,.mare-notables li,.horse-link,.mare-path li');
      const style = node => getComputedStyle(node);
      return {
        weights: [...new Set(titles.map(n => style(n).fontWeight))],
        families: [...new Set([...texts].map(n => style(n).fontFamily))],
      };
    });
    assert.deepEqual(textStyles.weights,['600']);
    assert.equal(textStyles.families.length,1, textStyles.families.join(' / '));
    assert.match(textStyles.families[0],/PingFang SC/);
    const rendered = await host.locator('.mare-record').evaluateAll(nodes =>
      nodes.map(n => Number(n.querySelector('[data-mare-horse]').dataset.mareHorse)));
    assert.equal(new Set(rendered).size,74);
    assert(!rendered.some(id => [1,4,7,58].includes(id)));
    assert.equal(await cards.evaluateAll(nodes =>
      nodes.filter(c => !c.querySelector('.mare-foals button') || !c.querySelector('.mare-notables .grade-pill') ||
                         c.scrollWidth > c.clientWidth + 2).length),0);
    await shot('gallery');
    await scope('japan');
    assert.equal(await cards.count(),14);
    assert.equal(await host.locator('[data-mare-count]').innerText(),'14 支 · 60 匹产驹');
    assert.equal(await host.locator('[data-family-id="shiraoki"]').count(),0);
    const florries = host.locator('[data-family-id="florries-cup"]');
    assert.equal(await florries.locator('.mare-record').count(),11);
    assert.match(await florries.innerText(),/シラオキ系 2 匹/);
    await shot('japan');
    await query.fill('風中秀髮');
    assert.equal(await cards.count(),1);
    assert.equal(await cards.locator('h4').innerText(),'秀发生风系');
    assert.match(await cards.locator('.mare-original').textContent(),/ウインドインハーヘア.*Wind in Her Hair.*F2-f.*6 匹/);
    await query.fill('気槽xxxx');
    assert.equal(await cards.count(),0);
    await query.fill('气槽');
    const air = host.locator('[data-family-id="peroxide"]');
    await air.locator('summary').click();
    assert.match(await air.innerText(),/エアグルーヴ\s+S3×M4/);
    await query.fill('');
    await scope('overseas');
    assert.equal(await host.locator('[data-mare-count]').innerText(),'2 支 · 14 匹产驹');
    assert.equal(await cards.count(),2);
    for (const [id,n] of [['miesque',9],['schwarzgold',5]]) {
      const card = host.locator(`[data-family-id="${id}"]`);
      assert.equal(await card.locator('.mare-import').count(),5);
      assert.equal(await card.locator('.mare-record').count(),n);
    }
    const miesque = host.locator('[data-family-id="miesque"]');
    await miesque.locator('summary').click();
    assert.match(await miesque.innerText(),/Miesque\s+S4×M3/);
    assert.match(await miesque.innerText(),/Miesque\s+S4×M4/);
    const positions = await miesque.locator('.mare-import').evaluateAll(els =>
      els.slice(0,2).map(el => el.getBoundingClientRect().left));
    assert.equal(positions[0] === positions[1],width < 900);
    await shot('branches',miesque);
    await query.fill('牛柳');
    assert.equal(await cards.count(),1);
    assert.equal(await cards.first().getAttribute('data-family-id'),'schwarzgold');
    await cards.locator('summary').click();
    assert.match(await cards.innerText(),/战舞者的同母妹/);
    await cards.locator('.mare-foals [data-mare-horse="223"]').click();
    const membership = page.locator('#drawer.open .mare-membership');
    await membership.locator('summary').waitFor();
    assert.equal(await membership.evaluate(el => el.open),false);
    await membership.locator('summary').click();
    assert.match(await membership.locator('a').getAttribute('href'),/pedigree=family&mare=schwarzgold/);
    assert.match(await membership.innerText(),/サリーチェ/);
    assert.match(await membership.innerText(),/德国 Schwarzgold（S 系）/);
    assert.match(await membership.innerText(),/这个家族的 5 匹产驹/);
    assert.equal(await membership.locator('.mare-crosses').count(),0);
    assert.equal(await membership.locator('summary b').evaluate(el=>getComputedStyle(el).fontFamily), textStyles.families[0]);
    await shot('profile',page.locator('#drawer.open .mini-pedigree'));
    await membership.locator('a').click();
    await page.waitForURL(/mare=schwarzgold/);
    await host.locator('[data-family-id="schwarzgold"] details[open]').waitFor();
    assert.equal(await cards.count(),1);
    assert.equal(await host.locator('.mare-import').count(),5);
    assert(await host.locator('.mare-win .grade-pill').count() >= 2);
    assert.equal(await page.locator('#drawer.open').count(),0);
    await shot('family');
    await page.goBack();
    await membership.locator('summary').waitFor();
    assert.match(await page.locator('#drawerTitle').innerText(),/サリーチェ/);
    await page.goForward();
    await page.locator('#drawer.open').waitFor({state:'hidden'});
    await host.locator('.mare-focus button').click();
    assert.equal(await cards.count(),16);
    assert.equal(requests,1);
    await page.goto(base + '?view=pedigree&pedigree=family&mare=atab');
    await host.locator('[data-family-id="miesque"] details[open]').waitFor();
    await host.locator('.mare-record [data-mare-horse="88"]').click();
    await membership.locator('summary').click();
    assert.equal(await membership.locator('.mare-path li').last().innerText().then(s=>s.trim()),'Miesque');
    assert.doesNotMatch(await membership.innerText(),/S4×M3/);
    await shot('miesque-profile',page.locator('#drawer.open .mini-pedigree'));
    for(const id of [58,1,4,7,8]) {
      await page.goto(base + '?horse='+id);
      await page.locator('.mini-pedigree').waitFor();
      await page.locator('[data-mare-profile]').waitFor({state:'detached'});
      assert.equal(await page.locator('.mare-membership').count(),0);
      if (id===58) await shot('unselected',page.locator('#drawer.open .mini-pedigree'));
    }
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
