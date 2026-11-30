'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { replay } = require('../lib/ledger');
const { replayImported } = require('../lib/ledger-import');

const ins = { id: 1, quotation: 'Unità', currency: 'EUR' };
const bond = { id: 2, quotation: '% nominale', currency: 'EUR', indexed: true };
const m = (sequence_no, operation, other = {}) => ({ operation_date: '2026-01-02', sequence_no, operation, instrument_id: 1, account_id: 1, quantity: '10', price: '10', commission_eur: '0', tobin_eur: '0', actual_tax_eur: '0', ...other });
let result = replay([ins], [m(1,'Acquisto',{commission_eur:'2'}), m(2,'Acquisto',{price:'20',commission_eur:'3'}), m(3,'Vendita',{quantity:'5',price:'25',commission_eur:'1'}), m(4,'Cedola',{amount_eur:'10',actual_tax_eur:'2.6'}), m(5,'Frazionamento',{quantity:'15'}), m(6,'Vendita',{quantity:'30',price:'10'})]);
assert.equal(result.positions[0].qty,'0');
assert.equal(result.positions[0].cost,'0');
assert.equal(result.positions[0].pmc,null);
assert.equal(result.positions[0].realized,'119');
assert.equal(result.positions[0].proceedsNet,'7.4');
assert.equal(result.accountFlows[0].net,'126.4');
result = replay([bond],[m(1,'Acquisto',{instrument_id:2,quantity:'1000',price:'99',index_ratio:'1.02',commission_eur:'5',accrued_eur:'12',actual_tax_eur:null,reference_tax_eur:'-1.5'}),m(2,'Rimborso',{instrument_id:2,quantity:'1000',price:'100',index_ratio:'1.02',issue_discount_eur:'10',actual_tax_eur:'2'})]);
assert.equal(result.positions[0].qty,'0');
assert.equal(result.positions[0].cost,'0');
assert.equal(result.positions[0].invested,'1026.8');
assert.equal(result.positions[0].realized,'-4.8');
assert.equal(result.positions[0].net,null);
assert.equal(result.positions[0].referenceNet,'-7.3');
result = replay([ins],[m(1,'Acquisto',{quantity:'0.3',price:'0.1'}),m(2,'Vendita',{quantity:'0.1',price:'0.2'}),m(3,'Vendita',{quantity:'0.2',price:'0.2'})]);
assert.equal(result.positions[0].realized,'0.03');
assert.equal(result.positions[0].cost,'0');
result = replay([ins],[m(1,'Acquisto',{account_id:null,actual_tax_eur:null,reference_tax_eur:'0'})]);
assert.equal(result.positions[0].net,null);
assert.equal(result.positions[0].referenceNet,'-100');
assert.equal(result.unassigned,1);
assert.deepEqual(result.accountFlows,[]);
result = replay([], [m(1,'Versamento',{instrument_id:null,amount_eur:'100'}),m(2,'Prelievo',{instrument_id:null,amount_eur:'25'}),m(3,'Imposta di bollo',{instrument_id:null,amount_eur:'2'})]);
assert.equal(result.accountFlows[0].net,'73');
assert.throws(()=>replay([ins],[m(1,'Vendita')]),/superiore/);
assert.throws(()=>replay([ins],[m(1,'Acquisto'),m(1,'Acquisto')]),/Ordine/);
assert.throws(()=>replay([ins],[m(1,'Acquisto',{operation_date:'2026-02-30'})]),/Movimento/);
assert.throws(()=>replay([ins],[m(1,'Acquisto',{quantity:0.1})]),/testuale/);
assert.throws(()=>replay([ins],[m(1,'Acquisto',{quantity:'0.0000000000000000001'})]),/18 decimali/);
assert.throws(()=>replay([bond],[m(1,'Acquisto',{instrument_id:2})]),/testuale/);
assert.throws(()=>replay([ins],[m(1,'Acquisto'),m(2,'Acquisto',{account_id:2})]),/Riconciliare/);
assert.throws(()=>replayImported([ins],[m(1,'Acquisto')]),/Riferimento storico/);
console.log('PASS: synthetic accounting scenarios');

if (process.argv.includes('--imported')) {
  const fixture = JSON.parse(fs.readFileSync(0,'utf8'));
  const expected = new Map(fixture.movements.map(r=>[r.sequence_no,JSON.parse(r.cached_json)]));
  let checks=0;
  function same(a,b,label) {
    // Excel's saved numbers are binary floats; tolerance applies to test only.
    assert.notEqual(a,null,label); assert.notEqual(b,null,label);
    assert.notEqual(a,'',label); assert.notEqual(b,'',label);
    assert.ok(Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<=1e-7,label);
    checks++;
  }
  result = replayImported(fixture.instruments, fixture.movements, row=>{
    const e=expected.get(row.sequence_no);
    for (const [k,v] of Object.entries({ctv:'P',commission:'Q',tobin:'R',delta:'S',qtyBefore:'T',costBefore:'U',costDelta:'V',realized:'X',gross:'AC',referenceNet:'AD'})) same(row[k],e[v],`movement ${row.sequence_no} ${k}`);
  });
  const positions=new Map(fixture.positions.map(r=>[r.id,r]));
  for(const p of result.positions) {
    const e=positions.get(p.id); assert.ok(e,'Missing legacy position');
    for(const k of ['qty','cost','pmc','referenceProceedsNet','invested']) {
      if(k==='pmc' && p.qty==='0' && (e[k]==null||Number(e[k])===0)) {assert.equal(p[k],null);checks++;}
      else same(p[k],e[k],`position ${p.id} ${k}`);
    }
  }
  console.log(JSON.stringify({checks,movements:fixture.movements.length,positions:result.positions.length,unassigned:result.unassigned,legacyWarnings:result.warningRows.length,rssMiB:Math.round(process.memoryUsage.rss()/1048576)}));
}
