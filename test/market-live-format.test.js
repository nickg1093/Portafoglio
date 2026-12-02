'use strict';
const assert=require('node:assert/strict');
const {parseFoiGazette}=require('../lib/market/indices');
const {coefficient,floorReference,indexedAccrual}=require('../lib/market/mef');
const {parseBorsa,borsaSpec}=require('../lib/market/quotes');
const {ciAl}=require('../lib/strutture');
function run(){
 let n=0;const eq=(a,b)=>{assert.deepEqual(a,b);n++;};
 const now='2026-11-30T18:00:00.000Z',sourceUrl='https://www.gazzettaufficiale.it/atto/vediMenuHTML?atto.codiceRedazionale=26A04495&atto.dataPubblicazioneGazzetta=2026-08-31&tipoSerie=serie_generale&tipoVigenza=originario';
 const html='<pre>famiglie di operai e impiegati, senza tabacchi\n| 2015=100) |\n'+['Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'].map((m,i)=>'|'+(i===0?'2025':'')+'|'+m+'|'+['121,8','121,8','121,7','121,4','121,3','121,5'][i]+'|').join('\n')+'\n| 2025=100) |\n'+['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio'].map((m,i)=>'|'+(i===0?'2026':'')+'|'+m+'|'+['100,4','100,9','101,5','102,5','102,8','102,8','103,1'][i]+'|').join('\n')+'</pre>';
 const rows=parseFoiGazette(html,{end:'2026-07',now,sourceUrl});eq(rows.length,13);
 const series={base:2025,links:[{from:2015,to:2025,factor:'1.214',verified:true}],months:Object.fromEntries(rows.map(r=>[r.period,{value:r.value,base:Number(r.unit.slice(1)),verified:true}]))};
 eq(coefficient({isin:'IT0005532723',day:'2026-09-14',referenceDate:'2026-03-14',series,official:{isin:'IT0005532723',date:'2026-09-14',value:'1.02709',base:2025,verified:true}}).value,'1.02709');
 eq(floorReference(['2026-03-14','2026-09-14'],series),'102.93000');
 eq(indexedAccrual({annualRate:'0.02',frequency:2,elapsed:90,periodDays:180,ci:'1.02709'}),{real:'0.50000',amount:'0.5135450000'});
 assert.throws(()=>parseFoiGazette(html.replace('121,5','--'),{end:'2026-07',now,sourceUrl}),/GU_FOI_INCOMPLETE/);n++;
 const spec=borsaSpec({isin:'IT0003132476',currency:'EUR',quotation:'unit',url:'https://www.borsaitaliana.it/borsa/azioni/scheda/IT0003132476-MTAA.html'});eq(spec.venue,'MTAA');
 const table='<table><tr><td>Codice ISIN:</td><td>IT0003132476</td></tr><tr><td>Prezzo ultimo contratto:</td><td>24,675</td></tr><tr><td>Data - Ora Ultimo Contratto:</td><td>30/11/26 - 17.35.20</td></tr></table>';
 const q=parseBorsa(table,spec,now)[0];eq(q.value,'24.675');eq(q.observed_at,'2026-11-30T16:35:20.000Z');eq(q.quality,'provisional');
 const fresh='2026-12-02T18:00:00.000Z',listed=table.replace('</table>','<tr><td>Codice Alfanumerico</td><td>ENI</td></tr></table>');
 const confirmed=parseBorsa(listed,spec,fresh)[0];eq(confirmed.quality,'verified');eq(confirmed.metadata.currencyEvidence,'reviewed_listing');
 eq(parseBorsa(listed,spec,'2027-03-02T18:00:00.000Z')[0].quality,'provisional');
 eq(parseBorsa(table,spec,fresh)[0].quality,'provisional');
 assert.throws(()=>parseBorsa(listed.replace('>ENI<','>ENEL<'),spec,fresh),/TICKER_MISMATCH/);n++;
 assert.throws(()=>parseBorsa(listed,{...spec,currency:'USD'},fresh),/WRONG_INSTRUMENT/);n++;
 const all=require('../lib/market-public-listings').publicListings();
 const expected={IE00B4L5Y983:'SWDA',IE00BKM4GZ66:'EIMI',LU0290358497:'XEON',JE00BN2CJ301:'WGLD',IT0003132476:'ENI',IT0003128367:'ENEL'};
 for(const s of all.filter(s=>expected[s.isin])){const t=listed.replaceAll('IT0003132476',s.isin).replace('>ENI<','>'+expected[s.isin]+'<');eq(parseBorsa(t,s,fresh)[0].quality,'verified');eq(parseBorsa(t,{...s,url:s.url.replace('mic='+s.venue,'mic=XPAR')},fresh)[0].quality,'provisional');}
 const both=listed.replace('</table>','<tr><td>Valuta di Negoziazione/ Liquidazione</td><td>EUR/EUR</td></tr></table>');eq(parseBorsa(both,spec,fresh)[0].metadata.currencyEvidence,'exchange_quote');
 const ins={quot:'% nominale',strutt:'BTP Italia',emis:new Date('2023-03-14'),scad:new Date('2028-03-14'),frq:2,ci:1,ciManuale:1.04};
 assert.throws(()=>ciAl(ins,new Date('2026-09-15'),{marketCoefficient:()=>({status:'missing',value:null})}),/INDICIZZAZIONE_NON_DISPONIBILE/);n++;
 eq(ciAl(ins,new Date('2026-09-15'),{marketCoefficient:()=>({status:'verified',value:'1.02709'})}).ciDecimal,'1.02709');
 return n;
}
module.exports={run};if(require.main===module)console.log('PASS',run());
