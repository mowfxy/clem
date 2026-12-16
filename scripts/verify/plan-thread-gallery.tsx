// Mounts a Long Task card and runs its steps, for plan-thread.mjs to watch. Call step(statuses) to move it on.
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PlanEditor} from '../../src/PlanEditor';
import type {Plan,Subtask} from '../../core/types';

const titles=['Read the lecture slides','Work through the past exams','Find the topics that repeat','Write the study guide','Check it against the sources'];
const make=(statuses:string):Plan=>({id:'p',goal:'Study guide',lead:'m',approved:statuses!=='-----',revision:1,tasks:titles.map((title,i)=>({id:`step-${i+1}`,title,instructions:'Read every slide of the course, and note each definition and worked example with its page.',output:'Notes with page numbers',model:'m',dependsOn:i?[`step-${i}`]:[],status:({'-':'pending',r:'running',c:'complete',x:'failed'} as const)[statuses[i] as '-']}) as Subtask)});
export function mount(background:string){
  const host=document.createElement('div');host.style.cssText=`position:fixed;inset:0;z-index:9999;background:${background};display:grid;place-items:center`;
  document.body.append(host);
  function Stage(){
    const [s,set]=useState('-----');
    (window as any).step=set;
    return <div className="messages" style={{width:640,margin:0,padding:0}}><PlanEditor plan={make(s)} models={[{id:'m',name:'GPT-5.5'} as any]} onChange={()=>{}} onRun={()=>{}} onStop={()=>{}} running={s.includes('r')}/></div>;
  }
  createRoot(host).render(<Stage/>);
}
