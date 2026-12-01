'use strict';
const {createHash}=require('node:crypto');
const {querySummary}=require('./portfolio-summary');
const {date}=require('./market-store');
const {borsaSpec}=require('./market/quotes');
const fields=['ticker','name','isin_held','isin_quote','instrument_type','asset_class','quotation','currency','intermediary','market_url','structure','coupon_rate','coupons_per_year','maturity_date','accrual_start','issue_price','nominal_unit','loyalty_rate','early_redemption_date','base_index','buy_commission','sell_commission','whitelist_share','ter','target_weight'];
const types=['Azione','ETF','ETC','Fondo','Titolo di Stato','Obbligazione','Certificato','ETN','Altro'];
const structures=['Fisso','Step-up','Zero coupon','BOT','BTP Italia','BTP€i','CCTeu','Variabile'];
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function revision(r,plans){return createHash('sha256').update(JSON.stringify([r,plans])).digest('hex');}
function plansFor(db,id){return db.prepare('SELECT date_from,date_to,annual_rate,notes FROM coupon_plans WHERE instrument_id=? ORDER BY date_from').all(id);}
function linked(db,id){return !!db.prepare("SELECT 1 FROM audit_log WHERE entity='custody_identity_v1' AND action='ticker' AND entity_id=? LIMIT 1").get(String(id))|| !!db.prepare("SELECT 1 FROM audit_log WHERE entity='instrument_version_v1' AND entity_id=? LIMIT 1").get(String(id))||!!db.prepare('SELECT 1 FROM movements WHERE instrument_id=? LIMIT 1').get(id)||!!db.prepare('SELECT 1 FROM calendar_events WHERE instrument_id=? LIMIT 1').get(id);}
function list(db,options={}){
 const summary=querySummary(db,options),pos=new Map(summary.positions.map(p=>[p.id,p]));
 const rows=db.prepare('SELECT * FROM instruments ORDER BY ticker LIMIT 101').all();if(rows.length>100)fail('Limite anagrafica raggiunto.',409);
 return {status:'ready',asOf:summary.asOf,items:rows.map(r=>{const plans=plansFor(db,r.id);return {id:r.id,fields:Object.fromEntries(fields.map(k=>[k,r[k]])),plans,locked:linked(db,r.id),revision:revision(r,plans),position:pos.get(r.id)??null};}),classes:db.prepare('SELECT asset_class AS value,name AS label FROM allocation_targets ORDER BY name LIMIT 100').all(),types,structures};
}
function str(v,k,max=160){if(v==null||v==='')return null;if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))fail('Campo non valido: '+k);return v.trim()||null;}
function isin(v){v=str(v,'ISIN',12);if(!v)return null;v=v.toUpperCase();if(!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(v))fail('ISIN non valido.');const n=v.replace(/[A-Z]/g,c=>String(c.charCodeAt(0)-55));let sum=0;for(let i=n.length-1;i>=0;i--){let x=Number(n[i])*((n.length-i)%2?1:2);sum+=x>9?x-9:x;}if(sum%10)fail('ISIN: cifra di controllo errata.');return v;}
function numeric(v,k,{fraction=false,positive=false}={}){if(v==null||v==='')return null;if(typeof v!=='string'||!/^\d{1,15}(?:\.\d{1,18})?$/.test(v))fail('Numero non valido: '+k);const [a,b='']=v.split('.'),n=BigInt(a+b.padEnd(18,'0'));if(positive&&n===0n||fraction&&n>10n**18n)fail('Valore fuori intervallo: '+k);const f=b.replace(/0+$/,'');return a.replace(/^0+(?=\d)/,'')+(f?'.'+f:'');}
function civil(v){if(v==null||v==='')return null;try{return date(v);}catch{fail('Data non valida.');}}
function validate(input,db){
 if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).some(k=>!fields.includes(k)))fail('Campi non riconosciuti.');
 const v={};for(const k of fields)v[k]=str(input[k],k,k==='market_url'?500:160);
 v.ticker=v.ticker?.toUpperCase();if(!v.ticker||!/^[A-Z0-9._+/-]{1,32}$/.test(v.ticker)||!v.name)fail('Ticker e denominazione obbligatori.');
 v.isin_held=isin(v.isin_held);v.isin_quote=isin(v.isin_quote);if(!v.isin_held)fail('ISIN detenuto obbligatorio.');
 const right=v.instrument_type==='Diritto di opzione';
 if(!types.includes(v.instrument_type)&&!(right&&db.prepare('PRAGMA user_version').get().user_version===3))fail('Tipo non valido.');
 if(v.asset_class&&!db.prepare('SELECT 1 FROM allocation_targets WHERE asset_class=?').get(v.asset_class)&&!db.prepare('SELECT 1 FROM instruments WHERE asset_class=?').get(v.asset_class))fail('Classe non riconosciuta.');
 if(!['Unità','% nominale'].includes(v.quotation)||!v.currency||!/^[A-Z]{3}$/.test(v.currency))fail('Valuta o quotazione non valida.');
 for(const k of ['coupon_rate','loyalty_rate','whitelist_share','ter','target_weight'])v[k]=numeric(v[k],k,{fraction:true});
 for(const k of ['issue_price','nominal_unit','base_index','buy_commission','sell_commission'])v[k]=numeric(v[k],k,{positive:['issue_price','nominal_unit','base_index'].includes(k)});
 for(const k of ['maturity_date','accrual_start','early_redemption_date'])v[k]=civil(v[k]);
 if(right&&(v.quotation!=='Unità'||v.currency!=='EUR'||!v.maturity_date))fail('Diritto di opzione: valuta EUR, unità e scadenza obbligatorie.');
 if(v.accrual_start&&v.maturity_date&&v.accrual_start>=v.maturity_date)fail('Godimento successivo o uguale alla scadenza.');
 if(v.early_redemption_date&&(!v.accrual_start||!v.maturity_date||v.early_redemption_date<=v.accrual_start||v.early_redemption_date>=v.maturity_date))fail('Rimborso anticipato fuori periodo.');
 if(v.coupons_per_year!=null){if(!/^(0|1|2|3|4|6|12)$/.test(v.coupons_per_year))fail('Frequenza cedolare non valida.');v.coupons_per_year=Number(v.coupons_per_year);}
 const bond=['Titolo di Stato','Obbligazione'].includes(v.instrument_type);
 if(bond&&v.quotation!=='% nominale'||!bond&&v.quotation==='% nominale')fail('Tipo e quotazione non coerenti.');
 if(bond){if(!structures.includes(v.structure)||!v.accrual_start||!v.maturity_date)fail('Struttura, godimento e scadenza obbligatori.');if(['Zero coupon','BOT'].includes(v.structure)){if(v.coupon_rate!=null&&v.coupon_rate!=='0'||v.coupons_per_year!=null&&v.coupons_per_year!==0)fail('Titolo senza cedole: tasso e frequenza zero o assenti.');}else if(!v.coupons_per_year||v.structure!=='Step-up'&&v.coupon_rate==null)fail('Tasso e frequenza cedolare obbligatori.');}
 else if(v.structure||v.coupon_rate!=null||v.coupons_per_year!=null||v.base_index!=null)fail('Condizioni cedolari riservate alle obbligazioni.');
 if(v.market_url){try{const u=new URL(v.market_url);if(!u.pathname.includes('/scheda/')||!u.pathname.includes(v.isin_quote||v.isin_held))throw Error();borsaSpec(v);}catch{fail('Pagina di mercato Borsa Italiana non coerente con ISIN.');}}
 return v;
}
function validatePlans(plans,v){
 if(!Array.isArray(plans)||plans.length>60)fail('Piano cedolare non valido.');
 if(plans.length&&v.structure!=='Step-up')fail('Piano cedolare ammesso solo per Step-up.');
 const rows=plans.map(p=>({date_from:civil(p.date_from),date_to:civil(p.date_to),annual_rate:numeric(p.annual_rate,'tasso',{fraction:true}),notes:str(p.notes,'note')})).sort((a,b)=>String(a.date_from).localeCompare(String(b.date_from)));
 for(let i=0;i<rows.length;i++){const p=rows[i];if(!p.date_from||!p.date_to||p.annual_rate==null||p.date_from>=p.date_to||p.date_from<v.accrual_start||p.date_to>v.maturity_date||i&&rows[i-1].date_to!==p.date_from)fail('Piano cedolare discontinuo o non valido.');}
 if(v.structure==='Step-up'&&(!rows.length||rows[0].date_from!==v.accrual_start||rows.at(-1).date_to!==v.maturity_date))fail('Piano cedolare completo richiesto.');
 return rows;
}
function save(db,body,now=new Date().toISOString(),actor=null){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['id','revision','fields','plans'].includes(k)))fail('Richiesta non valida.');
 const id=body.id??null;if(id!=null&&(!Number.isSafeInteger(id)||id<1))fail('Identificativo non valido.');
 db.exec('BEGIN IMMEDIATE');
 try{
  const old=id==null?null:db.prepare('SELECT * FROM instruments WHERE id=?').get(id);
  if(id!=null&&!old)fail('Strumento non trovato.',404);
  const oldPlans=old?plansFor(db,id):[];
  if(old&&body.revision!==revision(old,oldPlans))fail('Anagrafica aggiornata altrove. Ricarica prima di modificare.',409);
  let key=id;
  if(old&&linked(db,id)){
   if(!body.fields||Object.keys(body.fields).some(k=>k!=='name')||body.plans!=null)fail('Condizioni storiche protette. Modifica consentita solo alla denominazione.',409);
   const name=str(body.fields.name,'denominazione');if(!name)fail('Denominazione obbligatoria.');
   db.prepare('UPDATE instruments SET name=? WHERE id=?').run(name,id);
  }else{
   const v=validate(body.fields,db),plans=validatePlans(body.plans??[],v);
   if(db.prepare('SELECT 1 FROM instruments WHERE (ticker=? OR isin_held=?) AND id<>?').get(v.ticker,v.isin_held,id??-1))fail('Ticker o ISIN già presente.',409);
   if(!old&&db.prepare('SELECT count(*) AS n FROM instruments').get().n>=100)fail('Limite anagrafica raggiunto.',409);
   if(old)db.prepare('UPDATE instruments SET '+fields.map(k=>k+'=?').join(',')+' WHERE id=?').run(...fields.map(k=>v[k]),id);
   else key=Number(db.prepare('INSERT INTO instruments('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')').run(...fields.map(k=>v[k])).lastInsertRowid);
   db.prepare('DELETE FROM coupon_plans WHERE instrument_id=?').run(key);
   const insert=db.prepare('INSERT INTO coupon_plans(instrument_id,date_from,date_to,annual_rate,notes) VALUES(?,?,?,?,?)');
   for(const p of plans)insert.run(key,p.date_from,p.date_to,p.annual_rate,p.notes);
  }
  if(db.prepare('PRAGMA user_version').get().user_version===3&&db.prepare("SELECT 1 FROM audit_log WHERE entity='custody_identity_v1' LIMIT 1").get())require('./custody-ledger').load(db);
  const r=db.prepare('SELECT * FROM instruments WHERE id=?').get(key),after=plansFor(db,key);
  db.prepare('INSERT INTO audit_log(occurred_at,actor,entity,entity_id,action,before_json,after_json) VALUES(?,?,?,?,?,?,?)').run(now,actor,'instrument',String(key),old?'update':'create',old?JSON.stringify({instrument:old,plans:oldPlans}):null,JSON.stringify({instrument:r,plans:after}));
  db.exec('COMMIT');return {ok:true,id:key,revision:revision(r,after),storage:'sqlite_local'};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
// v3 catalogue must not call the legacy v2 summary. Keep master data
// readable even if incomplete custody prevents valuation and reconciliation.
function listCustody(db,options={}){
 if(db.prepare('PRAGMA user_version').get().user_version!==3)fail('Schema v3 richiesto.',409);
 let summary=null,identityEvents=[];try{const c=require('./custody-accounting').context(db);identityEvents=c.identityEvents;summary=require('./custody-summary').value(db,c,options);}catch{}
 const asOf=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(options.now??new Date()));
 const rows=db.prepare('SELECT * FROM instruments ORDER BY ticker LIMIT 101').all();if(rows.length>100)fail('Limite anagrafica raggiunto.',409);
 return {status:'staging',schema:3,asOf:summary?.asOf??null,valuationStatus:summary?'available':'unavailable',items:rows.map(r=>{const plans=plansFor(db,r.id);return {id:r.id,displayTicker:require('./custody-identity').displayTicker(identityEvents,r,asOf),tickerHistory:identityEvents.filter(x=>x.kind==='ticker'&&x.subject===r.id),fields:Object.fromEntries(fields.map(k=>[k,r[k]])),plans,locked:linked(db,r.id),revision:revision(r,plans),position:summary?.aggregate.find(p=>p.id===r.id)??null,positions:summary?summary.positions.filter(p=>p.id===r.id):null};}),classes:db.prepare('SELECT asset_class AS value,name AS label FROM allocation_targets ORDER BY name LIMIT 100').all(),types:[...types,'Diritto di opzione'],structures,certified:false,productionReady:false};
}
module.exports={list,listCustody,save,validate,validatePlans};
