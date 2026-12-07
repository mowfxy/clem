import {createHmac} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
/** How long one emailed-code check lasts for a sign-in session (the database function allows at most this, plus a minute). */
export const EMAIL_CHECK_SECONDS=43200;
/** The signed statement that `session` of `owner` passed the emailed code until `expires` (seconds). Supabase's
 *  clem_confirm_email_access checks it for files, and the account worker (cloudflare/account-worker.js
 *  emailProofAccepted) for synced data and linked accounts, both with FILE_GATE_SECRET. */
export function emailProof(owner:string,session:string,enabled:boolean|null,expires:number){
 const secret=process.env.FILE_GATE_SECRET;
 if(!secret)throw Error('Account verification is temporarily unavailable.');
 return createHmac('sha256',secret).update([owner.replace(/^supabase:/,''),session,enabled===null?'session':String(enabled),expires].join('|')).digest('hex');
}
/** The header value the desktop sends the account worker: "<expires>.<proof>". */
export function sessionProof(owner:string,session:string,expires:number){return expires+'.'+emailProof(owner,session,null,expires);}
export async function confirmFileAccess(token:string,owner:string,session:string,enabled:boolean|null){
 const expires=Math.floor(Date.now()/1000)+EMAIL_CHECK_SECONDS;
 const proof=emailProof(owner,session,enabled,expires);
 const client=createClient(process.env.SUPABASE_URL!,process.env.SUPABASE_PUBLISHABLE_KEY!,{auth:{persistSession:false},global:{headers:{Authorization:'Bearer '+token}}});
 const {error}=await client.rpc('clem_confirm_email_access',{p_enabled:enabled,p_expires:expires,p_proof:proof});
 if(error)throw Error('Unable to complete account verification. Try again.');
 return {expires};
}
