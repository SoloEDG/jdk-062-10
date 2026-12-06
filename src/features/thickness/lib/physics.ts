// 薄膜干涉正演模型:空气|膜(n=1.33)|空气 对称结构,Airy 双界面相干叠加。
// 相机 RGB 由三条高斯响应曲线对 400–700nm 光谱积分得到。
export const N_FILM=1.33;
export const WAVELENGTHS=Array.from({length:21},(_,i)=>400+i*15);
const bell=(x:number,mu:number,sig:number)=>Math.exp(-.5*((x-mu)/sig)**2);
const SENS=[[600,55],[535,42],[465,38]].map(([mu,sig])=>{
  const s=WAVELENGTHS.map(l=>bell(l,mu,sig));
  const t=s.reduce((a,b)=>a+b,0);
  return s.map(v=>v/t);
});
export function fresnel(cosI:number) {
  const c=Math.max(cosI,.02);
  const cosT=Math.sqrt(1-(1-c*c)/(N_FILM*N_FILM));
  return {rs:(c-N_FILM*cosT)/(c+N_FILM*cosT),rp:(N_FILM*c-cosT)/(N_FILM*c+cosT),cosT};
}
const airy=(r2:number,cosPhi:number)=>2*r2*(1-cosPhi)/(1-2*r2*cosPhi+r2*r2);
export function rgbResponse(dNm:number,cosI:number,analyzerDeg:number):[number,number,number] {
  const {rs,rp,cosT}=fresnel(cosI);
  const a=analyzerDeg*Math.PI/180,mixS=Math.cos(a)**2;
  const rs2=rs*rs,rp2=rp*rp;
  const k=4*Math.PI*N_FILM*dNm*cosT;
  const out:[number,number,number]=[0,0,0];
  for(let i=0;i<WAVELENGTHS.length;i++) {
    const c=Math.cos(k/WAVELENGTHS[i]);
    const v=mixS*airy(rs2,c)+(1-mixS)*airy(rp2,c);
    out[0]+=v*SENS[0][i];out[1]+=v*SENS[1][i];out[2]+=v*SENS[2][i];
  }
  return out;
}
// 厚度采样网格(反演候选)与入射角余弦查找表
export const D_MIN=30,D_MAX=1600,D_STEP=5;
export const D_GRID=Array.from({length:Math.round((D_MAX-D_MIN)/D_STEP)+1},(_,i)=>D_MIN+i*D_STEP);
const COS_MIN=.04,COS_STEP=.02;
const COS_N=Math.round((1-COS_MIN)/COS_STEP)+1;
export function buildLut(analyzerDeg:number) {
  const lut=new Float32Array(COS_N*D_GRID.length*3);
  for(let ci=0;ci<COS_N;ci++)for(let di=0;di<D_GRID.length;di++) {
    const rgb=rgbResponse(D_GRID[di],COS_MIN+ci*COS_STEP,analyzerDeg);
    const o=(ci*D_GRID.length+di)*3;
    lut[o]=rgb[0];lut[o+1]=rgb[1];lut[o+2]=rgb[2];
  }
  return lut;
}
export function lutRgb(lut:Float32Array,cosI:number,di:number,out:number[]) {
  const ci=Math.max(0,Math.min(COS_N-1,Math.round((cosI-COS_MIN)/COS_STEP)));
  const o=(ci*D_GRID.length+di)*3;
  out[0]=lut[o];out[1]=lut[o+1];out[2]=lut[o+2];
}
export function dIndex(d:number) {
  return Math.max(0,Math.min(D_GRID.length-1,Math.round((d-D_MIN)/D_STEP)));
}
// 确定性伪随机(让每次拍摄的噪声/标定误差可复现)
export function hash(s:string) {
  let h=2166136261;
  for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
  return h>>>0;
}
export function rng(seed:number) {
  let a=seed>>>0;
  return()=>{
    a|=0;a=a+0x6D2B79F5|0;
    let t=Math.imul(a^a>>>15,1|a);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return((t^t>>>14)>>>0)/4294967296;
  };
}
export function noise1(r:()=>number) {
  return (r()+r()+r()+r()-2)*1.732;
}
