'use strict';
// Reconstructed booked/settled cash, not a retroactive value-date balance.
// A back-valued debit posted after an opening observation is not already in it.
function cashDay(m){return m.settlement_date==null?null:m.settlement_date<m.operation_date?m.operation_date:m.settlement_date;}
module.exports={cashDay};
