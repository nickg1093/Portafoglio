'use strict';
// Candidate SDMX mappings identified from published dataflow metadata.
// They still require the live SDMX CSV contract test before production.
const ISTAT_ROOT='https://esploradati.istat.it/SDMXWS/rest/data/';
function foiCatalog(lastPublished){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(lastPublished))throw Error('PUBLISHED_MONTH_REQUIRED');
 const specs=[
  {base:1995,flow:'144_110_DF_DCSP_FOI1_1',indicator:'4',category:'COICOP_REV_ISTAT',start:'2010-01',end:'2010-12'},
  {base:2010,flow:'169_15_DF_DCSP_FOI1B2010_1',indicator:'11',category:'COICOP_REV_ISTAT',start:'2011-01',end:'2015-12'},
  {base:2015,flow:'169_745_DF_DCSP_FOI1B2015_1',indicator:'55',category:'E_COICOP_REV_ISTAT',start:'2016-01',end:'2025-12'},
  {base:2025,flow:'169_748_DF_DCSP_FOI1B2025_1',indicator:'101',category:'E_COICOP_REV_ISTAT',start:'2026-01',end:lastPublished}
 ];
 return specs.filter(x=>x.start<=lastPublished).map(x=>({...x,end:x.end<lastPublished?x.end:lastPublished,
  url:ISTAT_ROOT+'IT1,'+x.flow+',1.0/M.IT.'+x.indicator+'.4.00ST',
  selectors:{FREQ:'M',REF_AREA:'IT',DATA_TYPE:x.indicator,MEASURE:'4',[x.category]:'00ST'},finalStatuses:x.base===2025?['A']:['A','']}));
}
// Official historical links, as documented by ISTAT in its 2026 methodology
// note. Do not infer future links or apply a FOI link to Eurostat HICP.
function foiRebases(now){return [[1995,2010,'1.373'],[2010,2015,'1.071'],[2015,2025,'1.214']].map(([from,to,value])=>({kind:'rebase',series_key:'FOI:'+from+':'+to,period:(to===2025?2026:to+1)+'-01-01',source:'ISTAT',value,unit:'old_over_new',fetched_at:now,quality:'verified',metadata:{sourceUrl:'https://www.istat.it/wp-content/uploads/2026/01/NM_variazioni_coefficienti_2026.pdf'}}));}
// Official rolling monthly notices. Not all annual notices have machine-readable
// tables: catalog entries must pass parseFoiGazette's identity and coverage gate.
function foiGazetteCatalog(){return [
 ['2022-11','22A07246','2022-12-24'],
 ['2023-11','23A06997','2023-12-27'],
 ['2024-11','24A06913','2024-12-28'],
 ['2025-11','25A06966','2025-12-27'],
 ['2026-07','26A04495','2026-08-31'],
 ['2026-10','26A06116','2026-11-24']
].map(([end,id,published])=>({end,sourceUrl:'https://www.gazzettaufficiale.it/atto/vediMenuHTML?atto.codiceRedazionale='+id+'&atto.dataPubblicazioneGazzetta='+published+'&tipoSerie=serie_generale&tipoVigenza=originario'}));}
module.exports={foiCatalog,foiRebases,foiGazetteCatalog};
