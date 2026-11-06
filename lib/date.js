// Date e calendari di regolamento. Tutte le date sono a mezzanotte UTC (giorno civile, senza fuso).
// Calendario TARGET2/T2S (usato per il regolamento dei titoli su MOT/EuroTLX e per il pagamento delle cedole):
// chiuso sabato, domenica, 1 gennaio, Venerdì Santo, Lunedì dell'Angelo, 1 maggio, 25 e 26 dicembre.
'use strict';

const DAY = 86400000;
const utc = (y, m, d) => new Date(Date.UTC(y, m, d));
const midnight = (d = new Date()) => utc(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
// Giorno civile in Italia (il server su Render gira in UTC: a mezzanotte italiana sarebbe ancora "ieri")
function oggiItalia(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = p.split('-').map(Number);
  return utc(y, m - 1, d);
}

function easter(y) { // algoritmo gregoriano anonimo (Meeus/Jones/Butcher)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(y, month - 1, day);
}
const holCache = {};
function targetHolidays(y) {
  if (holCache[y]) return holCache[y];
  const e = easter(y);
  const list = [utc(y, 0, 1), new Date(+e - 2 * DAY), new Date(+e + DAY), utc(y, 4, 1), utc(y, 11, 25), utc(y, 11, 26)];
  return (holCache[y] = new Set(list.map((d) => +d)));
}
const isBusinessDay = (d) => { const w = d.getUTCDay(); return w !== 0 && w !== 6 && !targetHolidays(d.getUTCFullYear()).has(+d); };
function addBusinessDays(d, n) {
  const x = midnight(d);
  while (n > 0) { x.setUTCDate(x.getUTCDate() + 1); if (isBusinessDay(x)) n--; }
  return x;
}
// Pagamento il primo giorno lavorativo successivo se la data cade in un giorno festivo (la maturazione non cambia)
function nextBusinessDay(d) { const x = midnight(d); while (!isBusinessDay(x)) x.setUTCDate(x.getUTCDate() + 1); return x; }

const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const isEom = (d) => d.getUTCDate() === daysInMonth(d.getUTCFullYear(), d.getUTCMonth());
// Somma mesi senza "sforare" (31/03 - 1 mese = 28 o 29/02). Se eom=true resta a fine mese.
function addMonths(d, m, eom = false) {
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + m;
  const ty = y + Math.floor(mo / 12), tm = ((mo % 12) + 12) % 12;
  const dim = daysInMonth(ty, tm);
  return utc(ty, tm, eom ? dim : Math.min(d.getUTCDate(), dim));
}
const days = (a, b) => Math.round((b - a) / DAY);
const iso = (d) => (d ? d.toISOString().slice(0, 10) : null);
const monthKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`; // m 0-based

module.exports = { DAY, utc, midnight, oggiItalia, easter, targetHolidays, isBusinessDay, addBusinessDays, nextBusinessDay, daysInMonth, isEom, addMonths, days, iso, monthKey };
