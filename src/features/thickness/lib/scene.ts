import type { Frame,Surface,Vec3 } from '../../../shared/types';
import { cross,dot,sub } from '../../../shared/vector';
import { SLICES } from '../../frames/lib/boundary';
import { hash,noise1,rng,rgbResponse } from './physics';
import type { Calibration,LightDef,Photo } from '../model/types';

const norm=(v:Vec3):Vec3=>{const l=Math.hypot(v.x,v.y,v.z)||1;return{x:v.x/l,y:v.y/l,z:v.z/l};};
const add=(a:Vec3,b:Vec3):Vec3=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const mul=(a:Vec3,s:number):Vec3=>({x:a.x*s,y:a.y*s,z:a.z*s});
const clamp=(v:number,l:number,h:number)=>Math.max(l,Math.min(h,v));
const smooth=(x:number)=>{const t=clamp(x,0,1);return t*t*(3-2*t);};

// 拍摄用的多方向照明(扩展光源,只保留干涉调制,不建模镜面反射方向性)。
// L5 是最斜的侧光,不参与拟合,只用于检验解释。
export const LIGHTS:LightDef[]=[
  {id:'L1',name:'L1 前上方',dir:norm({x:.2,y:.5,z:1}),analyzerDeg:45,heldOut:false},
  {id:'L2',name:'L2 左侧',dir:norm({x:-.9,y:.25,z:.7}),analyzerDeg:0,heldOut:false},
  {id:'L3',name:'L3 右下方',dir:norm({x:.9,y:-.6,z:.55}),analyzerDeg:90,heldOut:false},
  {id:'L4',name:'L4 顶光',dir:norm({x:.35,y:1,z:.35}),analyzerDeg:45,heldOut:false},
  {id:'L5',name:'L5 斜侧(验证)',dir:norm({x:-.6,y:-.35,z:.75}),analyzerDeg:0,heldOut:true},
];
// 真实拍摄的标定值:方向 ±2.5°、偏振角 ±6°、白平衡 ±4%、曝光 ±3% 的测量误差。
export function trueCalibration(light:LightDef):Calibration {
  const r=rng(hash(light.id)^0x9e3779b9);
  const jitter=norm({x:r()-.5,y:r()-.5,z:r()-.5});
  return {
    dir:norm(add(light.dir,mul(jitter,2.5*Math.PI/180))),
    analyzerDeg:light.analyzerDeg+(r()-.5)*12,
    wb:[1+(r()-.5)*.08,1+(r()-.5)*.08,1+(r()-.5)*.08],
    exposure:1+(r()-.5)*.06,
  };
}
// 相机:固定斜前上方正交投影
const CAM=norm({x:1.6,y:1.1,z:2.2});
const U=norm(cross({x:0,y:1,z:0},CAM));
const V=cross(CAM,U);
export const CAMERA={dir:CAM,u:U,v:V};
export const GRID=90,EXTENT=1.5;

// 模拟真值厚度场(nm):排液使底部更厚,颈部拉伸变薄,叠加缓慢角向起伏。
export function vertexThickness(p:Vec3,frames:Frame[],surface:Surface) {
  if(surface.state==='joined') {
    const y0=frames[0].center.y,y1=frames[1].center.y;
    const s=clamp((p.y-y0)/((y1-y0)||1e-6),0,1);
    const cx=frames[0].center.x+(frames[1].center.x-frames[0].center.x)*s;
    const cz=frames[0].center.z+(frames[1].center.z-frames[0].center.z)*s;
    const phi=Math.atan2(p.z-cz,p.x-cx);
    const yTop=Math.max(y0,y1),yBot=Math.min(y0,y1);
    const t=clamp((yTop-p.y)/Math.max(yTop-yBot,.01),0,1);
    const drain=45+1455*Math.pow(t,1.12);
    const neckY=(y0+y1)/2;
    const thin=.35+.65*smooth(Math.abs(p.y-neckY)/.5);
    return clamp(drain*thin+45*Math.sin(3*phi+2.2*p.y),35,1550);
  }
  let best=0,bd=1e9;
  frames.forEach((f,i)=>{
    const r=Math.hypot(p.x-f.center.x,p.z-f.center.z)/f.radius;
    if(r<bd){bd=r;best=i;}
  });
  const f=frames[best];
  const phi=Math.atan2(p.z-f.center.z,p.x-f.center.x);
  return clamp(170+900*Math.pow(Math.max(0,1-bd*bd),.9)+60*Math.sin(4*phi+best*1.7)+best*140,35,1550);
}

// 把曲面光栅化成照片:逐三角形投影、最近深度保留,并标出真实断开的边。
export function rasterize(surface:Surface,frames:Frame[]):Photo {
  const w=GRID,h=GRID;
  const pixels:Photo['pixels']=new Array(w*h).fill(null);
  const depth=new Float32Array(w*h).fill(-1e9);
  const thick=surface.vertices.map(v=>vertexThickness(v,frames,surface));
  const toPix=(u:number)=>(u+EXTENT)/(2*EXTENT)*w;
  for(let ti=0;ti<surface.triangles.length;ti++) {
    const [a,b,c]=surface.triangles[ti];
    const A=surface.vertices[a],B=surface.vertices[b],C=surface.vertices[c];
    const ua=dot(A,U),va=dot(A,V),da=dot(A,CAM);
    const ub=dot(B,U),vb=dot(B,V),db=dot(B,CAM);
    const uc=dot(C,U),vc=dot(C,V),dc=dot(C,CAM);
    const den=(vb-vc)*(ua-uc)+(uc-ub)*(va-vc);
    if(Math.abs(den)<1e-12)continue;
    const n=cross(sub(B,A),sub(C,A));
    const nl=Math.hypot(n.x,n.y,n.z)||1;
    const comp=surface.state==='separate'?(ti<SLICES?0:1):0;
    const x0=clamp(Math.floor(toPix(Math.min(ua,ub,uc))),0,w-1),x1=clamp(Math.ceil(toPix(Math.max(ua,ub,uc))),0,w-1);
    const y0=clamp(Math.floor(toPix(Math.min(va,vb,vc))),0,h-1),y1=clamp(Math.ceil(toPix(Math.max(va,vb,vc))),0,h-1);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      const u=(x+.5)/w*2*EXTENT-EXTENT,v=(y+.5)/h*2*EXTENT-EXTENT;
      const wa=((vb-vc)*(u-uc)+(uc-ub)*(v-vc))/den;
      const wb=((vc-va)*(u-uc)+(ua-uc)*(v-vc))/den;
      const wc=1-wa-wb;
      if(wa<-1e-4||wb<-1e-4||wc<-1e-4)continue;
      const dep=wa*da+wb*db+wc*dc;
      const idx=y*w+x;
      if(dep<=depth[idx])continue;
      depth[idx]=dep;
      pixels[idx]={tri:ti,depth:dep,d:wa*thick[a]+wb*thick[b]+wc*thick[c],nx:n.x/nl,ny:n.y/nl,nz:n.z/nl,comp};
    }
  }
  const breakR=new Uint8Array(w*h),breakD=new Uint8Array(w*h);
  const filled:number[]=[];
  for(let i=0;i<w*h;i++)if(pixels[i])filled.push(i);
  for(const i of filled) {
    const x=i%w,p=pixels[i]!;
    if(x+1<w) {
      const q=pixels[i+1];
      if(q&&(q.comp!==p.comp||Math.abs(q.depth-p.depth)>.09))breakR[i]=1;
    }
    if(i+w<w*h) {
      const q=pixels[i+w];
      if(q&&(q.comp!==p.comp||Math.abs(q.depth-p.depth)>.09))breakD[i]=1;
    }
  }
  return {w,h,pixels,breakR,breakD,filled};
}

// 用真实(含误差的)标定合成每个方向的照片;含平场误差、亚像素厚度混合与噪声。
export function synthesize(photo:Photo) {
  return LIGHTS.map(light=>{
    const cal=trueCalibration(light);
    const r0=rng(hash(light.id)^0x51f15e);
    const ff=Array.from({length:3},()=>({p1:r0()*6.28,p2:r0()*6.28,amp:.012+r0()*.012}));
    const ambient=.003*(1+.4*r0());
    const out=new Float32Array(photo.w*photo.h*3).fill(NaN);
    for(const i of photo.filled) {
      const p=photo.pixels[i]!;
      const x=i%photo.w,y=(i/photo.w)|0;
      const cosI=Math.abs(p.nx*cal.dir.x+p.ny*cal.dir.y+p.nz*cal.dir.z);
      const r=rng((hash(light.id)^Math.imul(i+1,2654435761))>>>0);
      const rgb=[0,0,0];
      for(const dd of [-12,0,12]) {
        const v=rgbResponse(p.d+dd,cosI,cal.analyzerDeg);
        rgb[0]+=v[0]/3;rgb[1]+=v[1]/3;rgb[2]+=v[2]/3;
      }
      for(let c=0;c<3;c++) {
        const flat=1+ff[c].amp*Math.sin(.31*x+ff[c].p1)*Math.cos(.23*y+ff[c].p2);
        const clean=ambient+flat*cal.exposure*cal.wb[c]*rgb[c];
        out[i*3+c]=clean*(1+.018*noise1(r))+.004*noise1(r);
      }
    }
    return out;
  });
}
