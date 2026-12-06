import { D_MAX,D_MIN } from './physics';
import { LIGHTS } from './scene';
import type { Analysis } from '../model/types';

// 唯一的色标来源:屏幕图、图例、PNG 导出都从这里取色,保证结论一致。
export const VIRIDIS:[number,string][]=[[0,'#440154'],[.25,'#3b528b'],[.5,'#21918c'],[.75,'#5ec962'],[1,'#fde725']];
const hex2rgb=(h:string):[number,number,number]=>[parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)];
const STOPS=VIRIDIS.map(([t,c])=>({t,c:hex2rgb(c)}));
export function thicknessColor(d:number):[number,number,number] {
  const t=Math.max(0,Math.min(1,(d-D_MIN)/(D_MAX-D_MIN)));
  for(let s=0;s<STOPS.length-1;s++) {
    const a=STOPS[s],b=STOPS[s+1];
    if(t<=b.t) {
      const k=(t-a.t)/(b.t-a.t);
      return [a.c[0]+(b.c[0]-a.c[0])*k,a.c[1]+(b.c[1]-a.c[1])*k,a.c[2]+(b.c[2]-a.c[2])*k];
    }
  }
  return STOPS[STOPS.length-1].c;
}
export function drawMap(ctx:CanvasRenderingContext2D,a:Analysis,hyp:number,scale:number) {
  const {photo}=a,field=a.hypotheses[hyp].field,s=scale;
  ctx.fillStyle='#101b30';
  ctx.fillRect(0,0,photo.w*s,photo.h*s);
  for(const i of photo.filled) {
    const x=i%photo.w,y=(i/photo.w)|0;
    const c=thicknessColor(field[i]);
    ctx.fillStyle=`rgb(${c[0]|0},${c[1]|0},${c[2]|0})`;
    ctx.fillRect(x*s,y*s,s,s);
  }
  ctx.strokeStyle='rgba(255,79,216,.95)';
  ctx.lineWidth=Math.max(1,s*.18);
  ctx.beginPath();
  for(const i of photo.filled) {
    if(!a.multi[i])continue;
    const x=(i%photo.w)*s,y=((i/photo.w)|0)*s;
    ctx.moveTo(x+s*.2,y+s*.8);ctx.lineTo(x+s*.8,y+s*.2);
  }
  ctx.stroke();
  ctx.strokeStyle='#ff6a5a';
  ctx.lineWidth=Math.max(1.2,s*.22);
  ctx.beginPath();
  for(const i of photo.filled) {
    const x=i%photo.w,y=(i/photo.w)|0;
    if(photo.breakR[i]){ctx.moveTo((x+1)*s,y*s);ctx.lineTo((x+1)*s,(y+1)*s);}
    if(photo.breakD[i]){ctx.moveTo(x*s,(y+1)*s);ctx.lineTo((x+1)*s,(y+1)*s);}
  }
  ctx.stroke();
  ctx.font=`bold ${Math.max(11,Math.round(s*2.2))}px monospace`;
  ctx.textAlign='center';ctx.textBaseline='middle';
  for(const r of a.regions) {
    const x=r.cx*s,y=r.cy*s;
    ctx.lineWidth=3;ctx.strokeStyle='#101b30';ctx.strokeText('R'+r.id,x,y);
    ctx.fillStyle='#fff';ctx.fillText('R'+r.id,x,y);
  }
}
// 导出 PNG:左侧厚度图,右侧图例与区域结论,与屏幕图例读取同一 analysis。
export function renderExport(a:Analysis,hyp:number) {
  const s=7,mapW=a.w*s,mapH=a.h*s;
  const lines=14+a.hypotheses.length+a.regions.reduce((n,r)=>n+1+r.suggestions.length,0);
  const panelX=mapW+56,W=panelX+360,H=Math.max(mapH+96,90+lines*17+30);
  const cv=document.createElement('canvas');
  cv.width=W;cv.height=H;
  const ctx=cv.getContext('2d')!;
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#202c48';ctx.font='bold 18px sans-serif';ctx.textAlign='left';ctx.textBaseline='alphabetic';
  ctx.fillText('膜间 · 干涉测厚导出',24,34);
  ctx.font='12px sans-serif';ctx.fillStyle='#566783';
  ctx.fillText(`${a.fitNames} 拟合 · ${a.heldOutName} 验证 · 显示:${a.hypotheses[hyp].name}`,24,54);
  ctx.save();ctx.translate(24,72);drawMap(ctx,a,hyp,s);ctx.restore();
  let y=84;
  const x=panelX;
  ctx.fillStyle='#202c48';ctx.font='bold 13px sans-serif';
  ctx.fillText('图例',x,y);y+=12;
  const grad=ctx.createLinearGradient(x,0,x+260,0);
  for(const [t,c] of VIRIDIS)grad.addColorStop(t,c);
  ctx.fillStyle=grad;ctx.fillRect(x,y,260,16);
  ctx.strokeStyle='#cfd7e6';ctx.strokeRect(x,y,260,16);
  y+=20;ctx.font='11px monospace';ctx.fillStyle='#566783';
  ctx.fillText(`${D_MIN}nm`,x,y);ctx.fillText(`${D_MAX}nm`,x+240,y);y+=22;
  ctx.strokeStyle='rgba(255,79,216,.95)';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(x+2,y+10);ctx.lineTo(x+10,y+2);ctx.stroke();
  ctx.fillStyle='#202c48';ctx.fillText('多解区域(解释间分歧>50nm)',x+18,y+10);y+=20;
  ctx.strokeStyle='#ff6a5a';
  ctx.beginPath();ctx.moveTo(x,y+6);ctx.lineTo(x+12,y+6);ctx.stroke();
  ctx.fillStyle='#202c48';ctx.fillText('膜真实断开的边',x+18,y+10);y+=26;
  ctx.font='bold 13px sans-serif';ctx.fillText('厚度解释',x,y);y+=18;
  ctx.font='12px monospace';
  for(const hp of a.hypotheses) {
    ctx.fillText(`${hp.name} 拟合${hp.fit.toFixed(1)} 验证${hp.holdout.toFixed(1)} 偏差${hp.truthErr.toFixed(0)}nm`,x,y);y+=17;
  }
  y+=8;ctx.font='bold 13px sans-serif';ctx.fillText('多解区域(与观察图例一致)',x,y);y+=18;
  ctx.font='12px monospace';
  if(!a.regions.length){ctx.fillText('无 — 全部区域解释一致',x,y);y+=17;}
  for(const r of a.regions) {
    ctx.fillText(`R${r.id} ${r.size}px ${r.range[0].toFixed(0)}-${r.range[1].toFixed(0)}nm 多解${r.polWeak?' 偏振不足':''}`,x,y);y+=17;
    for(const sg of r.suggestions) {
      ctx.fillText(`  补拍 方位${sg.az}° 倾角${sg.el}° 偏振${sg.pol}° (${sg.score.toFixed(1)}σ)`,x,y);y+=17;
    }
  }
  return cv;
}
export function buildJson(a:Analysis) {
  return {
    app:'membrane-studio',kind:'thickness-analysis',version:1,
    lights:LIGHTS.map(l=>({id:l.id,name:l.name,dir:l.dir,analyzerDeg:l.analyzerDeg,role:l.heldOut?'held-out-validation':'fit'})),
    assumptions:'反演使用标称光向/偏振/白平衡;拍摄含方向±2.5°、偏振±6°、白平衡±4%、曝光±3%、平场±2%、亚像素厚度混合±25nm、环境杂散光与2%噪声',
    grid:{w:a.w,h:a.h,dMin:D_MIN,dMax:D_MAX,dStep:5},
    hypotheses:a.hypotheses.map(hp=>({
      name:hp.name,fitChi2:+hp.fit.toFixed(2),holdoutChi2:+hp.holdout.toFixed(2),truthMeanAbsNm:+hp.truthErr.toFixed(1),
      field:Array.from(hp.field,v=>Math.round(v*10)/10),
    })),
    multiMask:Array.from(a.multi),
    regions:a.regions.map(r=>({
      id:'R'+r.id,pixels:r.size,centroid:[+r.cx.toFixed(1),+r.cy.toFixed(1)],
      thicknessRangeNm:[Math.round(r.range[0]),Math.round(r.range[1])],
      status:'多解',polarizationInsufficient:r.polWeak,suggestedLights:r.suggestions,
    })),
    consistencyNote:'regions 与厚度图图例由同一分析结果生成,对同一不确定区域结论一致',
  };
}
