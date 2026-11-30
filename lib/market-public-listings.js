'use strict';
const {borsaSpec}=require('./market/quotes');
const universe=[
   ['IT0005525552','cw-e-certificates/eurotlx','Unità'],
   ['IT0005532723','obbligazioni/mot/btp','% nominale'],
   ['IE00B4L5Y983','etf','Unità'],
   ['IE00BKM4GZ66','etf','Unità'],
   ['IT0003132476','azioni','Unità'],
   ['IT0003128367','azioni','Unità'],
   ['JE00BN2CJ301','etc-etn','Unità'],
   ['LU0290358497','etf','Unità'],
   ['IT0005565400','obbligazioni/mot/btp','% nominale'],
   ['IT0005594483','obbligazioni/mot/btp','% nominale'],
   ['BE0000351602','obbligazioni/mot/euro-obbligazioni','% nominale']
  ];
const symbols={IT0003132476:'ENI.MI',IT0003128367:'ENEL.MI',IE00B4L5Y983:'SWDA.MI',IE00BKM4GZ66:'EIMI.MI',JE00BN2CJ301:'WGLD.MI',LU0290358497:'XEON.MI'};
function publicListings(){return universe.map(([isin,path,quotation])=>({...borsaSpec({isin,currency:'EUR',quotation,url:'https://www.borsaitaliana.it/borsa/'+path+'/scheda/'+isin+(path.endsWith('eurotlx')?'-ETLX':'')+'.html'}),...(symbols[isin]?{symbol:symbols[isin],exchangeName:'MIL'}:{})}));}
module.exports={publicListings};
