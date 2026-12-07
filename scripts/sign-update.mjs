// Signs the Windows release in release/ so installed copies of Clem accept it as an update (desktop/update-signature.ts):
// adds `clemSignature` to latest.yml, an Ed25519 signature over the installer's version and SHA-512.
//
//   node scripts/sign-update.mjs            sign release/latest.yml (run by npm run desktop:installer)
//   node scripts/sign-update.mjs --verify   check release/latest.yml and its installer against the pinned keys
//   node scripts/sign-update.mjs --new-key  make a signing key (refuses to overwrite one) and print its public half
//
// The private key lives outside the repository: CLEM_UPDATE_KEY, or %USERPROFILE%\.clem\update-signing-key.pem.
// Keep a backup of it somewhere safe and offline; without it, installed copies can only be moved on by reinstalling.
import {generateKeyPairSync} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname,join} from 'node:path';
import {UPDATE_KEYS,fileSha512,publicKeyOf,signUpdate,updateSignatureProblem} from '../desktop/update-signature.ts';

const RELEASE=process.env.CLEM_RELEASE_DIR||'release';
const KEY=process.env.CLEM_UPDATE_KEY||join(homedir(),'.clem','update-signing-key.pem');

if(process.argv.includes('--new-key')){
  if(existsSync(KEY))throw Error(`${KEY} already exists; not overwriting a signing key.`);
  const {privateKey}=generateKeyPairSync('ed25519');
  const pem=privateKey.export({type:'pkcs8',format:'pem'});
  await mkdir(dirname(KEY),{recursive:true});
  await writeFile(KEY,pem,{mode:0o600,flag:'wx'});
  console.log(`Wrote ${KEY}. Back it up offline. Pin this public key in desktop/update-signature.ts (UPDATE_KEYS):\n${publicKeyOf(pem)}`);
  process.exit(0);
}

const ymlFile=join(RELEASE,'latest.yml');
const yml=await readFile(ymlFile,'utf8').catch(()=>{throw Error(`${ymlFile} not found. Build the installer first.`);});
const field=(name)=>yml.match(new RegExp(`^${name}:\\s*'?([^'\\r\\n]+)'?\\s*$`,'m'))?.[1].trim();
const version=field('version'),installer=field('path'),listed=field('sha512');
if(!version||!installer||!listed)throw Error(`${ymlFile} has no version, path or sha512.`);
const sha512=await fileSha512(join(RELEASE,installer));
if(sha512!==listed)throw Error(`${installer} does not match the SHA-512 in ${ymlFile}; rebuild before signing.`);

if(process.argv.includes('--verify')){
  const problem=updateSignatureProblem({version,sha512,signature:field('clemSignature')});
  if(problem)throw Error(problem);
  console.log(`${installer} ${version}: Clem signature OK.`);
  process.exit(0);
}

const pem=await readFile(KEY,'utf8').catch(()=>{throw Error(`No update signing key at ${KEY} (set CLEM_UPDATE_KEY). Installed copies of Clem refuse unsigned updates, so the release cannot ship without it.`);});
if(!UPDATE_KEYS.includes(publicKeyOf(pem)))throw Error(`The key at ${KEY} is not one of the keys pinned in desktop/update-signature.ts, so installed copies would refuse this update.`);
const signature=signUpdate(pem,version,sha512);
const problem=updateSignatureProblem({version,sha512,signature});
if(problem)throw Error(`Signing failed its own check: ${problem}`);
const eol=yml.includes('\r\n')?'\r\n':'\n';
const kept=yml.split(/\r?\n/).filter((line)=>!/^clemSignature:/.test(line)).join(eol).replace(/\s+$/,'');
await writeFile(ymlFile,`${kept}${eol}clemSignature: ${signature}${eol}`);
console.log(`Signed ${installer} ${version} in ${ymlFile}.`);
