import type { Vec3 } from '../../../shared/types';

export type LightDef = { id:string; name:string; dir:Vec3; analyzerDeg:number; heldOut:boolean };
export type Calibration = { dir:Vec3; analyzerDeg:number; wb:[number,number,number]; exposure:number };
export type Pixel = { tri:number; depth:number; d:number; nx:number; ny:number; nz:number; comp:number };
export type Photo = { w:number; h:number; pixels:(Pixel|null)[]; breakR:Uint8Array; breakD:Uint8Array; filled:number[] };
export type Candidate = { d:number; chi2:number };
export type Hypothesis = { name:string; field:Float32Array; energy:number; fit:number; holdout:number; truthErr:number };
export type Suggestion = { az:number; el:number; pol:number; score:number };
export type Region = { id:number; size:number; cx:number; cy:number; range:[number,number]; polWeak:boolean; suggestions:Suggestion[] };
export type Analysis = {
  photo:Photo; w:number; h:number;
  hypotheses:Hypothesis[]; multi:Uint8Array; regions:Region[];
  fitNames:string; heldOutName:string; tied:boolean; notes:string[];
};
