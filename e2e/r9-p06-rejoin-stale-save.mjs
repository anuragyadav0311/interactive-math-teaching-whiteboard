/** Actual deterministic variant of the existing, unchanged ordinary lost-ACK
 * drawing test. Holds one genuine original partial PUT until after same-room
 * rejoin GET; tests exact successor and deliberate competing durable revision. */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {Stack,apiRequest,FRONTEND_DIR} from './lib/stack.mjs'
import {verify} from './board-delivery.mjs'
const {chromium}=createRequire(join(FRONTEND_DIR,'package.json'))('playwright'),stack=new Stack()
const mode=process.env.INKPLOT_P06_STALE_SAVE_MODE??'continuation'
assert.ok(['continuation','divergence','equality'].includes(mode))
let browser
const out=process.env.INKPLOT_P06_EVIDENCE;assert.ok(out)
const audit={mode,diagnostic:'real lost ACK with original HTTP write held before interruption'}
const deadline=setTimeout(async()=>{await browser?.close();await stack.stop();process.exit(1)},180000).unref()
try{
 await mkdir(out,{recursive:true});await stack.start({frontendMode:'fastapi'})
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-crash-reporter','--disable-breakpad']})
 const register=who=>apiRequest(stack.apiUrl,'POST','/auth/register',{body:{name:'Synthetic predecessor '+who,email:'p06-stale-'+who+'@example.com',password:'Synthetic-P06-stale-save!42'}})
 const [owner,peer]=await Promise.all([register('teacher'),register('viewer')])
 await verify({stack,browser,owner,peer,mode:mode==='equality'?'reconnect-complete':'reconnect-partial',iteration:mode==='equality'?1:28,throttle:mode==='equality'?2:1,audit,forceOlderWrite:mode})
 audit.status='PASS'
}catch(e){audit.status='FAIL';audit.error=e.message;process.exitCode=1;console.log('P06_STALE_PREDECESSOR_RED',JSON.stringify({mode,error:e.message}))}
finally{clearTimeout(deadline);await browser?.close();await stack.stop();await writeFile(join(out,'result.json'),JSON.stringify(audit,null,2)+'\n',{flag:'wx'})}
