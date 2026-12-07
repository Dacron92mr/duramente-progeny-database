(function (root) {
  'use strict';
  const crops = Object.freeze({2018:'#3B74B8',2019:'#6D5BD0',2020:'#D14363',2021:'#E08E36',2022:'#2E9E7A'});
  const clamp = n => Math.max(0, Math.min(1, n));
  function tint(hex, amount) {
    const channels = hex.replace('#','').match(/../g).map(v => parseInt(v,16));
    if (amount === 0) return hex;
    return '#'+channels.map(v => Math.round(v+(255-v)*clamp(amount)).toString(16).padStart(2,'0')).join('');
  }
  function hsl(h,s,l) {
    s/=100;l/=100;
    const a=s*Math.min(l,1-l), f=n=>{const k=(n+h/30)%12;return l-a*Math.max(-1,Math.min(k-3,9-k,1));};
    return '#'+[0,8,4].map(n=>Math.round(f(n)*255).toString(16).padStart(2,'0')).join('');
  }
  function familyIdentity(label) {
    const m=String(label).trim().match(/^([A-Z]*)(\d+)(?:-([a-z]+))?$/i);
    return m ? {prefix:(m[1]||'F').toUpperCase(),number:Number(m[2]),branch:(m[3]||'').toLowerCase()} : null;
  }
  function family(label) {
    const id=familyIdentity(label);if(!id)return '#89939F';
    // Fixed numbering keeps colours stable when filters or rankings change.
    const sequence=[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,19,20,21,22,23,25,26,31,52];
    const index=sequence.indexOf(id.number);
    const hue=id.prefix==='F' ? (index>=0 ? 290*index/(sequence.length-1) : 290*Math.min(id.number-1,51)/51) : ({A:22,B:190,C:270}[id.prefix]??320);
    const variation=id.branch ? (id.branch.charCodeAt(0)-97)%5-2 : 0;
    return hsl(hue,43,49+variation*1.4);
  }
  function ink(hex) {
    const c=hex.slice(1).match(/../g).map(v=>{const n=parseInt(v,16)/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});
    return .2126*c[0]+.7152*c[1]+.0722*c[2]>.179?'#1d1d1f':'#ffffff';
  }
  const bms=Object.freeze({'Northern Dancer':'#8468CA','Sunday Silence':'#3489AD','Native Dancer':'#D38A3B',Nasrullah:'#C45D92','Turn-to':'#3B9D80',Other:'#7C899B'});
  // Site colours represent the primary colour of each owner's registered racing silk.
  const CLUB_SILK_COLORS = Object.freeze({
    'サンデーレーシング':'#C82433', 'キャロットファーム':'#1E7E4E', 'シルクレーシング':'#38A3E8',
    '社台レースホース':'#E5B526', 'G1レーシング':'#2B2E38', '東京ホースレーシング':'#E24A4A',
    'ロードホースクラブ':'#265BB8', 'DMMドリームクラブ':'#0F8C7E', 'ノルマンディーサラブレッドレーシング':'#6CC4EC',
    'ローレルレーシング':'#5F9442','YGGホースクラブ':'#3F4F8C','ウイン':'#D63B2F',
    'ライオンレースホース':'#3B7DD8','広尾レース':'#26467A','グリーンファーム':'#49A64A',
    'インゼルレーシング':'#4A80DB','ヒダカ・ブリーダーズ・ユニオン':'#D9587B','ターフ・スポート':'#3D83BF',
    '京都ホースレーシング':'#E6BA38','ゴールドレーシング':'#303238','大樹ファーム':'#36815A',
    'Blooming Racing':'#C9414E','友駿ホースクラブ':'#376EB4','サラブレッドクラブ・ラフィアン':'#C53D45','フクキタル':'#C63C47',
  });
  const ownerKey = name => String(name || '').normalize('NFKC').replaceAll(' ','').toUpperCase();
  const silkByOwner = new Map(Object.entries(CLUB_SILK_COLORS).map(([name,color]) => [ownerKey(name),color]));
  const clubSilk = name => silkByOwner.get(ownerKey(name));
  const grades=Object.freeze({G1:'#367DB9',G2:'#C42B45',G3:'#31876C'});
  const research=Object.freeze({sequential:['#EBF4F5','#BBDADF','#78AEBD','#477D9C','#395E84'],diverging:['#398B80','#F5F5F7','#B84A68'],grades});
  const ui=Object.freeze({duramente:'#C42B45',primary:'#C42B45',secondary:'#DF637C',plum:'#7362C4',rose:'#D14363',coral:'#D56F55',gold:'#E08E36',jra:'#C42B45',nar:'#2E9E7A',overseas:'#E08E36',raceLine:'#3B74B8',average:'#818795',blue:'#3B74B8',teal:'#2B8F93',green:'#2E9E7A',muted:'#89939F',soft:'#F5F5F7',gray:'#89939F',negative:'#7362C4'});
  const comparison=Object.freeze({a:'#C42B45',b:'#3B74B8',neutral:'#929AA6'});
  const api={CLUB_SILK_COLORS,clubSilk,bms,grades,ui,comparison,crops,tint,family,familyIdentity,ink,research};
  root.DuramenteColors=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
