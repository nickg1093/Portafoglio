'use strict';
// A single documented settlement date for the cash legs of a corporate event.
// Stock-only legs retain the operation date. Never infer an unsettled payment.
const {date}=require('./market-store');
function fail(){const e=Error('Regolamento differito non valido: accredito effettivo documentato, data unica e stesso anno obbligatori.');e.status=409;throw e;}
function validate(day,settled,confirmed,latest){
 try{if(date(settled)!==settled||settled<day||settled>latest||settled!==day&&(confirmed!==true||settled.slice(0,4)!==day.slice(0,4)||settled<'2021-01-01'||settled>'2026-12-31'))fail();}catch{fail();}
 return settled;
}
function eventDate(t){const d=t.settlementDate??t.date;if(t.settlementDate!=null&&(d===t.date||t.confirmSettlement!==true)||t.confirmSettlement!=null&&t.settlementDate==null)fail();validate(t.date,d,t.confirmSettlement,t.recordedAt?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t.recordedAt)):'9999-12-31');if(!t.legs.every(l=>!l.cash||l.cash.settlementDate===d))fail();return d;}
function fromLegs(day,legs,confirmed,today){if(confirmed!=null&&typeof confirmed!=='boolean')fail();const ds=[...new Set(legs.filter(l=>l.cash).map(l=>l.cash.settlementDate))];if(ds.length!==1)fail();const d=validate(day,ds[0],confirmed,today);return d===day?{}:{settlementDate:d,confirmSettlement:true};}
function legDate(t,cash){const d=eventDate(t);return cash?d:t.date;}
function credits(t){return (t.legs??[]).map(l=>l.cash?{...l.cash,date:l.cash.settlementDate}:l.accountId!=null&&t.status!=='pending'?{accountId:l.accountId,creditRef:l.creditRef,date:t.settlementDate??t.date}:null).filter(Boolean);}
module.exports={validate,eventDate,fromLegs,legDate,credits};
