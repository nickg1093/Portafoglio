'use strict';
const assert=require('node:assert/strict'),{request,convert}=require('../tools/directa-history'),{parseAuthorizedHistory}=require('../lib/market-history-import');
const isin='IT0003132476',plan=request(isin,'SYN','2026-01-01','2026-01-10','2026-12-03');
assert.equal(plan.command,'CANDLERANGE SYN 20260101000000 20260110235959 86400');
const row=(day,close='10',volume='100')=>'CANDLE;SYN;'+day+';09:00:00;'+close+';9;11;10;'+volume;
const frame=(...r)=>['VOLUME_AFTERHOURS CNT','BEGIN CANDLES SYN',...r,'END CANDLES SYN',''].join('\r\n');
assert.equal(plan.preparationCommand,'VOLUMEAFTERHOURS CNT');assert.equal(plan.expectedPreparationResponse,'VOLUME_AFTERHOURS CNT');
const text=frame(row('20260105'),row('20260102','10.20'));
const a=convert(text,plan);
assert.equal(a.summary.count,2);assert.equal(a.summary.first,'2026-01-02');assert.equal(a.summary.adjustment,'unconfirmed');assert.equal(a.summary.confirmed,false);
assert.equal(a.summary.volumeMode,'CNT');assert.equal(a.summary.sessionConfirmed,false);
assert.throws(()=>convert(text.replace('VOLUME_AFTERHOURS CNT\r\n',''),plan),/VOLUME_MODE_REQUIRED/);
assert.throws(()=>convert(text.replace('VOLUME_AFTERHOURS CNT','VOLUME_AFTERHOURS CNT+AH'),plan),/VOLUME_MODE/);
assert.throws(()=>convert(text.replace('VOLUME_AFTERHOURS CNT','VOLUME_AFTERHOURS AH'),plan),/VOLUME_MODE/);
assert.throws(()=>convert('VOLUME_AFTERHOURS CNT\r\n'+text,plan),/VOLUME_MODE/);
assert.throws(()=>convert(text.replace('END CANDLES SYN','VOLUME_AFTERHOURS CNT\r\nEND CANDLES SYN'),plan),/VOLUME_MODE/);
const p=parseAuthorizedHistory(a.csv,plan.spec,{now:'2026-12-03T10:00:00Z',source:'BROKER_EXPORT',sourceRef:a.summary.sourceRef,adjustment:a.summary.adjustment,confirmed:a.summary.confirmed});
assert.equal(p.length,2);assert.ok(p.every(r=>r.quality==='provisional'));assert.ok(a.csv.includes(',provisionalClose,'));
assert.throws(()=>parseAuthorizedHistory(a.csv,plan.spec,{now:'2026-12-03T10:00:00Z',source:'AUTHORIZED_HISTORY',sourceRef:a.summary.sourceRef,adjustment:'raw',confirmed:true}),/HISTORY_IDENTITY/);
assert.throws(()=>require('../tools/market-cache-import').prepare(a.csv,isin,a.summary.sourceRef,'2026-12-03T10:00:00Z'),/HISTORY_IDENTITY/);
for(const [input,error] of [
 [text.replace('END CANDLES SYN',''),/INCOMPLETE/],
 [frame(row('20260105'),row('20260105')),/DUPLICATE/],
 [frame(row('20260111')),/DATE_OR_DUPLICATE/],
 [frame(row('20260230')),/INVALID_DATE/],
 [frame(row('20260105','12')),/OHLC/],
 [frame(row('20260105','10','0')),/VOLUME/],
 [frame(row('20260105').replace(';SYN;',';OTHER;')),/RECORD/],
 [frame('ERR;SYN;1016'),/RECORD/],
 [frame(),/EMPTY/],
 [text+'EXTRA',/FRAME/],
 ['x'.repeat(2000001),/LIMIT/]
])assert.throws(()=>convert(input,plan),error);
assert.throws(()=>request(isin,'SYN\nORDER','2026-01-01','2026-01-10','2026-12-03'),/IDENTITY/);
assert.throws(()=>request(isin,'SYN','2026-01-01','2026-12-03','2026-12-03'),/RANGE/);
console.log('PASS: offline Directa daily response conversion, strict framing, bounded rows, identity and date checks, provisional-only normalized history');
