// The app uses its normal Supabase login. Reports have no licence or encryption.
import {sw2Client} from './client.mjs';
import {SUPABASE_URL} from './config.mjs';
const project=new URL(SUPABASE_URL).hostname.split('.')[0];
let selectedModule='onsite',database,sessionGeneration=0;
const modulePreparations=new Map();
function savedSession(){try{const value=JSON.parse(localStorage.getItem('sb-'+project+'-auth-token')||'null');return value?.currentSession||value;}catch{return null;}}
function userId(){
 const id=savedSession()?.user?.id;
 if(!id)throw Error('Login required. Log in to the app online first');
 return id;
}
function requireSameSession(user,generation){
 if(generation!==sessionGeneration||savedSession()?.user?.id!==user)throw Error('Login changed. Reopen the app.');
}
function db(){return database||=(new Promise((resolve,reject)=>{const r=indexedDB.open('safety-walk-app-cache-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('modules');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);}));}
async function get(key){const d=await db();return new Promise((resolve,reject)=>{const r=d.transaction('modules').objectStore('modules').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function put(key,value){const d=await db();return new Promise((resolve,reject)=>{const t=d.transaction('modules','readwrite');t.objectStore('modules').put(value,key);t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});}
export function selectModule(module){if(!['onsite','facility'].includes(module))throw Error('Invalid module');selectedModule=module;localStorage.setItem('sw2-last-module',module);}
function allowed(identity,module){return identity?.role==='admin'||(module==='onsite'?identity?.access?.onsite:identity?.access?.office||identity?.access?.warehouse);}
async function downloadModule(module){
 let timeout;try{
  const result=await Promise.race([sw2Client.storage.from('safety-modules').download(module==='facility'?'kvi-premises-v1.0.html':'onsite-v1.0.html'),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Connection unavailable')),8000);})]);
  if(result.error)throw result.error;
  const html=await result.data.text();if(!html.includes('function buildStandaloneHtmlSnapshot()'))throw Error('Inspection template unavailable');return html;
 }finally{clearTimeout(timeout);}
}
const preparationKey=(user,generation,module)=>user+':'+generation+':'+module;
function prepareModule(module,user,generation,identitySaved){
 const key=preparationKey(user,generation,module);
 if(modulePreparations.has(key))return modulePreparations.get(key);
 // Register before starting asynchronous work. A first tap can join this task,
 // including its cache write, without starting another authenticated request.
 const task=Promise.resolve().then(async()=>{
  let cacheError=await identitySaved;
  requireSameSession(user,generation);
  const html=await downloadModule(module);
  requireSameSession(user,generation);
  try{await put(user+':'+module,html);}
  catch(error){cacheError ||= error;console.warn('Offline app cache unavailable',error);}
  requireSameSession(user,generation);
  // Keep the downloaded template in this login's memory even when storage is
  // full. Preparation still reports the cache error, but online use can continue.
  return {html,cacheError};
 }).catch(error=>{if(modulePreparations.get(key)===task)modulePreparations.delete(key);throw error;});
 modulePreparations.set(key,task);
 return task;
}
export async function loadPrivateApp(module='onsite',identity=null){
 selectModule(module);const user=userId(),generation=sessionGeneration,key=user+':'+module;
 if(identity&&identity.userId!==user)throw Error('Login changed. Reopen the app.');
 if(!identity)identity=await get(user+':identity');
 requireSameSession(user,generation);
 if(!allowed(identity,module))throw Error('No access to this inspection module');
 const cached=await get(key).catch(()=>null);
 requireSameSession(user,generation);
 if(cached)return cached;
 const preparing=modulePreparations.get(preparationKey(user,generation,module));
 // A restored session never initializes the SDK, even if its module is missing.
 // Only explicit login preparation may fetch a fresh private template.
 if(!preparing)throw Error('Log in again to download this inspection module.');
 const {html}=await preparing;
 requireSameSession(user,generation);
 return html;
}
export async function prepareOfflineAccess(identity){
 const user=userId(),generation=sessionGeneration;if(identity?.userId!==user)throw Error('Login changed');
 const identitySaved=put(user+':identity',identity).then(()=>null,error=>error);
 const modules=['onsite','facility'].filter(m=>allowed(identity,m));
 const preparing=modules.map(module=>prepareModule(module,user,generation,identitySaved));
 const results=await Promise.all(preparing),identityError=await identitySaved;
 requireSameSession(user,generation);
 const cacheError=identityError||results.find(result=>result.cacheError)?.cacheError;
 if(cacheError)throw cacheError;
 return {ready:modules.length>0};
}
export async function offlineIdentity(){
 const user=userId(),generation=sessionGeneration,identity=await get(user+':identity');
 requireSameSession(user,generation);
 if(!identity)throw Error('Log in online once before offline use');return identity;
}
// Logging out removes the app session; inspection drafts are kept in their own DB.
export function forgetApproval(){sessionGeneration++;modulePreparations.clear();}
