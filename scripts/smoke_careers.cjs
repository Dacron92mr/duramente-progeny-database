const { chooseOption } = require('./browser-choice.cjs');
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{const browser=await(process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/show_photo.php?**',r=>r.abort());const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8767/duramente-progeny-database/';const out=process.env.TEST_OUTPUT_DIR||'/private/tmp/duramente-careers';fs.mkdirSync(out,{recursive:true});
const feed = JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../data/updates.json'),'utf8'));
const horseNineEvents = feed.events.filter(event => String(event.horse_id) === '9');
assert(horseNineEvents.length > 0);
for(const width of [390,430,768,1440])for(const theme of ['light','dark']){
 await page.setViewportSize({width,height:900});await page.goto(base);await chooseOption(page.locator('#themeMode'),theme);await page.goto(base+'?horse=2&profile=full');await page.locator('.breeding-years').waitFor();assert.equal(await page.locator('html').getAttribute('data-theme'),theme);await page.getByRole('link',{name:'繁殖生涯',exact:true}).click();const earlierSeason = page.locator('.breeding-year').filter({has:page.getByRole('heading',{name:'2025 配种年度'})});
 assert(await earlierSeason.isVisible());assert.match(await earlierSeason.innerText(),/エピファネイア/);assert.match(await page.locator('.breeding-years').innerText(),/2026 生产结果/);assert.match(await page.locator('.breeding-years').innerText(),/已确认生产/);assert.equal(await page.locator('.stud-section table, .breeding-original').count(),0);assert(await page.locator('#drawerPanel').evaluate(e=>e.scrollWidth<=e.clientWidth));await page.screenshot({path:`${out}/breeding-${width}-${theme}.png`});
 const source = page.locator('.source-section');await source.locator('summary').click();
 const sourceLinks=source.locator('a');
 const urls=await sourceLinks.evaluateAll(els=>els.map(a=>a.href));
 assert.equal(new Set(urls).size, urls.length);
 assert.equal(await source.getByRole('link',{name:/^JBIS/}).count(),1);
 assert(await source.getByRole('link',{name:/Japan Stud Book/}).isVisible());

 await page.goto(base+'?horse=40&profile=full');await page.locator('.race-open').first().waitFor();
 await page.getByRole('link',{name:'竞赛生涯',exact:true}).click();
 const race=page.locator('[data-race-row]').filter({hasText:'富士'}).first();await race.locator('.race-open').click();
 const detail=race.locator('xpath=following-sibling::tr[1]');assert.match(await detail.innerText(),/负磅/);
 assert(await detail.getByRole('link',{name:/原始赛果/}).isVisible());await page.screenshot({path:`${out}/race-${width}-${theme}.png`});

 await page.goto(base+'?horse=9&profile=full');await page.locator('.affiliation-history').waitFor();assert.match(await page.locator('.affiliation-history').innerText(),/池添学/);assert.match(await page.locator('.affiliation-history').innerText(),/藤田輝信/);assert.match(await page.locator('.registration-history').innerText(),/地方赛事继续出赛/);await page.locator('.affiliation-history').scrollIntoViewIfNeeded();await page.screenshot({path:`${out}/history-${width}-${theme}.png`});
 await page.goto(base+'?trainer='+encodeURIComponent('池添学'));await page.locator('.sidebar-updates li').first().waitFor({state:'attached'});await page.locator('#horseRows').getByText('ドゥラエレーデ',{exact:true}).waitFor({state:'attached'});assert.match(await page.locator('#horseRows').innerText(),/ドゥラエレーデ/);if(width<=1000)await page.locator('#sidebarToggle').click();await page.locator('.sidebar-updates').scrollIntoViewIfNeeded();await page.screenshot({path:`${out}/updates-${width}-${theme}.png`});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await page.locator('#discoveryOverview .recent-updates').count(),0);assert((await page.locator('.sidebar-updates').boundingBox()).height<320);
 await page.goto(base+'updates.html');await page.locator('[data-update-list]').waitFor();
 await page.locator('.update-filter-button').click();await chooseOption(page.locator('select[name="horse"]'),'9');
 assert.equal(await page.locator('[data-update-count]').innerText(),horseNineEvents.filter(e=>!e.historical).length+' 条动态');
 assert.doesNotMatch(await page.locator('[data-update-list]').innerText(),/新增历史资料/);
 await page.locator('input[name="history"]').check();
 let entries=0, historical=false;
 do {
   entries+=await page.locator('.update-row').count();
   historical ||= /新增历史资料/.test(await page.locator('[data-update-list]').innerText());
   if(await page.locator('[data-next]').isDisabled())break;
   await page.locator('[data-next]').click();
 } while(true);
 assert.equal(entries,horseNineEvents.length);assert(historical);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('PASS careers',width,theme);
}
await page.goto(base+'?horse=57&profile=full');await page.locator('.profile-columns .post-racing').waitFor();assert.match(await page.locator('.profile-columns .post-racing').innerText(),/已公布计划/);
await page.goto(base+'?horse=6&profile=full');await page.locator('.profile-columns .horse-news').waitFor();assert.match(await page.locator('.profile-columns .horse-news').innerText(),/预报名/);assert.equal(await page.locator('.profile-columns .horse-news article').filter({hasText:'预报名'}).getByRole('link',{name:'JRA'}).getAttribute('href'),'https://jra.jp/news/202610/102203.html');
assert.deepEqual(errors,[]);await browser.close();})().catch(e=>{console.error(e);process.exit(1)});
