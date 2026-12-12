// Currencies: customers and suppliers can have their own currency; invoices for them are typed in that currency and
// kept in the books in AED at the rate of the day. Rates come from a free public service (open.er-api.com, daily),
// cached on this device for the day; the AED rate to USD is fixed by the Central Bank (3.6725).
export const CURRENCIES = [
  ['AED', 'UAE dirham'], ['USD', 'US dollar'], ['SAR', 'Saudi riyal'], ['EUR', 'Euro'], ['GBP', 'British pound'], ['INR', 'Indian rupee'],
  ['PKR', 'Pakistani rupee'], ['OMR', 'Omani rial'], ['QAR', 'Qatari riyal'], ['KWD', 'Kuwaiti dinar'], ['BHD', 'Bahraini dinar'],
  ['EGP', 'Egyptian pound'], ['JOD', 'Jordanian dinar'], ['CNY', 'Chinese yuan'], ['JPY', 'Japanese yen'], ['PHP', 'Philippine peso'],
  ['BDT', 'Bangladeshi taka'], ['LKR', 'Sri Lankan rupee'], ['NPR', 'Nepalese rupee'], ['TRY', 'Turkish lira'], ['CHF', 'Swiss franc'],
  ['CAD', 'Canadian dollar'], ['AUD', 'Australian dollar'], ['SGD', 'Singapore dollar'], ['MYR', 'Malaysian ringgit'], ['ZAR', 'South African rand'],
];
// fixed pegs (AED per unit), used when the rate service cannot be reached
const PEGS = { AED: 1, USD: 3.6725, SAR: 0.9793, OMR: 9.5515, QAR: 1.0089, BHD: 9.7676, JOD: 5.1798 };
export const curName = c => (CURRENCIES.find(x => x[0] === c) || [c, c])[1];

/** AED for 1 unit of the currency: { rate, source, date } — today's rate from the service, else the peg, else null */
export async function aedRate(cur) {
  cur = String(cur || 'AED').toUpperCase(); if (cur === 'AED') return { rate: 1, source: 'AED', date: '' };
  const day = new Date().toISOString().slice(0, 10), key = 'basix.fx.' + day;
  let table = null;
  try { table = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { /* storage blocked */ }
  if (!table) {
    try {
      const r = await fetch('https://open.er-api.com/v6/latest/AED', { cache: 'no-store' });
      const j = await r.json();
      if (j && j.result === 'success' && j.rates) { table = { rates: j.rates, at: j.time_last_update_utc || day }; try { localStorage.setItem(key, JSON.stringify(table)); } catch (_) { /* fine */ } }
    } catch (_) { /* offline or blocked: pegs below */ }
  }
  if (table && table.rates && table.rates[cur]) return { rate: Math.round(1 / table.rates[cur] * 1e6) / 1e6, source: 'open.er-api.com', date: String(table.at || day).slice(0, 16) };
  if (PEGS[cur]) return { rate: PEGS[cur], source: 'fixed peg', date: '' };
  return null;
}
