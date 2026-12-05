const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const data = name => JSON.parse(fs.readFileSync(path.join(__dirname, '../data', name), 'utf8'));
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/';
const archive = data('updates.json').events;
const recent = data('updates_recent.json').events;
const meta = data('sync_meta.json');
const out = process.env.TEST_OUTPUT_DIR || path.join(require('node:os').tmpdir(), 'duramente-updates');
fs.mkdirSync(out, {recursive:true});

(async () => {
  const engine = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;
  const browser = await engine.launch(engine === chromium && process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {});
  try {
    for (const width of [390,1440]) for (const theme of ['light','dark']) {
      const touch = width === 390;
      const page = await browser.newPage({ viewport:{width,height:900}, colorScheme:theme, isMobile:touch, hasTouch:touch });
      const requests = [], errors = [];
      page.on('request', r => requests.push(new URL(r.url()).pathname));
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(base);
      await page.locator('#horseRows [data-id]').first().waitFor({ state:'attached' });
      await page.locator('.sync-footnote').waitFor({ state:'attached' });
      await page.locator('.sidebar-updates li').first().waitFor({ state:'attached' });
      assert(requests.some(p=>p.endsWith('/updates_recent.json')));
      assert(requests.some(p=>p.endsWith('/sync_meta.json')));
      assert(!requests.some(p=>/\/(?:updates|updates_state|horse_news)\.json$/.test(p)));
      if (touch) await page.locator('#sidebarToggle').tap();
      else {
        const gap=await page.locator('#horseRows .horse-heading').first().evaluate(heading => {
          const name=heading.querySelector('.horse-name'), badge=heading.querySelector('.region');
          const range=document.createRange();range.selectNodeContents(name);
          const n=range.getBoundingClientRect(),r=badge.getBoundingClientRect();
          return { name:name.textContent,badge:badge.textContent,gap:r.left-n.right,width:r.width,height:r.height };
        });
        assert(Math.abs(gap.gap-8)<1, JSON.stringify(gap));
        console.log('Compact first row',theme,gap);
      }
      assert.equal(await page.locator('.sidebar-story').count(),Math.min(3,recent.length));
      const trigger=page.locator('.sync-footnote');
      if (touch) await trigger.tap();
      else { await trigger.focus();await page.keyboard.press('Enter'); }
      const status = page.locator('#syncStatus');
      assert(await status.isVisible());
      if (meta.last_success_at) assert((await status.innerText()).includes(meta.last_success_at.slice(0,4)));
      if (meta.last_attempt_status === 'failed') assert.match(await status.innerText(),/最近尝试.*失败/);
      if(meta.last_attempt_at==='2026-12-01T16:27:32.801732+00:00')assert.match(await status.innerText(),/2026年12月2日 01:27 JST/);
      await page.screenshot({path:path.join(out,`sync-${width}-${theme}.png`)});
      if(touch) await trigger.tap(); else await page.keyboard.press('Escape');
      assert(!(await status.isVisible()));
      if(width===390 && !(await page.locator('.main-nav').isVisible())) await page.locator('#sidebarToggle').click();
      await page.locator('.main-nav a[title="更新履历"]').click();
      await page.locator('[data-update-list] .update-row').first().waitFor();
      await page.selectOption('#themeMode',theme);
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('[aria-current="page"]').getAttribute('title'),'更新履历');
      assert(await page.locator('.update-row').count()<=30);
      assert.doesNotMatch(await page.locator('[data-update-list]').innerText(), /新增历史资料/);
      await page.screenshot({path:path.join(out,`feed-${width}-${theme}.png`)});
      const count = async () => Number((await page.locator('[data-update-count]').innerText()).replace(/[^\d]/g,''));
      assert.equal(await count(),archive.filter(e=>!e.historical).length);
      await page.locator('[data-stream="regular"]').click();
      assert.equal(await count(),archive.filter(e=>!e.historical&&!e.featured&&e.category==='race').length);
      await page.locator('[data-stream="featured"]').click();
      assert.equal(await count(),archive.filter(e=>!e.historical&&e.featured).length);
      await page.locator('.update-filter-button').click();
      await page.selectOption('[name="category"]','x');
      assert.equal(await count(),archive.filter(e=>!e.historical&&e.featured&&e.category==='x').length);
      if (await count()) {
        assert.match(await page.locator('.update-row').first().innerText(),/@[\w]+/);
        assert.match(await page.locator('.update-row .update-source').first().getAttribute('href'),/^https:\/\/(?:x|twitter)\.com\//);
      }
      await page.selectOption('[name="category"]','');
      await page.locator('[data-stream="all"]').click();
      await page.check('[name="history"]'); assert.equal(await count(),archive.length);
      if (archive.length>30) {
        const first=await page.locator('.update-row').first().innerText();
        await page.locator('[data-next]').click();assert.notEqual(await page.locator('.update-row').first().innerText(),first);
        const second=await page.locator('.update-row').first().innerText();
        assert.equal(new URL(page.url()).searchParams.get('page'),'2');
        await page.reload();
        assert.equal(await page.locator('.update-row').first().innerText(),second);
        assert(await page.locator('.update-row').count()<=30);
        await page.locator('[data-previous]').click();assert.equal(await page.locator('.update-row').first().innerText(),first);
      }
      await page.goto(new URL('./?horse=2371&profile=full',base).href);
      const past = page.locator('#profile-racing .horse-news > details');
      await past.locator(':scope > summary').click();
      assert.match(await past.innerText(), /2021-04-06/);
      assert.match(await past.innerText(), /50 万澳元/);
      assert(requests.some(p => p.endsWith('/horse_news/3.json')));
      assert(!requests.some(p => p.endsWith('/horse_news.json')));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]); await page.close();
    }
    console.log('PASS sidebar payloads, sync status, themes, date pages, historical and featured filters, X credits');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
