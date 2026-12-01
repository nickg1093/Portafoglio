'use strict';
// Rights allocation/exercise is partly non-cash. Exercise payments and sale
// receipts remain actual flows; they cannot be removed with the transfer leg.
const pairOut=new Map([['Assegnazione diritti costo uscita','Assegnazione diritti entrata'],['Esercizio diritti uscita','Esercizio azioni entrata'],['Concambio con conguaglio uscita','Concambio con conguaglio entrata']]);
const pairOps=new Set([...pairOut.keys(),...pairOut.values()]),ops=new Set([...pairOps,'Vendita diritti','Scadenza diritti']);
const cashOps=new Set(['Esercizio azioni entrata','Vendita diritti','Concambio con conguaglio uscita']);
const number=v=>typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v);
const sign=v=>!number(v)?null:/^-?0+(?:\.0+)?$/.test(v)?0:v.startsWith('-')?-1:1;
function review(rows,master){
 const blocked=new Map(),pairs=new Map();
 const block=(k,v)=>{if(!blocked.has(k)||v==='DIRITTI_NON_RICONCILIATI')blocked.set(k,v);};
 const all=()=>{block('portfolio','DIRITTI_NON_RICONCILIATI');block('securities','DIRITTI_NON_RICONCILIATI');for(const i of master.values()){block('instrument:'+i.id,'DIRITTI_NON_RICONCILIATI');block('class:'+(i.asset_class??'unclassified'),'DIRITTI_NON_RICONCILIATI');}};
 for(const r of rows){
  if(!ops.has(r.operation))continue;
  const m=r.rights,i=master.get(r.instrumentId),g=sign(r.gross),n=sign(r.netEffective);
  if(!i||!m||m.documented!==true||!Number.isSafeInteger(m.pairId)||m.pairId<1||!Number.isSafeInteger(m.depositId)||m.depositId<1||r.cashDateConfirmed!==true||(r.sourceDate!==r.cashDate&&(!cashOps.has(r.operation)||typeof r.cashDate!=='string'||r.cashDate<r.sourceDate||r.cashDate.slice(0,4)!==r.sourceDate.slice(0,4)))||g==null||n==null||(!cashOps.has(r.operation)&&(g!==0||n!==0))||(r.operation==='Esercizio azioni entrata'&&(g!==-1||n!==-1||r.gross!==r.netEffective))||(['Vendita diritti','Concambio con conguaglio uscita'].includes(r.operation)&&(g<0||n<0||Number(r.netEffective)>Number(r.gross)))){all();continue;}
  if(pairOps.has(r.operation)){if(!pairs.has(m.pairId))pairs.set(m.pairId,[]);pairs.get(m.pairId).push(r);}
 }
 for(const p of pairs.values()){
  const a=p.find(r=>pairOut.has(r.operation)),b=p.find(r=>r.operation===pairOut.get(a?.operation));
  if(p.length!==2||!a||!b||a.instrumentId===b.instrumentId||a.sourceDate!==b.sourceDate||a.sourceSequence+1!==b.sourceSequence||a.rights.depositId!==b.rights.depositId){all();continue;}
  const ca=master.get(a.instrumentId).asset_class??'unclassified',cb=master.get(b.instrumentId).asset_class??'unclassified';
  block('instrument:'+a.instrumentId,'VALORE_FLUSSO_DIRITTI_MANCANTE');block('instrument:'+b.instrumentId,'VALORE_FLUSSO_DIRITTI_MANCANTE');
  if(ca!==cb){block('class:'+ca,'VALORE_FLUSSO_DIRITTI_MANCANTE');block('class:'+cb,'VALORE_FLUSSO_DIRITTI_MANCANTE');}
 }
 return {blocked};
}
module.exports={ops,pairOps,cashOps,review};
