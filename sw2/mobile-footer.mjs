// Keep the repair inside shared HTML so downloaded inspections work offline too.
export function repairMobileFooter(source) {
 if (!/\bclass=["'][^"']*\bfooter-actions\b/.test(source) || source.includes('data-sw2-mobile-footer')) return source;
 const viewport = /<meta\b[^>]*\bname\s*=\s*(?:"viewport"|'viewport'|viewport)[^>]*>/i;
 let html = source.replace(viewport, tag => {
  if (/viewport-fit\s*=\s*cover/i.test(tag)) return tag;
  return tag.replace(/\bcontent\s*=\s*(["'])(.*?)\1/i, (_match, quote, content) =>
   'content=' + quote + content.replace(/,?\s*viewport-fit\s*=\s*[^,]+/i, '') + ', viewport-fit=cover' + quote);
 });
 if (!viewport.test(html)) html = html.replace('</head>', '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"></head>');
 const style = `<style data-sw2-mobile-footer>
@media screen {
 html.apple-mobile-ui {
  --sw2-safe-bottom: env(safe-area-inset-bottom, 0px);
  --sw2-footer-height: calc(58px + var(--sw2-safe-bottom));
  --sw2-viewport-bottom: 0px;
  scroll-padding-bottom: calc(var(--sw2-footer-height) + 12px);
 }
 html.apple-mobile-ui .footer-actions {
  position: fixed !important;
  left: 0 !important;
  right: 0 !important;
  bottom: var(--sw2-viewport-bottom) !important;
  width: auto !important;
  margin: 0 !important;
  transform: none !important;
  padding: 6px max(6px, env(safe-area-inset-right, 0px)) calc(6px + var(--sw2-safe-bottom)) max(6px, env(safe-area-inset-left, 0px)) !important;
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
  gap: 4px !important;
  border-radius: 10px 10px 0 0 !important;
 }
 html.apple-mobile-ui .footer-actions button {
  min-width: 0 !important;
  min-height: 44px !important;
  padding: 6px 3px !important;
  touch-action: manipulation;
 }
 html.apple-mobile-ui .document:not(.pdf-export-root):not(.pdf-a4-export-root) {
  padding-bottom: calc(var(--sw2-footer-height) + 16px) !important;
 }
 html.apple-mobile-ui .document:not(.pdf-export-root):not(.pdf-a4-export-root) :is(input, textarea, select) {
  font-size: 16px !important;
  scroll-margin-bottom: calc(var(--sw2-footer-height) + 12px);
 }
}
</style>`;
 html = html.replace('</head>', style + '</head>');
 // Inspection JavaScript contains HTML strings with their own </body> tags.
 // Append to the real document end rather than replacing one of those strings.
 const bodyEnd = html.lastIndexOf('</body>');
 const script = '<script data-sw2-mobile-footer>(' + installMobileFooter.toString() + ')();</scr' + 'ipt>';
 return bodyEnd < 0 ? html + script : html.slice(0, bodyEnd) + script + html.slice(bodyEnd);
}

function installMobileFooter() {
 const root = document.documentElement;
 const footer = document.querySelector('.footer-actions');
 if (!footer || !root.classList.contains('apple-mobile-ui')) return;
 const viewport = window.visualViewport;
 let pending = false, previousBottom, previousHeight;
 function update() {
  pending = false;
  // Safari's fixed elements use the layout viewport while the keyboard reduces
  // the visual viewport. Follow its visible bottom, including focus panning.
  const bottom = viewport && Math.abs(viewport.scale - 1) < .01
   ? Math.max(0, Math.round(root.clientHeight - viewport.height - viewport.offsetTop)) : 0;
  const height = Math.ceil(footer.getBoundingClientRect().height);
  if (bottom !== previousBottom) {
   root.style.setProperty('--sw2-viewport-bottom', bottom + 'px');
   previousBottom = bottom;
  }
  if (height !== previousHeight) {
   root.style.setProperty('--sw2-footer-height', height + 'px');
   previousHeight = height;
  }
 }
 function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(update);
 }
 viewport?.addEventListener('resize', schedule, {passive: true});
 viewport?.addEventListener('scroll', schedule, {passive: true});
 window.addEventListener('resize', schedule, {passive: true});
 window.addEventListener('pageshow', schedule);
 if (typeof ResizeObserver !== 'undefined') new ResizeObserver(schedule).observe(footer, {box: 'border-box'});
 update();
}
