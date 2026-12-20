import test from 'node:test';
import colors from '../chart-colors.js';
import assert from 'node:assert/strict';
import { gradeClass, raceLabel, affiliationBadge } from '../src/racing-ui.mjs';
import { chartContext } from '../src/chart-context.mjs';
import { createRouter } from '../src/router.mjs';
import { state as defaults } from '../src/state.mjs';
test('explicit race grades never turn participation or local codes into horse achievements', () => {
  assert.equal(gradeClass('GⅠ'),'grade-g1');
  for (const system of ['G','Jpn','J.G','JG']) {
    for (const n of [1,2,3]) {
      for (const level of [String(n),'I'.repeat(n),'ⅠⅡⅢ'[n-1]]) {
        const grade = system + level;
        assert.equal(gradeClass(grade), 'grade-g' + n);
        const text = (system === 'JG' ? 'J.G' : system) + n;
        assert.ok(raceLabel('競走(' + grade + ')').includes('>' + text + '</span>'));
      }
    }
  }
  for(const value of ['Listed','L','LR','Open','OP','地方重赏','重賞']) assert.equal(gradeClass(value),'grade-open');
  for(const value of ['Unknown','参加G1','3胜级']) assert.equal(gradeClass(value),'grade-other');
  const gradedRace=raceLabel('有馬記念(GI)');
  assert.match(gradedRace,/class="grade-pill grade-g1" title="本场比赛的赛事等级">G1/);
  assert(!raceLabel('日本ダービー').includes('grade-g1'));
  assert.match(raceLabel('<script>(GIII)'),/&lt;script&gt;/);
  assert.match(affiliationBadge('美浦'),/miho/); assert.match(affiliationBadge('栗東'),/ritto/);
  assert.match(affiliationBadge('海外'),/overseas/);
  assert.match(affiliationBadge('中央'),/region central/);
  assert.match(affiliationBadge('川崎'),/region local/);
});
test('full profile round trips on Pages and disappears when the horse closes',()=>{
  const state={...defaults}; const location={pathname:'/duramente-progeny-database/',search:'?horse=1&profile=full',hash:''};
  const router=createRouter(state,location,{});router.readUrlState(); assert.equal(state.profile,'full');
  assert.match(router.urlForState(),/profile=full/);state.horse='';assert(!router.urlForState().includes('profile='));
});
test('chart reading contexts distinguish race starts from independent progeny and AEI',()=>{
  assert.match(chartContext('racecourseSurfaceChart')[1],/正式名次的出赛/);
  assert.match(chartContext('sireAnnualIndexChart')[1],/同期全部出赛马/);
  assert.match(chartContext('bmsSireEfficiencyChart')[1],/母父组的胜马率.*该组产驹数/);
});

test('racing badges retain readable text in both themes', async()=>{
  const {readFile}=await import('node:fs/promises');
  const css=await readFile(new URL('../styles/racing.css',import.meta.url),'utf8');
  const luminance=hex=>{const c=hex.match(/[0-9a-f]{2}/gi).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return c[0]*.2126+c[1]*.7152+c[2]*.0722;};
  const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  for(const theme of css.matchAll(/:root[^\{]*\{([^}]+)\}/g)){
    const tokens=Object.fromEntries([...theme[1].matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi)].map(m=>[m[1],m[2]]));
    for(const key of Object.keys(tokens).filter(k=>k.endsWith('-bg')))assert(ratio(tokens[key],tokens[key.replace(/-bg$/,'-ink')])>=4.5,key);
  }
  const mix = (a,b,t) => a.slice(1).match(/../g).map((ch,i) =>
    Math.round(parseInt(ch,16)*t + parseInt(b.slice(1+i*2,3+i*2),16)*(1-t)).toString(16).padStart(2,'0')).join('');
  const amount = target => Number(css.match(new RegExp(target + ': color-mix\\(in srgb, var\\(--badge-hue\\) (\\d+)%'))[1]) / 100;
  for (const hue of Object.values(colors.grades)) {
    for (const [surface,ink] of [['#ffffff','#1d1d1f'],['#202024','#f5f5f7']]) {
      assert(ratio(mix(hue,surface,amount('background')),mix(hue,ink,amount('color'))) >= 4.5, hue);
    }
  }
});

test('the selected win uses its result grade and keeps the race name readable', async () => {
  const { majorWinLabel } = await import('../src/racing-ui.mjs');
  const horse = { major_win:"23'オリオンS()", achievement_class:'G1', major_win_evidence:{ grade:'3胜级', race_ids:['202309050409'] } };
  const ranked = majorWinLabel(horse.major_win, horse, {leadingGrade:true});
  assert.match(ranked, /3胜级<\/span>[\s\S]*23&#0?39;オリオンS/);
  assert.doesNotMatch(ranked, /\(\)|>G1</);
  assert.doesNotMatch(majorWinLabel('别的比赛', horse), /3胜级/);
});
