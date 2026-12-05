const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await(process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});
 const page=await browser.newPage(),errors=[],base=process.env.TEST_BASE_URL||'http://127.0.0.1:8767/duramente-progeny-database/',out=process.env.TEST_OUTPUT_DIR||'/private/tmp/duramente-discovery';fs.mkdirSync(out,{recursive:true});
 page.on('pageerror',e=>errors.push(e.message));
 for(const width of [390,430,768,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.goto(base);await page.locator('.discovery-overview').waitFor();await page.selectOption('#themeMode',theme);await page.waitForTimeout(250);
  const guide=page.locator('.discovery-overview');
  if(await guide.getAttribute('open')===null)await guide.locator('summary').click();
  const h=(await guide.boundingBox()).height;if(width===1440)assert(h>40&&h<=150);
  assert.equal(await page.locator('.explorer-controls').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===390||width===1440)await page.screenshot({path:`${out}/home-${width}-${theme}.png`});
  await page.locator('.discovery-paths a').first().click();await page.locator('#horseRows tr').first().waitFor({state:'attached'});assert(new URL(page.url()).searchParams.get('quick')==='g1');
  await guide.locator('summary').click();await page.reload();await guide.waitFor();
  assert.equal(await guide.getAttribute('open'),null);
  await page.getByRole('button',{name:'更多列表选项'}).click();await page.locator('[data-display-mode="detailed"]').click();await page.getByRole('button',{name:'更多列表选项'}).click();await page.locator('[data-display-mode="compact"]').click();
  if(width===1440)await page.screenshot({path:`${out}/list-${theme}.png`});
 }
 // Explicit layout preference takes precedence across breakpoints and survives refresh.
 for(const width of [390,1440]){
  const fresh=await browser.newPage({viewport:{width,height:900}});
  await fresh.goto(base);await fresh.locator('.discovery-overview').waitFor();
  const list=fresh.locator('#progenyView'),initial=width===390?'cards':'list',other=initial==='list'?'cards':'list';
  assert.equal(await list.getAttribute('data-layout'),initial);
  assert.equal(await fresh.locator('.discovery-overview').getAttribute('open'),null);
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
   const sections=page.locator('.analysis-depth:visible');
   for(const d of await sections.all()){
    assert.equal(await d.getAttribute('open'),null);await d.locator(':scope > summary').click();await page.waitForTimeout(300);
    const sizes=await d.locator('.chart-canvas:visible').evaluateAll(es=>es.map(e=>({id:e.id,width:e.clientWidth,canvas:!!e.querySelector('canvas'),htmlChart:!!e.querySelector('table, svg, [data-milestone-index]')})));
    assert(sizes.every(s=>s.width>100 && (s.canvas || s.htmlChart)),JSON.stringify(sizes));await d.locator(':scope > summary').click();
   }
  }
 }
 for(const width of [390,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.goto(base+'?view=sire&sire=crop');await page.locator('#sireContent[data-loaded]').waitFor();await page.selectOption('#themeMode',theme);await page.waitForTimeout(300);
  assert(await page.locator('#sireSameAgeChart').isVisible());assert(await page.locator('#sireCropGradedChart').isVisible());assert(!(await page.locator('#sireCropEarningsChart').isVisible()));
  await page.locator('#sireSameAgeChart').scrollIntoViewIfNeeded();await page.screenshot({path:`${out}/crop-${width}-${theme}.png`});
 }
 assert.deepEqual(errors,[]);console.log('PASS overview, navigation, themes, density controls and every secondary chart');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
