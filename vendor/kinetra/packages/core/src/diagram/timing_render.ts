/**
 * Timing diagram renderer. Takes a list of signal transitions and renders
 * square waves, including clock signals, annotations, and intervals.
 */

import { createArtifact, withRendering } from "../artifacts.js";
import { el, line, renderSvg, text } from "./primitives.js";
import type { SvgElement } from "./primitives.js";
import { finishText } from "../toolkit/formula.js";
import { LINE, TYPE, fitLine, labelMarkup, niceTicks, textExtent, textSpan, tickText } from "./visual.js";
import type { LogicValue, TimingSpec } from "../dld/timing.js";

export interface TimingRenderOptions {
  width: number;
  height: number;
  title?: string;
  /** Time range (defaults to [0, max transition]). */
  tMin?: number; tMax?: number;
  /** Pixel scale per second; defaults to width / (tMax - tMin) * 0.95. */
  pxPerUnit?: number;
}

export function renderTimingDiagram(spec: TimingSpec, opts: TimingRenderOptions): string {
  if (![opts.width,opts.height,spec.duration].every(n=>Number.isFinite(n)&&n>0)) throw new Error("Timing: viewport and duration must be positive and finite");
  if(new Set(spec.signals).size!==spec.signals.length)throw new Error("Timing: duplicate signal names");
  for(const tr of spec.transitions)if(!Number.isFinite(tr.time)||tr.time<0||tr.time>spec.duration||!spec.signals.includes(tr.signal)||![0,1,"X","Z"].includes(tr.to))throw new Error("Timing: invalid transition");
  const signals = spec.signals.map(name=>({name,initial:0 as LogicValue,transitions:spec.transitions.filter(tr=>tr.signal===name).map(tr=>({t:tr.time,value:tr.to}))}));
  if (signals.length === 0) return renderSvg(el("g", {}, []), { viewBox: `0 0 ${opts.width} ${opts.height}`, width: opts.width, height: opts.height });
  const tMin = opts.tMin ?? 0;
  const tMax = opts.tMax ?? spec.duration;
  if(![tMin,tMax].every(Number.isFinite)||tMin<0||tMax<=tMin||tMax>spec.duration)throw new Error("Timing: invalid time interval");
  const left=Math.max(50,...spec.signals.map(name=>textExtent(labelMarkup(name),TYPE.label)+22));
  const innerW = opts.width - left - 16;
  // Annotations stack in rows above the tracks, so that close ones never collide.
  const notes=spec.annotations.map(a=>{if(!Number.isFinite(a.time))throw new Error("Timing: annotation time must be finite");return a;}).filter(a=>a.time>=tMin&&a.time<=tMax).sort((a,b)=>a.time-b.time);
  const innerH = opts.height - 70;
  if(innerW<=0 || innerH<signals.length*24)throw new Error("Timing: viewport too small for tracks");
  const trackH = innerH / signals.length;
  const timeScale=opts.pxPerUnit ?? innerW/(tMax-tMin);
  if(!Number.isFinite(timeScale)||timeScale<=0||timeScale*(tMax-tMin)>innerW)throw new Error("Timing: pxPerUnit must fit the viewport");
  const px = (t: number) => left+(t-tMin)*timeScale;
  const out: SvgElement[] = [];
  // Notes on one instant share a guide line, so they share a label.
  type Note={x:number;text:string;w:number;row:number;at:number;top:number};
  const groups:{x:number;texts:string[]}[]=[];
  for(const a of notes){const x=px(a.time),last=groups.at(-1),t=labelMarkup(a.text);if(last&&x-last.x<4)last.texts.push(t);else groups.push({x,texts:[t]});}
  groups.reverse();
  const spans=groups.map(g=>textSpan(g.texts.join(" · "),TYPE.tick+1)), sink=Math.max(0,...spans.map(s=>s.below-(TYPE.tick+1)*0.3)), rowH=Math.max(17,...spans.map(s=>s.above+s.below>15?s.above+s.below+4:17));
  const rowY=(row:number)=>33-sink-row*rowH;
  // Latest first: each label sits over its line, or beside it, in the lowest row where labels and lines all clear each other.
  const arrange=(sides:number[]):Note[]|undefined=>{
    const done:Note[]=[], crosses=(l:Note,t:Note)=>l.top<rowY(t.row)+4&&Math.abs(l.x-t.at)<t.w/2+4;
    for(const g of groups){
      const label=g.texts.join(" · "), w=textExtent(label,TYPE.tick+1);
      let fit:Note|undefined;
      for(let row=0;row<=groups.length&&!fit;row++)for(const side of sides){
        const at=side===0?g.x:g.x+side*(w/2+5), n:Note={x:g.x,text:label,w,row,at,top:side===0?rowY(row)+8+sink:rowY(row)-8};
        if((sides.length>1&&(at-w/2<2||at+w/2>opts.width-2))||done.some(o=>(o.row===row&&Math.abs(o.at-at)<(o.w+w)/2+7)||crosses(o,n)||crosses(n,o)))continue;
        fit=n;break;
      }
      if(!fit)return undefined;
      done.push(fit);
    }
    return done;
  };
  // Labels all to the right of their lines, one row each, always clear; the figure widens if the last one needs it.
  const placed=arrange([0,1,-1])??arrange([1])??[];
  const title=opts.title?fitLine(labelMarkup(opts.title),"title",opts.width-24):undefined;
  const lift=Math.max(0,...placed.map(p=>p.row))*rowH+sink+(rowH-17), guide=notes.length?42:Math.max(42,40+trackH*0.2-12), y0=(notes.length?14:guide-14)-lift-(title?32+(textSpan(title.text,title.size).below-title.size*0.3)+(textSpan(title.text,title.size).above-title.size*0.85):0), y1=opts.height+4;
  const cx=opts.width/2;
  if (title) out.push(text(cx, y0+21+(textSpan(title.text,title.size).above-title.size*0.85), title.text, "#222", title.size, "middle", "Inter, system-ui, sans-serif", "600"));
  // Time axis: round values, light guides behind the waveforms.
  for (const t of niceTicks(tMin, tMax, Math.min(8, innerW/56))) {
    const x = px(t);
    out.push(line(x, guide, x, opts.height - 30, "#eee", 1));
    out.push(line(x, opts.height - 30, x, opts.height - 25, "#444", LINE.dimension));
    out.push(text(x, opts.height - 11, labelMarkup(tickText(t)), "#444", TYPE.tick, "middle"));
  }
  out.push(line(left, opts.height - 30, px(tMax), opts.height - 30, "#444", LINE.dimension));
  // Signal labels and waveforms
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i];
    const y = 40 + i * trackH + trackH / 2;
    out.push(text(left - 12, y + 4.5, labelMarkup(s.name), "#222", TYPE.label, "end"));
    let cur: LogicValue = s.initial ?? 0;
    let curT = tMin;
    const sorted = [...s.transitions].sort((a, b) => a.t - b.t);
    const drawSegment = (t0: number, t1: number, value: LogicValue) => {
      if (t1 <= t0) return;
      const x0 = px(t0);
      const x1 = px(t1);
      const hi = y - trackH * 0.3;
      const lo = y + trackH * 0.3;
      const lvl = value === 1 ? hi : value === 0 ? lo : (hi + lo) / 2;
      const wave=line(x0,lvl,x1,lvl,"#222",2,value==="Z" ? "4 3":undefined);
      wave.attrs["data-signal"]=s.name;wave.attrs["data-value"]=String(value);
      out.push(wave);
      if(value==="X"||value==="Z"){
        // Named above its level where the stretch is wide enough to hold the letter between its edges.
        const letter=text((x0+x1)/2,lvl-6,value,"#444",TYPE.tick,"middle");letter.attrs["font-style"]="normal";
        const lines=[...notes.map(a=>px(a.time)),...niceTicks(tMin,tMax,Math.min(8,innerW/56)).map(px)],w=9;
        const spot=[0.5,0.4,0.6,0.3,0.7,0.2,0.8].map(k=>x0+(x1-x0)*k).find(x=>x-w/2-3>x0&&x+w/2+3<x1&&lines.every(g=>Math.abs(g-x)>w/2+2.5));
        if(spot!==undefined&&trackH*0.3>16){letter.attrs.x=spot;out.push(letter);}
      }
    };
    for (const tr of sorted) {
      if(tr.t<=tMin){cur=tr.value;continue;}
      if(tr.t>=tMax)break;
      drawSegment(curT, tr.t, cur);
      const before=cur;
      cur = tr.value;
      curT = tr.t;
      // Vertical edge
      const hi = y - trackH * 0.3;
      const lo = y + trackH * 0.3;
      const x = px(tr.t);
      const level=(value:LogicValue)=>value===1?hi:value===0?lo:(hi+lo)/2;
      if(before!==cur)out.push(line(x,level(before),x,level(cur),"#222",2));
    }
    drawSegment(curT, tMax, cur);
  }
  // Annotations: a dashed guide through the tracks, named above them.
  for (const p of placed) {
    out.push(line(p.x, p.top, p.x, opts.height - 30, "#c0392b", LINE.dimension, "4 4"));
    out.push(text(p.at, rowY(p.row), p.text, "#c0392b", TYPE.tick + 1, "middle"));
  }
  const wide = Math.ceil(Math.max(opts.width, ...placed.map(p => p.at + p.w / 2 + 8)));
  const root = el("g", {}, out), y = Math.floor(y0), h = Math.ceil(y1 - y);
  return finishText(renderSvg(root, { viewBox: `0 ${y} ${wide} ${h}`, width: wide, height: h, background: "#fff" }));
}

export function timingArtifact(spec: TimingSpec, opts: TimingRenderOptions, title = "Timing diagram"): ReturnType<typeof createArtifact<"timing-diagram", TimingSpec>> {
  const a = createArtifact({ kind: "timing-diagram", title, model: spec });
  return withRendering(a, "svg", { format: "svg", content: renderTimingDiagram(spec, opts), contentType: "image/svg+xml" });
}
