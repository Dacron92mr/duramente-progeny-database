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
    assert.equal(columns,width===390?1:2);
    const sheet = await page.locator('#drawerPanel').boundingBox();
    assert(sheet.width<=1120);
    if (width > 390) {
      const rail = await page.locator('#profile-identity').boundingBox();
      const reading = await page.locator('.profile-reading-column').boundingBox();
      assert(rail.width >= 275 && rail.width <= 305 && reading.width > rail.width);
    }
    assert.match(await page.locator('.profile-key-figures').innerText(),/生涯战绩/);
    assert(await page.locator('.mini-pedigree [data-profile-filter="broodmare_sire"]').isVisible());
    assert(await page.locator('.mini-pedigree [data-profile-filter="female_family"]').isVisible());
    assert.equal(await page.locator('.dosage-summary dt').allTextContents().then(labels=>labels.join('/')), 'DP/DI/CD');
    assert(await page.locator('#drawerPanel').evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.locator('[data-profile="full"][aria-pressed="true"]').count(),1);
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
      assert(await page.locator('#profile-racing .horse-news h4').getByText('相关新闻').isVisible());
      const dates = await page.locator('#profile-racing .horse-news .news-credit time').evaluateAll(nodes => nodes.map(n => n.dateTime));
      assert.deepEqual(dates,[...dates].sort().reverse());
      assert.equal(await page.getByRole('heading',{name:'往年动态'}).count(),0);
    }
    const grade = page.locator('.race-table .grade-g1').first(); assert(await grade.count());
    await page.screenshot({path:path.join(output,`profile-${id}-${width}-${theme}.png`)});
    await page.getByRole('link',{name:'竞赛生涯',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'profile-racing');
    await page.screenshot({path:path.join(output,`racing-${id}-${width}-${theme}.png`)});
    await page.getByRole('button',{name:'快速查看',exact:true}).click();
    assert(!new URL(page.url()).searchParams.has('profile'));
    await page.getByRole('button',{name:'完整资料',exact:true}).click();
    await page.reload(); await page.locator('.profile-columns').waitFor();
    assert.equal(await page.locator('#drawerPanel').getAttribute('data-profile'),'full');
    await page.locator('#drawerPanel[data-profile="full"] .profile-title').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('horse'));
    console.log('PASS profile',id,width,theme);
  }
  assert.deepEqual(errors,[]); await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
