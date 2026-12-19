const { chooseOption } = require('./browser-choice.cjs');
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
      assert(!requests.some(p=>/\/(?:updates|updates_state|horse_news|news_sync_meta)\.json$/.test(p)));
      assert(fs.statSync(path.join(__dirname,'../data/updates_recent.json')).size < 5000);
      if (touch) await page.locator('#sidebarToggle').tap();
      else {
        const gap=await page.locator('#horseRows .horse-heading').first().evaluate(heading => {
          const name=heading.querySelector('.horse-name'), badge=heading.querySelector('.region');
          const n=name.getBoundingClientRect(),r=badge.getBoundingClientRect();
          if (name.matches('.horse-link') || name.querySelector('svg')) throw Error('Directory names should be plain text');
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
      await status.locator('[data-news-sync][aria-busy="false"]').waitFor();
      assert(requests.some(p => p.endsWith('/news_sync_meta.json')));
      assert.match(await status.innerText(), /赛绩与登记[\s\S]*近况采集/);
      if (Number.isInteger(meta.race_scope?.monthly_completed)) assert((await status.innerText()).includes(`退役马月度复核 ${meta.race_scope.monthly_completed}/${meta.race_scope.cold} 匹`));
      if (meta.last_success_at) assert((await status.innerText()).includes(meta.last_success_at.slice(0,4)));
      if (meta.last_attempt_status === 'failed') assert.match(await status.innerText(),/最近尝试.*失败/);
      if(meta.last_attempt_at==='2026-12-01T16:27:32.801732+00:00')assert.match(await status.innerText(),/2026年12月2日 01:27 JST/);
      await page.screenshot({path:path.join(out,`sync-${width}-${theme}.png`)});
      if(touch) await trigger.tap(); else await page.keyboard.press('Escape');
      assert(!(await status.isVisible()));
      if(width===390 && !(await page.locator('.main-nav').isVisible())) await page.locator('#sidebarToggle').click();
      await page.locator('.main-nav a[title="更新履历"]').click();
      await page.locator('[data-update-list] .update-row').first().waitFor();
      await chooseOption(page.locator('#themeMode'),theme);
      assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('[aria-current="page"]').getAttribute('title'),'更新履历');
      assert(await page.locator('.update-row').count()<=30);
      assert.doesNotMatch(await page.locator('[data-update-list]').innerText(), /新增历史资料/);
      await page.screenshot({path:path.join(out,`feed-${width}-${theme}.png`)});
      const count = async () => Number((await page.locator('[data-update-count]').innerText()).replace(/[^\d]/g,''));
      assert.equal(await count(),archive.filter(e=>!e.historical).length);
      assert.equal(await page.locator('[data-stream]').count(),3);
      assert(!requests.some(p=>p.endsWith('/race_results.json')));
      await page.locator('[data-stream="races"]').click();
      await page.locator('.result-place').first().waitFor();
      assert.equal(await count(), Object.values(data('race_results.json')).reduce((sum,[,races])=>sum+races.length,0));
      assert.equal(await page.locator('.update-row:not([data-category="race"])').count(),0);
      await page.locator('[name="q"]').fill('ホワイトクリスマス');
      assert.match(await page.locator('[data-update-list]').innerText(),/川崎 · 泥 1600m · 48thホワイトクリスマス賞（C1C2） · 10着/);
      await page.locator('[data-stream="all"]').click();
      await page.locator('.update-filter-button').click();
      await chooseOption(page.locator('[name="category"]'),'x');
      assert.equal(await count(),archive.filter(e=>!e.historical&&e.category==='x').length);
      if (await count()) {
        assert.match(await page.locator('.update-row').first().innerText(),/@[\w]+/);
        assert.match(await page.locator('.update-row .update-source').first().getAttribute('href'),/^https:\/\/(?:x|twitter)\.com\//);
      }
      await chooseOption(page.locator('[name="category"]'),'');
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
      await page.locator('[data-stream="news"]').click();
      const stories=archive.filter(e=>e.category!=='race');
      assert.equal(await count(),stories.length);
      assert(!await page.locator('[name="history"]').isVisible());
      await chooseOption(page.locator('[name="year"]'),'2023');
      await chooseOption(page.locator('#updateFilters [name="horse"]'),'5');
      await page.locator('[name="q"]').fill('菊花赏');
      const storyCount=await count();
      assert(storyCount>0);
      assert.match(await page.locator('[data-update-list]').innerText(),/李慕华/);
      assert.equal(await page.locator('[data-update-list] a[href^="https://uma-furusato.com/"]').count(),1);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.screenshot({path:path.join(out,`archive-${width}-${theme}.png`)});
      await page.reload();
      await page.locator('[data-update-list] .update-row').first().waitFor();
      assert.equal(await count(),storyCount);
      assert.equal(await page.locator('[name="q"]').inputValue(),'菊花赏');
      await page.locator('[data-stream="all"]').click();
      assert.equal(new URL(page.url()).searchParams.has('year'),false);
      assert.equal(new URL(page.url()).searchParams.has('q'),false);
      for (const [legacy, active] of [['archive','news'], ['featured','all'], ['regular','races']]) {
        await page.goto(new URL('updates.html?stream='+legacy,base).href);
        await page.locator('.update-row').first().waitFor();
        assert.equal(await page.locator('[data-stream][aria-pressed=true]').getAttribute('data-stream'),active);
      }
      const podium = async selector => {
        const result = [];
        for (const rank of ['first','second','third']) {
          const badge = page.locator(`${selector}.finish.${rank}`).first();
          await badge.waitFor();
          result.push(await badge.evaluate(el => {
            const {color, backgroundColor, boxShadow} = getComputedStyle(el);
            return [color, backgroundColor, boxShadow];
          }));
        }
        assert.equal(new Set(result.map(row=>row.join('|'))).size,3);
        return result;
      };
      await page.goto(new URL('updates.html?stream=races&horse=1',base).href);
      const colors = await podium('.result-place');
      await page.goto(new URL('./?horse=1',base).href);
      assert.deepEqual(await podium('.race-table '),colors);
      await page.goto(new URL('./?horse=2371&profile=full',base).href);
      const submit=page.locator('.profile-lead [data-submit-news]');
      const horse=await submit.getAttribute('data-submit-news');
      await submit.click();
      const dialog=page.locator('.news-submit-dialog');
      assert.equal(await dialog.locator('[name="horse"]').inputValue(),horse);
      assert.equal(await dialog.locator('[name="url"]').evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press('Tab');
      assert.equal(await dialog.locator('[name="horse"]').evaluate(el=>el===document.activeElement),true);
      await page.keyboard.press('Escape');
      assert(!(await dialog.isVisible()));
      assert.equal(await submit.evaluate(el=>el===document.activeElement),true);
      const past = page.locator('#profile-news');
      assert.equal(await past.locator('h3').innerText(),'相关新闻');
      assert.match(await past.innerText(), /2021-04-06/);
      assert.match(await past.innerText(), /50 万澳元/);
      assert(requests.some(p => p.endsWith('/horse_news/3.json')));
      assert(!requests.some(p => p.endsWith('/horse_news.json')));
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.deepEqual(errors,[]); await page.close();
    }
    const page=await browser.newPage();
    let newsReads=0, newsAvailable=false;
    await page.route('**/news_sync_meta.json*',route=>{
      newsReads++;
      if (!newsAvailable) return route.fulfill({status:503,body:''});
      return route.fulfill({json:{last_attempt_status:'partial',last_attempt_at:'2026-12-01T16:20:00Z',sources:[{key:'media',status:'partial'},{key:'x_rss',status:'not_configured'}]}});
    });
    await page.goto(new URL('updates.html',base).href);
    const trigger=page.locator('.history-heading [data-submit-news]');
    await trigger.click();
    const form=page.locator('.news-submit-dialog form');
    await form.locator('[name="url"]').fill('https://x.com/a_profile');
    await form.locator('[type="submit"]').click();
    assert.equal(await form.locator('[name="url"]').evaluate(el=>el.validity.customError),true);
    const canonical='https://x.com/kandai_uma/status/2128797536416887137';
    await form.locator('[name="url"]').fill(canonical+'?s=20');
    await form.locator('[name="horse"]').fill('170');
    await form.locator('[name="note"]').fill('马术部的训练记录');
    const endpoint='https://github.com/Dacron92mr/duramente-progeny-database/issues/new';
    await page.context().route(endpoint+'**',route=>route.fulfill({status:200,body:'Captured locally'}));
    const routed=page.context().waitForEvent('request',{predicate:r=>r.url().startsWith(endpoint)});
    await form.locator('[type="submit"]').click();
    const params=new URL((await routed).url()).searchParams;
    assert.equal(params.get('template'),'x-news.yml');
    assert.equal(params.get('url'),canonical);
    assert.equal(params.get('horse'),'170');
    assert.equal(params.get('note'),'马术部的训练记录');
    await page.locator('.news-dismiss').click();
    assert.equal(newsReads,0);
    await page.locator('.sync-footnote').click();
    await page.locator('.sync-retry').waitFor();
    const failedReads = newsReads;
    assert.equal(failedReads,3); // The shared data client retries transient errors.
    newsAvailable = true;
    await page.locator('.sync-retry').click();
    await page.locator('[data-news-sync] li').last().waitFor();
    const info=await page.locator('[data-news-sync]').innerText();
    assert.match(info,/未配置/); assert.match(info,/部分完成/); assert.equal(newsReads,failedReads+1);
    await page.keyboard.press('Escape');await page.locator('.sync-footnote').click();
    assert.equal(newsReads,failedReads+1);
    await page.close();
    for (const [entry, outcome] of [['./','access_blocked'], ['updates.html','access_blocked'], ['updates.html','failed']]) {
      const blocked = outcome === 'access_blocked';
      const statusPage = await browser.newPage({viewport:{width:1280,height:900}});
      await statusPage.route('**/sync_meta.json*', route => route.fulfill({json:{
        last_success_at:'2026-12-06T03:10:00Z', checked_horses:48, updated_horses:8,
        last_attempt_at:'2026-12-07T13:00:00Z', last_attempt_status:outcome, consecutive_blocked:blocked ? 2 : 0,
        sources:[{name:'netkeiba',status:outcome,detail:blocked ? 'HTTP 429' : '来源页面结构变化'}],
      }}));
      await statusPage.goto(new URL(entry,base).href);
      const stamp = statusPage.locator('.sync-footnote');
      await stamp.click();
      assert.equal((await stamp.innerText()).trim(), blocked ? '最近核对 · 暂停' : '最近核对 · 失败');
      const race = statusPage.locator('#syncStatus .sync-track').first();
      assert.match(await race.innerText(), /上次成功核对 · 2026年12月6日[\s\S]*核对 48 匹 · 更新 8 匹/);
      if (blocked) {
        assert.match(await race.innerText(), /访问受限（连续 2 轮）/);
        assert.match(await race.innerText(), /保留上次核对数据/);
        assert.doesNotMatch(await race.innerText(), /失败/);
      } else {
        assert.match(await race.innerText(), /最近尝试.*失败/);
        assert.doesNotMatch(await race.innerText(), /暂停/);
      }
      await race.locator('.race-sync-sources > summary').click();
      const state = race.locator('.sync-source-state');
      assert.equal(await state.innerText(), blocked ? '访问受限' : '失败');
      const color = el => getComputedStyle(el).color;
      assert.equal((await state.evaluate(color)) === (await race.locator('p').first().evaluate(color)), blocked);
      await statusPage.close();
    }
    console.log('PASS sidebar payloads, sync status, themes, date pages, news, race filters and old links, X credits, lazy news status and X submission');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
