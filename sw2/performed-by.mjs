// Preserve the login profile name in both inspection templates and SEND files.
export function lockPerformedBy(source) {
 if(source.includes('data-sw2-performed-by'))return source;
 const script='<script data-sw2-performed-by>('+installPerformedBy.toString()+')();</scr'+'ipt>';
 const end=source.lastIndexOf('</body>');
 return end<0?source+script:source.slice(0,end)+script+source.slice(end);
}
function installPerformedBy(){
 const label=[...document.querySelectorAll('label')].find(el=>el.textContent.trim().replace(/\s+/g,' ').toUpperCase()==='PERFORMED BY');
 const input=document.querySelector('.meta-performed input')||label?.control||label?.parentElement?.querySelector('input');
 if(!input)return;
 const identity=window.__HSE_SW_IDENTITY;
 const name=String(identity?.displayName||input.dataset.sw2PerformedBy||'').trim();
 if(!name)return;
 const native=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
 function enforce(){
  native.set.call(input,name);
  if(input.getAttribute('value')!==name)input.setAttribute('value',name);
  if(!input.readOnly)input.readOnly=true;
  input.setAttribute('aria-readonly','true');
  input.dataset.sw2PerformedBy=name;
 }
 // Draft restoration, form reset and Clear All must not erase the login name.
 Object.defineProperty(input,'value',{configurable:true,get(){return name},set(){native.set.call(input,name)}});
 enforce();
 for(const event of ['beforeinput','paste','drop'])input.addEventListener(event,e=>{e.preventDefault();enforce()},true);
 for(const event of ['input','change'])input.addEventListener(event,enforce,true);
 new MutationObserver(enforce).observe(input,{attributes:true,attributeFilter:['value','readonly']});
 input.form?.addEventListener('reset',()=>queueMicrotask(enforce));
}
