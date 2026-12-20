const { chooseOption } = require('./browser-choice.cjs');
const{chromium,webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await(process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:{executablePath:process.env.CHROME_PATH});const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const base=process.env.TEST_BASE_URL||'http://127.0.0.1:8767/duramente-progeny-database/',out=process.env.TEST_OUTPUT_DIR||'/private/tmp/duramente-pr3/final';fs.mkdirSync(out,{recursive:true});await page.route('**/show_photo.php?**',r=>r.abort());
 for(const width of [390,430,768,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.goto(base+'?view=sire');await page.locator('#sireContent[data-loaded]').waitFor();await chooseOption(page.locator('#themeMode'),theme);assert.equal(await page.locator('.career-honour').count(),3);
  assert(await page.locator('.career-honours').isVisible());await page.locator('.career-honours').scrollIntoViewIfNeeded();if([390,1440].includes(width))await page.screenshot({path:`${out}/honours-${width}-${theme}.png`});
  assert.deepEqual(await page.locator('[data-rank-group]').evaluateAll(nodes=>nodes.map(n=>n.dataset.rankGroup)),['Annual','Juvenile','First']);
  if (width === 1440) {
   const trends = page.locator('.ranking-trend');
   assert.equal(await trends.count(), 2);
   assert(await trends.evaluateAll(cards=>cards.every(card=>
    card.offsetHeight === card.nextElementSibling.offsetHeight &&
    card.querySelector('.chart-canvas').offsetHeight >= 235)));
  }
  const juvenile=page.locator('[data-rank-group="Juvenile"]');
  assert.equal(await juvenile.locator('[data-rank-year][aria-pressed=true]').getAttribute('data-rank-year'),'2022');
  const verifiedYears=['2020','2021','2022','2023','2024'];
  assert.deepEqual(await juvenile.locator('[data-rank-year]').evaluateAll(buttons=>buttons.map(b=>b.dataset.rankYear)),[...new Set(verifiedYears)].sort());
  for(const scope of ['two_year_jra','two_year_all']){
    await juvenile.locator('[data-rank-category="'+scope+'"]').click();
    const axis=await juvenile.locator('.ranking-trend .chart-canvas').evaluate(el=>window.echarts.getInstanceByDom(el).getOption().xAxis[0].data.map(String));
    assert.deepEqual(axis,verifiedYears);
    assert.equal(await juvenile.locator('[data-rank-year]').count(),5);
  }
  const annual=page.locator('[data-rank-group="Annual"]');
  assert(await annual.locator('[data-rank-year="2026"]').count());
  const amounts=await annual.locator('.rank-value').allTextContents();
  assert.deepEqual(amounts.slice(0,2),['446,028.8','439,925.0']);
  assert(amounts.every(a=>/\.\d$/.test(a)));
  const measures=await annual.locator('.rank-measure').evaluateAll(rows=>rows.map(r=>[...r.querySelectorAll('.rank-bar-meter,.rank-value,i')].map(el=>el.getBoundingClientRect().width)));
  assert(measures.every(([track,fill,value])=>track>0 && track===measures[0][0] && value===measures[0][2]));
  assert(measures[0][1]>measures[1][1]);
  await juvenile.locator('[data-rank-year="2024"]').click();
  assert.equal(await juvenile.locator('tbody tr').count(),10);
  assert.match(await juvenile.locator('[data-selected-season]').innerText(), /2024 年/);
  await juvenile.locator('[data-rank-year="2022"]').click();
  assert.match(await juvenile.locator('[data-selected-season]').innerText(), /2022 年.*冠军/s);
  assert.match(await juvenile.locator('tbody tr').first().innerText(),/ドゥラメンテ.*冠军/s);
  const first=page.locator('[data-rank-group="First"]');
  await first.locator('[data-rank-category="first_crop_jra"]').click();
  await first.locator('[data-rank-metric="ei"]').click();
  assert.equal(await first.locator('.rank-value').first().innerText(),'1.45');
  for(const scope of ['all','JRA','NAR']){
   await page.locator('#sireMilestoneScope button[value="'+scope+'"]').click();
   const target=page.locator('#cumulativeMilestoneTimeline');assert.equal(await target.getAttribute('data-scope'),scope);await target.locator('[data-milestone-index]').first().click();assert.match(await target.locator('.milestone-detail').innerText(),/第100胜/);await target.locator('[data-milestone-index]').last().click();assert.equal(await target.locator('[aria-pressed="true"]').count(),1);
  }
  await page.locator('#sireMilestoneScope button[value="all"]').click();
  await page.locator('.milestone-step').first().click();
  assert.match(await page.locator('.milestone-race').innerText(), /新潟 3回3日 · 7R/);
  assert.match(await page.locator('.milestone-source').getAttribute('href'), /^https:\/\/db\.netkeiba\.com\/race\//);
  await page.locator('.milestone-winner').click();
  await page.locator('#drawerPanel[data-profile="full"]').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('horse'),'15');
  await page.keyboard.press('Escape');
  if(width===1440){await page.locator('#cumulativeMilestoneTimeline').scrollIntoViewIfNeeded();await page.screenshot({path:`${out}/milestones-${theme}.png`});}
  await page.locator('[data-sire-section="graded"]').click();
  const timeline = page.locator('.graded-timeline-column.is-active');
  await timeline.locator('.graded-event .grade-pill').first().waitFor();
  const national=timeline.locator('.grade-pill').filter({hasText:/^J(?:pn|\.G)[123]$/});
  assert(await national.count()>0);
  assert(await national.evaluateAll(nodes=>nodes.every(node=>node.classList.contains('grade-g'+node.textContent.at(-1)))));
  await page.locator('#gradedWinsMobileTabs [data-mode=horse]').click();
  assert.equal(await timeline.getAttribute('data-graded-column'),'horse');
  await page.goto(base+'?view=pedigree&pedigree=bms');
  const shares=page.locator('#bmsCropShareChart');
  await shares.locator('canvas').waitFor();
  const options=await shares.evaluate(el=>{
    const {series,xAxis,yAxis}=window.echarts.getInstanceByDom(el).getOption();
    return {years:xAxis[0].data, max:yAxis[0].max,
      types:series.map(s=>s.type+':'+s.stack),
      totals:xAxis[0].data.map((_,i)=>series.reduce((n,s)=>n+s.data[i].count,0)),
      sums:xAxis[0].data.map((_,i)=>series.reduce((n,s)=>n+s.data[i].value,0))};
  });
  assert.deepEqual(options.years,['2018','2019','2020','2021','2022']);
  assert.deepEqual(options.types,Array(6).fill('bar:crop'));
  assert.equal(options.max,100);
  assert(options.sums.every(n=>Math.abs(n-100)<1e-8));
  assert.deepEqual(options.totals,[189,202,122,118,95]);
  await page.locator('#bmsShareView [value=trend]').click();
  assert.equal(await shares.evaluate(el=>window.echarts.getInstanceByDom(el).getOption().series[0].type),'line');
  await page.locator('#bmsShareView [value=stack]').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(base+'?view=production&production=club');await page.locator('#productionContent[data-loaded]').waitFor();assert.equal(await page.locator('#clubSankeyOwner').inputValue(),'all');
  const clubKpis = page.locator('.club-summary-band');
  assert(await clubKpis.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('#clubFarmExhibit').getBoundingClientRect().top));
  assert.equal(await page.locator('#clubCompareA,#clubCompareB').count(),0);
  await chooseOption(page.locator('#clubWinSex'),'牝');
  await page.locator('#clubWinSex [aria-checked="true"]').press('End');
  assert.equal(await page.locator('#clubWinSex [aria-checked="true"]').innerText(),'骟');
  await page.locator('[data-production-section="broodmare"]').click();
  await chooseOption(page.locator('#damAgeMetric'),'graded');
  await page.waitForFunction(() => echarts.getInstanceByDom(document.querySelector('#damAgeRateChart'))?.getOption().series[0].name === '重赏马率');
  await page.locator('[data-production-section="farm"]').click();
  const farmChart = page.locator('#breederMainChart');
  await page.waitForFunction(() => echarts.getInstanceByDom(document.querySelector('#breederMainChart'))?.getOption().yAxis[0].data.length === 10);
  await chooseOption(page.locator('#breederMainLimit'),'all');
  const farmTotal = require('../data/analytics/breeders.json').table.length;
  assert.equal(await farmChart.evaluate(el => echarts.getInstanceByDom(el).getOption().yAxis[0].data.length),farmTotal);
  assert(await farmChart.evaluate(el => el.parentElement.scrollHeight > el.parentElement.clientHeight));

  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.goto(base+'?horse=8&profile=full');await page.locator('.profile-columns').waitFor();assert.match(await page.locator('.profile-highlight .grade-pill').innerText(),/Jpn1/);await page.locator('[data-race-records] .race-open').first().waitFor();assert.match(await page.locator('#profile-racing .race-table').textContent(),/Jpn1/);
  await page.goto(base+'?horse=1&profile=full');await page.locator('.notable-siblings').waitFor();assert.match(await page.locator('.notable-siblings').innerText(),/Melody Lane/);
  if ([390,1440].includes(width)) {
   for (const [id, name, target, linkedName] of [
    [2,'触动心弦'], [84,'シーブリーズライフ'], [58,'アスコルティ',83,'アスコルターレ'],
    [88,'ラッドルチェンド',184,'モルトマエストーソ'], [340,'プリーミー',299,'プリーミー']
   ]) {
    await page.goto(base+`?horse=${id}&profile=full`,{waitUntil:'domcontentloaded'});
    const card=page.locator('#drawer.open .notable-siblings');
    await card.waitFor();
    assert.equal(await card.locator('h4').innerText(),id===2?'其他知名近亲':'其他知名同母马');
    assert((await card.innerText()).includes(name));
    await card.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.waitForTimeout(180);
    assert(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(await page.locator('#drawerPanel').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:`${out}/relative-${id}-${width}-${theme}.png`});
    if (target) {
     await card.locator(`button[data-related-horse="${target}"]`).click();
     await page.waitForFunction(expected=>document.querySelector('#drawerTitle')?.textContent===expected,linkedName);
     if (target===299) assert.equal(await card.count(),0);
    }
   }
  }
  await page.goto(base+'?horse=40');await page.locator('.profile-columns').waitFor();assert.match(await page.locator('#detail').innerText(),/富士/);
  assert(await page.locator('#drawerPanel').evaluate(e=>e.scrollWidth<=e.clientWidth));
  console.log('PASS PR3',width,theme);
 }
 await page.setViewportSize({width:1440,height:900});await page.goto(base+'?view=pedigree&pedigree=bms');const rep=page.locator('.nicking-representatives a.representative-horse-item:visible').first();await rep.waitFor();assert(Number.parseFloat(await rep.evaluate(el=>getComputedStyle(el).borderRadius))>0);await rep.click();await page.locator('#drawer.open').waitFor();
 assert.deepEqual(errors,[]);console.log('PASS no runtime errors');await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});
