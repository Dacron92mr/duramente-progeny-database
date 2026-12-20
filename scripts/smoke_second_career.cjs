const {chromium, webkit} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.TEST_BASE_URL || 'http://localhost:8765/';
const output = process.env.TEST_OUTPUT_DIR || path.join(require('os').tmpdir(), 'duramente-careers');
const engine = process.env.TEST_BROWSER || 'chromium';
fs.mkdirSync(output, {recursive:true});

async function check(browser, width, theme) {
  const mobile = width < 660;
  const page = await browser.newPage({viewport:{width,height:mobile ? 844 : 1000}, colorScheme:theme});
  const errors = [];
  const files = [];
  const prefix = path.join(output, `careers-${engine}-${width}-${theme}-`);
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    files.push(url.pathname);
    return url.origin === new URL(base).origin ? route.continue() : route.abort();
  });
  const host = page.locator('#second-careerContent');
  const clickHorse = (id, within=host) => within.locator(`[data-career-horse="${id}"]`).first().click();
  const shot = async (name, anchor) => {
    if (anchor) await anchor.evaluate(el => el.scrollIntoView({block:'start', behavior:'instant'}));
    await page.waitForTimeout(330);
    const broken = await page.evaluate(() => [...document.querySelectorAll('html,.sc-overview,.sc-grid,.sc-card,.sc-top,.sc-row,.sc-heading,#secondRole,.sc-directory,.sc-source,.sibling-card,.sibling-race,.sibling-result')]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el=>el.className || el.id || el.tagName));
    assert.deepEqual(broken,[],name + ' overflow ' + broken.join(' '));
    await page.screenshot({path:prefix + name + '.png'});
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.locator('#drawer.open').waitFor({state:'hidden'});
  };
  try {
    await page.goto(base);
    await page.waitForSelector(mobile ? '#horseCards [data-id]' : '#horseRows [data-id]');
    assert(!files.some(url => url.endsWith('/second_careers.json')));
    if (mobile) await page.click('#sidebarToggle');
    await page.click('.main-nav [data-view="second-career"]');
    await host.locator('.sc-card').first().waitFor();
    assert.match(page.url(), /view=second-career/);
    assert.equal(await page.locator('#viewTitle').textContent(), '第二马生');
    assert(!files.some(url => url.endsWith('/echarts.min.js') || /\/horses\/\d+\.json/.test(url)));
    const counts = await host.locator('[data-career-group]').evaluateAll(buttons =>
      Object.fromEntries(buttons.map(b => [b.dataset.careerGroup,Number(b.querySelector('strong').innerText)])));
    assert.equal(await host.locator('#secondStallions .sc-card').count(), counts.stallion);
    assert.equal(await host.locator('#secondJobs .sc-card').count(), Object.values(counts).reduce((a,b)=>a+b,0)-counts.stallion-counts.broodmare);
    assert.equal(await host.locator('.sc-stars .sc-card').count(), 7);
    assert.match(await host.locator('#secondStallions').innerText(), /自家专属.*M’s[\s\S]*East Stud[\s\S]*预定 2027 年起供用/);
    assert.match(await host.locator('#secondStallions').innerText(), /受胎后 20 万日元或产驹时 30 万日元/);
    await shot('overview');
    await clickHorse(96);
    await page.locator('#drawer.open #drawerTitle[lang=ja]').waitFor();
    assert.match(await page.locator('#drawerTitle').innerText(), /エムズ/);
    assert.match(await page.locator('#drawer').innerText(), /种牡马/);
    await close();
    await host.locator('[data-career-group="university_equestrian"]').click();
    await page.waitForTimeout(800);
    const jobs = host.locator('#secondJobs');
    assert.equal(await jobs.locator('.sc-card').count(), counts.university_equestrian);
    assert.match(await jobs.innerText(), /ディアソニック[\s\S]*49\.1/);
    await shot('university',jobs);
    await clickHorse(709);
    await page.locator('#drawer.open .post-racing').waitFor();
    assert.match(await page.locator('#drawer').innerText(), /49\.1/);
    await close();
    for (const [key,count] of Object.entries(counts).slice(2)) {
      await host.locator(`#secondRole button[value="${key}"]`).click();
      assert.equal(await jobs.locator('.sc-card').count(), count);
    }
    await host.locator('#secondRole button[value="all"]').click();
    const rose = jobs.locator('.sc-card:has([data-career-horse="689"])');
    assert.match(await rose.innerText(),/盛装舞步和场地障碍/);
    await rose.locator('summary').click();
    assert.equal(await rose.locator('li:visible').count(),2);
    assert.equal((await rose.innerText()).split('盛装舞步和场地障碍').length,2);
    await shot('timeline',rose);
    await rose.locator('summary').click();
    for (const id of [689,17,278,20,2]) {
      await clickHorse(id);
      const drawer = page.locator('#drawer.open');
      const first = id === 2 || id === 20 ? 'profile-breeding' : 'profile-career';
      await drawer.locator('#'+first).waitFor();
      assert.equal(await drawer.locator('.profile-reading-column > section').first().getAttribute('id'),first);
      const nav = await drawer.locator('.profile-sections a').evaluateAll(links=>links.map(a=>a.hash));
      assert(nav.indexOf('#'+first)>0 && nav.indexOf('#'+first)<nav.indexOf('#profile-racing'));
      if (id===20) {
        assert.match(await drawer.locator('.breeding-years').innerText(),/入驻白老牧场[\s\S]*首季配种/);
        assert.equal(await drawer.locator('.stud-profile > a.season-source').getAttribute('href'),'https://x.com/shiraoifarm/status/2099052968498860142');
      }
      if (id===689) {
        assert.equal(await drawer.locator('.post-racing article').count(),2);
        assert.doesNotMatch(await drawer.locator('.post-racing').innerText(), /插秧|大小姐/);
        assert.match(await drawer.locator('#profile-news').innerText(), /插秧|大小姐/);
      }
      await drawer.locator('a[href="#'+first+'"]').click();
      await shot('profile-'+id);
      await close();
    }
    await shot('jobs',jobs);
    await shot('mares',host.locator('#secondMares'));
    const rows = host.locator('[data-mares] button');
    assert.equal(await rows.count(),20);
    assert.match(await host.locator('.sc-pager').innerText(),/226 匹/);
    assert.match(await host.locator('.sc-stars').innerText(),/首季配种记录待更新/);
    assert.equal(await rows.first().locator(':scope > span').count(),4);
    await host.locator('[data-page="1"]').click();
    assert.match(await host.locator('.sc-pager').textContent(),/第 2 \//);
    await page.waitForTimeout(850);
    await shot('directory',host.locator('.sc-directory'));
    await host.locator('input').fill('ｉｋｕｎ');
    assert.equal(await rows.count(),1);
    await clickHorse(8,host.locator('[data-mares]'));
    await page.locator('#drawer.open #drawerTitle[lang=ja]').waitFor();
    assert.match(await page.locator('#drawerTitle').innerText(), /アイコンテーラー/);
    await close();
    await page.goto(base);
    // Wait for data and event binding before invoking the native popover in WebKit.
    await page.locator('#horseRows [data-id]').first().waitFor({state:'attached'});
    await page.locator('#filterOpen').click();
    await page.locator('#breeding').selectOption('university_equestrian');
    await page.waitForFunction(n => document.querySelectorAll('#horseRows [data-id]').length === n &&
      document.querySelectorAll('#horseCards [data-id]').length === n, counts.university_equestrian);
    await shot('filter');
    await page.keyboard.press('Escape');
    assert.match(page.url(), /breeding=university_equestrian/);
    if (!mobile) {
      for (const [group, n] of Object.entries(counts)) {
        await page.goto(base+'?breeding='+group);
        await page.locator('#horseRows [data-id]').first().waitFor();
        assert.equal(await page.locator('#horseRows [data-id]').count(), Math.min(n,50));
        assert.match(await page.locator('#resultCount').textContent(),new RegExp(String(n)));
      }
    }
    for (const [id, name, win] of [[63,'Cathryn Sophia','Kentucky Oaks'],[88,'ラヴズオンリーユー','香港カップ'],[45,'リスグラシュー','コックスプレート']]) {
      await page.goto(base+'?horse='+id+'&profile=full');
      const card = page.locator('#drawer.open .black-type-siblings .sibling-card').filter({hasText:name}).first();
      await card.waitFor();
      const race = card.locator('.sibling-result:visible').filter({hasText:win});
      assert.match(await race.innerText(), /第1名/);
      assert.match(await race.locator('.sibling-race > a').getAttribute('href'), /^https:\/\//);
      if (id===88) assert.equal(await card.locator('.sibling-result:visible .sibling-place.first').count(),4);
      await shot('siblings-'+id,card);
    }
    await page.goto(base+'updates.html');
    assert.equal(await page.locator('.main-nav a[title="第二马生"]').getAttribute('href'),'./?view=second-career');
    await page.goto(base+'?view=second-career');
    await page.locator('#secondStallions').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS',engine,width,theme);
  } catch (error) {
    await page.screenshot({path:prefix+'error.png'});
    console.error(page.url(),errors);
    throw error;
  } finally { await page.close(); }
}
(async () => {
  const browser = await (engine === 'webkit' ? webkit : chromium).launch();
  try {
    for (const width of [1440,390]) for (const theme of ['light','dark']) await check(browser,width,theme);
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode = 1;});
