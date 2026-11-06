// Rendimento effettivo a scadenza (lordo e netto) calcolato in autonomia sui flussi del motore "strutture".
// Convenzioni: regolamento a data valuta (T+2 TARGET), pagamenti al giorno lavorativo, attualizzazione composta
// annua ACT/365 (come XIRR e come il "rendimento effettivo" di Borsa Italiana / MEF).
// Fiscalità standalone (regime amministrato, senza compensazioni): cedole, rivalutazioni, premi e scarto di
// emissione maturato × (1 - aliquota); il rateo pagato all'acquisto si recupera sulle cedole successive;
// la plusvalenza (rimborso - costo fiscale, al netto dello scarto già tassato) è tassata se positiva,
// la minusvalenza non dà rimborso (potrà solo compensare altre plus).
'use strict';
const { DAY } = require('./date');
const S = require('./strutture');

function xirr(flows) {
  const t0 = flows[0].date;
  const f = (r) => flows.reduce((s, c) => s + c.amount / Math.pow(1 + r, (c.date - t0) / DAY / 365), 0);
  let lo = -0.99, hi = 2;
  let flo = f(lo);
  if (flo * f(hi) > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2, fm = f(mid);
    if (Math.abs(fm) < 1e-12 || hi - lo < 1e-12) return mid;
    if (flo * fm < 0) hi = mid; else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

/**
 * @param clean prezzo secco per 100 come quotato (reale per BTP Italia / BTP€i); comm commissione per 100 di nominale
 * @param includePremio solo per chi ha sottoscritto in collocamento e tiene a scadenza
 * @param inflazione ipotesi annua per i mesi di indice non ancora pubblicati (0 = nessuna inflazione futura)
 * @param fino data di rimborso anticipato (es. opzione BTP Più)
 */
function ytm({ ins, valuta, clean, comm = 0, aliq, ctx = {}, includePremio = false, inflazione = 0, fino = null }) {
  if (!(clean > 0) || !S.struttura(ins)) return null;
  const fl = S.flussi(ins, valuta, ctx, { includePremio, inflazione, fino, dataAcquisto: valuta });
  if (!fl.length) return null;
  const tq = S.telQuel(ins, clean, valuta, ctx);
  const costo = tq.secco + comm; // costo fiscale: prezzo (× CI) + commissioni, senza rateo
  const pagato = tq.totale + comm;
  const gross = [{ date: valuta, amount: -pagato }];
  const net = [{ date: valuta, amount: -pagato }];
  const netC = [{ date: valuta, amount: -pagato }]; // variante: minusvalenza a scadenza compensata (credito d'imposta pieno)
  let rateoDaRecuperare = tq.rateo, tasse = 0;
  for (const c of fl) {
    gross.push({ date: c.pagamento, amount: c.lordo });
    let tax, taxC;
    if (c.tipo === 'cedola') {
      const imponibile = Math.max(0, c.lordo - rateoDaRecuperare);
      rateoDaRecuperare = Math.max(0, rateoDaRecuperare - c.lordo);
      tax = imponibile * aliq;
    } else if (c.tipo === 'rimborso') {
      const capitale = c.disaggio || 0;
      tax = capitale * aliq + Math.max(0, c.lordo - capitale - costo) * aliq;
      taxC = capitale * aliq + (c.lordo - capitale - costo) * aliq;
    } else tax = c.lordo * aliq; // rivalutazione, premio
    tasse += tax;
    net.push({ date: c.pagamento, amount: c.lordo - tax });
    netC.push({ date: c.pagamento, amount: c.lordo - (taxC != null ? taxC : tax) });
  }
  const last = fl[fl.length - 1];
  return {
    lordo: xirr(gross), netto: xirr(net), nettoMinusCompensata: xirr(netC), anni: (last.pagamento - valuta) / DAY / 365, flussi: fl.length,
    pagato, costo, ci: tq.ci, stima: fl.some((c) => c.stima), fino: fino || null,
    plusScadenza: fl.filter((c) => c.tipo === 'rimborso').reduce((s, c) => s + c.lordo - (c.disaggio || 0) - costo, 0), tasse,
  };
}

const inflationLinked = (ins) => S.INDICIZZATI.has(S.struttura(ins));

module.exports = { ytm, xirr, inflationLinked };
