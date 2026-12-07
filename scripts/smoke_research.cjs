const { chooseOption } = require('./browser-choice.cjs');
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
const browser=await (process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});const page=await browser.newPage();const out=process.env.TEST_OUTPUT_DIR||'test-results';fs.mkdirSync(out,{recursive:true});const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8765/';const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/show_photo.php?**',r=>r.abort());
// The atlas can open from the site's static assets without the ECharts runtime.
await page.route('**/vendor/echarts-5.6.0/echarts.min.js',route=>route.abort());
await page.goto(base+'?view=racecourse');
await page.locator('#racecourseExplorer[data-ready]').waitFor();
const atlas=page.locator('#racecourseExplorer');
const regionRaces=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/analytics/racecourses.json'))).overseas_history;
for(const [region,countries,count] of [['europe',['UK','France'],4],['australia',['Australia'],8],['middle-east',['UAE','Saudi Arabia'],2],['hong-kong',['Hong Kong'],1],['usa',['USA'],1],['korea',['South Korea'],1]]){
  const selector=region==='korea'?'[data-atlas-location="korea"]':`[data-atlas-region="${region==='usa'?'pacific':region}"]`;
  await atlas.locator(selector).click();
  await atlas.locator('.atlas-status').waitFor({state:'hidden'});
  await page.waitForFunction(n=>document.querySelectorAll('.atlas-pins [data-atlas-pin]').length===n,count);
  const races=regionRaces.filter(r=>countries.includes(r.country));
  assert.equal(await atlas.locator('.atlas-detail [data-map-horse]').count(),new Set(races.map(r=>r.horse_id)).size);
  assert.deepEqual(await atlas.locator('.atlas-detail dd').allTextContents(),[String(races.filter(r=>Number.isInteger(r.finish)&&r.finish>0).length),String(races.filter(r=>r.finish===1).length)]);
}
await page.unroute('**/vendor/echarts-5.6.0/echarts.min.js');
for(const width of [390,430])for(const theme of ['light','dark']){
 await page.setViewportSize({width,height:844});await page.goto(base+'?view=racecourse');await page.locator('#racecourseContent[data-loaded]').waitFor({timeout:30000});await chooseOption(page.locator('#themeMode'),theme);
 await page.locator('[data-atlas-region="japan"]').click();
 await page.locator('.atlas-paper .atlas-status').waitFor({state:'hidden'});
 const map=page.locator('svg.atlas-svg');
 const initial=Number(await map.getAttribute('data-scale'));
 await page.getByRole('button',{name:'放大地图',exact:true}).click();assert(Number(await map.getAttribute('data-scale'))>initial);
 await page.locator('#mapReset').click();assert.equal(await page.locator('#mapRegion').inputValue(),'east');
 await chooseOption(page.locator('#mapRegion'),'all');await page.locator('[data-map-scope="JRA"]').click();assert.equal(await page.locator('[data-course-name]').count(),10);
 await page.locator('[data-map-scope="NAR"]').click();assert((await page.locator('[data-course-name]').count())>0);
 await page.locator('[data-map-scope="All"]').click();await chooseOption(page.locator('#mapRegion'),'east');
 await map.scrollIntoViewIfNeeded();
 const beforePan=await map.getAttribute('data-center');
 const panBox=await map.boundingBox();await page.mouse.move(panBox.x+40,panBox.y+50);await page.mouse.down();await page.mouse.move(panBox.x+100,panBox.y+95,{steps:6});await page.mouse.up();
 assert.notDeepEqual(await map.getAttribute('data-center'),beforePan);
 await page.locator('#mapReset').click();await map.scrollIntoViewIfNeeded();
 const marker=map.locator('[data-atlas-pin]:not(.is-cluster) .pin-dot').first();
 await marker.click();await page.locator('.map-detail [data-course-population]').waitFor();
 await page.locator('[data-map-mode="list"]').click();
 await page.locator('[data-course-name="東京"]').click();assert((await page.locator('.map-detail').innerText()).replaceAll(',','').includes(String(JSON.parse(fs.readFileSync(path.join(__dirname,'../data/analytics/racecourses.json'))).table.find(r=>r.label==='東京').starts)));
 await page.locator('[data-course-population]').click();await page.locator('[data-map-horse]').first().waitFor();assert((await page.locator('[data-map-horse]').count())>1);
 await page.locator('[data-map-horse]').first().click();await page.locator('#drawerPanel[data-profile="full"] .profile-columns').waitFor();await page.keyboard.press('Escape');
 await page.locator('[data-map-mode="map"]').click();
 await page.locator('.map-canvas-card').evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(out,`map-${width}-${theme}.png`)});await page.locator('.map-detail').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,`map-detail-${width}-${theme}.png`)});
 await page.locator('[data-map-mode="list"]').click();assert(!(await map.isVisible()));await page.locator('[data-course-name="中山"]').click();assert((await page.locator('.map-detail').innerText()).includes('中山'));await page.locator('.map-list').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,`map-list-${width}-${theme}.png`)});
 await page.locator('[data-map-mode="map"]').click();assert(await map.isVisible());
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('PASS map',width,theme);
}
for(const kind of ['sire','pedigree','production','racecourse'])for(const width of [390,1440]){
 await page.setViewportSize({width,height:900});await page.goto(base+'?view='+kind);await page.locator('#'+kind+'Content[data-loaded]').waitFor({timeout:30000});
 assert.equal(await page.locator('.comparison-tool, .research-workbench, [data-appendix-table], .analysis-depth').count(),0);
}
for(const id of [1,4]){
 await page.goto(base+`?horse=${id}&profile=full`);await page.locator('.profile-columns').waitFor();const total=JSON.parse(fs.readFileSync(path.join(__dirname,`../data/horses/${id}.json`))).races.length;assert.equal(await page.locator('[data-race-row]').count(),Math.min(10,total));
 await page.locator('[data-racing-dimension="surface"]').click();await page.locator('[data-race-group]').first().click();assert((await page.locator('[data-race-row]').count())<=total);await page.locator('.race-reset').click();assert.equal(await page.locator('[data-race-row]').count(),Math.min(10,total));
 for(const key of ['broodmare_sire','female_family','breeder']){if(!await page.locator('#drawer.open').count()){await page.goto(base+`?horse=${id}&profile=full`);await page.locator('.profile-columns').waitFor();}const b=page.locator(`.profile-columns [data-profile-filter="${key}"]`).first();const v=await b.getAttribute('data-value');await b.click();await page.locator('#horseRows [data-id]').first().waitFor({state:'attached'});assert.equal(new URL(page.url()).searchParams.get(key),v);assert.equal(await page.locator('#drawer').getAttribute('aria-hidden'),'true');}
 console.log('PASS profile source and navigation',id);
}
await page.goto(base+'?horse=47&profile=full');await page.locator('.profile-columns').waitFor();assert.equal(await page.locator('summary').filter({hasText:'原有同母重赏资料'}).count(),0);await page.locator('[data-related-horse="9"]').last().click();await page.waitForFunction(()=>document.querySelector('#drawerTitle')?.textContent==='ドゥラエレーデ');console.log('PASS verified sibling profile navigation');
assert.deepEqual(errors,[]);console.log('PASS no runtime errors');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
