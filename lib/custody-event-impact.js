'use strict';
// A conservative, read-only scope for joint event correction. No reversal or approval is produced.
const {context}=require('./custody-accounting');
const {replayCustody}=require('./custody-ledger');
function fail(message,status=409){const e=Error(message);e.status=status;throw e;}
function descriptor(e){
 const candidates=[['cash_merger',e.boot?.legs[0]?.outId],['fraction',e.fraction?.legs[0]?.id],['rights',e.rights?.eventId],['capital',e.capital?.legs[0]?.id],['spinoff',e.spinoff?.legs[0]?.outId],['merger',e.merger?.legs[0]?.outId],['corporate',e.corporate?.legs[0]?.id],['transfer',e.transfer?.out?.id]].filter(x=>x[1]!=null);
 if(candidates.length>1)fail('Movimento con eventi sovrapposti.');
 return candidates.length?{kind:candidates[0][0],id:candidates[0][1]}:null;
}
const unique=xs=>[...new Set(xs.filter(x=>x!=null))].sort((a,b)=>a-b);
function plan(db,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['revision','movementId'].includes(k))||typeof input.revision!=='string'||!Number.isSafeInteger(input.movementId)||input.movementId<1)fail('Richiesta non valida.',400);
 const c=context(db);if(c.revision!==input.revision)fail('Archivio cambiato: rigenerare anteprima.');
 const chosen=c.entries.find(e=>e.movement.id===input.movementId);if(!chosen)fail('Movimento non trovato.',404);
 const event=descriptor(chosen);if(!event)fail('Il movimento non appartiene a un evento protetto.',400);
 // Validate the entire source history, including event manifests, before reporting candidate dependencies.
 replayCustody(c.instruments,c.entries,c);
 const members=c.entries.filter(e=>{const d=descriptor(e);return d?.kind===event.kind&&d.id===event.id;});
 const memberIds=new Set(members.map(e=>e.movement.id));
 const day=members.map(e=>e.movement.operation_date).sort()[0];
 const scope=e=>{
  const m=e.movement,depositId=e.mapping?.deposit_id??null,dep=c.deposits.find(d=>d.id===depositId),link=c.accountLinks.find(a=>a.account_id===m.account_id);
  return {movementId:m.id,operation:m.operation,operationDate:m.operation_date,settlementDate:m.settlement_date??null,instrumentId:m.instrument_id??null,accountId:m.account_id??null,depositId,relationshipIds:unique([dep?.fiscal_relationship_id,link?.fiscal_relationship_id]),event:descriptor(e)};
 };
 const legs=members.map(scope),instruments=unique(legs.map(x=>x.instrumentId)),accounts=unique(legs.map(x=>x.accountId)),relationships=unique(legs.flatMap(x=>x.relationshipIds));
 // Include every same/later-day operation, earlier operations settling on/after the event,
 // and earlier rows with unknown cash dates. Reasons describe direct links only; indirect
 // dependencies are not excluded. This intentionally over-approximates the review scope.
 const candidates=c.entries.filter(e=>!memberIds.has(e.movement.id)).map(scope).filter(x=>x.operationDate>=day||x.settlementDate===null||x.settlementDate>=day).map(x=>({...x,reasons:[...(instruments.includes(x.instrumentId)?['instrument']:[]),...(accounts.includes(x.accountId)?['account']:[]),...(x.relationshipIds.some(id=>relationships.includes(id))?['fiscal_relationship']:[]),...(x.operationDate>=day?['same_or_later_date']:[]),...(x.settlementDate===null?['unknown_settlement']:x.settlementDate>=day?['settlement_on_or_after']:[])]}));
 return {status:'review_required',schema:3,revision:c.revision,event,firstDate:day,legs,instruments,accounts,relationships,candidates,writeSupported:false,approval:null,certified:false,productionReady:false,limitations:['Conservative candidate list, not a calculated reversal.','Joint accounting, cash, fiscal and performance reconciliation required.','External evidence required before any correction.']};
}
function preview(db,input){db.exec('BEGIN');try{const result=plan(db,input);db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
module.exports={preview};
