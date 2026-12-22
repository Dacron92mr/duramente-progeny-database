const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const browser = await (process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage();
  const output = process.env.TEST_OUTPUT_DIR || 'test-results'; fs.mkdirSync(output, {recursive:true});
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('**/show_photo.php?**', route => route.abort());
  for (const width of [1440,390]) for (const theme of ['light','dark']) for (const id of [1,4]) {
    await page.setViewportSize({width,height:width===390?844:1000});
    await page.goto(`${process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/'}?horse=${id}&profile=full`);
    await page.locator('.profile-columns').waitFor();
    await page.evaluate(theme => {document.documentElement.dataset.theme=theme;},theme);
    const columns = await page.locator('.profile-columns').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(columns,width===390?1:await page.locator('#profile-news').count()?3:2);
    const sheet = await page.locator('#drawerPanel').boundingBox();
    assert(sheet.width <= Math.min(1450,width));
    if (width > 390) {
      const rail = await page.locator('#profile-identity').boundingBox();
      const reading = await page.locator('.profile-reading-column').boundingBox();
      assert(rail.x + rail.width <= reading.x && rail.width >= 275 && rail.width <= 305 && reading.width > rail.width);
    }
    assert.match(await page.locator('.profile-key-figures').innerText(),/生涯战绩/);
    assert(await page.locator('.mini-pedigree [data-profile-filter="broodmare_sire"]').isVisible());
    assert(await page.locator('.mini-pedigree [data-profile-filter="female_family"]').isVisible());
    assert.equal(await page.locator('.dosage-summary dt').allTextContents().then(labels=>labels.join('/')), 'DP/DI/CD');
    assert(await page.locator('#drawerPanel').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.locator('button[data-profile],.profile-quick').count(),0);
    const pedigree = page.locator('#profile-identity .mini-pedigree');
    assert(await pedigree.locator('.pedigree-grandsire [data-profile-filter="broodmare_sire"]').isVisible());
    assert(await pedigree.locator('.pedigree-grandsire [data-profile-filter="bms_line"]').isVisible());
    assert(await pedigree.locator('.pedigree-cross .cross-item').first().isVisible());
    assert.equal(await pedigree.locator('.pedigree-branch details, details:not(.mare-membership)').count(),0);
    // These two G1 winners have no membership in the selected historical lines.
    await pedigree.locator('[data-mare-profile]').waitFor({state:'detached'});
    assert.equal(await pedigree.locator('.mare-membership').count(),0);
    assert(await pedigree.locator('.pedigree-line').evaluate(el=>{
      const key=el.querySelector('[data-profile-filter="bms_line"]').dataset.value;
      const dot=el.querySelector('.pedigree-line-dot');
      return dot.offsetWidth===8 && dot.offsetHeight===8 &&
        dot.style.getPropertyValue('--lineage-color')===window.DuramenteColors.bms[key];
    }));
    await page.locator('#drawerPanel').evaluate(panel => { panel.scrollTop = 0; });
    assert.equal(await page.locator('.source-section').count(),0);
    assert.doesNotMatch(await page.locator('.profile-columns').textContent(),/血统细目与术语|资料来源与采集时间/);
    assert(await pedigree.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.match(await page.locator('#profile-identity > .profile-group').first().innerText(),/马主/);
    if (id === 1) {
      await page.locator('#horsePhoto img').evaluate(image => image.decode());
      const geometry = await page.evaluate(() => {
        const bounds = selector => document.querySelector(selector).getBoundingClientRect();
        return {
          name: bounds('#drawerTitle').top, photo: bounds('#horsePhoto img').top,
          nameSize: parseFloat(getComputedStyle(document.querySelector('#drawerTitle')).fontSize),
          captionHeight: bounds('.horse-photo figcaption').height,
          track: bounds('.performance-rows .rate-track').width, height: bounds('.performance-rows .rate-track').height,
        };
      });
      assert(geometry.nameSize >= 34 && geometry.nameSize <= 38);
      assert(geometry.captionHeight <= 29);
      assert.equal(geometry.height,3);
      if (width > 390) {
        assert(Math.abs(geometry.name-geometry.photo) < 1);
        assert(geometry.track >= 180 && geometry.track <= 220);
      }
      assert.equal(await page.locator('.performance-dimensions button').count(),3);
      assert.equal(await page.locator('.profile-latest strong').first().innerText(),'最新动态');
      assert.equal(await page.locator('.profile-latest .news-archive').count(),0);
      const news = page.locator('#profile-news');
      assert(await news.getByRole('heading',{name:'相关新闻'}).isVisible());
      const races = await page.locator('#profile-racing').boundingBox();
      const headlines = await news.boundingBox();
      const breeding = await page.locator('#profile-breeding').boundingBox();
      assert(breeding.y + breeding.height <= races.y);
      assert.deepEqual(await page.locator('.profile-sections a').evaluateAll(links=>links.map(a=>a.hash)),
        await page.locator('.profile-columns .profile-section').evaluateAll(rows=>rows.map(row=>'#'+row.id)));
      if (width > 390) {
        assert(headlines.x >= races.x + races.width && Math.abs(headlines.y - breeding.y) < 1);
      } else {
        assert(headlines.y >= races.y + races.height);
      }
      const articles = news.locator('article:visible');
      assert.equal(await articles.count(),3);
      const archiveToggle = news.locator('.profile-news-archive > summary');
      await archiveToggle.click();
      const total = await articles.count();
      assert(total > 3);
      const latest = await page.locator('.profile-latest .latest-title').innerText();
      assert(!(await news.innerText()).includes(latest));
      const dates = await news.locator('.news-credit time').evaluateAll(nodes => nodes.map(n => n.dateTime));
      assert.deepEqual(dates,[...dates].sort().reverse());
      await archiveToggle.click();
      assert.equal(await articles.count(),3);
      assert.equal(await archiveToggle.innerText(),`展开全部 ${total} 条动态`);
      await page.locator('#drawerPanel').evaluate(panel => panel.scrollTop = 0);
      assert.equal(await page.getByRole('heading',{name:'往年动态'}).count(),0);
    }
    const grade = page.locator('.race-table .grade-g1').first(); assert(await grade.count());
    await page.screenshot({path:path.join(output,`profile-${id}-${width}-${theme}.png`)});
    await page.getByRole('link',{name:'竞赛生涯',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'profile-racing');
    await page.screenshot({path:path.join(output,`racing-${id}-${width}-${theme}.png`)});
    await page.goto(`${process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/'}?horse=${id}&profile=quick`); await page.locator('.profile-columns').waitFor();
    assert.equal(await page.locator('#drawerPanel').getAttribute('data-profile'),'full');
    await page.locator('#drawerPanel[data-profile="full"] .profile-title').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('horse'));
    console.log('PASS profile',id,width,theme);
  }
  for (const id of [299,15,168,484,8,18]) {
    await page.goto(`${process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/'}?horse=${id}`);
    await page.locator('.profile-columns').waitFor();
    const history = page.locator('.affiliation-history');
    const visible=[299,15,168,484].includes(id);
    assert.equal(await history.count(), visible ? 1 : 0);
    if(visible){
      assert.equal(await history.locator('ol').count(),1);
      assert.equal(await history.locator('details').count(),0);
      assert.equal(await history.locator('.region.local').count(),1);
      assert(await history.evaluate(el=>el.matches('#profile-identity > :last-child')));
    }
    if (id === 168 || id === 484) {
      assert.deepEqual(await history.locator('.region').allTextContents(),['美浦','船橋']);
      assert.equal(await history.locator('.region.miho').count(), 1);
      assert.match(await history.innerText(),id===168 ? /池上昌和[\s\S]*山下貴之/ : /小西一男[\s\S]*山下貴之/);
      assert(await history.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
    if (id === 299) {
      assert.deepEqual(await history.locator('.region').allTextContents(),['川崎','美浦']);
      assert.match(await history.innerText(), /佐々木仁[\s\S]*田中博康/);
      assert.match(await history.getByRole('link',{name:/转入中央/}).getAttribute('href'), /2019107061/);
      assert(await history.evaluate(el => el.scrollWidth <= el.clientWidth));
    }
  }
  // Exercise both real source systems and a horse with no verified origin.
  await page.route('**/db/colours/*.gif', route => route.abort());
  for (const id of [1,4]) {
    await page.goto(`${process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/'}?horse=${id}&profile=full`);
    await page.getByRole('link',{name:'身份与血统',exact:true}).click();
    const owner = page.locator('#profile-identity .profile-owner');
    await owner.scrollIntoViewIfNeeded();
    await owner.locator('img').waitFor({state:'detached'});
    const fallback = owner.locator('.owner-silk-color');
    assert.equal(await fallback.count(),id === 4 ? 1 : 0);
    if (id === 4) assert.equal(await fallback.evaluate(el => getComputedStyle(el).backgroundColor),'rgb(200, 36, 51)');
    const origin = page.locator('#profile-identity .name-origin');
    if (id === 1) {
      assert.match(await origin.locator('[lang="ja"]').innerText(), /父、母父、二代母父がダービー馬/);
      assert.match(await origin.locator('[lang="zh-Hans"]').innerText(), /外祖母的父亲.*德比/);
      assert.match(await origin.locator('a').getAttribute('href'), /jra\.go\.jp\/JRADB\/accessU.*2018103559/);
    } else {
      assert.match(await origin.locator('[lang="ja"]').innerText(), /自由の女神像/);
      assert.match(await origin.locator('[lang="zh-Hans"]').innerText(), /自由女神像/);
      assert.equal(await origin.locator('a').getAttribute('href'), 'https://db.sp.netkeiba.com/horse/2020103656/');
    }
  }
  await page.goto(`${process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/'}?horse=2371&profile=full`);
  await page.locator('.profile-columns').waitFor();
  assert.equal(await page.locator('.name-origin').count(),0);
  assert.deepEqual(errors,[]); await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
