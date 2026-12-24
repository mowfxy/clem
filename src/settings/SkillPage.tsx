import {useState} from 'react';
import type {Skill} from '../../core/types';
import {skillMarkdown,skillSlug,skillZip} from '../../core/skill-file';
import {Icon} from '../Icons';
import {IconPicker} from '../AccountSettings';
import {Menu} from '../space/SpaceMenu';
import {confirmDialog} from '../dialogs';
import {download,sizeLabel} from '../store';

/** One step: two lines of it, and the rest on a click. */
function Step({n,text}:{n:number;text:string}){
 const [open,setOpen]=useState(false),long=text.length>150||text.includes('\n');
 const inside=<><span className="st-step-n">{n}</span><span className={'st-step-text'+(long&&!open?' clamp':'')}>{text.replace(/^#+ /,'')}</span>{long&&<Icon name="chevron" size={15}/>}</>;
 return <li>{long?<button type="button" className="st-step" aria-expanded={open} onClick={()=>setOpen(!open)}>{inside}</button>:<div className="st-step">{inside}</div>}</li>;
}

/** A skill, opened inside Settings: what it does, its steps, and the file it downloads as. */
export function SkillPage({skill,note,onBack,onIcon,onDelete}:{skill:Skill;note?:string;onBack:()=>void;onIcon:(icon:string)=>void;onDelete:()=>void}){
 const [tab,setTab]=useState<'Overview'|'Files'>('Overview'),[picking,setPicking]=useState(false);
 const slug=skillSlug(skill.name),markdown=skillMarkdown(skill);
 const save=()=>download(new Blob([skillZip(skill)],{type:'application/zip'}),slug+'.zip');
 async function remove(){if(await confirmDialog({title:`Delete ${skill.name}?`,message:'Clem stops working this way. A zip you downloaded can be imported again.',confirm:'Delete',danger:true}))onDelete();}
 return <div className="st-skill-page" onKeyDown={e=>{if(e.key==='Escape'&&e.currentTarget.querySelector('.sp-menu-list'))e.preventDefault();/* Escape closes the open menu, not the page. */}}>
  <button type="button" className="secondary st-back" onClick={onBack}><Icon name="arrow" size={15}/>Your skills</button>
  {note&&<p className="st-import-note" role="status">{note}</p>}
  <header className="st-skill-head">
   <button type="button" className="st-skill-tile" aria-label="Change icon" title="Change icon" aria-expanded={picking} onClick={()=>setPicking(!picking)}><Icon name={skill.icon} size={24}/></button>
   <div className="st-skill-title"><h1 id="st-title">{skill.name}</h1><p>By you</p></div>
   <span className="st-added"><Icon name="check" size={15}/>Added</span>
   <button type="button" className="secondary" onClick={save}><Icon name="download" size={15}/>Download zip</button>
   <Menu label="Skill options" items={[{label:'Change icon',run:()=>setPicking(true)},{label:'Delete skill',danger:true,run:()=>void remove()}]}/>
  </header>
  {picking&&<IconPicker value={skill.icon} onChange={icon=>{onIcon(icon);setPicking(false);}}/>}
  <div className="st-tabs" role="tablist" aria-label={skill.name}>{(['Overview','Files'] as const).map(x=><button type="button" role="tab" key={x} aria-selected={tab===x} onClick={()=>setTab(x)}>{x}{x==='Files'&&<span> · 1</span>}</button>)}</div>
  {tab==='Overview'?<div role="tabpanel" aria-label="Overview">
   {skill.description&&<p className="st-skill-about">{skill.description}</p>}
   <h2>When Clem uses it</h2>
   <div className="st-panel st-when">{skill.when?<><p>{skill.when}</p><small>Clem decides from what you’re trying to do, not exact words. To change this, ask Clem in a chat.</small></>:<p className="muted">Clem goes by the description.</p>}</div>
   <h2>Steps</h2>
   <ol className="st-panel st-steps">{skill.steps.map((s,i)=><Step key={i} n={i+1} text={s}/>)}</ol>
   <dl className="st-facts">
    <div><dt>Developer</dt><dd>You</dd></div>
    <div><dt>Category</dt><dd><span className="st-chip">{skill.category||'Your skill'}</span></dd></div>
    <div><dt>Safety and access</dt><dd>Only adds instructions for Clem</dd></div>
    <div><dt>Used in</dt><dd>Any chat in Clem</dd></div>
   </dl>
  </div>:<div role="tabpanel" aria-label="Files">
   <div className="st-panel st-file"><div className="st-file-head"><Icon name="files" size={16}/><strong>{slug}/SKILL.md</strong><span>{sizeLabel(new Blob([markdown]).size)}</span></div><pre tabIndex={0}>{markdown}</pre></div>
  </div>}
 </div>;
}
