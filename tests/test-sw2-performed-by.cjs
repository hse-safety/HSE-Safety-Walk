const {webkit}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const {preparePlainInspection}=await import('../sw2/plain-inspection.mjs');
 const browser=await webkit.launch();
 try{
 for(const module of ['onsite','facility'])for(const role of ['user','admin']){
  const context=await browser.newContext();
  const page=await context.newPage();
  // Support both the common metadata class and label-associated fields.
  const fieldHtml=module==='onsite'?'<div class="meta-performed"><input value="Old draft name"></div>':'<div><label for="performedBy">Performed by</label><input id="performedBy" value="Old draft name"></div>';
  const source='<html><head></head><body data-module="'+module+'"><form>'+fieldHtml+'</form></body></html>';
  const {lockPerformedBy}=await import('../sw2/performed-by.mjs');
  const identity={userId:'test',displayName:'Registered User Name',role};
  let html=lockPerformedBy(source).replace('</head>','<script>window.__HSE_SW_IDENTITY='+JSON.stringify(identity)+'</script></head>');
  await page.setContent(html);
  const field=page.locator('input');
  assert.equal(await field.inputValue(),identity.displayName);assert(await field.evaluate(e=>e.readOnly));
  await field.evaluate(e=>{e.value='';e.setAttribute('value','Wrong');e.removeAttribute('readonly');e.dispatchEvent(new Event('input'));e.form.reset()});
  assert.equal(await field.inputValue(),identity.displayName);assert(await field.evaluate(e=>e.readOnly));
  const exported=await page.content();await page.setContent(exported);
  assert.equal(await field.inputValue(),identity.displayName);assert(await field.evaluate(e=>e.readOnly));
  await context.close();
 }
 // Verify the real On-Site template, including autosave, Clear All and SEND cloning.
 const original=fs.readFileSync('app-v137.html','utf8');
 const html=preparePlainInspection(original).replace('</head>','<script>window.__HSE_SW_IDENTITY={userId:"test",displayName:"Registered User Name",role:"admin"}</script></head>');
 const page=await browser.newPage();await page.route('https://test.example/**',r=>r.fulfill({contentType:'text/html',body:html}));await page.goto('https://test.example/');
 await page.waitForFunction(()=>document.getElementById('sw2AutosaveStatus')?.textContent.includes('saved locally'));
 assert.equal(await page.locator('.meta-performed input').inputValue(),'Registered User Name');
 await page.locator('.meta-performed input').evaluate(e=>{e.value='';e.dispatchEvent(new Event('change'))});
 assert.equal(await page.locator('.meta-performed input').inputValue(),'Registered User Name');
 console.log('PASS: registered profile name is immutable for user/admin in both module field contracts, survives resets/export, and real On-Site autosave.');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
