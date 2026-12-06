import type { Frame,Surface } from '../../../shared/types';
import { D_MAX,D_MIN } from '../lib/physics';
import { dirAngles } from '../lib/invert';
import { LIGHTS } from '../lib/scene';
import { VIRIDIS } from '../lib/render';
import { useThickness } from '../model/useThickness';
import { ThicknessMap } from './ThicknessMap';

export function ThicknessPanel({surface,frames}:{surface:Surface;frames:Frame[]}) {
  const {analysis,hyp,setHyp,stale,exportPng,exportJson}=useThickness(surface,frames);
  const minHold=Math.min(...analysis.hypotheses.map(h=>h.holdout));
  const gradient=`linear-gradient(90deg,${VIRIDIS.map(([t,c])=>`${c} ${t*100}%`).join(',')})`;
  return <section className="panel thickness">
    <h2>干涉测厚 · 多解释分析</h2>
    <p className="hint">{analysis.fitNames} 四个方向照明参与拟合,{analysis.heldOutName} 未参与拟合、仅作检验。反演使用标称光向、偏振与白平衡,实际拍摄均含测量误差。</p>
    <p className="hint">光向(方位/倾角/偏振):{LIGHTS.map(l=>{const a=dirAngles(l.dir);return `${l.id} ${a.az}°/${a.el}°/${l.analyzerDeg}°${l.heldOut?'·验证':''}`;}).join(' · ')}</p>
    <div className="thickness-layout">
      <div>
        <ThicknessMap analysis={analysis} hyp={hyp}/>
        <div className="legend">
          <div className="legend-scale" style={{background:gradient}}/>
          <div className="legend-ticks"><span>{D_MIN} nm</span><span>厚度</span><span>{D_MAX} nm</span></div>
          <div className="legend-items">
            <span><i className="swatch-multi"/>多解区域(解释间分歧 &gt; 50 nm)</span>
            <span><i className="swatch-break"/>膜真实断开的边</span>
          </div>
        </div>
      </div>
      <div className="thickness-side">
        <h3>满足邻域相连与反射数据的解释</h3>
        {analysis.hypotheses.map((h,i)=>{
          const best=!analysis.tied&&h.holdout===minHold,close=h.holdout-minHold<3;
          return <label className="hyp" key={h.name}>
            <input type="radio" name="hyp" checked={hyp===i} onChange={()=>setHyp(i)}/>
            <span><strong>{h.name}</strong> · 拟合 χ²̄ {h.fit.toFixed(1)} · 斜侧验证 {h.holdout.toFixed(1)} · 模拟真值偏差 {h.truthErr.toFixed(0)} nm
              {best&&<em className="badge">验证最优</em>}
              {!best&&close&&<em className="badge tie">验证并列</em>}
            </span>
          </label>;
        })}
        <h3>多解区域</h3>
        {!analysis.regions.length
          ?<p className="hint">全部区域厚度解释一致,无需补拍。</p>
          :<table className="region-table">
            <thead><tr><th>区域</th><th>像素</th><th>厚度范围</th><th>状态</th><th>建议补拍光向</th></tr></thead>
            <tbody>{analysis.regions.map(r=><tr key={r.id}>
              <td>R{r.id}</td>
              <td>{r.size}</td>
              <td>{r.range[0].toFixed(0)}–{r.range[1].toFixed(0)} nm</td>
              <td><span className="flag">多解</span>{r.polWeak&&<span className="flag"> · 偏振不足</span>}</td>
              <td>{r.suggestions.map(s=>`方位 ${s.az}° / 倾角 ${s.el}° / 偏振 ${s.pol}°`).join(' 或 ')}</td>
            </tr>)}</tbody>
          </table>}
        {analysis.notes.map((n,i)=><p className="hint" key={i}>{n}</p>)}
        <div className="pair">
          <button onClick={exportPng}>下载厚度图 PNG</button>
          <button onClick={exportJson}>下载分析 JSON</button>
        </div>
        <small>导出文件与左侧图例由同一分析结果生成,对同一不确定区域结论一致。{stale?'几何已变化,正在重新分析…':''}</small>
      </div>
    </div>
  </section>;
}
