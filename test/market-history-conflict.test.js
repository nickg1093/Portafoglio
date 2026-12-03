'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{createStore}=require('../lib/market-store');
const {importAuthorizedHistory,parseAuthorizedHistory}=require('../lib/market-history-import');
const db=new DatabaseSync(':memory:');
try{
 for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
 const store=createStore(db),s={isin:'IE00B4L5Y983',venue:'ETFP',currency:'EUR',quotation:'unit'};
 const csv=(...rows)=>['ISIN,VENUE,CURRENCY,QUOTATION,PRICE_TYPE,DATE,PRICE',...rows.map(([d,p])=>[s.isin,s.venue,s.currency,s.quotation,'close',d,p].join(','))].join('\n');
 const opts={now:'2026-12-03T20:00:00Z',source:'AUTHORIZED_HISTORY',sourceRef:'synthetic initial',adjustment:'raw',confirmed:true};
 const base=csv(['2026-11-25','100'],['2026-11-27','102']);
 assert.equal(importAuthorizedHistory(store,base,s,opts),2);
 const snapshot=()=>JSON.stringify(db.prepare('SELECT * FROM market_observations ORDER BY period,source').all());
 const before=snapshot(),later={...opts,now:'2026-12-03T21:00:00Z',sourceRef:'synthetic followup'};
 // Late conflict rolls back an earlier otherwise valid insertion.
 const conflicting=csv(['2026-11-26','101'],['2026-11-27','103']);
 assert.throws(()=>importAuthorizedHistory(store,conflicting,s,later),/HISTORY_VERIFIED_CONFLICT/);
 assert.equal(snapshot(),before);
 assert.throws(()=>importAuthorizedHistory(store,conflicting,s,{...later,source:'BROKER_EXPORT'}),/HISTORY_VERIFIED_CONFLICT/);
 assert.equal(snapshot(),before);
 assert.throws(()=>importAuthorizedHistory(store,csv(['2026-11-25','100']),s,{...later,confirmed:false,adjustment:'unconfirmed'}),/HISTORY_VERIFIED_CONFLICT/);
 assert.equal(snapshot(),before);
 // Distinct provisional source can be retained as evidence, not verified.
 assert.equal(importAuthorizedHistory(store,csv(['2026-11-25','99']),s,{...later,source:'BROKER_EXPORT',confirmed:false,adjustment:'unconfirmed'}),1);
 const r=parseAuthorizedHistory(csv(['2026-11-25','100.000']),s,later)[0];
 // A distinct source with equal raw close is allowed; reference quotes
 // are not treated as contradictory official closes.
 assert.equal(store.writeAuthorizedHistory([{...r,source:'BROKER_EXPORT'}]),1);
 store.write([{...r,source:'BORSA',value:'99',metadata:{priceType:'lastTrade'}}]);
 assert.equal(store.writeAuthorizedHistory([{...r,source:'AUTHORIZED_HISTORY'}]),1);
 const after=snapshot();
 assert.throws(()=>store.writeAuthorizedHistory([{...r,source:'AUTHORIZED_HISTORY',unit:'nominal100'}]),/HISTORY_VERIFIED_CONFLICT/);
 assert.throws(()=>store.writeAuthorizedHistory([{...r,source:'BORSA'}]),/HISTORY_VERIFIED_CONFLICT/);
 assert.equal(snapshot(),after);
 console.log('PASS: authorized history rejects verified conflicts inside SQLite transaction, preserves all prior evidence and rolls back full batch');
}finally{db.close();}
