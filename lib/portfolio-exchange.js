'use strict';
const {createHash}=require('node:crypto');
const {replay,historicalMovement}=require('./ledger');
const {validate,list:movementList}=require('./movement-register');
const {querySummary}=require('./portfolio-summary');
const MAX=512*1024,MAXROWS=250;
const columns=['data_operazione','sequenza','data_valuta','ticker','conto_id','operazione','quantita','prezzo','importo_eur','rateo_eur','commissioni_eur','tobin_eur','cambio','imposta_effettiva_eur','note','coefficiente','disaggio_eur'];
const fields=['operation_date','sequence_no','settlement_date','instrument_id','account_id','operation','quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','notes','index_ratio','issue_discount_eur'];
const numeric=new Set(['quantity','price','amount_eur','accrued_eur','commission_eur','tobin_eur','fx_rate','actual_tax_eur','index_ratio','issue_discount_eur']);
const hash=v=>createHash('sha256').update(v).digest('hex');
const digest=v=>hash(JSON.stringify(v));
function fail(message,status=400){const e=Error(message);e.status=status;throw e;}
function csvRows(buf,headers=columns){
 if(!Buffer.isBuffer(buf)||buf.length>MAX)fail('File troppo grande.');
 let s;try{s=new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch{fail('CSV non UTF-8.');}
 if(s.includes('\0'))fail('CSV non valido.');
 const rows=[];let row=[],v='',quoted=false,closed=false;
 const push=()=>{row.push(v);v='';closed=false;if(row.length>headers.length)fail('Troppe colonne.');};
 const line=()=>{push();rows.push(row);row=[];if(rows.length>MAXROWS+1)fail('Massimo 250 movimenti per lotto.');};
 for(let j=0;j<s.length;j++){
  const c=s[j];
  if(quoted){if(c==='"'){if(s[j+1]==='"'){v+='"';j++;}else{quoted=false;closed=true;}}else v+=c;}
  else if(c===';' ){push();}
  else if(c==='\r'||c==='\n'){if(c==='\r'&&s[j+1]==='\n')j++;line();}
  else if(c==='"'&&!v&&!closed)quoted=true;
  else if(closed||c==='"')fail('CSV: virgolette non valide.');
  else v+=c;
  if(v.length>500)fail('Cella troppo lunga.');
 }
 if(quoted)fail('CSV: virgolette non chiuse.');
 if(v||row.length||closed)line();
 return rows;
}
// Bound compressed and expanded sizes before invoking ExcelJS. Reject ZIP64,
// encryption, duplicate paths, data outside the declared directory and macros.
function inspectZip(b,headers=columns){
 if(!Buffer.isBuffer(b)||b.length>MAX||b.length<22)fail('XLSX non valido.');
 let e=-1;for(let j=b.length-22;j>=Math.max(0,b.length-65557);j--)if(b.readUInt32LE(j)===0x06054b50&&j+22+b.readUInt16LE(j+20)===b.length){e=j;break;}
 if(e<0||b.readUInt16LE(e+4)||b.readUInt16LE(e+6))fail('Archivio XLSX non valido.');
 const count=b.readUInt16LE(e+10),len=b.readUInt32LE(e+12),off=b.readUInt32LE(e+16);
 if(!count||count>80||count!==b.readUInt16LE(e+8)||off+len!==e)fail('Struttura XLSX non supportata.');
 let j=off,total=0;const paths=new Set(),ranges=[];
 for(let k=0;k<count;k++){
  if(j+46>e||b.readUInt32LE(j)!==0x02014b50)fail('Directory XLSX non valida.');
  const flags=b.readUInt16LE(j+8),method=b.readUInt16LE(j+10),size=b.readUInt32LE(j+20),raw=b.readUInt32LE(j+24),n=b.readUInt16LE(j+28),x=b.readUInt16LE(j+30),c=b.readUInt16LE(j+32),loc=b.readUInt32LE(j+42);
  if(j+46+n+x+c>e||loc+30>off||b.readUInt32LE(loc)!==0x04034b50||flags&1||![0,8].includes(method))fail('Voce XLSX non valida.');
  const name=b.subarray(j+46,j+46+n).toString('utf8'),ln=b.readUInt16LE(loc+26),lx=b.readUInt16LE(loc+28),data=loc+30+ln+lx;
  if(!/^[A-Za-z0-9_./[\]-]+$/.test(name)||name.includes('..')||name.startsWith('/')||/vba|externalLink|embedding|activeX|drawing|media/i.test(name)||paths.has(name)||data+size>off||b.subarray(loc+30,loc+30+ln).toString('utf8')!==name||b.readUInt16LE(loc+8)!==method)fail('Contenuto XLSX non consentito.');
  total+=raw;if(raw>2*1024*1024||total>4*1024*1024)fail('XLSX espanso troppo grande.');
  // Verify actual expanded size with bounded zlib output before library parsing.
  try{const bytes=b.subarray(data,data+size);const out=method===0?bytes:require('node:zlib').inflateRawSync(bytes,{maxOutputLength:Math.max(1,raw)});if(out.length!==raw)throw Error();if(name.endsWith('.xml')||name.endsWith('.rels')){const xml=out.toString('utf8');if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error();if(/^xl\/worksheets\/sheet\d+\.xml$/.test(name)){for(const m of xml.matchAll(/\b(?:r|ref|sqref)="([^"]+)"/g)){for(const q of m[1].matchAll(/\$?([A-Z]+)\$?(\d+)/g)){if(q[1].length!==1||q[1]>String.fromCharCode(64+headers.length)||Number(q[2])>251)throw Error();}}for(const m of xml.matchAll(/<row\b[^>]*\br="(\d+)"/g))if(Number(m[1])>251)throw Error();}}}catch{fail('Dimensioni XLSX non coerenti.');}
  ranges.push([loc,data+size]);paths.add(name);j+=46+n+x+c;
 }
 if(j!==e)fail('Directory XLSX non valida.');
 ranges.sort((a,b)=>a[0]-b[0]);if(ranges.some((r,i)=>i&&r[0]<ranges[i-1][1]))fail('Voci XLSX sovrapposte.');
}
async function xlsxRows(buf,headers=columns){
 inspectZip(buf,headers);
 const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();
 try{await book.xlsx.load(buf);}catch{fail('File XLSX non leggibile.');}
 if(book.worksheets.length!==1||book.worksheets[0].name!=='Import_movimenti')fail('Usare il modello Import_movimenti, non il foglio storico Investimenti_Pro.');
 const ws=book.worksheets[0];if(ws.rowCount>MAXROWS+1||ws.columnCount>headers.length)fail('Dimensioni foglio non valide.');
 const out=[];
 for(let r=1;r<=ws.rowCount;r++){
  const row=ws.getRow(r),a=[];
  for(let j=1;j<=headers.length;j++){const c=row.getCell(j),v=c.value;if(v!=null&&typeof v!=='string')fail('Riga '+r+': usare celle testuali, senza formule o numeri Excel.');if(v!=null&&v.length>500)fail('Cella troppo lunga.');a.push(v??'');}
  out.push(a);
 }
 return out;
}
async function decode(format,encoded,headers=columns){
 if(typeof encoded!=='string'||encoded.length>Math.ceil(MAX/3)*4||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))fail('File non valido o troppo grande.');
 const buf=Buffer.from(encoded,'base64');if(!buf.length||buf.length>MAX)fail('File vuoto o troppo grande.');
 if(!['csv','xlsx'].includes(format))fail('Formato non supportato.');
 const rows=format==='csv'?csvRows(buf,headers):await xlsxRows(buf,headers);
 if(!rows.length||rows[0].length!==headers.length||!headers.every((k,j)=>rows[0][j]===k))fail('Intestazioni non conformi al modello.');
 if(rows.length<2)fail('Nessun movimento da importare.');
 return {format,sha:hash(buf),rows:rows.slice(1)};
}
function italianDate(v){if(v==='')return null;const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);if(!m)fail('Data richiesta in gg/mm/aaaa.');return m[3]+'-'+m[2]+'-'+m[1];}
function int(v){if(!/^\d{1,9}$/.test(v)||!Number.isSafeInteger(Number(v)))fail('Identificativo o sequenza non validi.');return Number(v);}
function number(v){if(!v)return null;if(!/^-?\d{1,15}(?:,\d{1,18})?$/.test(v))fail('Decimale italiano senza separatori delle migliaia richiesto.');return v.replace(',','.');}
function state(db){
 if(db.prepare('PRAGMA user_version').get().user_version===3)fail('Schema v3: utilizzare import/export per deposito.',409);
 const instruments=db.prepare('SELECT * FROM instruments ORDER BY id LIMIT 101').all(),accounts=db.prepare('SELECT * FROM accounts ORDER BY id LIMIT 101').all(),rows=db.prepare("SELECT m.*,i.cached_json FROM movements m LEFT JOIN import_rows i ON i.batch_id=m.import_batch_id AND i.sheet='Movimenti' AND i.row_no=m.source_row ORDER BY m.operation_date,m.sequence_no LIMIT 2001").all();
 if(instruments.length>100||accounts.length>100||rows.length>2000)fail('Limite archivio raggiunto.',409);
 const resolved=rows.map(({cached_json,...m})=>{if(m.import_batch_id==null)return m;if(typeof cached_json!=='string')fail('Archivio storico incompleto.',409);return historicalMovement(m,JSON.parse(cached_json));});
 return {instruments,accounts,rows,resolved,revision:digest([instruments,accounts,rows])};
}
function signature(m){
 const canon=v=>v==null?'':String(v).replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
 return JSON.stringify(['operation_date','instrument_id','operation','quantity','price','amount_eur'].map(k=>canon(m[k])));
}
function plan(db,file,now=new Date().toISOString()){
 const s=state(db),errors=[],items=[],seen=new Set(s.resolved.map(signature)),sequences=new Set(s.rows.map(m=>m.operation_date+':'+m.sequence_no));
 if(db.prepare("SELECT 1 FROM audit_log WHERE entity='movement_import' AND entity_id=? LIMIT 1").get(file.sha))errors.push({row:0,message:'File già importato.'});
 if(s.rows.length+file.rows.length>2000)errors.push({row:0,message:'Limite registro raggiunto.'});
 for(let j=0;j<file.rows.length;j++){
  try{
   const a=file.rows[j];if(a.length!==columns.length||a.every(v=>v===''))fail('Riga vuota o numero colonne errato.');
   const v={};fields.forEach((k,i)=>{const x=a[i];if(k==='instrument_id'){const ins=s.instruments.find(z=>z.ticker===x);if(x&&!ins)fail('Ticker non presente in anagrafica.');v[k]=ins?.id??null;}
    else if(k==='account_id')v[k]=x?int(x):null;else if(k==='sequence_no')v[k]=int(x);else if(k.endsWith('_date'))v[k]=italianDate(x);else if(numeric.has(k))v[k]=number(x);else v[k]=x||null;});
   const {sequence_no,...input}=v,m={...validate(db,input,now),sequence_no};
   const sig=signature(m),key=m.operation_date+':'+sequence_no;
   if(seen.has(sig))fail('Possibile duplicato nel registro o nel lotto: verificare separatamente.');
   if(sequences.has(key))fail('Sequenza giornaliera già utilizzata.');
   seen.add(sig);sequences.add(key);items.push({row:j+2,fields:m});
  }catch(e){errors.push({row:j+2,message:e.status?e.message:'Riga non valida.'});}
 }
 let after=null;
 if(!errors.length){
  try{after=replay(s.instruments.map(i=>({...i,indexed:['BTP Italia','BTP€i'].includes(i.structure)})),[...s.resolved,...items.map(x=>x.fields)].sort((a,b)=>a.operation_date.localeCompare(b.operation_date)||a.sequence_no-b.sequence_no));}
  catch(e){errors.push({row:0,message:'Lotto incompatibile con lo storico: '+(/Quantità superiore alla posizione|Riconciliare il conto dello strumento|Frazionamento non valido/.test(e.message)?e.message:'riconciliazione necessaria.')});}
 }
 return {status:errors.length?'blocked':'ready',sha:file.sha,revision:digest([file.sha,s.revision,items]),count:file.rows.length,items,errors,positions:after?.positions.map(p=>({id:p.id,quantity:p.qty,cost:p.cost}))??[]};
}
function commit(db,file,revision,now=new Date().toISOString()){
 db.exec('BEGIN IMMEDIATE');
 try{
  const p=plan(db,file,now);if(p.status!=='ready')fail('Importazione bloccata: '+p.errors[0].message,409);
  if(typeof revision!=='string'||revision!==p.revision)fail('Archivio cambiato dopo l’anteprima. Ripetere la verifica.',409);
  const insert=db.prepare('INSERT INTO movements('+fields.join(',')+') VALUES('+fields.map(()=>'?').join(',')+')');
  const ids=p.items.map(x=>({row:x.row,id:Number(insert.run(...fields.map(k=>x.fields[k])).lastInsertRowid)}));
  db.prepare('INSERT INTO audit_log(occurred_at,entity,entity_id,action,after_json) VALUES(?,?,?,?,?)').run(now,'movement_import',file.sha,'create',JSON.stringify({format:file.format,sha:file.sha,rows:ids,revision}));
  db.exec('COMMIT');return {ok:true,storage:'sqlite_local',count:ids.length,sha:file.sha};
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function csvCell(v,numeric=false){if(v==null)return '""';let s=String(v);if(numeric&&/^-?\d+(?:\.\d+)?$/.test(s))s=s.replace('.',',');else if(/^[\s]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function csv(headers,rows,numbers=[]){return '\uFEFF'+[headers.map(v=>csvCell(v)).join(';'),...rows.map(r=>r.map((v,j)=>csvCell(v,numbers.includes(j))).join(';'))].join('\r\n')+'\r\n';}
const dt=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.slice(8)+'/'+v.slice(5,7)+'/'+v.slice(0,4):v??null;
function exportCsv(db,kind,{now=new Date().toISOString()}={}){
 if(kind==='template')return csv(columns,[]);
 if(kind==='movements'){
  const r=movementList(db),map=new Map(r.instruments.map(i=>[i.id,i.ticker]));
  return csv([...columns,'id_registro','origine_excel','flusso_lordo','flusso_netto_effettivo'],r.items.slice().reverse().map(x=>[...fields.map(k=>k==='sequence_no'?x.sequence:k==='instrument_id'?map.get(x.fields[k]):k.endsWith('_date')?dt(x.fields[k]):x.fields[k]),x.id,x.imported?'Sì':'No',x.calculation.gross,x.calculation.net]),[1,4,6,7,8,9,10,11,12,13,15,16,17,19,20]);
 }
 if(kind==='positions'){const r=querySummary(db,{now});return csv(['data','ticker','strumento','quantita','costo_eur','valore_eur','stato','plus_minus_latente'],r.positions.map(p=>[dt(r.asOf),p.ticker,p.name,p.quantity,p.cost,p.value,p.status,p.unrealized]),[3,4,5,7]);}
 if(kind==='fiscal'){const r=require('./fiscal-register').dashboard(db,{now});return csv(['id_movimento','data_fiscale','operazione','strumento_id','conto_id','imposta_registrata','imposta_calcolata','formula_excel','minus_usate','minus_create','stato','evidenza','fuori_periodo'],r.rows.map(x=>[x.movementId,dt(x.fiscalDate),x.operation,x.instrumentId,x.accountId,x.actual,x.estimated,x.original,x.used,x.created,x.status,x.evidenceStatus,x.deferred?'Sì':'No']),[0,3,4,5,6,7,8,9]);}
 if(kind==='settings'){const r=require('./management-settings').list(db,{now});return csv(['politica','dal','al_escluso','fonte','valore_json'],Object.entries(r.settings).flatMap(([k,v])=>v.versions.map(x=>[k,dt(x.valid_from),dt(x.valid_to),x.source,JSON.stringify(x.policy)])));}
 fail('Esportazione non supportata.');
}
async function templateXlsx(headers=columns){
 const ExcelJS=require('exceljs'),b=new ExcelJS.Workbook(),ws=b.addWorksheet('Import_movimenti');
 ws.addRow(headers);ws.columns.forEach(c=>{c.width=23;c.numFmt='@';});ws.getRow(1).font={bold:true};
 return Buffer.from(await b.xlsx.writeBuffer());
}
function info(db){const s=state(db);return {status:'ready',limit:MAX,maxRows:MAXROWS,columns,instruments:s.instruments.map(i=>({id:i.id,ticker:i.ticker,name:i.name})),accounts:s.accounts.map(a=>({id:a.id,name:a.name,currency:a.currency})),batches:db.prepare("SELECT entity_id AS sha,occurred_at AS time,after_json FROM audit_log WHERE entity='movement_import' ORDER BY id DESC LIMIT 20").all().map(a=>({sha:a.sha,time:a.time,count:JSON.parse(a.after_json).rows.length}))};}
module.exports={decode,plan,commit,info,exportCsv,templateXlsx,columns,fields,numeric,italianDate,int,number,csv,dt,signature};
