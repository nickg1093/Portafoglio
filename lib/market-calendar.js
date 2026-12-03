'use strict';
// Milan cash-market closures, official Euronext calendar read 30/11/2026.
// Source https://www.euronext.com/en/trading/trading-hours-holidays
// No TAH is NOT a market closure. 24/31 December 2027 are half sessions.
// Historical Borsa Italiana documents, cross-checked against the official
// December 2022 monthly report (256 trading days in each year):
// 2021 https://www.aiti.it/wp-content/uploads/2020/12/Calendario-Borsa-2021.pdf
// 2022 notice 32390 (30 September 2021), https://www.assiomforex.it/archivioFiles/Avviso%20Provvedimento%2032390-2021.pdf
// https://www.borsaitaliana.it/borsaitaliana/statistiche/sintesi-mensili/2022/sintesimensili202212.en.pdf
const closures={
 2021:['01-01','04-02','04-05','12-24','12-31'],
 2022:['04-15','04-18','08-15','12-26'],
 2023:['04-07','04-10','05-01','08-15','12-25','12-26'],
 2024:['01-01','03-29','04-01','05-01','08-15','12-24','12-25','12-26','12-31'],
 2025:['01-01','04-18','04-21','05-01','08-15','12-24','12-25','12-26','12-31'],
 2026:['01-01','04-03','04-06','05-01','12-24','12-25','12-31'],
 2027:['01-01','03-26','03-29']
};
const {date}=require('./market-store');
function milanSession(day){
 date(day);const y=Number(day.slice(0,4));if(!Object.hasOwn(closures,y))throw Error('MILAN_CALENDAR_UNCONFIRMED');
 const w=new Date(day+'T00:00:00Z').getUTCDay();return w!==0&&w!==6&&!closures[y].includes(day.slice(5));
}
// Calendar of market-wide sessions, not listing admission, suspensions,
// liquidity or a promise of an official daily close. EuroTLX before the
// common 2024 calendar remains unconfirmed in this diagnostic.
// https://www.borsaitaliana.it/borsaitaliana/calendario-e-orari-di-negoziazione/calendario-borsa-orari-di-negoziazione.htm
// https://www.borsaitaliana.it/borsaitaliana/calendario-e-orari-di-negoziazione/calendariodinegoziazione-2024.pdf
// https://www.borsaitaliana.it/borsaitaliana/calendario-e-orari-di-negoziazione/calendariodinegoziazione-2026.pdf
function sessionState(venue,day){
 date(day);
 if(!['MTAA','ETFP','MOTX','ETLX'].includes(venue))return 'unconfirmed';
 const y=Number(day.slice(0,4));
 if(!Object.hasOwn(closures,y)||venue==='ETLX'&&y<2024)return 'unconfirmed';
 return milanSession(day)?'open':'closed';
}
function previousCivilDay(now){return new Date(Date.parse(now.slice(0,10)+'T00:00:00Z')-86400000).toISOString().slice(0,10);}
function defaults(db,now){
 const end=previousCivilDay(now),year=Number(end.slice(0,4)),calendarKnown=Object.hasOwn(closures,year);
 const start=db.prepare("SELECT MIN(operation_date) AS d FROM movements WHERE instrument_id IS NOT NULL").get().d;
 const firstMonth=new Date(Date.UTC(Number(now.slice(0,4)),Number(now.slice(5,7))-2,1)).toISOString().slice(0,7);
 const hicp=[];for(let y=2022;y<=Number(firstMonth.slice(0,4));y++){
  const base=y<2026?2015:2025; if(y>2027)break;
  const from=y+'-01',to=y===Number(firstMonth.slice(0,4))?firstMonth:y+'-12';
  // Coalesce years into a single task per vintage/base to avoid task-key
  // collisions; the synchronizer already limits requests to 12 months.
  for(const vintage of ['first','latest']){
   const p=hicp.find(r=>r.base===base&&r.vintage===vintage);
   if(p)p.end=to;else hicp.push({geo:'EA',base,vintage,start:from,end:to});
  }
 }
 const availableStart=start&&start<'2021-01-01'?'2021-01-01':start;
 const warnings=[];
 if(start&&start<'2021-01-01')warnings.push('MILAN_CALENDAR_BEFORE_2021_UNCONFIRMED');
 if(!calendarKnown)warnings.push('MILAN_CALENDAR_YEAR_UNCONFIRMED');
 return {start:availableStart,end,hicp,calendars:calendarKnown&&availableStart&&availableStart<=end?{MTAA:milanSession,ETFP:milanSession}:{},warnings};
}
module.exports={milanSession,sessionState,defaults};
