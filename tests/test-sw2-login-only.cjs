const browserType=require('playwright')[process.env.SW2_TEST_BROWSER||'chromium'];
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),origin='https://safetywalk.example';
const sessionKey='sb-hvgljbyethfwxajnrvvi-auth-token';
const user={id:'11111111-1111-4111-8111-111111111111',email:'test@example.invalid'};
function staticFile(route,part){
 const file=path.resolve(root,part||'index.html');
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404});
 return route.fulfill({contentType:/\.m?js$/.test(file)?'text/javascript':/\.png$/.test(file)?'image/png':'text/html',body:fs.readFileSync(file)});
}
async function lifecycle(page){
 await page.evaluate(()=>{
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
  window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  window.dispatchEvent(new Event('offline'));
  window.dispatchEvent(new Event('online'));
 });
 await page.clock.fastForward(120000);
}
(async()=>{
 const browser=await browserType.launch({headless:true,...(process.env.SW2_CHROME?{executablePath:process.env.SW2_CHROME}:{})});
 try{
  const context=await browser.newContext({serviceWorkers:'block'}),calls=[],errors=[],assets=[];
  // WebKit's transport-offline mode aborts top-level navigation before routes.
  // Use the browser's offline signal there; request counters still catch any
  // attempted auth/status call. Chromium also exercises transport-offline mode.
  if(browserType.name()==='webkit')await context.addInitScript(()=>{
   if(localStorage.getItem('sw2-test-offline')==='true')Object.defineProperty(navigator,'onLine',{get:()=>false});
  });
  let active=true;
  await context.route(origin+'/**',route=>{
   const part=new URL(route.request().url()).pathname.slice(1);
   assets.push(part);
   if(part.startsWith('call/')){
    calls.push(part.slice(5));
    return route.fulfill({contentType:'application/json',body:JSON.stringify({active})});
   }
   if(part==='original.html')return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'app-v137.html'))});
   if(part==='sw2/client.mjs')return route.fulfill({contentType:'text/javascript',body:`
    const user=${JSON.stringify(user)},key=${JSON.stringify(sessionKey)};
    const session=()=>JSON.parse(localStorage.getItem(key)||'null');
    const call=async name=>(await fetch('/call/'+name)).json();
    export const sw2Client={
     auth:{
      getSession:async()=>{await call('getSession');return {data:{session:session()}}},
      getUser:async()=>{await call('getUser');return {data:{user:session()?.user||null}}},
      signInWithPassword:async()=>{await call('signIn');const s={user,access_token:'test'};localStorage.setItem(key,JSON.stringify(s));return {data:{user,session:s}}},
      signOut:async()=>{await call('signOut');localStorage.removeItem(key);return {}}
     },
     from:table=>({select:()=>({eq:()=>({
      single:async()=>{const {active}=await call('profile');return {data:{...user,display_name:'Login Test',role:'user',active}}},
      maybeSingle:async()=>{await call('access');return {data:{allow_onsite:true}}}
     })})}),
     rpc:async name=>{await call('rpc/'+name);return {}},
     storage:{from:()=>({download:async()=>{await call('download');const r=await fetch('/original.html');return {data:await r.blob()}}})}
    };`});
   return staticFile(route,part);
  });
  const count=name=>calls.filter(call=>call===name).length;
  const checks=()=>calls.filter(call=>!['download','signOut'].includes(call));
  const page=await context.newPage();page.on('pageerror',error=>errors.push(String(error)));
  await page.clock.install();
  await page.goto(origin+'/safety-login.html');
  await page.locator('#loginCard').waitFor({state:'visible'});
  assert.deepEqual(calls,[],'Startup contacted user/auth services before login');
  await page.locator('#email').fill(user.email);await page.locator('#password').fill('test');await page.locator('#login').click();
  await page.waitForFunction(()=>document.getElementById('readyStatus')?.textContent.startsWith('App ready'));
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')||'[]').length===0);
  assert.equal(count('signIn'),1);assert.equal(count('getUser'),1);assert.equal(count('profile'),1,'Login read active status more than once');
  assert.equal(count('access'),1);assert.equal(count('rpc/record_login'),1);
  const afterLogin=checks();
  // Changing server status during an inspection must take effect at the next login.
  active=false;
  await page.locator('#onsiteAppBtn').click();
  await page.locator('#sw2AutosaveStatus').filter({hasText:'saved locally'}).waitFor({state:'attached'});
  await lifecycle(page);
  assert.deepEqual(checks(),afterLogin,'Inspection launch/lifecycle performed a user/auth check');
  assert.equal(await page.locator('[data-sw2-app-gate]').count(),0,'Legacy account polling was loaded');
  await page.locator('#itemsContainer textarea').first().fill('Inspection continues without a status recheck');
  await page.evaluate(()=>window.__SW2_FLUSH_DRAFT?.());
  // Online and offline reopen both use the previously accepted login identity.
  await page.goto(origin+'/safety-login.html');await page.locator('#readyCard').waitFor({state:'visible'});
  await lifecycle(page);assert.deepEqual(checks(),afterLogin,'Online restore contacted user/auth services');
  if(browserType.name()==='webkit')await page.evaluate(()=>localStorage.setItem('sw2-test-offline','true'));
  else await context.setOffline(true);
  await page.goto(origin+'/safety-login.html');await page.locator('#readyCard').waitFor({state:'visible'});
  await page.locator('#onsiteAppBtn').click();await page.locator('#sw2AutosaveStatus').filter({hasText:'saved locally'}).waitFor({state:'attached'});
  assert.equal(await page.locator('#itemsContainer textarea').first().inputValue(),'Inspection continues without a status recheck');
  await lifecycle(page);assert.deepEqual(checks(),afterLogin,'Offline restore contacted user/auth services');
  if(browserType.name()==='webkit')await page.evaluate(()=>localStorage.removeItem('sw2-test-offline'));
  else await context.setOffline(false);
  await page.goto(origin+'/safety-login.html');await page.locator('#readyCard').waitFor({state:'visible'});
  await page.locator('#logout').click();await page.locator('#loginCard').waitFor({state:'visible'});
  await page.locator('#email').fill(user.email);await page.locator('#password').fill('test');await page.locator('#login').click();
  await page.waitForFunction(()=>document.getElementById('loginStatus')?.textContent.includes('deactivated'));
  assert.equal(count('profile'),2,'Next explicit login did not check current active status');
  assert.equal(count('access'),1,'Deactivated login continued to load access');
  assert.equal(count('rpc/record_login'),1,'Deactivated login was recorded as accepted');
  assert(await page.locator('#loginCard').isVisible());
  assert(!assets.some(part=>/sw2\/(?:licensing|app-approval-gate|auth)\.mjs/.test(part)),'App loaded legacy user-control code');
  assert.deepEqual(errors,[]);
  await context.close();

  // Exercise the real pinned Supabase client, rather than only the app mock.
  // A saved, expired session must not trigger token refresh at startup or resume.
  const sdkContext=await browser.newContext({serviceWorkers:'block'}),network=[];
  let realLogin=false;
  await sdkContext.route('https://hvgljbyethfwxajnrvvi.supabase.co/**',route=>{
   const url=new URL(route.request().url());network.push(url.pathname+url.search);
   if(!realLogin)return route.abort();
   if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password'){
    const expires=Math.floor(Date.now()/1000)+3600;
    const token=[{alg:'HS256',typ:'JWT'},{sub:user.id,iss:'https://hvgljbyethfwxajnrvvi.supabase.co/auth/v1',exp:expires},'fixture'].map((part,i)=>i===2?part:Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
    return route.fulfill({contentType:'application/json',body:JSON.stringify({user,access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_at:expires,expires_in:3600})});
   }
   if(url.pathname==='/auth/v1/user')return route.fulfill({contentType:'application/json',body:JSON.stringify(user)});
   if(url.pathname==='/rest/v1/profiles')return route.fulfill({contentType:'application/json',body:JSON.stringify({...user,display_name:'SDK Login Test',role:'user',active:true})});
   if(url.pathname==='/rest/v1/safety_access')return route.fulfill({contentType:'application/json',body:JSON.stringify({allow_onsite:true})});
   if(url.pathname.startsWith('/rest/v1/rpc/'))return route.fulfill({contentType:'application/json',body:'null'});
   if(url.pathname.startsWith('/storage/v1/object/'))return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'app-v137.html'))});
   return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Unexpected auth request: '+url.pathname+url.search})});
  });
  await sdkContext.route(origin+'/**',route=>{
   const part=new URL(route.request().url()).pathname.slice(1);
   if(part==='sdk.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head></head><body>Saved session</body></html>'});
   return staticFile(route,part);
  });
  const sdk=await sdkContext.newPage();await sdk.clock.install();await sdk.goto(origin+'/sdk.html');
  await sdk.evaluate(async({key,user})=>{
   localStorage.setItem(key,JSON.stringify({user,access_token:'saved-access-token',refresh_token:'saved-refresh-token',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)-3600,expires_in:3600}));
   const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('safety-walk-app-cache-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('modules');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
   const tx=db.transaction('modules','readwrite');
   tx.objectStore('modules').put({userId:user.id,email:user.email,displayName:'SDK Test',role:'user',access:{onsite:true}},user.id+':identity');
   await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
  },{key:sessionKey,user});
  await sdk.goto(origin+'/safety-login.html');await sdk.locator('#readyCard').waitFor({state:'visible'});
  await lifecycle(sdk);
  // A restored identity without its module must never start an SDK download
  // (which would implicitly refresh this expired token outside login).
  await sdk.locator('#onsiteAppBtn').click();
  await sdk.waitForFunction(()=>document.getElementById('readyStatus')?.textContent.toLowerCase().includes('log in'));
  assert.deepEqual(network,[],'Restored cache miss contacted auth/storage outside login');
  assert(await sdk.locator('#readyCard').isVisible(),'Missing module unexpectedly launched an inspection');
  await sdk.evaluate(async({user,html})=>{
   const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('safety-walk-app-cache-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
   const tx=db.transaction('modules','readwrite');tx.objectStore('modules').put(html,user.id+':onsite');
   await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
  },{user,html:fs.readFileSync(path.join(root,'app-v137.html'),'utf8')});
  await sdk.locator('#onsiteAppBtn').click();await sdk.locator('#sw2AutosaveStatus').filter({hasText:'saved locally'}).waitFor({state:'attached'});
  await lifecycle(sdk);
  assert.deepEqual(network,[],'Pinned SDK renewed or checked a saved session outside explicit login');
  // The lazy facade must still support normal login, storage and RPC methods.
  await sdk.evaluate(key=>localStorage.removeItem(key),sessionKey);realLogin=true;
  await sdk.goto(origin+'/safety-login.html');await sdk.locator('#loginCard').waitFor({state:'visible'});
  await sdk.locator('#email').fill(user.email);await sdk.locator('#password').fill('test');await sdk.locator('#login').click();
  await sdk.waitForFunction(()=>document.getElementById('readyStatus')?.textContent.startsWith('App ready'));
  await sdk.waitForFunction(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')||'[]').length===0);
  assert.equal(network.filter(url=>url.startsWith('/auth/v1/token?grant_type=password')).length,1);
  assert.equal(network.filter(url=>url.startsWith('/rest/v1/profiles')).length,1);
  const authenticated=network.slice();
  await sdk.locator('#onsiteAppBtn').click();await sdk.locator('#sw2AutosaveStatus').filter({hasText:'saved locally'}).waitFor({state:'attached'});
  // Advance past JWT expiry: active inspection must stay local without refresh.
  await sdk.clock.fastForward(2*3600*1000);await lifecycle(sdk);
  assert.deepEqual(network,authenticated,'Real SDK performed background auth after explicit login');
  await sdkContext.close();
  console.log('PASS: one active-status/access read at login; no user/auth requests on inspection, elapsed time, resume, reconnect, cached restore or missing-module restore; next deactivated login denied; real SDK does not refresh expired session in background.');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
