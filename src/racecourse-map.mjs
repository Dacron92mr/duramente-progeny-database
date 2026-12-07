import { mountAtlasCanvas } from './atlas-canvas.mjs';
import { icon } from './icons.mjs';
import { escapeHtml as html } from './format.mjs';
export const MAP_REGIONS = {
  north: { label:'北海道・东北', test:c=>c.lat>=37.5 },
  east: { label:'关东', test:c=>c.lon>=138 && c.lat<37.5 },
  central: { label:'中部・近畿', test:c=>c.lon>=134 && c.lon<138 },
  west: { label:'四国・九州', test:c=>c.lon<134 },
  all: { label:'全国', test:()=>true },
};
/** Transitive screen-space clusters; no racecourse coordinates are displaced. */
export function clusterPoints(points,project,radius=30) {
  const groups=[];
  for(const point of points){
    const pixel=project(point); if(!pixel || !pixel.every(Number.isFinite)) continue;
    const matches=groups.filter(g=>g.some(p=>Math.hypot(p.pixel[0]-pixel[0],p.pixel[1]-pixel[1])<(typeof radius==='function'?radius(p.point,point):radius)));
    const merged=[{point,pixel},...matches.flat()];
    for(const match of matches)groups.splice(groups.indexOf(match),1);
    groups.push(merged);
  }
  return groups.map(g=>g.map(p=>p.point));
}
/** Circle area above a visible minimum is proportional to wins; fixed all-course scale. */
export function courseBubbleSize(wins,maxWins,min=14,max=46) {
  const share=maxWins>0?Math.max(0,Math.min(1,Number(wins)/maxWins)):0;
  return Math.sqrt(min*min+(max*max-min*min)*share);
}
const regions = {
  world: {label:'全球足迹', bounds:[-11,-53,158,61]},
  japan: {label:'日本',bounds:[128.5,30.4,146.4,46.5]},
  australia: {label:'澳大利亚',bounds:[142.48,-38.92,146.07,-36.28]},
  'middle-east': {label:'中东',bounds:[45.4,23.6,56.5,26.8]},
  'hong-kong': {label:'中国香港',bounds:[113.83,22.16,114.49,22.59]},
  europe: {label:'欧洲（英法）',bounds:[-2.8,48.0,3.6,54.7]},
  usa: {label:'美国',bounds:[-86.35,36.85,-82.86,39.43]},
  korea: {label:'韩国',bounds:[126.35,37.16,127.35,37.80]},
};
const japanBounds = {all:regions.japan.bounds,north:[138.3,37.3,145.5,44.5],east:[139,35.3,140.4,36.07],central:[134.28,34.40,137.85,37.0],west:[129.5,32.7,134.2,34.35]};
const regionKeys=['world','japan','australia','middle-east','hong-kong','europe','pacific'];
const num = n => Number(n).toLocaleString('zh-CN');
const skeleton='<div class="atlas-loading" role="status">正在展开地图…</div>';
export const atlasLoading = '<div class="atlas-placeholder">'+skeleton+'</div>';

export function mountRacecourseMap(root,{data,coordinates,canonicalName,load,openHorse,openPopulation,getPopulation,onSelect,onJapan,onWorld}) {
  let region='world',area='all',system='All',outer='All',mode='map',selected=null;
  let pending=0,world=null,geoByName=new Map(),clusterGroups=new Map(),ready=false,detailVersion=0;
  const domestic=data.table.filter(r=>r.jurisdiction!=='Overseas').map(row=>({row,name:canonicalName(row.label),coord:coordinates[canonicalName(row.label)]})).filter(p=>p.coord);
  const history=data.overseas_history||[];
  const maxWins=Math.max(1,...domestic.map(p=>p.row.wins_starts));
  const ratio=(a,n)=>n?(100*a/n).toFixed(1)+'%':'—';
  const query=s=>root.querySelector(s);
  root.innerHTML=`<div class="atlas-heading"><h2>赛场足迹</h2><library-segments class="atlas-regions" aria-label="地图区域" role="group">${regionKeys.map(key=>`<button type="button" data-atlas-region="${key}" aria-pressed="${key==='world'}">${regions[key]?.label||'美国 / 韩国'}</button>`).join('')}</library-segments></div>
    <div class="atlas-filter" hidden></div>
    <div class="map-stage atlas-stage"><article class="atlas-paper map-canvas-card">
      <svg class="atlas-svg" tabindex="0" role="group" aria-keyshortcuts="ArrowUp ArrowDown ArrowRight ArrowLeft + -" aria-label="赛场地理分布图"><g class="atlas-land"></g><g class="atlas-local"></g><g class="atlas-routes"></g><g class="atlas-towns"></g><g class="atlas-pins"></g></svg>
      <div class="atlas-status">${skeleton}</div><div class="atlas-nav"><button type="button" data-map-zoom="1.6" aria-label="放大地图">${icon('plus')}</button><button type="button" data-map-zoom=".625" aria-label="缩小地图">${icon('minus')}</button><button type="button" id="mapReset">重置视图</button></div><button class="atlas-west" type="button" data-focus-usa>美国 · Keeneland ${icon('arrow-right')}</button>
      <small class="atlas-scale"></small><small class="atlas-attribution"></small></article>
      <aside class="map-detail atlas-detail" aria-label="赛场足迹详情" aria-live="polite"></aside></div>
    <div class="atlas-course-list map-list"><div class="map-list-heading"><h3>区域内赛场</h3></div><div class="map-list-rows"></div></div>`;
  const canvas=mountAtlasCanvas(query('svg.atlas-svg'),{markers,activate});
  function foreign(){return [...geoByName.values()].filter(p=>region==='world'||p.coord.region===region);}
  function japanese(){return domestic.filter(p=>(system==='All'||p.row.jurisdiction===system)&&MAP_REGIONS[area].test(p.coord));}
  function markers(screen){
    if(!ready&&region!=='japan')return [];
    if(region==='world'){
      const all=[...geoByName.values()],grouped=[];
      for(const k of ['australia','middle-east','hong-kong','europe','korea','usa']){
        const pts=all.filter(p=>p.coord.region===k);
        if(!pts.length)continue;
        grouped.push({key:'region:'+k,label:k==='europe'?'英法':regions[k].label,lon:pts.reduce((n,p)=>n+p.coord.lon,0)/pts.length,lat:pts.reduce((n,p)=>n+p.coord.lat,0)/pts.length,winner:pts.some(p=>p.row.wins_starts>0)});
      }
      return [...grouped,{key:'region:japan',label:'日本',lon:139.7,lat:35.7,radius:7}];
    }
    if(region!=='japan')return foreign().map(p=>({key:p.row.label,label:p.name,lon:p.coord.lon,lat:p.coord.lat,winner:p.row.wins_starts>0}));
    const visible=japanese();
    const diameter=p=>courseBubbleSize(p.row.wins_starts,maxWins,10,28);
    const groups=clusterPoints(visible,p=>screen(p.coord.lon,p.coord.lat),(a,b)=>(diameter(a)+diameter(b))/2+6);
    clusterGroups=new Map();
    return groups.map(g=>{
      if(g.length===1){const p=g[0];return {key:p.name,label:p.name,lon:p.coord.lon,lat:p.coord.lat,radius:diameter(p)/2};}
      const key='cluster:'+g.map(p=>p.name).sort().join('|');clusterGroups.set(key,g);
      return {key,count:g.length,label:g.map(p=>p.name).join(' · '),lon:g.reduce((n,p)=>n+p.coord.lon,0)/g.length,lat:g.reduce((n,p)=>n+p.coord.lat,0)/g.length,radius:14};
    });
  }
  function activate(key){
    if(key.startsWith('region:')){choose(key.slice(7));return;}
    if(clusterGroups.has(key)&&region==='japan'){
      const g=clusterGroups.get(key),xs=g.map(p=>p.coord.lon),ys=g.map(p=>p.coord.lat);
      canvas.setBounds([Math.min(...xs)-.06,Math.min(...ys)-.04,Math.max(...xs)+.06,Math.max(...ys)+.04]);
      selected=null;showDetail(g);return;
    }
    const point=region==='japan'?japanese().find(p=>p.name===key):geoByName.get(key);
    if(!point)return;
    selected=point;canvas.select(key);showDetail();renderList();
  }
  function renderList(){
    const nodes=region==='japan'?japanese():foreign();
    const group=query('.atlas-course-list');group.hidden=region!=='japan'||mode!=='list';
    if(group.hidden)return;
    query('.map-list-rows').innerHTML=nodes.sort((a,b)=>b.row.starts-a.row.starts).map(p=>`<button type="button" data-course-name="${html(p.name)}" aria-pressed="${p===selected}"><strong>${html(p.name)} <small>${html(p.row.jurisdiction)}</small></strong><span>${num(p.row.starts)} 场 · ${num(p.row.wins_starts)} 胜</span></button>`).join('');
  }
  function showDetail(cluster){
    const version=++detailVersion;
    const japan=region==='japan', panel=query('.atlas-detail');
    const worldwide=region==='world'&&outer==='All';
    const pts=cluster||(selected?[selected]:japan?japanese():worldwide?[...domestic,...foreign()]:foreign());
    const sums=pts.reduce((acc,{row})=>[acc[0]+row.starts,acc[1]+row.wins_starts,acc[2]+row.top3],[0,0,0]);
    const members=new Set(pts.map(p=>p.row.label));
    const horses=[...new Map(history.filter(r=>members.has(r.course)).map(r=>[r.horse_id,r])).values()];
    const title=cluster?'相邻赛马场':selected?.name||(japan?'日本 · '+MAP_REGIONS[area].label:region==='world'?(worldwide?'全球足迹':'海外远征'):regions[region].label);
    panel.innerHTML=`<h3>${html(title)}</h3><p class="atlas-subtitle">${selected?html(selected.row.jurisdiction==='Overseas'?regions[selected.coord.region].label:selected.row.jurisdiction):num(pts.length)+' 个赛场'} · 正式赛绩</p>
      <dl><div><dt>出赛</dt><dd>${num(sums[0])}</dd></div><div><dt>胜场</dt><dd>${num(sums[1])}</dd></div>${selected?`<div><dt>胜率</dt><dd>${ratio(sums[1],sums[0])}</dd></div><div><dt>前三率</dt><dd>${ratio(sums[2],sums[0])}</dd></div>`:''}</dl>
      ${!japan?`<h4>远征马 · ${horses.length} 匹</h4><div class="atlas-horses">${horses.map(h=>`<button type="button" class="horse-link" data-link-purpose="drill" data-map-horse="${html(h.horse_id)}">${html(h.name)} ${icon('arrow-right')}</button>`).join('')}</div>`:''}
      ${cluster?cluster.map(p=>`<button type="button" data-cluster-course="${html(p.name)}">${html(p.name)}</button>`).join(''):''}
      ${selected?`<div class="atlas-links"><button type="button" data-course-list>在产驹列表中查看 ${icon('arrow-right')}</button>${japan?`<button type="button" data-course-population>查看对应产驹</button><button type="button" data-course-analysis>查看场地与距离表现</button>`:''}</div><div data-course-horses></div>`:''}
      ${!selected&&region!=='world'&&!cluster&&mode!=='list'?`<div class="atlas-links">${pts.map(p=>`<button type="button" data-course-name="${html(japan?p.name:p.row.label)}">${html(p.name)}</button>`).join('')}</div>`:''}`;
    if(selected?.coord.source_url){
      const link=document.createElement('a');link.href=selected.coord.source_url;link.target='_blank';link.rel='noopener';link.textContent='查看场址 ↗';
      panel.querySelector('.atlas-links').append(link);
    }
    if(selected&&japan)query('[data-course-population]').onclick=async event=>{
      const button=event.currentTarget;button.disabled=true;
      try{
        const list=await getPopulation(selected.row.label);
        if(detailVersion!==version)return;
        button.textContent=`${list.length} 匹独立产驹`;
        query('[data-course-horses]').innerHTML=`<div class="atlas-horses">${list.map(h=>`<button type="button" class="horse-link" data-link-purpose="drill" data-map-horse="${html(h.id)}">${html(h.name)} ${icon('arrow-right')}</button>`).join('')}</div>`;
      }catch{if(version===detailVersion){button.disabled=false;button.textContent='重试载入产驹';}}
    };
  }
  function controls(){
    const group=['usa','korea'].includes(region)?'pacific':region;
    for(const b of root.querySelectorAll('[data-atlas-region]'))b.setAttribute('aria-pressed',String(b.dataset.atlasRegion===group));
    const tools=query('.atlas-filter');tools.hidden=region!=='japan'&&group!=='pacific';
    if(region==='japan'){
      tools.innerHTML=`<library-segments role="group" aria-label="日本赛事体系">${['All','JRA','NAR'].map(s=>`<button type="button" data-map-scope="${s}" aria-pressed="${s===system}">${s==='All'?'全部':s}</button>`).join('')}</library-segments><label>区域 <select id="mapRegion">${Object.entries(MAP_REGIONS).map(([k,r])=>`<option value="${k}" ${k===area?'selected':''}>${r.label}</option>`).join('')}</select></label><library-segments role="group" aria-label="浏览方式">${['map','list'].map(m=>`<button type="button" data-map-mode="${m}" aria-pressed="${m===mode}">${m==='map'?'地图':'列表'}</button>`).join('')}</library-segments>`;
    }else if(group==='pacific')tools.innerHTML=`<library-segments role="group" aria-label="美国或韩国">${['usa','korea'].map(k=>`<button type="button" data-atlas-location="${k}" aria-pressed="${k===region}">${k==='usa'?'美国 · Keeneland':'韩国 · Seoul'}</button>`).join('')}</library-segments>`;
    else tools.replaceChildren();
    query('.atlas-paper').classList.toggle('is-global',region==='world');
    query('.atlas-west').hidden=region!=='world';
    query('.atlas-paper').hidden=region==='japan'&&mode==='list';
    query('.atlas-attribution').innerHTML=region==='japan'?'日本 · 都道府县界':'<a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener">Natural Earth</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OSM contributors</a> · <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a>';
    query('.atlas-svg').setAttribute('aria-label',(regions[region]?.label||'')+'赛马场分布，方向键平移，加减键缩放');
  }
  function updateJapan(){
    selected=null;canvas.select('');controls();canvas.setBounds(japanBounds[area]);showDetail();renderList();
  }
  function choose(key,fromScope=false){
    if(key==='pacific')key=['usa','korea'].includes(region)?region:'usa';
    if(!fromScope&&key==='japan'&&outer==='Overseas')onJapan();
    if(!fromScope&&key!=='japan'&&['JRA','NAR'].includes(outer))onWorld();
    region=key;const nonce=++pending;
    root.dataset.region=region;selected=null;canvas.select('');canvas.setDetail(null);
    controls();canvas.setBounds(region==='japan'?japanBounds[area]:regions[region].bounds);
    canvas.setRoutes(region==='world'?markers(()=>[0,0]).filter(p=>p.key!=='region:japan'):[]);
    renderList();showDetail();
    const status=query('.atlas-status');
    if(region==='world'){if(world)canvas.setLand(world);status.hidden=ready;return;}
    status.hidden=false;status.innerHTML=skeleton;
    if(world)canvas.setLand(world);
    const file=region==='japan'?'japan-prefectures.geojson':'atlas-regions/'+region+'.geojson';
    load(file).then(layer=>{
      if(nonce!==pending)return;
      if(region==='japan'){canvas.setLand(layer);}else canvas.setDetail(layer);
      status.hidden=true;canvas.redraw();
    }).catch(()=>{if(nonce===pending)status.innerHTML='<button type="button" data-atlas-retry>重试加载地区地图</button>';});
  }
  root.addEventListener('change',e=>{if(e.target.id==='mapRegion'){area=e.target.value;updateJapan();}});
  root.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.dataset.atlasRegion)choose(b.dataset.atlasRegion);
    else if(b.dataset.atlasLocation)choose(b.dataset.atlasLocation);
    else if(b.matches('[data-focus-usa]'))choose('usa');
    else if(b.dataset.mapZoom)canvas.zoom(Number(b.dataset.mapZoom));
    else if(b.id==='mapReset'){if(region==='japan')area=innerWidth<=600?'east':'all';choose(region);}
    else if(b.dataset.mapScope){system=b.dataset.mapScope;updateJapan();}
    else if(b.dataset.mapMode){mode=b.dataset.mapMode;controls();renderList();showDetail();}
    else if(b.dataset.mapHorse)openHorse(b.dataset.mapHorse);
    else if(b.dataset.courseName||b.dataset.clusterCourse)activate(b.dataset.courseName||b.dataset.clusterCourse);
    else if(b.hasAttribute('data-course-list')&&selected)openPopulation(selected.row.label);
    else if(b.hasAttribute('data-course-analysis')&&selected)onSelect(selected.row);
    else if(b.hasAttribute('data-atlas-retry')){if(!ready)init();else choose(region);}
  });
  async function init(){
    const status=query('.atlas-status');status.hidden=false;status.innerHTML=skeleton;
    try{
      const [land,locations]=await Promise.all([load('world-racecourses.geojson'),load('overseas-racecourses.json')]);
      world=land;geoByName=new Map(locations.courses.map(coord=>[coord.name,{name:coord.label,coord,row:data.table.find(r=>r.label===coord.name)}]).filter(([,p])=>p.row));
      canvas.setLand(world);ready=true;root.dataset.ready='true';choose(region,true);
    }catch{status.innerHTML='<button type="button" data-atlas-retry>重试加载赛场地图</button>';}
  }
  area=innerWidth<=600?'east':'all';
  init();
  return {setScope(next){
    if(outer===next&&root.dataset.region)return;
    outer=next;system=['JRA','NAR'].includes(next)?next:'All';mode='map';
    const key=['JRA','NAR'].includes(next)?'japan':'world';
    choose(key,true);
  }};
}
