'use strict';
const S=10n**18n;
function fail(s){const e=Error(s);e.status=409;throw e;}
function amount(v,cash=false){if(typeof v!=='string'||!(cash?/^\d{1,35}(?:\.\d{1,2})?$/:/^\d{1,35}(?:\.\d{1,18})?$/).test(v))fail('Decimale non valido.');const [a,b='']=v.split('.');return BigInt(a)*S+BigInt(b.padEnd(18,'0'));}
function fmt(v){const sign=v<0n?'-':'';if(v<0n)v=-v;const f=(v%S).toString().padStart(18,'0').replace(/0+$/,'');return sign+(v/S).toString()+(f?'.'+f:'');}
function buildGroups(event){
 const {instrumentId:i,rightsInstrumentId:r,allocationDate:day,terms,legs}=event;
 const groups=[];
 for(const l of legs){
  const pair=(date,sequence,rows,actionReference=null)=>groups.push({date,sequence,depositId:l.depositId,rows,actionReference});
  const z={gross:'0',net:'0',realized:'0'};
  pair(day,0,[{instrument:i,other:r,operation:'Assegnazione diritti costo uscita',quantity:l.sourceQuantity,meta:{cost:l.rightsCostAllocated,numerator:terms.allocationNumerator,denominator:terms.allocationDenominator},expected:{...z,delta:'0',costDelta:fmt(-amount(l.rightsCostAllocated))}},{instrument:r,other:i,operation:'Assegnazione diritti entrata',quantity:l.rightsReceived,meta:{cost:l.rightsCostAllocated,numerator:terms.allocationNumerator,denominator:terms.allocationDenominator},expected:{...z,delta:l.rightsReceived,costDelta:l.rightsCostAllocated}}]);
  for(const a of l.actions){
   const q=fmt(-amount(a.quantity)),cost=fmt(-amount(a.costRemoved)),m={cost:a.costRemoved};
   if(a.type==='exercise'){
    const meta={...m,numerator:terms.exerciseNumerator,denominator:terms.exerciseDenominator};
    pair(a.date,a.sequence,[{instrument:r,other:i,operation:'Esercizio diritti uscita',quantity:a.quantity,meta,expected:{...z,delta:q,costDelta:cost}},{instrument:i,other:r,operation:'Esercizio azioni entrata',quantity:a.sharesReceived,account:a.accountId,amount:fmt(amount(a.subscriptionAmount)+amount(a.fees)),tax:'0',meta:{...meta,payment:a.subscriptionAmount,fees:a.fees,subscriptionPrice:terms.subscriptionPrice},expected:{...z,delta:a.sharesReceived,costDelta:a.costAdded,gross:a.gross,net:a.net}}],a.reference);
   }else if(a.type==='sale')pair(a.date,a.sequence,[{instrument:r,other:i,operation:'Vendita diritti',quantity:a.quantity,account:a.accountId,amount:a.gross,tax:a.tax,meta:{...m,proceeds:a.grossProceeds,fees:a.fees},expected:{delta:q,costDelta:cost,gross:a.gross,net:a.net,realized:a.economicResult}}],a.reference);
   else pair(a.date,a.sequence,[{instrument:r,other:i,operation:'Scadenza diritti',quantity:a.quantity,meta:m,expected:{...z,delta:q,costDelta:cost,realized:a.economicResult}}],a.reference);
  }
 }
 groups.sort((a,b)=>a.date.localeCompare(b.date)||a.sequence-b.sequence||a.depositId-b.depositId);
 return groups;
}
module.exports={buildGroups};
