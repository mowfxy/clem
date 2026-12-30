import fs from 'node:fs';import path from 'node:path';import ts from 'typescript';import './build-api.mjs';
// The release notes the site falls back to when GitHub can't be reached, as CI's build does.
import './site/releases.mjs';
const out='.deploy/site';fs.mkdirSync(out,{recursive:true});
// Clear copied sources first so files deleted locally do not linger in the deployment.
for(const dir of ['src','core','public']){fs.rmSync(path.join(out,dir),{recursive:true,force:true});fs.cpSync(dir,path.join(out,dir),{recursive:true});}
// What the site's sources and vite.config.ts import from the other folders (desktop types and shared code, the server's
// email layout for the admin portal's demo, the theme scripts, Kinetra's 3D graphs), found by following the imports, so a new one cannot be
// forgotten here. Types count too: the deployed build runs tsc. An import that leads nowhere stops the deploy.
const CODE=['.ts','.tsx','.mts','.mjs','.js'],OUTSIDE=['desktop','server','scripts','vendor'];
for(const dir of OUTSIDE)fs.rmSync(path.join(out,dir),{recursive:true,force:true});
const isFile=(p)=>fs.existsSync(p)&&fs.statSync(p).isFile();
const queue=['vite.config.ts',...['src','core'].flatMap((dir)=>fs.readdirSync(dir,{recursive:true}).filter((f)=>CODE.includes(path.extname(f))).map((f)=>path.join(dir,f)))],seen=new Set(queue);
for(let file=queue.pop();file;file=queue.pop()){
 const {importedFiles,referencedFiles}=ts.preProcessFile(fs.readFileSync(file,'utf8'),true,true);
 // A `/// <reference path>` is always relative, whether or not it starts with a dot.
 for(const fileName of [...importedFiles.map((i)=>i.fileName).filter((n)=>n.startsWith('.')),...referencedFiles.map((r)=>r.fileName)]){
  const at=path.join(path.dirname(file),fileName.replace(/\?.*$/,''));
  const found=[at,...CODE.map((e)=>at+e),at+'.d.ts',...CODE.map((e)=>path.join(at,'index'+e))].find(isFile);
  if(!found)throw Error(`${file} imports ${fileName}, which is not there.`);
  if(seen.has(found))continue;
  seen.add(found);
  const top=found.split(path.sep)[0];
  if(top!=='src'&&top!=='core'){
   if(!OUTSIDE.includes(top))throw Error(`${file} imports ${fileName}, outside the folders the site may take from.`);
   fs.mkdirSync(path.join(out,path.dirname(found)),{recursive:true});fs.copyFileSync(found,path.join(out,found));
  }
  if(CODE.includes(path.extname(found)))queue.push(found);
 }
}
for(const file of ['package.json','package-lock.json','index.html','tsconfig.json','vite.config.ts','vercel.json'])fs.copyFileSync(file,path.join(out,file));
fs.mkdirSync(path.join(out,'api'),{recursive:true});fs.copyFileSync('.deploy/api/index.js',path.join(out,'api/index.js'));
fs.mkdirSync(path.join(out,'.vercel'),{recursive:true});fs.copyFileSync('.vercel/project.json',path.join(out,'.vercel/project.json'));
const config=JSON.parse(fs.readFileSync(path.join(out,'vercel.json'),'utf8'));// The site needs no Kinetra reference bundle (desktop-only), so skip scripts/build-kinetra.mjs.
config.buildCommand='npx tsc -b && npx vite build';fs.writeFileSync(path.join(out,'vercel.json'),JSON.stringify(config,null,2));
console.log('Prepared deployment allowlist: application, fonts, SVG assets and one unified API. No environment files.');
