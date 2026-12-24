import type {Skill} from '../../core/types';
import {readSkillFile} from '../../core/skill-file';
import {presetIcons} from '../AccountSettings';

/** The skills in a picked file, ready to save. A name already taken gets a number, since Clem finds skills by name. */
export async function importSkillFile(file:File,have:Skill[]):Promise<{added:Skill[];left:number}>{
 if(file.size>20_000_000)throw Error('Keep skill files under 20 MB.');
 const {skills,left}=readSkillFile(file.name,new Uint8Array(await file.arrayBuffer()));
 const taken=new Set(have.map(s=>s.name.toLowerCase()));
 const free=(name:string)=>{let next=name;for(let n=2;taken.has(next.toLowerCase());n++)next=`${name.slice(0,95)} ${n}`;taken.add(next.toLowerCase());return next;};
 return {left,added:skills.map(s=>({id:crypto.randomUUID(),name:free(s.name),description:s.description,...(s.when?{when:s.when}:{}),steps:s.steps,builtin:false,category:s.category||'Workflow',icon:s.icon&&presetIcons.includes(s.icon)?s.icon:'skills'}))};
}
