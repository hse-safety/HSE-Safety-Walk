import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../sw2/app-session.mjs',import.meta.url),'utf8');
const template='<!doctype html><html><script>function buildStandaloneHtmlSnapshot(){}</script></html>';
const identity=userId=>({userId,role:'user',access:{onsite:true,office:false,warehouse:false}});
const settle=()=>new Promise(resolve=>setImmediate(resolve));

async function harness({deferModuleWrites=false,failWrites=false}={}){
 const sessionKey='sb-example-auth-token',local=new Map(),cache=new Map(),requests=[],writes=[];
 const setUser=user=>user?local.set(sessionKey,JSON.stringify({user:{id:user}})):local.delete(sessionKey);
 setUser('first');
 const context=vm.createContext({URL,console:{warn(){}},setTimeout,clearTimeout,navigator:{onLine:true},
  localStorage:{getItem:key=>local.get(key)||null,setItem:(key,value)=>local.set(key,value)},
  indexedDB:{open(){
   const request={};
   queueMicrotask(()=>{
    request.result={transaction(){
     const transaction={objectStore(){return {
      get(key){const result={};queueMicrotask(()=>{result.result=cache.get(key);result.onsuccess?.()});return result},
      put(value,key){
       if(failWrites){queueMicrotask(()=>{transaction.error=Error('Storage full');transaction.onerror?.()});return;}
       const commit=()=>{cache.set(key,value);transaction.oncomplete?.()};
       if(deferModuleWrites&&/:(onsite|facility)$/.test(key))writes.push(commit);
       else queueMicrotask(commit);
      }
     }}};
     return transaction;
    }};
    request.onsuccess?.();
   });
   return request;
  }}
 });
 const client={storage:{from:()=>({download:path=>new Promise(resolve=>requests.push({path,resolve}))})}};
 const dependencies={
  './client.mjs':{sw2Client:client},
  './config.mjs':{SUPABASE_URL:'https://example.supabase.co'}
 };
 const module=new vm.SourceTextModule(source,{context});
 await module.link(specifier=>{
  const exports=dependencies[specifier];
  return new vm.SyntheticModule(Object.keys(exports),function(){for(const [key,value]of Object.entries(exports))this.setExport(key,value)},{context});
 });
 await module.evaluate();
 const resolve=index=>requests[index].resolve({data:{text:async()=>template}});
 return {api:module.namespace,cache,requests,writes,setUser,resolve,context};
}

// First-tap launch shares the offline preparation request, even on a slow link.
{
 const h=await harness(),preparing=h.api.prepareOfflineAccess(identity('first'));
 const opening=h.api.loadPrivateApp('onsite',identity('first'));
 await settle();
 assert.equal(h.requests.length,1,'Preparing and opening downloaded the same module twice');
 h.resolve(0);
 await preparing;assert.equal(await opening,template);
 assert.equal(h.cache.get('first:onsite'),template);
 h.context.navigator.onLine=false;
 assert.equal(await h.api.loadPrivateApp('onsite',identity('first')),template);
 assert.equal(h.requests.length,1,'A cached offline module made a network request');
}

// Restoring a saved identity with no module cannot start an SDK/auth request.
{
 const h=await harness();h.cache.set('first:identity',identity('first'));
 for(const online of [true,false]){
  h.context.navigator.onLine=online;
  const saved=await h.api.offlineIdentity();
  await assert.rejects(h.api.loadPrivateApp('onsite',saved),/Log in again to download/);
 }
 assert.equal(h.requests.length,0,'A restored cache miss downloaded or refreshed the session');
}

// A tap also joins the preparation while its cache transaction is unfinished.
{
 const h=await harness({deferModuleWrites:true}),preparing=h.api.prepareOfflineAccess(identity('first'));
 await settle();h.resolve(0);await settle();
 assert.equal(h.writes.length,1);assert(!h.cache.has('first:onsite'));
 let opened=false;
 const opening=h.api.loadPrivateApp('onsite',identity('first')).then(html=>{opened=true;return html});
 await settle();assert(!opened,'Launch returned before the shared cache transaction completed');
 assert.equal(h.requests.length,1,'Launch started a second download during the first cache write');
 h.writes[0]();await preparing;assert.equal(await opening,template);
}

// A failed preparation may retry at the next explicit login, never on a tap.
{
 const h=await harness(),preparing=h.api.prepareOfflineAccess(identity('first'));
 const failed=assert.rejects(preparing,/download failed/);
 await settle();h.requests[0].resolve({error:Error('download failed')});await failed;
 await assert.rejects(h.api.loadPrivateApp('onsite',identity('first')),/Log in again to download/);
 assert.equal(h.requests.length,1,'A tap retried an authenticated download outside login');
 h.api.forgetApproval();
 const retry=h.api.prepareOfflineAccess(identity('first'));
 const opening=h.api.loadPrivateApp('onsite',identity('first'));
 await settle();assert.equal(h.requests.length,2,'Fresh login could not retry the failed preparation');
 h.resolve(1);await retry;assert.equal(await opening,template);
}

// Storage failure warns about offline readiness but keeps this login usable.
{
 const h=await harness({failWrites:true}),preparing=h.api.prepareOfflineAccess(identity('first'));
 const failed=assert.rejects(preparing,/Storage full/);
 const opening=h.api.loadPrivateApp('onsite',identity('first'));
 await settle();assert.equal(h.requests.length,1,'Failed identity cache write prevented the login download');
 h.resolve(0);await failed;assert.equal(await opening,template);
 assert.equal(h.cache.size,0);
 assert.equal(await h.api.loadPrivateApp('onsite',identity('first')),template,'Current-login memory fallback was lost');
 assert.equal(h.requests.length,1,'Memory fallback repeated the authenticated download');
 h.api.forgetApproval();
 await assert.rejects(h.api.loadPrivateApp('onsite',identity('first')),/Log in again to download/);
 assert.equal(h.requests.length,1,'Logout retained a previous login memory fallback');
}

// Logout invalidates the pending launch locally without a user-status request.
{
 const h=await harness(),preparing=h.api.prepareOfflineAccess(identity('first'));
 const opening=h.api.loadPrivateApp('onsite',identity('first'));
 const cancelled=Promise.all([assert.rejects(preparing,/Login changed/),assert.rejects(opening,/Login changed/)]);
 await settle();h.api.forgetApproval();h.setUser(null);h.resolve(0);await cancelled;
 assert(!h.cache.has('first:onsite'),'A logged-out launch installed a late module response');
}

// Same-account relogin cancels a stale launch and uses the newly granted access.
{
 const h=await harness(),preparing=h.api.prepareOfflineAccess(identity('first'));
 const opening=h.api.loadPrivateApp('onsite',identity('first'));
 const cancelled=Promise.all([assert.rejects(preparing,/Login changed/),assert.rejects(opening,/Login changed/)]);
 await settle();h.api.forgetApproval();h.setUser(null);h.setUser('first');
 const fresh={...identity('first'),access:{onsite:false,office:true,warehouse:false}};
 const next=h.api.prepareOfflineAccess(fresh),nextOpening=h.api.loadPrivateApp('facility',fresh);
 await settle();assert.equal(h.requests.length,2);
 assert.equal(h.requests[1].path,'kvi-premises-v1.0.html');
 h.resolve(0);await cancelled;assert(!h.cache.has('first:onsite'),'Previous login installed its stale module');
 h.resolve(1);await next;assert.equal(await nextOpening,template);
 await assert.rejects(h.api.loadPrivateApp('onsite',fresh),/No access/);
}

// Downloads must never be shared across two different local login sessions.
{
 const h=await harness(),preparing=h.api.prepareOfflineAccess(identity('first'));
 const cancelled=assert.rejects(preparing,/Login changed/);
 await settle();h.api.forgetApproval();h.setUser('second');
 const second=h.api.prepareOfflineAccess(identity('second'));
 await settle();assert.equal(h.requests.length,2,'Different users shared an authenticated download');
 h.resolve(1);await second;h.resolve(0);await cancelled;
 assert(!h.cache.has('first:onsite'));
 assert.equal(h.cache.get('second:onsite'),template);
}

console.log('PASS: first tap joins login preparation through cache commit; restored cache miss never downloads; storage failure keeps the current login usable; next login retries; logout and same-account relogin cancel stale launches.');
