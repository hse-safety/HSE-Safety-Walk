const webkit=require('playwright')[process.env.SW2_TEST_BROWSER||'webkit'];
const http=require('http'),fs=require('fs'),path=require('path'),assert=require('assert');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/')return res.end('<html><head></head><body>Login</body></html>');
  const file=path.join(root,pathname);
  res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(file));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await webkit.launch({headless:true,...(process.env.SW2_CHROME?{executablePath:process.env.SW2_CHROME}:{})});
 try{
 for(const device of ['iPhone','Mac']){
  const context=await browser.newContext({userAgent:device==='iPhone'?'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'});
  const page=await context.newPage();
  await page.route('**/sw2/app-session.mjs',r=>r.fulfill({contentType:'text/javascript',body:`export async function loadPrivateApp(){return '<html><head></head><body data-sw2-app-gate>SW2ReportExport.shareSnapshot Inspection</body></html>'};export function selectModule(){};export async function rememberIdentity(){};export async function offlineIdentity(){return {userId:'test',displayName:'Test User'}};export function forgetApproval(){}` }));
  await page.route('**/sw2/client.mjs',r=>r.fulfill({contentType:'text/javascript',body:`export const sw2Client={rpc:async(name,args)=>{window.recorded=(window.recorded||[]).concat(args);return {error:null}}};`}));
  await page.route('**/sw2/client-version-telemetry.mjs',async r=>{await new Promise(done=>setTimeout(done,200));await r.continue();});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{await(await import('/sw2/launch.mjs')).openLicensedOnsite({userId:'test',displayName:'Test User'},'onsite')});
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(()=>(window.recorded||[]).length),0,device+': module launch made an auth/RPC request');
  const queued=await page.evaluate(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')));
  assert.equal(queued.length,1,device+': module event missing after document replacement');
  assert.equal(queued[0].device,device);assert.equal(queued[0].module,'On-Site');assert.equal(queued[0].version,'2.1');
  // Offline launch and reconnection only queue events; explicit login uploads.
  await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false})});
  await page.evaluate(async()=>{await(await import('/sw2/launch.mjs')).openLicensedOnsite({userId:'test',displayName:'Test User'},'facility')});
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')).length),2);
  await page.evaluate(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});window.dispatchEvent(new Event('online'))});
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')).length),2);
  assert.equal(await page.evaluate(()=>(window.recorded||[]).length),0,device+': reconnect made an auth/RPC request');
  await page.evaluate(async()=>{const {logClientVersion}=await import('/sw2/client-version-telemetry.mjs');const {sw2Client}=await import('/sw2/client.mjs');logClientVersion(sw2Client,'login',null,'test')});
  await page.waitForFunction(()=>window.recorded?.length===3);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sw2-pending-version-events')).length),0);
  assert.equal(await page.evaluate(()=>window.recorded[1].p_module),'KVI Premises');
  assert(await page.evaluate(()=>window.recorded.every(event=>event.p_version==='2.1')),device+': uploaded telemetry used an earlier release version');
  await context.close();
 }
 console.log('PASS: iPhone/Mac module, version and device; document replacement; no launch/reconnect RPC; explicit login uploads queued events');
 }finally{await browser.close();server.close()}
})().catch(e=>{console.error(e);process.exit(1)});
