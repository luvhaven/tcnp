/**
 * Runs from the page's HTML, before and without the app's own code.
 *
 * The first thing the server sends is the loading screen; the app replaces it
 * once its code has arrived and started. On a weak connection that code can
 * fail to arrive at all, and then nothing was left running to notice: the
 * loading bar moved for ever. This small script notices.
 *
 * - If a piece of the app fails to download, it reloads once.
 * - If the loading screen is still there after BOOT_HELP_AFTER_MS, it offers a
 *   Reload button. It never reloads again by itself, so it cannot loop.
 */

export const BOOT_HELP_AFTER_MS = 15_000
export const BOOT_RETRY_KEY = 'tcnp-boot-retry'

export const BOOT_WATCHDOG_SCRIPT = `(function(){try{
var KEY=${JSON.stringify(BOOT_RETRY_KEY)};
function waiting(){return !!document.querySelector('[data-boot-splash]')}
function help(){
if(!waiting()||document.getElementById('boot-help'))return;
var box=document.createElement('div');box.id='boot-help';box.setAttribute('role','alert');
box.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:2147483000;padding:16px 20px calc(16px + env(safe-area-inset-bottom));text-align:center;font:1rem/1.375 system-ui,sans-serif;background:#fff;color:#12161B';
var text=document.createElement('p');text.style.cssText='margin:0 0 12px';
text.textContent='The app is taking longer than usual to load. Check your connection, then reload.';
var button=document.createElement('button');button.type='button';button.textContent='Reload';
button.style.cssText='min-height:56px;width:100%;max-width:320px;padding:0 24px;border-radius:10px;border:0;background:#FF6A1A;color:#14100D;font:700 1.0625rem system-ui,sans-serif';
button.onclick=function(){location.reload()};
box.appendChild(text);box.appendChild(button);document.body.appendChild(box);
var gone=setInterval(function(){if(!waiting()){clearInterval(gone);if(box.parentNode)box.parentNode.removeChild(box)}},500);
}
window.addEventListener('error',function(event){
var el=event&&event.target;
if(!el||el.tagName!=='SCRIPT'||String(el.src||'').indexOf('/_next/static/')<0||!waiting())return;
var tried=true;
try{tried=!!sessionStorage.getItem(KEY);if(!tried)sessionStorage.setItem(KEY,'1')}catch(e){}
if(tried)help();else location.reload();
},true);
setTimeout(help,${BOOT_HELP_AFTER_MS});
}catch(e){}})();`
