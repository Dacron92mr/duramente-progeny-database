const { chooseOption } = require('./browser-choice.cjs');
const {chromium, webkit} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;
  const browser = await engine.launch(engine === chromium ? {executablePath:process.env.CHROME_PATH} : {});
  const out = process.env.TEST_OUTPUT_DIR || 'test-results';
  const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/';
  const records = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/horses/1.json'))).races;
  fs.mkdirSync(out, {recursive:true});
  try {
    for (const phone of [false,true]) for (const theme of ['light','dark']) {
      const viewport = phone ? {width:390,height:844} : {width:1440,height:960};
      const context = await browser.newContext({viewport, colorScheme:theme, isMobile:phone, hasTouch:phone,
        deviceScaleFactor:1, reducedMotion:'reduce'});
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e=>errors.push(e.message));
      await page.goto(base, {waitUntil:'domcontentloaded'});
      await chooseOption(page.locator('#themeMode'),theme);
      await page.goto(base+'?horse=1', {waitUntil:'domcontentloaded'});
      await page.locator('.profile-quick').waitFor();
      assert.equal(await page.locator('[data-race-records] table').count(),0);
      await page.getByRole('button',{name:'完整资料',exact:true}).click();
      await page.locator('.race-section').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      const history = page.locator('.race-section');
      const rows = history.locator('[data-race-row]');
      assert.equal(await rows.count(),10);
      assert.equal(await history.getByRole('table').count(),1);
      // WebKit may report the Quick View width until its first layout after switching modes.
      await page.waitForFunction(count => [...document.querySelectorAll('.race-table th')]
        .filter(th => getComputedStyle(th).display !== 'none').length === count, phone ? 4 : 6);
      assert.equal(await history.getByRole('columnheader').count(),phone?4:6);
      await history.locator('[data-race-window]').click();
      assert.equal(await rows.count(),records.length);
      await history.locator('[data-race-window]').click();
      await chooseOption(history.locator('[data-race-year]'),'2022');
      await history.getByRole('button',{name:'重赏',exact:true}).click();
      await history.getByRole('button',{name:'胜场',exact:true}).click();
      const wins = records.filter(r=>r.race_date.startsWith('2022') && r.finish===1);
      assert.equal(await rows.count(),wins.length);
      assert((await rows.allInnerTexts()).every(text=>text.includes('2022')));
      await page.locator('[data-racing-dimension="surface"]').click();
      await page.locator('[data-race-group]').filter({hasText:'草地'}).first().click();
      assert.equal(await history.locator('[data-race-year]').inputValue(),'2022');
      assert.equal(await rows.count(),wins.length);
      const first = rows.first();
      await first.locator('.race-place').click();
      const button = first.locator('.race-open');
      assert.equal(await button.getAttribute('aria-expanded'),'true');
      const panel = first.locator('xpath=following-sibling::tr[1]');
      assert.equal(await panel.getAttribute('class'),'race-detail-row');
      assert.equal(await panel.locator('td').getAttribute('colspan'),String(await first.locator('td').count()));
      assert.equal(await panel.locator('.race-reveal').evaluate(el=>getComputedStyle(el).animationName),'none');
      await page.emulateMedia({reducedMotion:'no-preference'});
      assert.equal(await panel.locator('.race-reveal').evaluate(el=>getComputedStyle(el).animationName),'race-row-open');
      await page.emulateMedia({reducedMotion:'reduce'});
      const widths = await history.locator('table').evaluate(table => ({
        table: table.getBoundingClientRect().width,
        last: table.querySelector('[data-race-row] .race-action').getBoundingClientRect().right,
        right: table.getBoundingClientRect().right,
        expanded: table.querySelector('.race-detail-inner').getBoundingClientRect().width
      }));
      assert(Math.abs(widths.last-widths.right) < 2 && Math.abs(widths.expanded-widths.table) < 2);
      assert.match(await panel.innerText(),/负磅/);
      assert.match(await panel.innerText(),/通过顺序/);
      assert.equal(await panel.locator('a').getAttribute('href'),wins[0].race_url);
      await button.press('Space');
      assert.equal(await button.getAttribute('aria-expanded'),'false');
      assert.equal(await history.locator('.race-detail-row').count(),0);
      await button.press('Enter');
      assert.equal(await button.getAttribute('aria-expanded'),'true');
      const second = rows.nth(1).locator('.race-open');
      await second.press('Enter');
      assert.equal(await history.locator('.race-detail-row').count(),1);
      assert.equal(await button.getAttribute('aria-expanded'),'false');
      await button.press('Enter');
      await history.evaluate(el => el.scrollIntoView({block:'start'}));
      await page.screenshot({path:path.join(out,`after-${phone?'phone':'desktop'}-${theme}.png`)});
      assert(await page.locator('#drawerPanel').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await chooseOption(history.locator('[data-race-year]'),'2020');
      assert.equal(await rows.count(),0);
      assert(await history.getByText('没有符合这些条件的赛果。').isVisible());
      await history.getByRole('button',{name:'清除筛选'}).click();
      assert.equal(await rows.count(),10);
      await page.getByRole('button',{name:'快速查看',exact:true}).click();
      assert(!(await history.isVisible()));
      assert.deepEqual(errors,[]);
      console.log('PASS',phone?'phone':'desktop',theme,records.length,'career records,',wins.length,'filtered wins');
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error);process.exitCode=1;});
