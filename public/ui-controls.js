'use strict';
// Shared custom controls, adapted from the Intranet-BIS shift pickers.
// Keep underlying select values and change events for the existing forms.
window.PortfolioControls=(()=>{
 const pad=n=>String(n).padStart(2,'0');
 function isoDate(v){const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v||'');const s=m?m[3]+'-'+m[2]+'-'+m[1]:v;if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return '';const d=new Date(s+'T12:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s?s:'';}
 const displayDate=v=>{const s=isoDate(v);return s?s.slice(8)+'/'+s.slice(5,7)+'/'+s.slice(0,4):'';};
 const time=v=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v||'')?v:'';
 const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function button(label,fn,cls=''){const b=document.createElement('button');b.type='button';b.className=cls;b.textContent=label;b.addEventListener('click',fn);return b;}
 function ic(n){return PortfolioUI.icon(n);}
 let dialog,owner,body;
 function reset(){const t=owner;owner=null;body?.replaceChildren();if(t?.isConnected){t.setAttribute('aria-expanded','false');t.focus();}}
 function close(){if(dialog?.open){dialog.close();reset();}}
 function init(){
  if(dialog)return;
  dialog=document.createElement('dialog');dialog.className='control-popup';dialog.setAttribute('aria-labelledby','control-title');
  const head=document.createElement('header');head.className='control-head';
  const title=document.createElement('strong');title.id='control-title';
  const x=button('',close,'control-icon');x.append(ic('close'));x.setAttribute('aria-label','Chiudi selettore');head.append(title,x);
  body=document.createElement('div');body.className='control-body';dialog.append(head,body);document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(!dialog.open&&owner)reset();});
  dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}});
  window.addEventListener('hashchange',close);
 }
 function open(trigger,title,render){init();if(dialog.open)return;owner=trigger;trigger.setAttribute('aria-expanded','true');dialog.querySelector('#control-title').textContent=title;body.replaceChildren();render(body);dialog.showModal();(body.querySelector('[aria-selected=true],[aria-current=date],[aria-pressed=true],button:not(:disabled),input')||dialog.querySelector('button')).focus();}
 function labelFor(el,fallback){const l=el.labels?.[0];return el.getAttribute('aria-label')||(l?[...l.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join(' ').trim():'')||fallback;}
 function mountSelect(s){
  if(s.dataset.customControl||s.multiple||s.size>1)return;
  const title=labelFor(s,'Seleziona');s.dataset.customControl='select';
  const trigger=button('',()=>open(trigger,title,root=>{
   const list=document.createElement('div');list.className='control-options';list.setAttribute('role','listbox');list.setAttribute('aria-label',title);
   const options=[...s.options];
   for(const [i,o] of options.entries()){
    const b=button(o.textContent,()=>{s.selectedIndex=i;sync();close();s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));},'control-option');
    b.disabled=o.disabled||o.parentElement?.disabled===true;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===s.selectedIndex));list.append(b);
   }
   list.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();const a=[...list.querySelectorAll('button:not(:disabled)')],i=a.indexOf(document.activeElement);a[e.key==='Home'?0:e.key==='End'?a.length-1:(i+(e.key==='ArrowDown'?1:-1)+a.length)%a.length]?.focus();});
   root.append(list);
  }),'control-select');
  trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-label',title);
  function sync(){const span=document.createElement('span');span.textContent=s.selectedOptions[0]?.textContent||'Seleziona';trigger.replaceChildren(span,ic('chevron-down'));trigger.disabled=s.disabled;trigger.setAttribute('aria-label',title+': '+span.textContent);}
  s.after(trigger);s.classList.add('control-original');
  for(const label of s.labels??[])label.addEventListener('click',e=>{if(e.target===label){e.preventDefault();if(!trigger.disabled)trigger.click();}});s.tabIndex=-1;s.setAttribute('aria-hidden','true');
  s.addEventListener('change',sync);s.addEventListener('invalid',()=>trigger.focus());
  new MutationObserver(sync).observe(s,{attributes:true,childList:true,subtree:true,attributeFilter:['disabled','selected','label']});sync();
 }
 function mountPicker(input,kind){
  if(input.dataset.customControl)return;
  const title=labelFor(input,kind==='date'?'Data':'Orario');input.dataset.customControl=kind;
  const initial=input.value;input.type='text';input.inputMode='numeric';input.autocomplete='off';input.placeholder=kind==='date'?'GG/MM/AAAA':'HH:MM';
  input.value=kind==='date'?displayDate(initial):time(initial);
  const wrap=document.createElement('div');wrap.className='control-picker';input.before(wrap);wrap.append(input);
  const valid=()=>{const v=input.value.trim(),ok=!v||(kind==='date'?isoDate(v):time(v));input.setCustomValidity(ok?'':kind==='date'?'Inserisci una data valida (GG/MM/AAAA).':'Inserisci un orario valido (HH:MM).');return ok;};
  input.addEventListener('input',valid);input.addEventListener('change',()=>{if(valid()&&kind==='date'&&input.value.trim())input.value=displayDate(input.value.trim());});
  function commit(v){input.value=v;valid();close();input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
  const trigger=button('',()=>open(trigger,title,root=>{
   if(kind==='date'){
    let shown=new Date((isoDate(input.value)||today())+'T12:00:00Z');shown.setUTCDate(1);
    function render(focus){
     root.replaceChildren();const h=document.createElement('div');h.className='control-calendar-head';
     const move=delta=>{shown.setUTCMonth(shown.getUTCMonth()+delta);render(delta<0?'prev':'next');};
     const prev=button('',()=>move(-1),'control-icon'),next=button('',()=>move(1),'control-icon');
     prev.append(ic('back'));next.append(ic('chevron-right'));prev.setAttribute('aria-label','Mese precedente');next.setAttribute('aria-label','Mese successivo');
     const month=document.createElement('strong');month.textContent=shown.toLocaleDateString('it-IT',{month:'long',year:'numeric',timeZone:'UTC'});h.append(prev,month,next);
     const grid=document.createElement('div');grid.className='control-calendar';
     for(const day of ['Lun','Mar','Mer','Gio','Ven','Sab','Dom']){const el=document.createElement('span');el.textContent=day;grid.append(el);}
     for(let i=0;i<(shown.getUTCDay()+6)%7;i++)grid.append(document.createElement('span'));
     const count=new Date(Date.UTC(shown.getUTCFullYear(),shown.getUTCMonth()+1,0)).getUTCDate();
     for(let day=1;day<=count;day++){const v=shown.toISOString().slice(0,7)+'-'+pad(day),b=button(String(day),()=>commit(displayDate(v)),'control-day');b.setAttribute('aria-label',displayDate(v));if(v===isoDate(input.value))b.setAttribute('aria-current','date');if(v===today())b.classList.add('today');grid.append(b);}
     root.append(h,grid,button('Oggi',()=>commit(displayDate(today())),'control-option'));
     if(focus)(focus==='prev'?prev:next).focus();
    }render();
   }else{
    let [hour,minute]=(time(input.value)||'00:00').split(':').map(Number);
    const cols=document.createElement('div');cols.className='control-time-columns';
    const apply=button('Imposta '+pad(hour)+':'+pad(minute),()=>commit(pad(hour)+':'+pad(minute)),'control-apply');
    for(const [heading,count,part] of [['Ore',24,'h'],['Minuti',60,'m']]){const col=document.createElement('div'),label=document.createElement('strong'),grid=document.createElement('div');label.textContent=heading;grid.className='control-times';grid.setAttribute('role','group');grid.setAttribute('aria-label',heading);
     for(let n=0;n<count;n++){const b=button(pad(n),()=>{if(part==='h')hour=n;else minute=n;for(const opt of grid.children)opt.setAttribute('aria-pressed',String(opt===b));apply.textContent='Imposta '+pad(hour)+':'+pad(minute);},'control-day');b.setAttribute('aria-pressed',String(n===(part==='h'?hour:minute)));grid.append(b);}col.append(label,grid);cols.append(col);}
    root.append(cols,apply);
   }
  }),'control-icon');
  trigger.append(ic(kind==='date'?'calendar':'clock'));trigger.setAttribute('aria-label',kind==='date'?'Apri calendario':'Apri scelta orario');trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');wrap.append(trigger);
  const sync=()=>trigger.disabled=input.disabled||input.readOnly;
  new MutationObserver(sync).observe(input,{attributes:true,attributeFilter:['disabled','readonly']});sync();valid();
 }
 function mount(root=document){root.querySelectorAll('select').forEach(mountSelect);root.querySelectorAll('input[type=date],input[type=time],input[data-picker]').forEach(el=>{const k=el.dataset.picker||el.type;if(['date','time'].includes(k))mountPicker(el,k);});}
 return {mount,isoDate,displayDate,time,close};
})();
