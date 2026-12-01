'use strict';
const assert=require('node:assert/strict');
const {xirr,twr,performanceReport}=require('../lib/performance');
const f=(date,amount,key=date)=>({date,amount,key});
assert.equal(xirr([f('2025-01-01','-100'),f('2026-01-01','110')]).value,'0.1');
assert.equal(xirr([f('2025-01-01','-100'),f('2026-01-01','75')]).value,'-0.25');
assert.equal(xirr([f('2025-01-01','-100'),f('2026-01-01','1000')]).value,'9');
assert.equal(xirr([f('2025-01-01','-100'),f('2025-01-01','110')]).value,null);
assert.equal(xirr([f('2025-01-01','-100'),f('2026-01-01','-50')]).value,null);
assert.equal(xirr([f('2025-01-01','-100'),f('2026-01-01','100')]).value,'0');
const multi=xirr([f('2023-01-01','-100'),f('2024-01-01','230'),f('2024-12-31','-132')]);
assert.equal(multi.status,'ambiguous');assert.deepEqual(multi.candidates,['0.2','0.1']);
assert.throws(()=>xirr([f('2026-02-30','10')]),/Data/);
assert.throws(()=>xirr([f('2025-01-01',100)]),/testuale/);
assert.equal(xirr([f('2025-01-01','-100'),f('2025-07-01','5'),f('2026-01-01','105')]).status,'calculated');
assert.equal(twr({start:'100',end:'231',flows:[f('2025-06-01','-100')],checkpoints:[{key:'2025-06-01',before:'110'}]}).value,'0.21');
assert.equal(twr({start:'100',end:'231',flows:[f('2025-06-01','-100')]}).value,null);
assert.equal(twr({start:'0',end:'110',flows:[f('2025-01-01','-100')],checkpoints:[{key:'2025-01-01',before:'0'}]}).value,'0.1');
assert.equal(twr({start:'100',end:'0',flows:[f('2025-06-01','110')],checkpoints:[{key:'2025-06-01',before:'110'}]}).value,'0.1');
assert.equal(twr({start:'100',end:'0',flows:[]}).value,'-1');
assert.equal(twr({start:'100',end:'0',flows:[f('2025-06-01','101')],checkpoints:[{key:'2025-06-01',before:'100'}]}).value,null);
assert.equal(twr({start:'100',end:'110',flows:[f('2025-06-01','-10','a'),f('2025-06-01','10','b')],checkpoints:[{key:'a',before:'100'},{key:'b',before:'110'}]}).value,'0.1');
const row=(seq,date,operation,gross,netEffective,extra={})=>({sourceDate:date,sourceSequence:seq,cashDate:date,fiscalDate:date,cashDateConfirmed:true,instrumentId:1,operation,gross,netEffective,actual:'0',...extra});
const period={start:'2025-01-01',end:'2026-01-01'};
const val=(end,extra={})=>({start:'0',end,basis:'market',verified:true,source:'test',...extra});
const instruments=[{id:1,asset_class:'A'},{id:2,asset_class:'A'}];
const fiscal={rows:[row(1,period.start,'Versamento','200','200',{instrumentId:null}),row(2,period.start,'Acquisto','-100','-100'),row(3,period.start,'Acquisto','-100','-100',{instrumentId:2}),row(4,period.end,'Dividendo','10','7.4',{actual:'2.6'})]};
let r=performanceReport({instruments,fiscal,period,valuations:{'instrument:1':{complete:true,gross:val('110'),net:val('110')},'instrument:2':{complete:true,gross:val('110'),net:val('110')},portfolio:{complete:true,gross:val('230',{taxBasis:'pre-income-tax-stamp'}),net:val('227.4')}}});
assert.equal(r.groups['instrument:1'].gross.xirr.value,'0.2');assert.equal(r.groups['instrument:1'].net.xirr.value,'0.174');
assert.equal(r.groups['class:A'].net.xirr.value,'0.137');assert.equal(r.groups.securities.net.xirr.value,'0.137');
assert.equal(r.groups.portfolio.net.xirr.value,'0.137');assert.equal(r.groups.portfolio.gross.xirr.value,'0.15');
assert.equal(r.groups.securities.net.twr.value,null);assert.equal(r.groups.portfolio.net.twr.value,null);
r=performanceReport({instruments,fiscal,period,valuations:{portfolio:{complete:true,gross:val('230'),net:val('227.4',{checkpoints:[{key:'2025-01-01:1',before:'0'}]})}}});
assert.equal(r.groups.portfolio.gross.xirr.value,null);assert.equal(r.groups.portfolio.net.twr.value,'0.137');
r=performanceReport({instruments,fiscal:{rows:[...fiscal.rows,row(5,period.end,'Cedola','10',null,{actual:null})]},period,valuations:{'instrument:1':{complete:true,gross:val('110'),net:val('110')}}});
assert.equal(r.groups['instrument:1'].net.xirr.value,null);assert.equal(r.groups['instrument:1'].gross.xirr.value,'0.3');
console.log('PASS: XIRR, multiple roots, exact TWR, missing inputs, instrument/class/securities/portfolio aggregation');
const ms=xirr([f('2008-01-01','-10000'),f('2008-03-01','2750'),f('2008-10-30','4250'),f('2009-02-15','3250'),f('2009-04-01','2750')]);
assert.ok(Math.abs(Number(ms.value)-0.373362535)<1e-8); // Published Microsoft XIRR example; test only.
assert.equal(twr({start:'100',end:'121',flows:[]}).value,'0.21');
assert.equal(twr({start:'100',end:'110',flows:[f('2025-06-01',null)]}).value,null);
const closed={rows:[row(1,period.start,'Acquisto','-100','-100'),row(2,period.end,'Vendita','110','107.4',{actual:'2.6'})]};
r=performanceReport({instruments:[instruments[0]],fiscal:closed,period,valuations:{'instrument:1':{complete:true,gross:val('0',{checkpoints:[{key:'2025-01-01:1',before:'0'},{key:'2026-01-01:2',before:'110'}]}),net:val('0',{checkpoints:[{key:'2025-01-01:1',before:'0'},{key:'2026-01-01:2',before:'107.4'}]})}}});
assert.equal(r.groups['instrument:1'].gross.twr.value,'0.1');assert.equal(r.groups['instrument:1'].net.xirr.value,'0.074');assert.equal(r.groups['instrument:1'].net.twr.value,'0.074');
console.log('PASS: Microsoft irregular cash flows and closed position, no double-counted proceeds');

const separate={rows:[row(1,period.start,'Acquisto','-100','-100'),row(2,period.end,'Dividendo','10',null,{actual:null,estimated:'2.6',netEstimated:'7.4'})]};
r=performanceReport({instruments:[instruments[0]],fiscal:separate,period,valuations:{'instrument:1':{complete:true,gross:val('110'),net:val('110'),estimated:val('110')}}});
assert.equal(r.groups['instrument:1'].gross.profit,'20');assert.equal(r.groups['instrument:1'].net.profit,null);assert.equal(r.groups['instrument:1'].estimated.profit,'17.4');
assert.ok(r.groups['instrument:1'].estimated.warnings.includes('IMPOSTE_STIMATE'));assert.equal(r.groups.portfolio.estimated.profit,null);

const mergerPeriod={start:'2025-01-01',end:'2026-01-01'};
const mergerRows=[
 row(1,'2025-06-02','Concambio titoli uscita','0','0',{instrumentId:1,merger:{pairId:10,depositId:1,documented:true}}),
 row(2,'2025-06-02','Concambio titoli entrata','0','0',{instrumentId:2,merger:{pairId:10,depositId:1,documented:true}})
];
const mv=(start,end)=>({start,end,basis:'market',verified:true,source:'Synthetic market valuations'});
const valuations={'instrument:1':{complete:true,net:mv('100','0')},'instrument:2':{complete:true,net:mv('0','110')},portfolio:{complete:true,net:mv('100','110')}};
const merge=(is,rows)=>performanceReport({instruments:is,fiscal:{rows},period:mergerPeriod,valuations}).groups;
let mg=merge(instruments,mergerRows);
assert.equal(mg.securities.net.xirr.value,'0.1');assert.equal(mg.securities.net.twr.value,'0.1');assert.equal(mg.securities.net.profit,'10');
assert.equal(mg.portfolio.net.xirr.value,'0.1');assert.equal(mg['class:A'].net.xirr.value,'0.1');
for(const id of [1,2]){assert.equal(mg['instrument:'+id].net.xirr.reason,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');assert.equal(mg['instrument:'+id].net.profit,null);}
mg=merge([{id:1,asset_class:'A'},{id:2,asset_class:'B'}],mergerRows);
assert.equal(mg.securities.net.xirr.value,'0.1');assert.equal(mg['class:A'].net.twr.reason,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');assert.equal(mg['class:B'].net.xirr.value,null);
for(const invalid of [[mergerRows[0]], [mergerRows[0],{...mergerRows[1],gross:'1'}], [mergerRows[0],{...mergerRows[1],merger:{...mergerRows[1].merger,documented:false}}], [mergerRows[0],{...mergerRows[1],sourceSequence:3}], [mergerRows[0],{...mergerRows[1],merger:{...mergerRows[1].merger,depositId:2}}]]){
 mg=merge(instruments,invalid);assert.equal(mg.securities.net.xirr.reason,'CONCAMBIO_NON_RICONCILIATO');assert.equal(mg.portfolio.net.profit,null);
}
console.log('PASS: documented nonmonetary exchange leaves aggregate XIRR/TWR intact; instrument and crossing-class returns blocked; orphan/invalid exchange fail closed');

// Spin-off: the parent remains invested; only the aggregate can omit the noncash flow.
const spinRows=mergerRows.map((r,j)=>({...r,operation:j===0?'Scissione costo uscita':'Scissione titoli entrata'}));
const spinVals={'instrument:1':{complete:true,net:mv('100','80')},'instrument:2':{complete:true,net:mv('0','30')},portfolio:{complete:true,net:mv('100','110')}};
const spin=(is,rows)=>performanceReport({instruments:is,fiscal:{rows},period:mergerPeriod,valuations:spinVals}).groups;
let sg=spin(instruments,spinRows);
assert.equal(sg.securities.net.xirr.value,'0.1');assert.equal(sg.securities.net.twr.value,'0.1');assert.equal(sg.portfolio.net.profit,'10');
for(const id of [1,2])assert.equal(sg['instrument:'+id].net.xirr.reason,'VALORE_FLUSSO_CONCAMBIO_MANCANTE');
sg=spin([{id:1,asset_class:'A'},{id:2,asset_class:'B'}],spinRows);assert.equal(sg['class:A'].net.profit,null);assert.equal(sg.securities.net.profit,'10');
for(const rows of [[spinRows[0]], [spinRows[0],mergerRows[1]], [mergerRows[0],spinRows[1]],[spinRows[0],{...spinRows[1],gross:'1'}]])assert.equal(spin(instruments,rows).securities.net.xirr.reason,'CONCAMBIO_NON_RICONCILIATO');
console.log('PASS: spin-off aggregate performance, individual and cross-class scope guards, mixed event types rejected');

 // A cash return is a distribution for securities and internal for total wealth.
const capPeriod={start:'2025-01-01',end:'2026-01-01'},capRows=[row(1,capPeriod.end,'Rimborso parziale capitale','100','98',{actual:'2',accountId:7})];
const capVal=(end,before)=>({start:'1000',end,basis:'market',verified:true,source:'Synthetic market valuations',...(before==null?{}:{checkpoints:[{key:'2026-01-01:1',before}]})});
const capPerf=performanceReport({instruments:[instruments[0]],fiscal:{rows:capRows},period:capPeriod,valuations:{'instrument:1':{complete:true,gross:capVal('900','1000'),net:capVal('900','998')},portfolio:{complete:true,net:capVal('998')}}}).groups;
assert.equal(capPerf['instrument:1'].gross.profit,'0');assert.equal(capPerf['instrument:1'].gross.xirr.value,'0');assert.equal(capPerf['instrument:1'].gross.twr.value,'0');
assert.equal(capPerf['instrument:1'].net.profit,'-2');assert.equal(capPerf['instrument:1'].net.xirr.value,'-0.002');assert.equal(capPerf['instrument:1'].net.twr.value,'-0.002');
assert.equal(capPerf.portfolio.net.profit,'-2');assert.equal(capPerf.portfolio.net.xirr.value,'-0.002');assert.equal(capPerf.portfolio.net.twr.value,'-0.002');
const capMissing=performanceReport({instruments:[instruments[0]],fiscal:{rows:capRows},period:capPeriod,valuations:{'instrument:1':{complete:true,net:capVal('900')}}}).groups;
assert.equal(capMissing['instrument:1'].net.twr.reason,'VALUTAZIONE_PRE_FLUSSO_MANCANTE');
console.log('PASS: capital return counted once, gross/net and portfolio internal flow, TWR checkpoint required');

const rp='2025-01-01',re='2026-01-01',rd='2025-06-02',rx='2025-07-01';
const rr=(seq,date,op,id,gross,net,pairId)=>row(seq,date,op,gross,net,{instrumentId:id,rights:{pairId,depositId:1,documented:true}});
const rightRows=[rr(1,rd,'Assegnazione diritti costo uscita',1,'0','0',1),rr(2,rd,'Assegnazione diritti entrata',2,'0','0',1),rr(1,rx,'Esercizio diritti uscita',2,'0','0',2),rr(2,rx,'Esercizio azioni entrata',1,'-100','-100',2),rr(3,rx,'Vendita diritti',2,'20','18',3)];
const rightVal=(start,end)=>({start,end,basis:'market',verified:true,source:'Synthetic rights values'});
const rightPerf=(is,rows)=>performanceReport({instruments:is,fiscal:{rows},period:{start:rp,end:re},valuations:{'instrument:1':{complete:true,net:rightVal('1000','1100')},'instrument:2':{complete:true,net:rightVal('0','0')},portfolio:{complete:true,net:rightVal('1000','1018')}}}).groups;
let rg=rightPerf(instruments,rightRows);assert.equal(rg.securities.net.profit,'18');assert.equal(rg.portfolio.net.profit,'18');assert.equal(rg['instrument:1'].net.profit,null);assert.equal(rg['instrument:2'].net.profit,null);assert.equal(rg['class:A'].net.profit,'18');assert.equal(rg.securities.net.twr.reason,'ORDINE_INTRAGIORNALIERO_NON_CONFERMATO');
const separateDays=rightRows.map((r,j)=>j===4?{...r,sourceDate:'2025-07-02',cashDate:'2025-07-02',fiscalDate:'2025-07-02'}:r);assert.equal(rightPerf(instruments,separateDays).securities.net.twr.reason,'VALUTAZIONE_PRE_FLUSSO_MANCANTE');
rg=rightPerf([{id:1,asset_class:'A'},{id:2,asset_class:'B'}],rightRows);assert.equal(rg['class:A'].net.profit,null);assert.equal(rg.securities.net.profit,'18');
assert.equal(rightPerf(instruments,rightRows.slice(1)).portfolio.net.xirr.reason,'DIRITTI_NON_RICONCILIATI');
console.log('PASS: rights allocation and exercise scopes, actual exercise debit and sale receipt preserved');

const fperiod={start:'2025-01-01',end:'2026-01-01'},frows=[row(1,fperiod.end,'Frazionamento con liquidazione frazione','90','87.4',{actual:'2.6',accountId:7})];
const fval=(start,end)=>({start,end,basis:'market',verified:true,source:'Synthetic fraction values'});
const fg=performanceReport({instruments:[instruments[0]],fiscal:{rows:frows},period:fperiod,valuations:{'instrument:1':{complete:true,gross:fval('1000','900'),net:fval('1000','900')},portfolio:{complete:true,net:fval('1000','987.4')}}}).groups;
assert.equal(fg['instrument:1'].gross.profit,'-10');assert.equal(fg['instrument:1'].net.profit,'-12.6');assert.equal(fg.portfolio.net.profit,'-12.6');assert.equal(fg['instrument:1'].net.twr.reason,'VALUTAZIONE_PRE_FLUSSO_MANCANTE');
console.log('PASS: cash-in-lieu counted once, no portfolio contribution, checkpoint required');

// Mixed exchange: only the monetary leg contributes to securities flows.
const bootRows=[rr(1,rd,'Concambio con conguaglio uscita',1,'110','107.4',1),rr(2,rd,'Concambio con conguaglio entrata',2,'0','0',1)];
const bg=rightPerf(instruments,bootRows);assert.equal(bg['instrument:1'].net.profit,null);assert.equal(bg['instrument:2'].net.profit,null);assert.equal(bg.securities.net.profit,'207.4');assert.equal(bg.portfolio.net.profit,'18');
assert.equal(rightPerf(instruments,bootRows.slice(1)).portfolio.net.xirr.reason,'DIRITTI_NON_RICONCILIATI');
console.log('PASS: mixed exchange cash leg retained, incomplete pair and individual scopes blocked');
