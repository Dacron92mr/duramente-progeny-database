const { chooseOption } = require('./browser-choice.cjs');
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await(process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});
 const page=await browser.newPage(),errors=[],base=process.env.TEST_BASE_URL||'http://127.0.0.1:8767/duramente-progeny-database/',out=process.env.TEST_OUTPUT_DIR||'/private/tmp/duramente-discovery';fs.mkdirSync(out,{recursive:true});
 page.on('pageerror',e=>errors.push(e.message));
 for(const width of [390,430,768,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.goto(base);await page.locator('.discovery-overview').waitFor();await chooseOption(page.locator('#themeMode'),theme);await page.waitForTimeout(250);
  const guide=page.locator('.discovery-overview');
  if(await guide.getAttribute('open')===null)await guide.locator('summary').click();
  const h=(await guide.boundingBox()).height;if(width===1440)assert(h>40&&h<=150);
  assert.equal(await page.locator('.explorer-controls').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===390||width===1440)await page.screenshot({path:`${out}/home-${width}-${theme}.png`});
  await page.locator('.discovery-paths a').first().click();await page.locator('#horseRows tr').first().waitFor({state:'attached'});assert(new URL(page.url()).searchParams.get('quick')==='g1');
  await guide.locator('summary').click();await page.reload();await guide.waitFor();
  assert.equal(await guide.getAttribute('open'),null);
  const density=page.locator('.explorer-controls > .density-select');
  assert.equal(await page.locator('#listOptions [data-display-mode]').count(),0);
  await page.locator('[data-list-layout="cards"]').click();
  assert(!await density.isVisible());
  await page.locator('[data-list-layout="list"]').click();
  assert(await density.isVisible());
  assert(await page.locator('.explorer-controls').evaluate(el=>el.scrollWidth<=el.clientWidth));
  await page.locator('[data-display-mode="detailed"]').click();await page.locator('[data-display-mode="compact"]').click();
  if(width===1440)await page.screenshot({path:`${out}/list-${theme}.png`});
 }
 // Explicit layout preference takes precedence across breakpoints and survives refresh.
 for(const width of [390,1440]){
  const fresh=await browser.newPage({viewport:{width,height:900}});
  await fresh.goto(base);await fresh.locator('.discovery-overview').waitFor();
  const list=fresh.locator('#progenyView'),initial=width===390?'cards':'list',other=initial==='list'?'cards':'list';
  assert.equal(await list.getAttribute('data-layout'),initial);
  assert.equal(await fresh.locator('.discovery-overview').evaluate(el=>el.open),width===1440);
  await list.locator(`[data-list-layout="${other}"]`).click();
  await fresh.reload();await fresh.locator('.discovery-overview').waitFor();
  assert.equal(await list.getAttribute('data-layout'),other);
  assert(await fresh.locator(other==='list'?'.progeny-table-wrap':'#horseCards').isVisible());
  await fresh.setViewportSize({width:width===390?1440:390,height:900});
  assert.equal(await list.getAttribute('data-layout'),other);
  await fresh.close();
 }
 for(const view of ['sire','pedigree','production']){
  await page.goto(base+'?view='+view);await page.locator('#'+view+'Content[data-loaded]').waitFor();
  for(const button of await page.locator(`[data-${view}-section]`).all()){
   await button.click();await page.waitForTimeout(300);
   const panel=page.locator(`[data-${view}-panel]:visible`).first();
   const selectors=panel.locator('[data-exhibit-view]');
   for(const tab of await selectors.all()){
    await tab.click();assert.equal(await tab.getAttribute('aria-selected'),'true');
    assert(await page.locator('#'+await tab.getAttribute('aria-controls')).isVisible());
   }
   const figures=panel.locator('.chart-canvas:visible');
   const sizes=await figures.evaluateAll(es=>es.map(e=>({id:e.id,width:e.clientWidth,drawn:!!e.querySelector('canvas, table, svg, [data-milestone-index], .graded-timeline-list')})));
   assert(sizes.every(s=>s.width>100&&s.drawn),JSON.stringify(sizes));
   assert.equal(await panel.locator('.analysis-depth, [data-appendix-table]').count(),0);
  }
 }
 for(const width of [390,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.goto(base+'?view=sire&sire=crop');await page.locator('#sireContent[data-loaded]').waitFor();await chooseOption(page.locator('#themeMode'),theme);await page.waitForTimeout(300);
  const cards=page.locator('.cohort-card'),first=cards.first();
  assert.equal(await cards.count(),5);
  const analysis = page.locator('#sireContent');
  assert.equal(await analysis.locator('[data-sire-panel="crop"] .chart-color-key').count(),0);
  assert((await analysis.boundingBox()).width <= 1120);
  assert.equal(await analysis.locator('.chart-context').count(),0);
  assert.equal(await analysis.locator('.chart-sources').count(),1);
  assert.equal(await page.locator('#cohort-bento-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),width===390?2:5);
  const cropProfile=require('../data/analytics/sire_profile.json');
  const original=cropProfile.crops.find(c=>c.label==='2018');
  assert.equal(await first.locator('.cohort-horse').textContent(),original.representatives[0].name);
  const winnerValue=(original.winners/original.foals*100).toFixed(1);
  await page.locator('#crop-exhibit-tab-winners').click();
  assert.equal(await page.locator('#crop-exhibit-tab-winners').evaluate(el=>el.matches(':focus-visible')),false);
  await page.waitForFunction(value=>document.querySelector('.cohort-reading strong').textContent===value,winnerValue);
  await page.locator('#crop-exhibit-tab-winners').press('End');
  assert.equal(await page.locator('#crop-exhibit-tab-awd').getAttribute('aria-selected'),'true');
  assert.match(await page.locator('#crop-exhibit-tab-awd').evaluate(el=>getComputedStyle(el).boxShadow),/3px/);
  await page.locator('#crop-exhibit-tab-awd').press('Home');
  await chooseOption(page.locator('#sireSameAge'),'5');
  const cutoff=Number(require('../data/analytics/methodology.json').last_updated.slice(0,4));
  for(const card of await cards.all()){
   const year=Number(await card.getAttribute('data-progeny-filter-value'));
   if(year+5>=cutoff)assert.match(await card.innerText(),/未满比较年龄/);
  }
  await chooseOption(page.locator('#sireSameAge'),'3');
  await page.locator('#cohort-bento-grid').scrollIntoViewIfNeeded();await page.screenshot({path:`${out}/crop-${width}-${theme}.png`});
  await first.click();await page.waitForURL(url=>url.searchParams.get('year')==='2018');
  await page.locator('.return-view').click();await page.waitForURL(url=>url.searchParams.get('sire')==='crop');

 }
 await page.locator('[data-sire-section="market"]').click();
 const scale = page.locator('#sireMaresCoveredChart');
 await scale.locator('canvas').waitFor();
 for (const [mode,values] of [['excluding',[294,136.71,47.42]],['including',[294,142,48.44]]]) {
  const button = page.locator('[data-market-mode="'+mode+'"]');
  if(mode==='including')await button.click();
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await scale.evaluate(el=>window.echarts.getInstanceByDom(el).getOption().series.map(series=>series.data[1])),values);
 }
 assert.deepEqual(errors,[]);console.log('PASS overview, navigation, themes, density controls and every secondary chart');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
