const {chromium, webkit} = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
(async () => {
 const {preparePlainInspection} = await import('../sw2/plain-inspection.mjs');
 const root = path.resolve(__dirname, '..');
 const html = preparePlainInspection(fs.readFileSync(path.join(root, 'app-v137.html'), 'utf8'));
 assert.equal(preparePlainInspection(html), html, 'Preparing an exported report duplicated repairs');
 const browserType = process.env.SW2_TEST_BROWSER === 'webkit' ? webkit : chromium;
 const browser = await browserType.launch({headless: true, ...(process.env.SW2_CHROME && browserType === chromium ? {executablePath: process.env.SW2_CHROME} : {})});
 const mobile = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 const errors = [];
 async function open(context, body = html) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(String(error)));
  await page.route('https://safetywalk.example/**', route => route.fulfill({contentType: 'text/html', body}));
  await page.goto('https://safetywalk.example/inspection.html');
  await page.waitForFunction(() => document.getElementById('sw2AutosaveStatus')?.textContent.includes('saved locally'));
  assert.equal(await page.locator('html').getAttribute('data-safety-walk-version'), '2.1', 'Inspection metadata used an earlier release version');
  assert.match(await page.locator('#auditIdBadge').textContent(), /· V2\.1$/, 'Inspection audit badge used an earlier release version');
  assert.match(await page.locator('#auditIdBadge').getAttribute('title'), /^Safety Walk 2\.1 ·/, 'Inspection audit title used an earlier release version');
  return page;
 }
 const page = await open(mobile);
 assert.match(await page.locator('meta[name="viewport"]').getAttribute('content'), /viewport-fit=cover/);
 async function geometry(expectedBottom) {
  await page.waitForFunction(bottom => Math.abs(document.querySelector('.footer-actions').getBoundingClientRect().bottom - bottom) < 1, expectedBottom);
  const result = await page.evaluate(() => {
   const bar = document.querySelector('.footer-actions'), rect = bar.getBoundingClientRect();
   return {left: rect.left, right: rect.right, height: rect.height, paddingBottom: parseFloat(getComputedStyle(bar).paddingBottom),
    buttons: [...bar.querySelectorAll('button')].filter(button => button.getBoundingClientRect().width > 0).map(button => {
     const r = button.getBoundingClientRect(); return {id: button.id, left: r.left, right: r.right, bottom: r.bottom, height: r.height};
    }), width: document.documentElement.clientWidth, clearance: parseFloat(getComputedStyle(document.getElementById('hseDoc')).paddingBottom)};
  });
  assert.equal(result.left, 0); assert.equal(result.right, result.width);
  assert.equal(result.buttons.length, 4, 'An iPhone action was missing or duplicated');
  for (const button of result.buttons) {
   assert(button.height >= 44, button.id + ' was too small to tap');
   assert(button.left >= 0 && button.right <= result.width, button.id + ' extended outside the screen');
   assert(button.bottom <= expectedBottom - result.paddingBottom + 1, button.id + ' overlapped the safe area');
  }
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.getElementById('hseDoc')).paddingBottom) >= document.querySelector('.footer-actions').getBoundingClientRect().height + 15);
 }
 for (const y of [0, 2500, 100000]) {
  await page.evaluate(y => window.scrollTo(0, y), y);
  await geometry(844);
 }
 // Emulate the Home indicator inset; desktop automation does not provide one.
 await page.evaluate(() => document.documentElement.style.setProperty('--sw2-safe-bottom', '34px'));
 await geometry(844);
 assert.equal(await page.locator('.footer-actions').evaluate(el => parseFloat(getComputedStyle(el).paddingBottom)), 40);
 await page.locator('#overallConclusion').fill('Final field remains reachable above the action bar.');
 await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
 assert(await page.locator('#overallConclusion').evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector('.footer-actions').getBoundingClientRect().top));
 // A visual viewport event models iOS keyboard resize and Safari focus panning.
 await page.evaluate(() => {
  window.testViewport = {height: 344, offsetTop: 120};
  for (const key of ['height', 'offsetTop']) Object.defineProperty(visualViewport, key, {configurable: true, get: () => window.testViewport[key]});
  visualViewport.dispatchEvent(new Event('resize'));
 });
 await geometry(464);
 await page.evaluate(() => {window.testViewport.offsetTop = 160; visualViewport.dispatchEvent(new Event('scroll'));});
 await geometry(504);
 await page.evaluate(() => {
  delete visualViewport.height; delete visualViewport.offsetTop;
  document.activeElement.blur(); visualViewport.dispatchEvent(new Event('resize'));
 });
 await geometry(844);
 await page.setViewportSize({width: 844, height: 390});
 await geometry(390);
 await page.setViewportSize({width: 956, height: 440});
 await geometry(440);
 await page.setViewportSize({width: 375, height: 667});
 await geometry(667);
 await page.locator('#moreActionsBtn').click();
 assert(await page.locator('#mobileMoreMenu').isVisible());
 assert(await page.locator('#mobileClearAllBtn').evaluate(el => el.getBoundingClientRect().height >= 44));
 await page.locator('#moreActionsBtn').click();
 if (process.env.SW2_LAYOUT_SCREENSHOT) {
  await page.setViewportSize({width: 390, height: 844});
  await page.evaluate(() => window.scrollTo(0, 2500));
  await geometry(844);
  await page.screenshot({path: process.env.SW2_LAYOUT_SCREENSHOT});
 }
 // The complete SEND file retains the repair without any external module import.
 await page.evaluate(() => {
  Object.defineProperty(navigator, 'canShare', {value: () => true});
  Object.defineProperty(navigator, 'share', {value: async ({files}) => {window.sharedHtml = await files[0].text();}});
 });
 await page.locator('#outputActionBtn').click();
 await page.waitForFunction(() => window.sharedHtml);
 const shared = await page.evaluate(() => window.sharedHtml);
 assert(shared.includes('data-sw2-mobile-footer'));
 assert.match(shared, /const SAFETY_WALK_VERSION = '2\.1';/, 'SEND file retained an earlier release version');
 assert.match(shared, /data-safety-walk-version="2\.1"/, 'SEND file metadata retained an earlier release version');
 const report = await open(mobile, shared);
 await report.waitForFunction(() => document.querySelector('.footer-actions').getBoundingClientRect().bottom === 844);
 await report.emulateMedia({media: 'print'});
 assert.equal(await report.locator('.footer-actions').isVisible(), false, 'Mobile toolbar leaked into print');
 const desktop = await browser.newContext({viewport: {width: 1280, height: 800}});
 const desktopPage = await open(desktop);
 assert.equal(await desktopPage.locator('#outputActionBtn').textContent(), 'PDF - Long');
 assert.equal(await desktopPage.locator('#printFriendlyBtn').isVisible(), true);
 assert.equal(await desktopPage.evaluate(() => document.documentElement.style.getPropertyValue('--sw2-viewport-bottom')), '');
 assert.deepEqual(errors, []);
 await browser.close();
 console.log('PASS: iPhone toolbar stays at the visible bottom through scroll, rotation, safe area and simulated keyboard/focus pan; all four controls have 44px targets, final fields remain accessible, shared HTML retains the repair, print and desktop PDF controls are preserved.');
})().catch(error => {console.error(error); process.exit(1);});
