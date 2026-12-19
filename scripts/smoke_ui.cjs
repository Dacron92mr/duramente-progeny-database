const { chooseOption } = require('./browser-choice.cjs');
/* Run against a local static server; never mutates research data. */
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const horses = JSON.parse(fs.readFileSync(path.join(root, 'data/horses.json')));
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8765/';
const output = process.env.TEST_OUTPUT_DIR || path.join(root, 'test-results');
fs.mkdirSync(output, { recursive: true });
const browserErrors = [];
const failures = [];
const report = [];
let browser;
async function check(name, run) {
  try { await run(); report.push({ name, passed: true }); console.log('PASS', name); }
  catch (error) { failures.push({ name, error: error.message }); console.error('FAIL', name, error.message); }
}
(async () => {
  browser = await (process.env.TEST_BROWSER==='webkit'?webkit:chromium).launch(process.env.TEST_BROWSER==='webkit'?{}:process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('Failed to load resource')) browserErrors.push(message.text()); });
  const requests=[];page.on('request',request=>requests.push(request.url()));
  async function list(query='') {
    await page.goto(base + query);
    await page.locator('#horseRows [data-id]').first().waitFor({ state: 'attached' });
  }
  async function setTheme(theme) {
    await chooseOption(page.locator('#themeMode'),theme);
    await page.waitForFunction(theme => {
      const body = getComputedStyle(document.body);
      return document.documentElement.dataset.theme === theme && body.backgroundColor === (theme === 'dark' ? 'rgb(22, 22, 24)' : 'rgb(245, 245, 247)') && body.color === (theme === 'dark' ? 'rgb(245, 245, 247)' : 'rgb(29, 29, 31)');
    }, theme);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const ids=()=>page.locator('#horseRows [data-id]').evaluateAll(rows=>rows.map(row=>row.dataset.id));
  const waitIds=expected=>page.waitForFunction(ids=>JSON.stringify([...document.querySelectorAll('#horseRows [data-id]')].map(row=>row.dataset.id))===JSON.stringify(ids),expected);
  await check('initial count and deferred chart library', async()=>{
    await list();assert((await page.locator('#resultCount').innerText()).includes(String(horses.length)));assert.equal((await ids()).length,50);assert(!requests.some(url=>url.includes('echarts')));
    const catalogueRequests = requests.filter(url=>new URL(url).pathname.endsWith('/data/horses.json'));
    assert.equal(catalogueRequests.length,1);
    assert.equal(catalogueRequests[0], await page.locator('link[rel="preload"][as="fetch"]').evaluate(link=>link.href));
  });
  await check('appearance radios, toolbar theme color and vector favicon',async()=>{
    const radios = page.getByRole('radiogroup',{name:'外观模式'}).getByRole('radio');
    assert.equal(await radios.count(),3);
    await radios.first().focus();
    await page.keyboard.press('End');
    assert.equal(await radios.last().getAttribute('aria-checked'),'true');
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'),'#161618');
    await page.keyboard.press('Home');
    assert.equal(await radios.first().getAttribute('aria-checked'),'true');
    const favicon = await page.locator('link[rel="icon"]').getAttribute('href');
    const response = await context.request.get(new URL(favicon,base).href);
    assert(response.ok() && (await response.text()).includes('<svg'));
  });
  await check('search Japanese, English, Chinese and aliases',async()=>{
    for(const query of ['タイトルホルダー','Titleholder','領銜','领衔']){
      await page.fill('#mobileSearch',query);await waitIds([String(horses.find(h=>h.name_en==='Titleholder').id)]);
    }
    for(const [query, id] of [['ｱｲｺﾝｔ','8'], ['ﾃﾞｨｱｿﾆｯｸ','709'], ['コンセちゃん','675']]){
      await page.fill('#mobileSearch',query);await waitIds([id]);
    }
    for(const [query,id] of [['米',34],['球',3],['闪',162],['问１０',51],['牛柳',223],['放马',26],['ＩＫＵＮ',8]]) {
      await page.fill('#mobileSearch',query);
      await page.waitForFunction(id=>document.querySelector('#horseRows [data-id]')?.dataset.id===String(id),id);
    }
    await page.click('#clearSearch');await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===50);
  });
  await check('rapid search creates one history entry and restores through Back/Forward',async()=>{
    await list();
    const baseline=await page.evaluate(()=>history.length);
    const search=page.locator('#mobileSearch');
    await search.focus();
    await search.pressSequentially('タイトルホルダー',{delay:10});
    await waitIds([String(horses.find(h=>h.name_en==='Titleholder').id)]);
    await page.waitForFunction(()=>new URL(location.href).searchParams.get('q')==='タイトルホルダー');
    assert.equal((await page.evaluate(()=>history.length))-baseline,1);
    await page.goBack();
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('q'));
    await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===50);
    assert.equal(await page.locator('#mobileSearch').inputValue(),'');
    await page.goForward();
    await waitIds([String(horses.find(h=>h.name_en==='Titleholder').id)]);
    assert.equal(await page.locator('#mobileSearch').inputValue(),'タイトルホルダー');
    const beforeClear=await page.evaluate(()=>history.length);
    await page.click('#clearSearch');
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('q'));
    await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===50);
    assert.equal((await page.evaluate(()=>history.length))-beforeClear,1);
  });
  await check('desktop cards fit their contents and filters stay anchored',async()=>{
    await list();
    await page.click('[data-list-layout="cards"]');
    const cards = page.locator('#horseCards .horse-card');
    assert.equal(await cards.count(),50);
    const cut = await cards.evaluateAll(nodes=>nodes.filter(card=>{
      const outer = card.getBoundingClientRect();
      return [...card.querySelectorAll('span')].some(child=>{
        const box = child.getBoundingClientRect();
        return box.height && (box.top < outer.top - 1 || box.bottom > outer.bottom + 1);
      });
    }).length);
    assert.equal(cut,0);
    for (const name of ['天皇賞(春)', 'スプリンターズS', 'JBCレディスクラシック']) {
      const card = cards.filter({hasText:name}).first();
      assert(await card.evaluate(el => {
        const line = el.querySelector('.horse-card-summary');
        const win = line.querySelector('.win-name');
        const grade = line.querySelector('.grade-pill').getBoundingClientRect();
        const prize = el.querySelector('.horse-card-prize').getBoundingClientRect();
        const box = win.getBoundingClientRect();
        return prize.bottom <= line.getBoundingClientRect().top && grade.bottom > box.top &&
          box.height <= parseFloat(getComputedStyle(win).lineHeight) + 1 &&
          win.scrollWidth <= win.clientWidth + 1 && line.scrollWidth <= line.clientWidth + 1;
      }), name);
    }
    assert.equal(await page.locator('.horse-name.horse-link,.horse-name svg').count(),0);
    await page.click('#filterOpen');
    const panel = page.locator('#filtersPanel');
    const position = await panel.boundingBox(), trigger = await page.locator('#filterOpen').boundingBox();
    assert(Math.abs(position.y - trigger.y - trigger.height - 8) < 2);
    assert.equal(await panel.getAttribute('aria-modal'),'false');
    await chooseOption(page.locator('#year'),'2019');
    const expected = horses.filter(h=>h.birth_year===2019).length;
    await page.waitForFunction(n=>document.querySelector('#filterMatchCount').textContent === n+' 匹',expected);
    assert.match(await cards.first().innerText(),/2019/);
    await page.mouse.click(8,8);
    await panel.waitFor({state:'hidden'});
    await page.evaluate(()=>localStorage.removeItem('duramente-list-layout'));
    await list();
  });
  await check('same-dam choices stay in the pedigree panel and leave the toolbar intact',async()=>{
    assert.deepEqual(await page.locator('.primary-shortcuts button').allTextContents(),['全部','现役','G1 冠军','重赏冠军']);
    const panel = page.locator('#filtersPanel');
    const pedigree = panel.locator('details.filter-group').filter({hasText:'血统与其他条件'});
    assert.equal(await page.locator('[data-sibling]').count(),2);
    assert.equal(await pedigree.locator('[data-sibling]').count(),2);
    await page.click('#filterOpen');
    const basic = panel.locator(':scope > .filter-row');
    const sex = await basic.locator('label:has(#sex)').boundingBox();
    const color = await basic.locator('label:has(#color)').boundingBox();
    assert.equal(sex.y,color.y); assert(color.x > sex.x);
    await pedigree.locator(':scope > summary').click();
    const {withChampions} = await import('../src/sibling-champions.mjs');
    const catalog = JSON.parse(fs.readFileSync(path.join(root,'data/black_type_siblings.json')));
    const all = withChampions(horses,catalog);
    for(const [key,label] of [['g1','有 G1 同母马'],['graded','有重赏同母马']]) {
      const button = pedigree.getByRole('button',{name:label,exact:true});
      await button.click();
      await page.waitForFunction(k=>new URL(location.href).searchParams.get('sibling')===k,key);
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.equal(await pedigree.locator('[data-sibling][aria-pressed="true"]').count(),1);
      const n = all.filter(h=>h['sibling_'+key]).length;
      assert(n > 0 && n < horses.length);
      await page.waitForFunction(n=>document.querySelector('#filterMatchCount').textContent === n+' 匹', n);
      assert.equal((await page.locator('[data-remove-filter="sibling"]').textContent()).trim(),label);
    }
    await page.keyboard.press('Escape');
    await page.reload();
    const chip=page.locator('[data-remove-filter="sibling"]');
    assert.equal((await chip.innerText()).trim(),'有重赏同母马');
    await chip.click();
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('sibling'));
    await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===50);
  });
  await check('combined filters, chips and quick filters',async()=>{
    await page.click('[data-quick="graded"]');await page.click('#filterOpen');await chooseOption(page.locator('#sex'),'牝');await chooseOption(page.locator('#year'),'2019');await page.keyboard.press('Escape');
    const expected=horses.filter(h=>['G1','G2','G3'].includes(h.achievement_class)&&h.sex==='牝'&&h.birth_year===2019).sort((a,b)=>b.earnings_netkeiba-a.earnings_netkeiba).map(h=>String(h.id));await waitIds(expected);
    await page.click('[data-remove-filter="year"]');assert(!new URL(page.url()).searchParams.has('year'));
    await page.click('[data-quick=""]');await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===50);
  });
  await check('display preference, page sizes, sorting and URL restoration',async()=>{
    await page.getByRole('button',{name:'更多列表选项'}).click();await page.click('[data-display-mode="detailed"]');await page.reload();await page.locator('#horseRows [data-id]').first().waitFor();assert.equal(await page.locator('#progenyView').getAttribute('data-display'),'detailed');
    await page.getByRole('button',{name:'更多列表选项'}).click();await page.click('[data-display-mode="compact"]');
    for(const n of [20,100,50]) {await chooseOption(page.locator('#pageSize'),String(n));await page.waitForFunction(n=>document.querySelectorAll('#horseRows [data-id]').length===n,n);}
    await chooseOption(page.locator('#pageSize'),'20');await page.click('#next');await page.waitForFunction(()=>new URL(location.href).searchParams.get('offset')==='20');const before=await ids();await page.reload();await waitIds(before);assert.equal(await page.locator('#pageSize [aria-checked=true]').getAttribute('value'),'20');
    await page.getByRole('button',{name:'更多列表选项'}).click();await chooseOption(page.locator('#sort'),'name');const sorted=horses.toSorted((a,b)=>a.name.localeCompare(b.name,'ja')).slice(0,20).map(h=>String(h.id));await waitIds(sorted);
  });
  await check('detail, adjacent navigation, focus trap and history',async()=>{
    await list();const opener=page.locator('#horseRows [data-id]').first();await opener.click();await page.waitForFunction(()=>document.querySelector('#drawerTitle')?.textContent==='タイトルホルダー');
    await page.keyboard.press('Shift+Tab');assert(await page.evaluate(()=>document.querySelector('#drawerPanel').contains(document.activeElement)));
    await page.click('#nextHorse');await page.waitForFunction(()=>document.querySelector('#drawerTitle')?.textContent==='スターズオンアース');
    await page.click('#previousHorse');await page.waitForFunction(()=>document.querySelector('#drawerTitle')?.textContent==='タイトルホルダー');
    assert.equal(await page.locator('button[data-profile]').count(),0);
    assert(await page.locator('.race-table').isVisible());assert(await page.locator('.stud-section').count());assert.equal(await page.locator('.source-section').count(),0);
    assert(await page.locator('.dosage-summary a[data-link-purpose="source"]').isVisible());
    await page.keyboard.press('Escape');assert.equal(await page.locator('#drawer').getAttribute('aria-hidden'),'true');assert.equal(await opener.evaluate(el=>el===document.activeElement),true);
    await page.goBack();await page.waitForFunction(()=>document.querySelector('#drawer').classList.contains('open'));await page.goForward();await page.waitForFunction(()=>!document.querySelector('#drawer').classList.contains('open'));
  });
  await check('CSV exports all filtered rows, including beyond current page',async()=>{
    await list('?sex=牝&limit=20');const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'更多列表选项'}).click();await page.click('#exportCsv');const download=await downloadPromise;const file=await download.path();const csv=fs.readFileSync(file,'utf8');assert(csv.startsWith('\uFEFF'));assert.equal(csv.trimEnd().split('\r\n').length,1+horses.filter(h=>h.sex==='牝').length);
  });
  await check('empty results and recovery',async()=>{
    await page.fill('#mobileSearch','NONEXISTENT-HORSE-XYZ');await page.locator('.progeny-table .empty-state').waitFor();await page.locator('.progeny-table [data-clear-filters]').click();await page.waitForFunction(()=>document.querySelectorAll('#horseRows [data-id]').length===20);
  });
  await check('detailed table scroll keeps name and header fixed; filter inspector',async()=>{
    await list();await page.getByRole('button',{name:'更多列表选项'}).click();await page.click('[data-display-mode="detailed"]');
    const wrap=page.locator('.progeny-table-wrap');const first=page.locator('#horseRows .horse-column').first();
    const before=await first.boundingBox();await wrap.evaluate(el=>{el.scrollLeft=500;el.scrollTop=200;});
    const after=await first.boundingBox();assert(Math.abs(before.x-after.x)<2);
    assert(await page.locator('.sticky-horse-head').evaluate(el=>getComputedStyle(el).position==='sticky'));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,'detailed-1440-light.png')});
    await page.click('#filterOpen');await page.screenshot({path:path.join(output,'filters-1440-light.png')});await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'更多列表选项'}).click();await page.click('[data-display-mode="compact"]');
  });
  await check('blocked external photo shows source fallback',async()=>{
    await page.route('https://db.netkeiba.com/show_photo.php?**',route=>route.abort());
    await page.goto(base+'?horse=2');await page.locator('#horsePhoto .photo-empty').waitFor({timeout:15000});
    assert((await page.locator('#horsePhoto a').getAttribute('href')).startsWith('https://db.netkeiba.com/photo/'));
    await page.screenshot({path:path.join(output,'detail-1440-light.png')});await page.keyboard.press('Escape');
    await page.unroute('https://db.netkeiba.com/show_photo.php?**');
  });
  for(const width of [1440,1280,768,390])for(const theme of ['light','dark'])await check(`layout ${width} ${theme}`,async()=>{
    await page.setViewportSize({width,height:900});await list();await setTheme(theme);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(width>=768)assert(await page.locator('.progeny-table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:path.join(output,`after-${width}-${theme}.png`)});
    if(width===390){
      await page.click('#sidebarToggle');await page.locator('.main-nav').waitFor({state:'visible',timeout:3000});assert(await page.locator('.main-nav').isVisible());await page.click('[data-view="progeny"]');
      await page.click('#filterOpen');await page.keyboard.press('Shift+Tab');assert(await page.evaluate(()=>document.querySelector('#filtersPanel').contains(document.activeElement)));await page.keyboard.press('Escape');
      await page.locator('#horseCards [data-id]').first().click();await page.waitForFunction(()=>document.querySelector('#drawerTitle')?.textContent==='タイトルホルダー');assert(await page.locator('#drawerPanel').evaluate(el=>el.scrollWidth<=el.clientWidth));await page.screenshot({path:path.join(output,`detail-${width}-${theme}.png`)});await page.keyboard.press('Escape');
    }
  });
  for(const width of [1440,390])for(const view of ['sire','pedigree','production','racecourse'])await check(`analysis ${view} at ${width}`,async()=>{
    await page.setViewportSize({width,height:900});await page.goto(`${base}?view=${view}`);await page.locator(`#${view}Content[data-loaded]`).waitFor({timeout:30000});
    const footer = page.locator(`#${view}Content .chart-sources`);
    assert.equal(await footer.count(),1);
    assert.equal(await footer.locator(':scope > summary').innerText(),'数据口径与来源');
    assert.equal(await page.locator(`#${view}Content .chart-context`).count(),0);
    assert(await footer.locator('.chart-source-links a').count()>0);
    if (view === 'production') {
      // An interrupted ECharts morph can retain a zero-width path despite correct series data.
      await page.waitForFunction(() => {
        const chart = window.echarts.getInstanceByDom(document.getElementById('breederMainChart'));
        const bar = chart?.getModel().getSeriesByIndex(0)?.getData().getItemGraphicEl(0);
        return bar?.shape.width > 0 && Math.abs(bar.getBoundingRect().width - bar.shape.width) < 2;
      });
    }
    const evidence=page.locator(`#${view}Content .research-evidence`);
    if(await evidence.count()) { await page.screenshot({path:path.join(output,`workspace-${view}-${width}.png`)}); await evidence.locator('summary').first().click(); }
    const attr={sire:'sire',pedigree:'pedigree',production:'production'}[view];
    const buttons=attr?await page.locator(`[data-${attr}-section]`).all():[];
    for(const button of buttons){await button.click();await page.locator(`#${view}Content canvas:visible, #${view}Content .atlas-svg:visible, #${view}Content .graded-timeline-list:visible`).first().waitFor({timeout:10000});}
    if(buttons.length){
      await buttons[0].focus();await page.keyboard.press('ArrowRight');assert.equal(await buttons[1].getAttribute('aria-selected'),'true');
      await page.keyboard.press('End');assert.equal(await buttons.at(-1).getAttribute('aria-selected'),'true');
      await page.keyboard.press('Home');assert.equal(await buttons[0].getAttribute('aria-selected'),'true');
      await buttons.at(-1).click();
    }
    for(const theme of ['light','dark']){
      await setTheme(theme);await page.locator(`#${view}Content[data-loaded]`).waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert((await page.locator(`#${view}Content canvas:visible, #${view}Content .atlas-svg:visible, #${view}Content .graded-timeline-list:visible`).count())>0);
      await page.screenshot({path:path.join(output,`${view}-${width}-${theme}.png`)});
      const zoom=page.locator(`#${view}Content .chart-actions button:visible`).first();
      if(await zoom.count()){
        await zoom.click();await page.locator('.chart-dialog[open] canvas').first().waitFor();
        assert(await page.locator('.chart-dialog').evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
        await page.keyboard.press('Escape');assert(await zoom.evaluate(el=>el===document.activeElement));
      }
    }
  });
  await check('charts load from the pinned Pages runtime',async()=>{
    await page.goto(base + '?view=sire&sire=annual');
    await page.locator('#sireLeadingAnnualRankChart canvas').waitFor();
    const runtime = requests.filter(url=>new URL(url).pathname.endsWith('/echarts.min.js'));
    assert(runtime.length>0);
    assert(runtime.every(url=>url===new URL('vendor/echarts-5.6.0/echarts.min.js', base).href));
    assert.equal(await page.evaluate(()=>window.echarts.version),'5.6.0');
  });
  await check('no JavaScript runtime errors',async()=>assert.deepEqual(browserErrors,[]));
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({base,passed:report.length,failures,browserErrors},null,2));
  console.log(`${report.length} passed; ${failures.length} failed`);
  if(failures.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>browser?.close());
