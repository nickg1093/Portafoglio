'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{createStore}=require('../lib/market-store'),{sessionState}=require('../lib/market-calendar'),{listingSessionCoverage}=require('../lib/market/coverage'),{priceKey}=require('../lib/market/quotes');
const now='2026-12-31T23:00:00Z';
for(const venue of ['MTAA','ETFP','MOTX','ETLX']){
 assert.equal(sessionState(venue,'2026-12-07'),'open');
 assert.equal(sessionState(venue,'2026-12-08'),'open');
 assert.equal(sessionState(venue,'2026-12-24'),'closed');
 assert.equal(sessionState(venue,'2026-12-31'),'closed');
 assert.equal(sessionState(venue,'2027-12-24'),'open');
 assert.equal(sessionState(venue,'2028-01-03'),'unconfirmed');
}
assert.equal(sessionState('ETLX','2023-03-07'),'unconfirmed');
assert.equal(sessionState('MOTX','2023-03-07'),'open');
assert.equal(sessionState('OTHER','2026-12-07'),'unconfirmed');
const db=new DatabaseSync(':memory:');
try{
 for(const f of ['001_initial.sql','002_market_data.sql'])db.exec(fs.readFileSync(path.join(__dirname,'../db/migrations',f),'utf8'));
 const store=createStore(db),s={isin:'IT0005525552',venue:'ETLX',currency:'EUR',quotation:'unit'};
 const row=(period,value,source,quality,metadata)=>({kind:'price',series_key:priceKey(s),period,value,source,quality,metadata,unit:'unit',fetched_at:now});
 const raw={priceType:'close',splitAdjustment:'raw'};
 store.write([row('2026-12-21','100','AUTHORIZED_HISTORY','verified',raw),
 row('2026-12-22','101','BORSA_LAST','verified',{priceType:'lastTrade'}),
 row('2026-12-23','102','BROKER_EXPORT','provisional',{priceType:'close',splitAdjustment:'unverified'}),
 row('2026-12-28','103','AUTHORIZED_HISTORY','verified',raw),row('2026-12-28','104','BROKER_EXPORT','verified',raw)]);
 const r=listingSessionCoverage(store,s,{start:'2026-12-21',end:'2026-12-28',now});
 assert.equal(r.expected,4);assert.equal(r.closed,4);assert.equal(r.verified,1);assert.equal(r.provisional,1);assert.equal(r.missing,1);assert.equal(r.conflict,1);
 assert.deepEqual(r.conflicts,['2026-12-28']);assert.deepEqual(r.quoteOnlyDates,['2026-12-22']);
 assert.equal(r.calendarVerified,true);assert.equal(r.complete,null);assert.equal(r.listingLifecycleVerified,false);
 const unknown=listingSessionCoverage(store,s,{start:'2023-03-06',end:'2023-03-08',now});
 assert.equal(unknown.expected,0);assert.equal(unknown.missing,0);assert.equal(unknown.unconfirmedCalendarDates.length,3);assert.equal(unknown.calendarVerified,false);
 assert.equal(unknown.complete,null);
 console.log('PASS: venue-aware known session coverage, uncertain EuroTLX history, no inferred listing lifecycle, conflicts and reference quotes distinguished');
}finally{db.close();}
