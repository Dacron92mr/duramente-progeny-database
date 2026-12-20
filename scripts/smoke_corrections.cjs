const { chooseOption } = require('./browser-choice.cjs');
const {chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await (process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});
 const page=await browser.newPage({reducedMotion:'reduce'}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8765/',out=process.env.TEST_OUTPUT_DIR||'test-results';fs.mkdirSync(out,{recursive:true});
 // Public QA screenshots exclude third-party photos; photo networking has a separate suite.
 await page.route('**/show_photo.php?**',r=>r.abort());
 const badges=async selector=>{
  for(const badge of await page.locator(selector).all())if(await badge.isVisible()){
   const b=await badge.boundingBox();assert(b.width<85&&b.height<32,JSON.stringify(b));
   assert.equal(await badge.evaluate(e=>getComputedStyle(e).display),'inline-flex');
  }
 };
 for(const width of [390,430,768,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:1000});await page.goto(base);await page.locator('#horseRows [data-id]').first().waitFor({state:'attached'});await chooseOption(page.locator('#themeMode'),theme);
  assert.equal(await page.locator('.progeny-table th').filter({hasText:'最高成就'}).count(),0);
  await page.locator('[data-list-layout="list"]').click();
  for(const mode of ['compact','detailed']){
   await page.locator(`button[data-display-mode="${mode}"]`).click();
   await badges('#horseRows .grade-pill, #horseCards .grade-pill');assert.equal(await page.locator('.achievement-cell, .horse-card-head .grade-pill').count(),0);
   if(width===1440&&theme==='light'){
    if(mode==='detailed')await page.locator('.progeny-table-wrap').evaluate(e=>e.scrollLeft=e.scrollWidth);
    await page.screenshot({path:`${out}/list-${mode}.png`});
   }
  }
  await page.setViewportSize({width,height:1000});await page.goto(base+'?view=racecourse');await page.locator('#racecourseContent[data-loaded]').waitFor();await chooseOption(page.locator('#themeMode'),theme);
  await page.locator('[data-atlas-region="japan"]').click();
  await page.locator('.atlas-paper .atlas-status').waitFor({state:'hidden'});
  await chooseOption(page.locator('#mapRegion'),'all');
  const canvas=page.locator('svg.atlas-svg');await canvas.scrollIntoViewIfNeeded();
  const cluster=canvas.locator('.is-cluster').first();
  if (await cluster.count()){
    const count=Number(await cluster.locator('.pin-count').textContent());
    await cluster.locator('.pin-dot').click();
    await page.locator('[data-cluster-course]').first().waitFor();
    assert.equal(await page.locator('[data-cluster-course]').count(),count);
    await page.locator('[data-cluster-course]').first().click();assert(await page.locator('[data-course-population]').isVisible());
  }
  await chooseOption(page.locator('#mapRegion'),'east');await page.locator('[data-course-name="東京"]').click();assert((await page.locator('.map-detail').innerText()).includes('東京'));
  await page.locator('#mapReset').click();await page.setViewportSize({width,height:1400});await page.locator('.map-stage').screenshot({path:`${out}/map-${width}-${theme}.png`});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('PASS grades and circular map',width,theme);
 }
 // Seven data cases, both list modes and profile modes, on desktop and mobile.
 for(const width of [1440,390])for(const id of [1,20,17,15,11,10,202]){
  await page.setViewportSize({width,height:1000});
  const horse=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,`../data/horses/${id}.json`))).horse;
  await page.goto(base+`?q=${encodeURIComponent(horse.name)}`);await page.locator(`#horseRows [data-id="${id}"]`).waitFor({state:'attached'});
  const expected={1:'G1',20:'G2',17:'G3',15:'Jpn3',11:'J.G2',10:'OP',202:null}[id];
  await page.locator('[data-list-layout="list"]').click();
  for(const display of ['compact','detailed']){
    await page.locator(`button[data-display-mode="${display}"]`).click();await badges('#horseRows .grade-pill, #horseCards .grade-pill');
    const badge=page.locator(`#horseRows tr[data-horse-row="${id}"] .record-cell .grade-pill`);
    assert.equal(await badge.count(),expected?1:0);if(expected){
      assert.equal(await badge.innerText(),expected);
      if (/^[GJ]/.test(expected)) assert((await badge.getAttribute('class')).includes('grade-g'+expected.at(-1)));
    }
  }
  for(const mode of ['quick','full']){
   await page.goto(base+`?horse=${id}&profile=${mode}`);await page.locator('.profile-columns').waitFor();assert.equal(await page.locator('#drawerPanel dt').filter({hasText:'最高成就'}).count(),0);
   await badges('#drawerPanel .profile-group .grade-pill');
   if(id===1&&((width===390&&mode==='quick')||(width===1440&&mode==='full'))){await page.waitForFunction(()=>document.querySelector('#horsePhoto img')?.naturalWidth>0);await page.screenshot({path:`${out}/profile-${mode}.png`});}
  }
 }
 assert.deepEqual(errors,[]);console.log('PASS seven grade cases and no runtime errors');await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
