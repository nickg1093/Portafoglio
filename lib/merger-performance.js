'use strict';
// A nonmonetary exchange is internal only if both paired legs belong to the scope.
// Market values of legs are not inferred from transferred accounting costs.
const ops=new Set(['Concambio titoli uscita','Concambio titoli entrata','Scissione costo uscita','Scissione titoli entrata']);
const zero=v=>typeof v==='string'&&/^[+-]?0+(?:\.0+)?$/.test(v);
function review(rows,master){
 const pairs=new Map(),blocked=new Map(),internal=new Set();
 const block=(k,reason)=>{if(!blocked.has(k)||reason==='CONCAMBIO_NON_RICONCILIATO')blocked.set(k,reason);};
 for(const r of rows){
  if(!ops.has(r.operation))continue;
  const i=master.get(r.instrumentId),m=r.merger;
  const all=()=>{block('portfolio','CONCAMBIO_NON_RICONCILIATO');block('securities','CONCAMBIO_NON_RICONCILIATO');for(const j of master.values()){block('instrument:'+j.id,'CONCAMBIO_NON_RICONCILIATO');block('class:'+(j.asset_class??'unclassified'),'CONCAMBIO_NON_RICONCILIATO');}};
  if(!i||!m||!Number.isSafeInteger(m.pairId)||m.pairId<1||!Number.isSafeInteger(m.depositId)||m.depositId<1||m.documented!==true||r.cashDateConfirmed!==true||r.sourceDate!==r.cashDate||!zero(r.gross)||!zero(r.netEffective)||r.netEstimated!=null&&!zero(r.netEstimated)||r.actual!=null&&!zero(r.actual)||r.estimated!=null&&!zero(r.estimated)){
   all();continue;
  }
  if(!pairs.has(m.pairId))pairs.set(m.pairId,[]);
  pairs.get(m.pairId).push(r);
 }
 for(const pair of pairs.values()){
  const out=pair.find(x=>['Concambio titoli uscita','Scissione costo uscita'].includes(x.operation)),incoming=pair.find(x=>x.operation===(out?.operation==='Scissione costo uscita'?'Scissione titoli entrata':'Concambio titoli entrata'));
  if(pair.length!==2||!out||!incoming||out.instrumentId===incoming.instrumentId||out.sourceDate!==incoming.sourceDate||out.sourceSequence+1!==incoming.sourceSequence||out.merger.depositId!==incoming.merger.depositId){
   block('portfolio','CONCAMBIO_NON_RICONCILIATO');block('securities','CONCAMBIO_NON_RICONCILIATO');for(const j of master.values()){block('instrument:'+j.id,'CONCAMBIO_NON_RICONCILIATO');block('class:'+(j.asset_class??'unclassified'),'CONCAMBIO_NON_RICONCILIATO');}continue;
  }
  const a=master.get(out.instrumentId),b=master.get(incoming.instrumentId),ca=a.asset_class??'unclassified',cb=b.asset_class??'unclassified';
  block('instrument:'+a.id,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');block('instrument:'+b.id,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');
  if(ca!==cb){block('class:'+ca,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');block('class:'+cb,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');}
  internal.add(out);internal.add(incoming);
 }
 return {blocked,internal};
}
module.exports={ops,review};
