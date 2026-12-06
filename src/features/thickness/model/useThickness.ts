import { useEffect,useMemo,useState } from 'react';
import type { Frame,Surface } from '../../../shared/types';
import { analyze } from '../lib/invert';
import { buildJson,renderExport } from '../lib/render';

export function useThickness(surface:Surface,frames:Frame[]) {
  const [frozen,setFrozen]=useState({surface,frames});
  useEffect(()=>{
    const t=window.setTimeout(()=>setFrozen({surface,frames}),350);
    return()=>window.clearTimeout(t);
  },[surface,frames]);
  const analysis=useMemo(()=>analyze(frozen.surface,frozen.frames),[frozen]);
  const [hyp,setHyp]=useState(0);
  useEffect(()=>setHyp(0),[analysis]);
  const stale=frozen.surface!==surface;
  function download(name:string,blob:Blob) {
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return {
    analysis,hyp,setHyp,stale,
    exportPng:()=>renderExport(analysis,hyp).toBlob(b=>{if(b)download('thickness-map.png',b);}),
    exportJson:()=>download('thickness-analysis.json',new Blob([JSON.stringify(buildJson(analysis),null,2)],{type:'application/json'})),
  };
}
