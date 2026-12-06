import type { Frame,Surface,Vec3 } from '../../../shared/types';
import { D_GRID,D_MIN,D_STEP,buildLut,dIndex,lutRgb,rgbResponse } from './physics';
import { CAMERA,LIGHTS,rasterize,synthesize } from './scene';
import type { Analysis,Candidate,Hypothesis,Photo,Region,Suggestion } from '../model/types';

const LAMBDA=.003,TAU=70;          // 邻域约束强度与截断(nm):保边的截断二次势
const KEEP_DCHI2=10,MAX_CAND=4;    // 每像素保留的候选阶次
const MULTI_SPREAD=50;             // 解释间分歧超过该值(nm)记为多解
const SIGMA_OBS=.006;              // 典型观测噪声,用于偏振可分性与补拍评分
const PRIOR_W=.025,PRIOR_MED=.004; // 解释先验强度:最薄/最厚/排液趋势

// 每个像素:在厚度网格上求 χ²,保留若干局部极小作为候选厚度(不同干涉阶次)。
export function candidateList(photo:Photo,obs:Float32Array[],fitIdx:number[],luts:Float32Array[],cosI:Float32Array[]) {
  const out:(Candidate[]|null)[]=new Array(photo.w*photo.h).fill(null);
  const tmp=[0,0,0];
  const chi=new Float32Array(D_GRID.length);
  for(const i of photo.filled) {
    chi.fill(0);
    for(let li=0;li<fitIdx.length;li++) {
      const o=obs[fitIdx[li]],lut=luts[li],cos=cosI[li][i];
      for(let di=0;di<D_GRID.length;di++) {
        lutRgb(lut,cos,di,tmp);
        let s=0;
        for(let c=0;c<3;c++) {
          const ob=o[i*3+c],sig=.018*Math.abs(ob)+.004;
          const r=(ob-tmp[c])/sig;
          s+=r*r;
        }
        chi[di]+=s;
      }
    }
    const mins:number[]=[];
    for(let di=0;di<D_GRID.length;di++) {
      const l=di?chi[di-1]:Infinity,r=di+1<D_GRID.length?chi[di+1]:Infinity;
      if(chi[di]<=l&&chi[di]<r)mins.push(di);
    }
    if(!mins.length) {
      let b=0;
      for(let di=1;di<D_GRID.length;di++)if(chi[di]<chi[b])b=di;
      mins.push(b);
    }
    mins.sort((a,b)=>chi[a]-chi[b]);
    const best=chi[mins[0]];
    out[i]=mins.filter(di=>chi[di]<=best+KEEP_DCHI2).slice(0,MAX_CAND).map(di=>({d:D_GRID[di],chi2:chi[di]}));
  }
  return out;
}

function edgeCost(d1:number,d2:number) {
  return LAMBDA*Math.min((d1-d2)*(d1-d2),TAU*TAU);
}
function neighbors(photo:Photo,cands:(Candidate[]|null)[],i:number) {
  const w=photo.w,x=i%w,out:number[]=[];
  if(x>0&&!photo.breakR[i-1]&&cands[i-1])out.push(i-1);
  if(x+1<w&&!photo.breakR[i]&&cands[i+1])out.push(i+1);
  if(i>=w&&!photo.breakD[i-w]&&cands[i-w])out.push(i-w);
  if(i+w<w*photo.h&&!photo.breakD[i]&&cands[i+w])out.push(i+w);
  return out;
}
function energyOf(photo:Photo,cands:(Candidate[]|null)[],labels:Int32Array) {
  let e=0;
  for(const i of photo.filled)e+=cands[i]![labels[i]].chi2;
  for(const i of photo.filled) {
    const w=photo.w,x=i%w,d=cands[i]![labels[i]].d;
    if(x+1<w&&!photo.breakR[i]&&cands[i+1])e+=edgeCost(d,cands[i+1]![labels[i+1]].d);
    if(i+w<w*photo.h&&!photo.breakD[i]&&cands[i+w])e+=edgeCost(d,cands[i+w]![labels[i+w]].d);
  }
  return e;
}
// ICM:从某个初始阶次指派出发,在“不断开真实边”的邻域约束下,
// 最小化 数据χ² + 邻域截断势 + 该解释特有的物理先验(最薄/最厚/排液趋势)。
type Prior=(i:number,d:number)=>number;
function icm(photo:Photo,cands:(Candidate[]|null)[],init:Int32Array,prior?:Prior) {
  const labels=Int32Array.from(init);
  for(let sweep=0;sweep<10;sweep++) {
    let changed=0;
    for(const i of photo.filled) {
      const cs=cands[i]!;
      if(cs.length<2)continue;
      const neigh=neighbors(photo,cands,i);
      let bl=labels[i],be=cs[bl].chi2+(prior?prior(i,cs[bl].d):0);
      for(const q of neigh)be+=edgeCost(cs[bl].d,cands[q]![labels[q]].d);
      for(let l=0;l<cs.length;l++) {
        if(l===labels[i])continue;
        let e=cs[l].chi2+(prior?prior(i,cs[l].d):0);
        for(const q of neigh)e+=edgeCost(cs[l].d,cands[q]![labels[q]].d);
        if(e<be-1e-9){be=e;bl=l;}
      }
      if(bl!==labels[i]){labels[i]=bl;changed++;}
    }
    if(!changed)break;
  }
  return labels;
}
// 排液趋势场:最优初始场的 5×5 中值。
function medianField(photo:Photo,cands:(Candidate[]|null)[],best:Int32Array) {
  const w=photo.w,h=photo.h;
  const med=new Float32Array(w*h);
  for(const i of photo.filled) {
    const x=i%w,y=(i/w)|0,vals:number[]=[];
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++) {
      const xx=x+dx,yy=y+dy;
      if(xx<0||yy<0||xx>=w||yy>=h)continue;
      const j=yy*w+xx;
      if(cands[j])vals.push(cands[j]![best[j]].d);
    }
    vals.sort((a,b)=>a-b);
    med[i]=vals[vals.length>>1];
  }
  return med;
}
function nearestLabels(photo:Photo,cands:(Candidate[]|null)[],target:Float32Array) {
  const labels=new Int32Array(photo.w*photo.h);
  for(const i of photo.filled) {
    const cs=cands[i]!;
    let bl=0;
    for(let l=1;l<cs.length;l++)if(Math.abs(cs[l].d-target[i])<Math.abs(cs[bl].d-target[i]))bl=l;
    labels[i]=bl;
  }
  return labels;
}
function meanAbsDiff(photo:Photo,f1:Float32Array,f2:Float32Array) {
  let s=0;
  for(const i of photo.filled)s+=Math.abs(f1[i]-f2[i]);
  return s/photo.filled.length;
}
// 当前光向下,理想 s/p 偏振测量能否分开两个厚度。
function polSeparable(p:{nx:number;ny:number;nz:number},d1:number,d2:number) {
  for(const l of LIGHTS) {
    if(l.heldOut)continue;
    const cosI=Math.abs(p.nx*l.dir.x+p.ny*l.dir.y+p.nz*l.dir.z);
    for(const pol of [0,90]) {
      const a=rgbResponse(d1,cosI,pol),b=rgbResponse(d2,cosI,pol);
      if(Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])>2*SIGMA_OBS)return true;
    }
  }
  return false;
}
const angle=(a:Vec3,b:Vec3)=>Math.acos(Math.max(-1,Math.min(1,a.x*b.x+a.y*b.y+a.z*b.z)))*180/Math.PI;
// 方向在相机坐标系中的方位角/倾角,用于标注已有光向与建议补拍光向。
export function dirAngles(dir:Vec3) {
  const el=angle(dir,CAMERA.dir);
  let az=Math.atan2(dir.x*CAMERA.v.x+dir.y*CAMERA.v.y+dir.z*CAMERA.v.z,dir.x*CAMERA.u.x+dir.y*CAMERA.u.y+dir.z*CAMERA.u.z)*180/Math.PI;
  if(az<0)az+=360;
  return {az:Math.round(az),el:Math.round(el)};
}
// 为多解区域挑选最能分开两个竞争解释的补拍光向(方位/倾角/偏振)。
function suggestLights(photo:Photo,px:number[],f1:Float32Array,f2:Float32Array):Suggestion[] {
  const out:Suggestion[]=[];
  for(let az=0;az<360;az+=45)for(const el of [15,35,55,75])for(const pol of [0,90]) {
    const ar=az*Math.PI/180,er=el*Math.PI/180;
    const dir:Vec3={
      x:CAMERA.dir.x*Math.cos(er)+(CAMERA.u.x*Math.cos(ar)+CAMERA.v.x*Math.sin(ar))*Math.sin(er),
      y:CAMERA.dir.y*Math.cos(er)+(CAMERA.u.y*Math.cos(ar)+CAMERA.v.y*Math.sin(ar))*Math.sin(er),
      z:CAMERA.dir.z*Math.cos(er)+(CAMERA.u.z*Math.cos(ar)+CAMERA.v.z*Math.sin(ar))*Math.sin(er),
    };
    if(LIGHTS.some(l=>angle(l.dir,dir)<8))continue;
    let s=0;
    for(const i of px) {
      const p=photo.pixels[i]!;
      const cosI=Math.abs(p.nx*dir.x+p.ny*dir.y+p.nz*dir.z);
      const a=rgbResponse(f1[i],cosI,pol),b=rgbResponse(f2[i],cosI,pol);
      s+=Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])/SIGMA_OBS;
    }
    out.push({az,el,pol,score:s/px.length});
  }
  out.sort((a,b)=>b.score-a.score);
  const picked:Suggestion[]=[];
  for(const s of out) {
    if(picked.every(p=>Math.abs(p.az-s.az)>=45||Math.abs(p.el-s.el)>=20))picked.push(s);
    if(picked.length>=2)break;
  }
  return picked;
}
function buildRegions(photo:Photo,multi:Uint8Array,hyps:Hypothesis[]) {
  const w=photo.w,h=photo.h,seen=new Uint8Array(w*h);
  const regions:Region[]=[];
  let id=0;
  for(const start of photo.filled) {
    if(!multi[start]||seen[start])continue;
    const stack=[start],px:number[]=[];
    seen[start]=1;
    while(stack.length) {
      const i=stack.pop()!;
      px.push(i);
      const x=i%w;
      const push=(j:number,brk:number)=>{if(!brk&&multi[j]&&!seen[j]){seen[j]=1;stack.push(j);}};
      if(x>0)push(i-1,photo.breakR[i-1]);
      if(x+1<w)push(i+1,photo.breakR[i]);
      if(i>=w)push(i-w,photo.breakD[i-w]);
      if(i+w<w*h)push(i+w,photo.breakD[i]);
    }
    if(px.length<6)continue;
    id++;
    let cx=0,cy=0;
    for(const i of px){cx+=i%w;cy+=(i/w)|0;}
    const means=hyps.map(hp=>px.reduce((s,i)=>s+hp.field[i],0)/px.length);
    const lo=hyps[means.indexOf(Math.min(...means))],hi=hyps[means.indexOf(Math.max(...means))];
    let weak=0;
    for(const i of px)if(!polSeparable(photo.pixels[i]!,lo.field[i],hi.field[i]))weak++;
    regions.push({
      id,size:px.length,cx:cx/px.length,cy:cy/px.length,
      range:[Math.min(...means),Math.max(...means)],
      polWeak:weak/px.length>.55,
      suggestions:suggestLights(photo,px,lo.field,hi.field),
    });
  }
  return regions;
}

export function analyze(surface:Surface,frames:Frame[]):Analysis {
  const photo=rasterize(surface,frames);
  const obs=synthesize(photo);
  const fitIdx=LIGHTS.map((l,i)=>l.heldOut?-1:i).filter(i=>i>=0);
  const holdIdx=LIGHTS.findIndex(l=>l.heldOut);
  const luts=fitIdx.map(i=>buildLut(LIGHTS[i].analyzerDeg));
  const cosI=fitIdx.map(li=>{
    const arr=new Float32Array(photo.w*photo.h),d=LIGHTS[li].dir;
    for(const i of photo.filled) {
      const p=photo.pixels[i]!;
      arr[i]=Math.abs(p.nx*d.x+p.ny*d.y+p.nz*d.z);
    }
    return arr;
  });
  const cands=candidateList(photo,obs,fitIdx,luts,cosI);
  const w=photo.w,h=photo.h;
  const best=new Int32Array(w*h),thin=new Int32Array(w*h),thick=new Int32Array(w*h);
  for(const i of photo.filled) {
    const cs=cands[i]!;
    let bt=0,bk=0;
    for(let l=1;l<cs.length;l++){if(cs[l].d<cs[bt].d)bt=l;if(cs[l].d>cs[bk].d)bk=l;}
    thin[i]=bt;thick[i]=bk;
  }
  const med=medianField(photo,cands,best);
  // 同一批反射数据 + 邻域相连约束,在四种物理先验下得到多个厚度解释。
  const starts:{init:Int32Array;prior?:Prior}[]=[
    {init:best},
    {init:thin,prior:(i,d)=>PRIOR_W*d},
    {init:thick,prior:(i,d)=>-PRIOR_W*d},
    {init:nearestLabels(photo,cands,med),prior:(i,d)=>PRIOR_MED*Math.min((d-med[i])*(d-med[i]),40000)},
  ];
  const holdLut=buildLut(LIGHTS[holdIdx].analyzerDeg);
  const hd=LIGHTS[holdIdx].dir;
  const cosH=new Float32Array(w*h);
  for(const i of photo.filled) {
    const p=photo.pixels[i]!;
    cosH[i]=Math.abs(p.nx*hd.x+p.ny*hd.y+p.nz*hd.z);
  }
  const tmp=[0,0,0];
  const hyps:Hypothesis[]=[];
  for(const st of starts) {
    const labels=icm(photo,cands,st.init,st.prior);
    const field=new Float32Array(w*h);
    for(const i of photo.filled)field[i]=cands[i]![labels[i]].d;
    if(hyps.some(hp=>meanAbsDiff(photo,hp.field,field)<12))continue;
    let fit=0,hold=0,err=0;
    for(const i of photo.filled) {
      fit+=cands[i]![labels[i]].chi2;
      lutRgb(holdLut,cosH[i],dIndex(field[i]),tmp);
      for(let c=0;c<3;c++) {
        const ob=obs[holdIdx][i*3+c],sig=.018*Math.abs(ob)+.004;
        const r=(ob-tmp[c])/sig;
        hold+=r*r;
      }
      err+=Math.abs(field[i]-photo.pixels[i]!.d);
    }
    const n=photo.filled.length;
    hyps.push({name:'',field,energy:energyOf(photo,cands,labels),fit:fit/n,holdout:hold/n,truthErr:err/n});
  }
  hyps.sort((a,b)=>a.fit-b.fit);
  hyps.splice(4);
  hyps.forEach((hp,i)=>hp.name='解释 '+'ABCD'[i]);
  const multi=new Uint8Array(w*h);
  let multiCount=0;
  for(const i of photo.filled) {
    let lo=Infinity,hi=-Infinity;
    for(const hp of hyps){lo=Math.min(lo,hp.field[i]);hi=Math.max(hi,hp.field[i]);}
    if(hi-lo>MULTI_SPREAD){multi[i]=1;multiCount++;}
  }
  const regions=buildRegions(photo,multi,hyps);
  const holds=hyps.map(hp=>hp.holdout);
  const tied=hyps.length>1&&holds.filter(v=>v-Math.min(...holds)<3).length>1;
  const notes:string[]=[];
  notes.push(`有效像素 ${photo.filled.length} · ${hyps.length} 个解释 · 多解像素 ${(100*multiCount/photo.filled.length).toFixed(1)}%`);
  if(hyps.length===1)notes.push('所有候选解释收敛一致,无阶次分歧。');
  if(tied)notes.push(`未参与拟合的 ${LIGHTS[holdIdx].name} 无法区分部分解释(验证 χ² 差 < 3),相关区域保留多解。`);
  const weakIds=regions.filter(r=>r.polWeak).map(r=>'R'+r.id);
  if(weakIds.length)notes.push(`区域 ${weakIds.join('、')} 的偏振信息不足以区分阶次,已保留多解并给出需要补拍的光向。`);
  if(regions.length)notes.push('图例与导出的厚度图由同一分析结果生成,对同一不确定区域结论一致。');
  return {
    photo,w,h,hypotheses:hyps,multi,regions,
    fitNames:fitIdx.map(i=>LIGHTS[i].id).join('–'),heldOutName:LIGHTS[holdIdx].name,
    tied,notes,
  };
}
