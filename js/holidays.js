// Gesetzliche Feiertage – bundesweit und pro Bundesland.
// Später für weitere Länder erweiterbar (eigene Tabelle pro Land).

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Ostersonntag (Gaußsche Osterformel, gregorianisch). */
function easter(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day, 12);
}
const plus = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

// Bundesländer (ISO-Kürzel) und wie sie in Ortsangaben heißen
export const STATES = {
  BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern',
  NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen',
};
const ALIASES = { Bavaria: 'BY', 'North Rhine-Westphalia': 'NW', 'Lower Saxony': 'NI', Saxony: 'SN', 'Saxony-Anhalt': 'ST', Hesse: 'HE', Thuringia: 'TH', 'Rhineland-Palatinate': 'RP', 'Mecklenburg-Western Pomerania': 'MV' };

/** Bundesland aus einer Ortsangabe („Landkreis Erding, Bayern“) – oder null. */
export function stateFromText(text = '') {
  const t = String(text);
  // Längere Namen zuerst („Sachsen-Anhalt“ vor „Sachsen“)
  for (const [code, name] of Object.entries(STATES).sort((a, b) => b[1].length - a[1].length)) if (t.includes(name)) return code;
  for (const [name, code] of Object.entries(ALIASES)) if (t.includes(name)) return code;
  return null;
}

const cache = new Map();
/** Alle Feiertage eines Jahres als Map iso → Name; ohne Bundesland nur die bundesweiten. */
export function holidays(year, state = null) {
  const key = `${year}|${state}`;
  if (cache.has(key)) return cache.get(key);
  const e = easter(year);
  const m = new Map();
  const add = (d, name, states = null) => {
    if (!states || (state && states.includes(state))) m.set(typeof d === 'string' ? `${year}-${d}` : iso(d), name);
  };
  add('01-01', 'Neujahr');
  add('01-06', 'Heilige Drei Könige', ['BW', 'BY', 'ST']);
  add('03-08', 'Internationaler Frauentag', ['BE', 'MV']);
  add(plus(e, -2), 'Karfreitag');
  add(e, 'Ostersonntag', ['BB']);
  add(plus(e, 1), 'Ostermontag');
  add('05-01', 'Tag der Arbeit');
  add(plus(e, 39), 'Christi Himmelfahrt');
  add(plus(e, 49), 'Pfingstsonntag', ['BB']);
  add(plus(e, 50), 'Pfingstmontag');
  add(plus(e, 60), 'Fronleichnam', ['BW', 'BY', 'HE', 'NW', 'RP', 'SL']);
  add('08-15', 'Mariä Himmelfahrt', ['SL', 'BY']); // in Bayern in Gemeinden mit überwiegend katholischer Bevölkerung (die meisten)
  add('09-20', 'Weltkindertag', ['TH']);
  add('10-03', 'Tag der Deutschen Einheit');
  add('10-31', 'Reformationstag', ['BB', 'HB', 'HH', 'MV', 'NI', 'SN', 'ST', 'SH', 'TH']);
  add('11-01', 'Allerheiligen', ['BW', 'BY', 'NW', 'RP', 'SL']);
  // Buß- und Bettag: Mittwoch vor dem 23. November
  const nov23 = new Date(year, 10, 23, 12);
  add(plus(nov23, -(((nov23.getDay() + 7 - 3) % 7) || 7)), 'Buß- und Bettag', ['SN']);
  add('12-25', '1. Weihnachtstag');
  add('12-26', '2. Weihnachtstag');
  cache.set(key, m);
  return m;
}

/** Name des Feiertags an diesem Tag (oder null). */
export function holidayOn(date, state = null) {
  const d = date instanceof Date ? date : new Date(`${date}T12:00:00`);
  return holidays(d.getFullYear(), state).get(iso(d)) ?? null;
}
