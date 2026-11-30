'use strict';
// Shared presentation helpers. No financial or credential data persisted here.
window.PortfolioUI=(()=>{
 const active=new Set();let timer;
 const icon=(name)=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('class','ic'+(name==='loading'?' ui-spinner':''));s.setAttribute('aria-hidden','true');s.setAttribute('focusable','false');const u=document.createElementNS(s.namespaceURI,'use');u.setAttribute('href','/ui-icons.svg#i-'+name);s.append(u);return s;};
 function notify(message,type='success'){
  const box=document.getElementById(type==='error'?'ui-error':'ui-notice');if(!box)return;
  clearTimeout(timer);for(const id of ['ui-error','ui-notice']){const el=document.getElementById(id);if(el){el.hidden=true;el.replaceChildren();}}
  const text=document.createElement('span');text.textContent=message;
  const close=document.createElement('button');close.type='button';close.className='ui-dismiss';close.setAttribute('aria-label','Chiudi messaggio');close.append(icon('close'));close.onclick=()=>{box.hidden=true;box.replaceChildren();};
  box.replaceChildren(icon(type==='error'?'alert':type==='success'?'check':'alert'),text,close);box.dataset.type=type;box.hidden=false;
  if(type==='success')timer=setTimeout(()=>{box.hidden=true;box.replaceChildren();},6000);
 }
 function busy(key,label,button=null){
  if(active.has(key))return null;active.add(key);
  const el=document.getElementById('ui-progress'),saved=button?Array.from(button.childNodes):[],wasDisabled=button?.disabled;
  if(button){button.disabled=true;button.setAttribute('aria-busy','true');button.replaceChildren(icon('loading'),document.createTextNode(label));}
  const item=document.createElement('div');item.className='ui-progress-item';item.append(icon('loading'),document.createTextNode(label));if(el){el.append(item);el.hidden=false;}
  let finished=false;
  return ()=>{if(finished)return;finished=true;active.delete(key);item.remove();if(el&&!el.childElementCount)el.hidden=true;if(button){button.disabled=wasDisabled;button.removeAttribute('aria-busy');button.replaceChildren(...saved);}};
 }
 async function request(url,options={}){
  const r=await fetch(url,{credentials:'same-origin',...options,signal:options.signal??AbortSignal.timeout(60000)});
  if(r.status===401&&document.getElementById('app')){location.replace('/');throw Error('Sessione scaduta.');}
  const j=await r.json().catch(()=>null);
  if(!r.ok||!j||j.errore)throw Error(j?.errore||'Operazione non riuscita. Riprova.');
  return j;
 }
 return {busy,notify,request,icon,isBusy:key=>active.has(key)};
})();
