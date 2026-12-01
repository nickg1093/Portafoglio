'use strict';
// A single market valuation per instrument identity and session, summed
// from independent custody positions. No v2 fiscal or performance output.
const {context,at}=require('./custody-accounting');
const {sessionDate,valuePositions}=require('./portfolio-summary');
const {date}=require('./market-store');
const {milanSession}=require('./market-calendar');
const settings=require('./management-settings');
const S=10n**24n;
function d(v){if(typeof v!=='string'||! /^-?\d+(?:\.\d{1,24})?$/.test(v))throw Error('VALUATION_DECIMAL');const [a,b='']=v.replace(/^-/, '').split('.');return (BigInt(a)*S+BigInt(b.padEnd(24,'0')))*(v.startsWith('-')?-1n:1n);}
function fmt(n){const a=n<0n?-n:n,f=(a%S).toString().padStart(24,'0').replace(/0+$/,'');return (n<0n?'-':'')+a/S+(f?'.'+f:'');}
const sum=vs=>fmt(vs.reduce((n,v)=>n+d(v),0n));
const weight=(v,t)=>v==null||t==null||d(t)<=0n?null:fmt(d(v)*S/d(t));
function value(db,c,{now=new Date().toISOString(),asOf=sessionDate(now)}={}){
 date(asOf);if(asOf>sessionDate(now)||!milanSession(asOf))throw Error('SESSION_UNAVAILABLE');
 const a=at(db,c,asOf);
 const open=a.positions.filter(p=>d(p.qty)>0n);
 const positions=valuePositions(db,c.instruments,open,asOf,now,{strict:true});
 const known=positions.filter(p=>p.value!=null);
 const transit=a.transit??[],inTransit=new Set(transit.map(t=>t.instrumentId));
 const securities={value:!transit.length&&known.length===positions.length?sum(known.map(p=>p.value)):null,partial:sum(known.map(p=>p.value)),cost:sum([...positions.map(p=>p.cost),...transit.map(p=>p.cost)]),covered:known.length,total:positions.length+transit.length,status:transit.length||known.length!==positions.length?'missing':known.some(p=>p.status!=='verified')?'provisional':'verified'};
 const grouped=new Map(),byId=new Map(a.aggregate.map(p=>[p.id,p]));
 for(const p of positions){let ps=grouped.get(p.id);if(!ps)grouped.set(p.id,ps=[]);ps.push(p);}
 const aggregate=c.instruments.map(i=>{
  const ps=grouped.get(i.id)??[],p=byId.get(i.id);
  return {id:i.id,ticker:i.ticker,name:i.name,assetClass:i.asset_class??'Non classificato',quantity:p.qty,cost:p.cost,realized:p.realized,value:!inTransit.has(i.id)&&ps.every(p=>p.value!=null)?sum(ps.map(p=>p.value)):null,status:inTransit.has(i.id)||ps.some(p=>p.value==null)?'missing':ps.some(p=>p.status!=='verified')?'provisional':'verified',deposits:ps.length};
 }).filter(p=>d(p.quantity)>0n);
 const warnings=[];
 if(transit.length)warnings.push('Titoli in transito: quantità e costo conservati, valore patrimoniale completo sospeso.');
 if(positions.some(p=>p.versionBlocked))warnings.push('Condizioni temporali non attivate o incoerenti: valorizzazioni interessate sospese.');
 const total=securities.value!=null&&a.liquidity.value!=null&&!a.pendingSettlement.length&&!a.unknownSettlement.length?sum([securities.value,a.liquidity.value]):null;
 if(a.pendingSettlement.length||a.unknownSettlement.length)warnings.push('Totale non disponibile: date valuta mancanti o regolamenti pendenti.');
 if(a.issues.length)warnings.push('Associazioni documentali incomplete.');
 if(securities.status!=='verified')warnings.push('Valorizzazioni incomplete o indicative.');
 if(a.liquidity.value==null)warnings.push('Liquidità non riconciliata.');
 const classes=settings.classes(db),groups=new Map(classes.map(x=>[x.key,[]]));
 for(const p of aggregate){if(!groups.has(p.assetClass))groups.set(p.assetClass,[]);groups.get(p.assetClass).push(p);}
 let policy=null;try{policy=settings.allocationPolicy(db,asOf);}catch{warnings.push('Obiettivi da riconciliare.');}
 const p=policy?.policy??null,targets=new Map(p?.weights.map(x=>[x.key,x.weight])??[]);
 const valid=p&&groups.size===targets.size&&[...groups.keys()].every(k=>targets.has(k));
 const basis=valid?p.basis:'securities',denominator=basis==='portfolio'?total:securities.value;
 const eligible=denominator!=null&&d(denominator)>0n&&(basis!=='portfolio'||a.liquidity.value!=null&&d(a.liquidity.value)>=0n);
 const allocation=[...groups].map(([key,ps])=>{const v=ps.every(x=>x.value!=null)?sum(ps.map(x=>x.value)):null;return {key,kind:'class',value:v,weight:eligible?weight(v,denominator):null,target:valid?targets.get(key):null};});
 if(basis==='portfolio')allocation.push({key:'cash',kind:'cash',value:a.liquidity.value,weight:eligible?weight(a.liquidity.value,denominator):null,target:p.cashWeight});
 if(!valid)warnings.push('Obiettivi di allocazione non confermati per il perimetro.');
 return {status:'staging',schema:3,asOf,positions,aggregate,transit,securities,liquidity:a.liquidity,total,totalStatus:total==null?'missing':'provisional',pendingSettlement:a.pendingSettlement,unknownSettlement:a.unknownSettlement,allocation,allocationBasis:basis,allocationPolicy:valid?{validFrom:policy.valid_from,basis}:null,issues:a.issues,warnings,performance:null,tax:null,certified:false,productionReady:false};
}
function summary(db,options={}){
 db.exec('BEGIN');try{const r=value(db,context(db),options);db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}
}
module.exports={summary,value};
