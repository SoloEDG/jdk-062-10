import { useEffect,useRef } from 'react';
import type { Analysis } from '../model/types';
import { drawMap } from '../lib/render';

export function ThicknessMap({analysis,hyp}:{analysis:Analysis;hyp:number}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=ref.current?.getContext('2d');
    if(ctx)drawMap(ctx,analysis,hyp,6);
  },[analysis,hyp]);
  return <canvas ref={ref} className="map" width={analysis.w*6} height={analysis.h*6}
    aria-label="厚度图:颜色表示厚度,品红斜纹为多解区域,红色细线为膜真实断开的边"/>;
}
