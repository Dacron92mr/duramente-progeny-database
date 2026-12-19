const { chooseOption } = require('./browser-choice.cjs');
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const browserType = process.env.TEST_BROWSER === 'webkit' ? webkit : chromium;
  const browser = await browserType.launch(
    process.env.TEST_BROWSER === 'webkit' ? {} : { executablePath: process.env.CHROME_PATH },
  );
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:8769/';
  const output = process.env.TEST_OUTPUT_DIR || '/private/tmp/duramente-citations';
  fs.mkdirSync(output, { recursive: true });

  const cases = [
    { view: 'pedigree', topics: ['bms','nicking'] },
    { view: 'pedigree', tab: '[data-pedigree-section="family"]', topics: ['family'] },
    { view: 'pedigree', tab: '[data-pedigree-section="inbreeding"]', topics: ['cross'] },
    { view: 'pedigree', tab: '[data-pedigree-section="dosage"]', topics: ['dosage'] },
    { view: 'production', topics: ['farm'] },
    {
      view: 'production',
      tab: '[data-production-section="broodmare"]',
      topics: ['birthMonth', 'maternalAge', 'parity', 'reproduction'],
    },
    { view: 'sire', tab: '[data-sire-section="crop"]', topics: ['cohort', 'awd'] },
    { view: 'sire', tab: '[data-sire-section="annual"]', topics: ['indices'] },
    { view: 'racecourse', topics: ['racecourse'] },
    { view: 'sire', tab: '[data-sire-section="market"]', topics: ['market'] },
    { view: 'production', tab: '[data-production-section="club"]', topics: ['club'] },
  ];

  for (const width of [390, 430, 768, 1440]) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 });
      for (const testCase of cases) {
        await page.goto(`${base}?view=${testCase.view}`);
        await page.locator('[data-research-topic]').first().waitFor({ state: 'attached' });
        await chooseOption(page.locator('#themeMode'),theme);
        if (testCase.tab) await page.locator(testCase.tab).click();

        for (const topic of testCase.topics) {
          const section = page.locator(`[data-research-topic="${topic}"]:visible`);
          await section.waitFor();
          assert.equal(await section.locator('xpath=ancestor::details').count(),0,topic+' hidden in appendix');
          assert.match(await section.locator(':scope > p').innerText(),/\S/);
          const guides = section.locator('.topic-source:visible');
          assert(await guides.count() >= 1 && await guides.count() <= 2,topic);
          for (const link of await guides.all()) {
            assert.match(await link.getAttribute('href'),/^https:/);
            assert.equal(await link.getAttribute('target'),'_blank');
            assert.equal(await link.locator('use[href$="#external"]').count(),1);
          }
          const papers = section.locator('.research-disclosure');
          if (await papers.count()) {
            assert.equal(await papers.getAttribute('open'),null);
            const summary = papers.locator('summary');
            const count = Number((await summary.innerText()).match(/\d+/)[0]);
            await summary.click();
            assert.equal(await papers.locator('li:visible').count(),count);
            assert.equal(await papers.locator('a[href^="https://doi.org/"]:visible').count(),count);
            await summary.press('Enter');
            assert.equal(await papers.getAttribute('open'),null);
          }
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),topic+' overflow');
          if ((width === 390 || width === 1440) && ['maternalAge','bms','dosage','indices'].includes(topic)) {
            await section.evaluate(el=>el.querySelector('summary')?.blur());
            await section.scrollIntoViewIfNeeded();
            await page.screenshot({path:path.join(output,`${topic}-${width}-${theme}.png`)});
          }
        }
        const footer = page.locator('#'+testCase.view+'Content > .chart-sources, #'+testCase.view+'Content #racecourseAppendix .chart-sources');
        if (testCase.topics.includes('market')) {
          assert(await footer.isHidden());
          assert.equal(await page.locator('.market-records, .market-charts table').count(), 0);
          assert(await page.locator('.market-charts .market-fee-source').isVisible());
          const [scale, fee] = await page.locator('.market-charts .chart-card').evaluateAll(cards =>
            cards.map(card => [card.offsetTop, card.offsetHeight]));
          if (width === 1440) assert.deepEqual(scale,fee);
          if (width === 390) assert(fee[0] > scale[0]);
          await page.locator('[data-sire-section="annual"]').click();
          assert(await footer.isVisible());
        }
        const toggle = footer.locator(':scope > summary');
        assert.equal(await footer.locator('.research-context').count(),0);
        await toggle.click();
        assert.equal(await footer.locator('.chart-source-links a:visible').count(),0);
        await footer.locator('.chart-raw-data > summary').click();
        assert(await footer.locator('.chart-source-links a:visible').count()>0);
        const fits = await footer.evaluate(el=>[el,...el.querySelectorAll('dd,p,a')].filter(e=>e.offsetWidth).every(e=>e.getBoundingClientRect().right <= el.getBoundingClientRect().right+1));
        assert(fits,testCase.view+' appendix clips text at '+width);
      }
      console.log('PASS references', width, theme);
    }
  }

  // Exercise real internal actions while ignoring controls in inactive panels.
  await page.goto(`${base}?view=pedigree&pedigree=bms`);
  const drill = page.locator('.nicking-filter-link:visible').first();
  await drill.waitFor();
  assert.equal(await drill.getAttribute('data-link-purpose'), 'drill');
  assert.equal(await drill.locator('use[href$="#external"]').count(),0);
  assert.equal(await drill.locator('use[href$="#arrow-right"]').count(),1);
  await drill.click();
  await page.locator('#horseRows').waitFor();
  assert.match(page.url(), /broodmare_sire|bms_line|female_family/);

  // Representative-card and update-history links are dynamic internal actions.
  await page.goto(`${base}?view=pedigree&pedigree=bms`);
  const representative = page.locator('.nicking-representatives a.representative-horse-item:visible').first();
  await representative.waitFor();
  assert.equal(await representative.getAttribute('data-link-purpose'), 'drill');
  assert.equal(await representative.locator('use[href$="#arrow-right"]').count(),1);
  assert.equal(await representative.locator('use[href$="#external"]').count(),0);

  await page.goto(`${base}?view=sire`);
  const chartAction = page.locator('.chart-actions button:visible').first();
  await chartAction.waitFor();
  assert.equal(await chartAction.getAttribute('data-link-purpose'), 'drill');
  assert.equal(await chartAction.locator('use[href$="#arrow-right"]').count(),1);
  assert.equal(await chartAction.locator('use[href$="#external"]').count(),0);

  await page.goto(`${base}updates.html`);
  const updateHorse = page.locator('.update-horse:visible').first();
  const updateSource = page.locator('.update-source:visible').first();
  await updateHorse.waitFor();
  await updateSource.waitFor();
  assert.equal(await updateHorse.getAttribute('data-link-purpose'), 'drill');
  assert.equal(await updateHorse.locator('use[href$="#arrow-right"]').count(),1);
  assert.equal(await updateHorse.locator('use[href$="#external"]').count(),0);
  assert.equal(await updateSource.getAttribute('data-link-purpose'), 'source');
  assert.equal(await updateSource.locator('use[href$="#external"]').count(),1);
  assert.equal(await updateSource.evaluate((link) => getComputedStyle(link).textDecorationStyle), 'dotted');

  // Drawer content is inserted after installation; the observer must classify it.
  await page.goto(`${base}?horse=1&profile=full`);
  await page.locator('.profile-columns').waitFor();
  const profileDrill = page.locator('.profile-explore:visible').first();
  await profileDrill.waitFor();
  assert.equal(await profileDrill.getAttribute('data-link-purpose'), 'drill');
  assert.equal(await profileDrill.locator('use[href$="#arrow-right"]').count(),1);
  assert.equal(await page.locator('.source-section').count(),0);
  const profileSources = page.locator('#profile-identity .dosage-summary a:visible');
  assert.equal(await profileSources.count(),1);
  for (const link of await profileSources.all()) {
    assert.equal(await link.getAttribute('data-link-purpose'), 'source');
    assert.match(await link.getAttribute('rel'), /noopener/);
  }

  assert.deepEqual(errors, []);
  await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
