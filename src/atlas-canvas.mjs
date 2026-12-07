// Geographic paths stay in Mercator degrees. Only the camera and screen-space
// labels change during a pan, pinch, resize or flight between regions.
import { escapeHtml as html } from './format.mjs';

const rad = Math.PI / 180;
export function project(lon, lat) {
  return [lon, -Math.log(Math.tan(Math.PI/4 + Math.max(-83, Math.min(83,lat))*rad/2))/rad];
}

function geometryPaths(collection) {
  function ring(points) {
    return points.map(([lon,lat],index) => {
      const [x,y]=project(lon,lat);
      return (index?'L':'M')+x.toFixed(4)+' '+y.toFixed(4);
    }).join('')+'Z';
  }
  return collection.features.map(({geometry}) => {
    if (!geometry) return '';
    const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.type==='MultiPolygon'?geometry.coordinates:[];
    return '<path vector-effect="non-scaling-stroke" fill-rule="evenodd" d="'+polygons.map(poly=>poly.map(ring).join('')).join('')+'"/>';
  }).join('');
}

const cache=new WeakMap();
function landMarkup(data) {
  if(!cache.has(data)) cache.set(data,geometryPaths(data));
  return cache.get(data);
}

export function mountAtlasCanvas(svg,{markers,activate}) {
  const land=svg.querySelector('.atlas-land'), detail=svg.querySelector('.atlas-local'), routes=svg.querySelector('.atlas-routes'), pins=svg.querySelector('.atlas-pins');
  const font=document.createElement('canvas').getContext('2d');
  font.font='550 12px -apple-system, system-ui, sans-serif';
  let width=1,height=1, camera=null, baseCamera=null, bounds, flight=0, selected='', routeSet=[];
  let places=[];
  const scaleBar=svg.parentElement.querySelector('.atlas-scale');
  const touches=new Map();
  let moved=false,lastGesture=null;
  const screen=(lon,lat)=>{const [x,y]=project(lon,lat);return [(x-camera.x)*camera.k+width/2,(y-camera.y)*camera.k+height/2];};
  const fit=(box)=>{
    const [x,y]=project(box[0],box[3]),[x2,y2]=project(box[2],box[1]);
    return {x:(x+x2)/2,y:(y+y2)/2,k:Math.min(width/(x2-x),height/(y2-y))};
  };
  function redraw() {
    if(!camera||width<=1)return;
    const {x,y,k}=camera;
    svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    svg.dataset.scale=String(k);
    svg.dataset.center=x.toFixed(3)+','+y.toFixed(3);
    const transform=`translate(${width/2-x*k} ${height/2-y*k}) scale(${k})`;
    land.setAttribute('transform',transform);detail.setAttribute('transform',transform);
    const kmPerPixel = 111.32 / (Math.cosh(y*rad)*k);
    const magnitude = 10**Math.floor(Math.log10(72*kmPerPixel));
    const distance = [5,2,1].map(n=>n*magnitude).find(n=>n/kmPerPixel<=72);
    scaleBar.style.width=(distance/kmPerPixel)+'px';
    scaleBar.textContent=distance>=1?distance+' km':Math.round(distance*1000)+' m';
    const [ox,oy]=screen(139.7,35.7);
    routes.innerHTML=routeSet.map(p=>{
      const [ex,ey]=screen(p.lon< -30?p.lon+360:p.lon,p.lat);
      const bend=Math.min(Math.abs(ex-ox)*.20+12,height*.24);
      return `<path d="M${ox} ${oy}Q${(ox+ex)/2} ${(oy+ey)/2-bend} ${ex} ${ey}"/>`;
    }).join('');
    const points=markers(screen).map(p=>({...p,xy:screen(p.lon,p.lat)}))
      .filter(p=>p.xy[0]>3&&p.xy[0]<width-3&&p.xy[1]>3&&p.xy[1]<height-3);
    const occupied=points.map(({xy:[px,py],radius=5})=>[px-radius,py-radius,px+radius,py+radius]);
    // Reserve the zoom controls, attribution and the US jump link.
    occupied.push([width-130,0,width,39],[Math.max(0,width-230),height-20,width,height]);
    occupied.push([0,height-33,svg.parentElement.classList.contains('is-global')?125:84,height]);
    const clashes=rect=>occupied.some(r=>rect[0]<r[2]&&rect[2]>r[0]&&rect[1]<r[3]&&rect[3]>r[1]);
    function label(point){
      if(point.count)return '';
      const {xy:[px,py],label:text,radius=5}=point,w=font.measureText(text).width+5;
      // Label candidates can move around a point; its geographic location never moves.
      for(const dy of [0,-15,15,-30,30,-46,46,-65,65]){
        for(const sign of [1,-1]){
          const lx=Math.max(2,Math.min(width-w-2,px+(sign>0?radius+4:-radius-4-w)));
          const ly=Math.max(10,Math.min(height-10,py+dy));
          const rect=[lx,ly-8,lx+w,ly+8];
          if(clashes(rect))continue;
          occupied.push(rect);
          const line=Math.abs(dy)>=15?`<line x1="${px}" y1="${py}" x2="${lx+(sign>0?0:w)}" y2="${ly}"/>`:'';
          return line+`<text class="atlas-place" x="${lx+2}" y="${ly+4}">${html(text)}</text>`;
        }
      }
      return '';
    }
    pins.innerHTML=points.map(p=>{
      const [px,py]=p.xy,r=p.radius||5;
      return `<g data-atlas-pin="${html(p.key)}" class="${p.winner?'has-win ':''}${p.count?'is-cluster ':''}${selected===p.key?'is-current':''}"><title>${html(p.label)}</title>${label(p)}<circle class="pin-hit" cx="${px}" cy="${py}" r="${Math.max(10,r+2)}"/><circle class="pin-glow" cx="${px}" cy="${py}" r="${r+3}"/><circle class="pin-dot" cx="${px}" cy="${py}" r="${r}"/>${p.count?`<text class="pin-count" x="${px}" y="${py+4}">${p.count}</text>`:''}</g>`;
    }).join('');
    const localLabels=[];
    for(const place of places){
      const [px,py]=screen(place.lon,place.lat);
      if(px<9||py<15||px>width-9||py>height-15)continue;
      const w=font.measureText(place.name).width+5,rect=[px+4,py-9,px+4+w,py+7];
      if(rect[2]>width-3||clashes(rect)||clashes([px-4,py-4,px+4,py+4]))continue;
      occupied.push(rect);
      localLabels.push(`<circle cx="${px}" cy="${py}" r="1.8"/><text x="${px+5}" y="${py+3}">${html(place.name)}</text>`);
    }
    svg.querySelector('.atlas-towns').innerHTML=localLabels.join('');
  }
  function move(next,animate=false){
    cancelAnimationFrame(flight);
    if(!camera||!animate||matchMedia('(prefers-reduced-motion: reduce)').matches){camera=next;redraw();return;}
    const start={...camera},now=performance.now();
    function step(time){
      const f=Math.min(1,(time-now)/390),t=1-(1-f)**3;
      camera={x:start.x+(next.x-start.x)*t,y:start.y+(next.y-start.y)*t,k:start.k*(next.k/start.k)**t};
      redraw();if(f<1)flight=requestAnimationFrame(step);
    }
    flight=requestAnimationFrame(step);
  }
  function setBounds(next,animate=true){
    bounds=next;
    baseCamera=fit(next);
    move(baseCamera,animate);
  }
  function zoom(factor,at=[width/2,height/2]){
    if(!camera)return;
    const k=Math.max(.3,Math.min(70000,camera.k*factor));
    move({x:camera.x+(at[0]-width/2)*(1/camera.k-1/k),y:camera.y+(at[1]-height/2)*(1/camera.k-1/k),k});
  }
  function gesture(){
    const values=[...touches.values()];
    const [a,b]=values;
    return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,gap:Math.hypot(a.x-b.x,a.y-b.y)}:{x:a.x,y:a.y,gap:0};
  }
  svg.addEventListener('pointerdown',e=>{
    if(e.button!==0||!camera)return;
    touches.set(e.pointerId,{x:e.clientX,y:e.clientY});lastGesture=gesture();
    if(touches.size===1)moved=false;else moved=true;
  });
  svg.addEventListener('pointermove',e=>{
    if(!touches.has(e.pointerId)||!lastGesture||!camera)return;
    touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const current=gesture(),dx=current.x-lastGesture.x,dy=current.y-lastGesture.y;
    if(!moved&&Math.hypot(dx,dy)<4)return;
    moved=true;svg.setPointerCapture(e.pointerId);
    if(current.gap&&lastGesture.gap){const rect=svg.getBoundingClientRect();zoom(current.gap/lastGesture.gap,[current.x-rect.left,current.y-rect.top]);}
    move({...camera,x:camera.x-dx/camera.k,y:camera.y-dy/camera.k});lastGesture=current;
  });
  function end(e){touches.delete(e.pointerId);lastGesture=touches.size?gesture():null;}
  svg.addEventListener('pointerup',end);svg.addEventListener('pointercancel',end);
  svg.addEventListener('pointerleave',e=>{if(!svg.hasPointerCapture(e.pointerId))end(e);});
  svg.addEventListener('click',e=>{if(!moved){const pin=e.target.closest('[data-atlas-pin]');if(pin)activate(pin.dataset.atlasPin);}});
  svg.addEventListener('keydown',e=>{
    if(!camera)return;
    const vector={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(vector){e.preventDefault();move({...camera,x:camera.x+vector[0]*width*.12/camera.k,y:camera.y+vector[1]*height*.12/camera.k});}
    else if(['+','=','-'].includes(e.key)){e.preventDefault();zoom(e.key==='-'?.625:1.6);}
  });
  svg.addEventListener('wheel',e=>{
    if(!camera)return;
    e.preventDefault();const rect=svg.getBoundingClientRect();
    zoom(Math.exp(Math.max(-1,Math.min(1,-e.deltaY*.003))),[e.clientX-rect.left,e.clientY-rect.top]);
  },{passive:false});
  const resize=()=>{
    const box=svg.getBoundingClientRect();if(!box.width||!box.height)return;
    const old=baseCamera;
    width=box.width;height=box.height;
    if(bounds){baseCamera=fit(bounds);if(camera&&old)move({...camera,k:camera.k*baseCamera.k/old.k});else move(baseCamera);}
  };
  resize();new ResizeObserver(resize).observe(svg);
  return {setBounds,zoom,redraw,screen,select(key){selected=key;redraw();},setRoutes(set){routeSet=set;redraw();},
    setLand(data){land.innerHTML=landMarkup(data);},setDetail(data){places=data?.places||[];detail.innerHTML=data?landMarkup(data):'';redraw();}};
}
