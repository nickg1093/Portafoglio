'use strict';
// Confirmed issue-specific profile. Do not apply this to another indexed bond
// or to the HICP-linked certificate. The latter is a structured payoff.
const {date}=require('./market-store');
const {baseFor}=require('./market/foi-seed');
const {dateCedole}=require('./strutture');
const ISIN='IT0005532723',ISSUE='2023-03-14',MATURITY='2028-03-14';
const links=[{from:1995,to:2010,factor:'1.373',verified:true},{from:2010,to:2015,factor:'1.071',verified:true},{from:2015,to:2025,factor:'1.214',verified:true}];
const contract={isinq:ISIN,quot:'% nominale',strutt:'BTP Italia',emis:new Date(ISSUE+'T00:00:00Z'),scad:new Date(MATURITY+'T00:00:00Z'),frq:2};
const couponDates=()=>[ISSUE,...dateCedole(contract,contract.emis).map(r=>r.data.toISOString().slice(0,10))];
function contractFor(ins,day){
 date(day);
 if((ins.isinq||ins.isin)!==ISIN||day<ISSUE||day>MATURITY)return null;
 // Original-basis regime verified through the 2026 rebasing; no future
 // rebasing inferred. Caller must review any newly published basis.
 if(!ins.emis||!ins.scad||ins.emis.toISOString().slice(0,10)!==ISSUE||ins.scad.toISOString().slice(0,10)!==MATURITY||ins.frq!==2)return null;
 return {base:baseFor(Number(day.slice(0,4))),monthBase:m=>baseFor(Number(m.slice(0,4))),links};
}
module.exports={contractFor,contract,couponDates,ISIN,links};
