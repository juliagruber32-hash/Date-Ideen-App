// Automatische Prüfungen für Datewell – laufen bei jeder Änderung (GitHub Actions) und lokal mit:
//   node tests/run.mjs
// Geprüft werden die Logik ohne Browser: Öffnungszeiten, Ortsarten, Date-Abläufe, Mitteilungen.

import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name}\n  ${e.message}`);
  }
}

const places = await import(pathToFileURL(join(root, 'js/places.js')).href);
const gen = await import(pathToFileURL(join(root, 'js/generate.js')).href);

await test('Öffnungszeiten werden richtig gelesen', () => {
  const tue = new Date('2026-11-24T14:00:00');
  const mon = new Date('2026-11-23T14:00:00');
  assert.equal(places.isOpenAt('Mo off; Tu-Su 10:00-18:00', tue), true);
  assert.equal(places.isOpenAt('Mo off; Tu-Su 10:00-18:00', mon), false);
  assert.equal(places.isOpenAt('Fr 18:00-01:00', new Date('2026-11-28T00:30:00')), true); // über Mitternacht
});

await test('Jede Station einer Idee bekommt eine sinnvolle Ortsart', () => {
  const ideas = JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8'));
  assert.ok(ideas.length >= 70, 'zu wenige Ideen');
  const ids = new Set();
  for (const i of ideas) {
    assert.ok(!ids.has(i.id), `doppelte Idee ${i.id}`);
    ids.add(i.id);
    for (const s of i.steps) {
      const c = places.catForStep(s, '2026-06-01');
      if (c) assert.ok(places.categoryById(c), `${i.id}: unbekannte Ortsart ${c}`);
    }
  }
  assert.equal(places.catForStep({ t: 'Weinprobe', q: 'Weinbar' }), 'wine');
  assert.equal(places.catForStep({ t: 'Schwarzlicht-Minigolf', q: 'Schwarzlicht Minigolf' }), 'blacklight');
  assert.equal(places.catForStep({ t: 'Anfahrt', q: 'Therme' }), null);
});

await test('Weinbar ist Aperitif vor dem Essen, Essen gegen 18:45', async () => {
  const P = (id, cat, name, extra = {}) => ({ id, category: cat, name, lat: 48.3, lon: 11.9, km: 3, hours: '', ...extra });
  const groups = { wine: [P('w1', 'wine', 'Vin')], restaurant: [P('r1', 'restaurant', 'Asia Wok', { cuisine: 'Asiatisch' }), P('r2', 'restaurant', 'Trattoria', { cuisine: 'Italienisch' })] };
  const out = await gen.generateLocalDates({ center: { lat: 48.3, lon: 11.9 }, radiusKm: 15, daytime: 'abend', date: '2026-11-27', mainList: groups.wine, groups: { ...groups, cafe: [], xmas: [] } });
  const d = out[0];
  assert.equal(d.steps[0].label, 'Aperitif');
  assert.match(d.steps[1].t, /Trattoria/, 'zum schicken Weinlokal kein Imbiss');
  assert.equal(d.start.abend, '17:45');
  assert.match(d.title, /^Wein & (Pasta|Dinner|\w+) danach$/, 'Titel beschreibt das Erlebnis');
  assert.equal(d.subtitle, 'Vin · Trattoria');
  assert.doesNotMatch(d.teaser, /danach [a-zäöü]/, 'Nomen nach „danach“ groß');
});

await test('Kino & Jazz: kurzer Titel, Orte als Untertitel', () => {
  const P = (id, cat, name) => ({ id, category: cat, name, lat: 48.3, lon: 11.9, km: 2, hours: '' });
  const idea = gen.buildGeneratedIdea(P('c', 'cinema', 'Rosenhof-Lichtspiele'), P('j', 'bar', 'Jazzclub Hirsch'), ['bar', 'Drink danach', 60, 'danach'], { start: '19:00', date: '2026-11-27' });
  assert.equal(idea.title, 'Kino & Jazz');
  assert.equal(idea.subtitle, 'Rosenhof-Lichtspiele · Jazzclub Hirsch');
  assert.match(idea.teaser, /^Kino, danach Drink/);
});

await test('Kalender-Abo verrät keine Überraschung', async () => {
  globalThis.Deno = { env: { get: () => '' } };
  const dir = mkdtempSync(join(tmpdir(), 'dw-cal-'));
  writeFileSync(join(dir, 'calendar.mjs'), readFileSync(join(root, 'supabase/functions/calendar/index.ts'), 'utf8'));
  const { buildICS } = await import(pathToFileURL(join(dir, 'calendar.mjs')).href);
  const dates = [
    { id: 'd1', date: '2026-11-28', start: '19:00', end: '23:00', plannedBy: 'a', surprise: true, hint: 'Warm anziehen' },
    { id: 'd2', date: '2026-11-30', start: '18:00', end: '21:00', plannedBy: 'b', surprise: false, title: 'Kino & Jazz', steps: [{ time: '18:00', title: 'Kino', place: { name: 'Rosenhof' } }] },
  ];
  const secrets = { d1: { title: 'Eislaufen', steps: [{ time: '19:00', title: 'Eislaufen', place: { name: 'Eisstadion' } }] } };
  const forB = buildICS({ dates, secrets: {}, role: 'b', names: { a: 'Julia', b: 'Maxi' } });
  assert.ok(!forB.includes('Eislaufen') && !forB.includes('Eisstadion'));
  assert.match(forB, /Überraschung von Julia/);
  assert.match(forB, /Warm anziehen/);
  assert.match(forB, /Kino & Jazz|Kino \\& Jazz/);
  const forA = buildICS({ dates, secrets, role: 'a', names: { a: 'Julia', b: 'Maxi' } });
  assert.match(forA, /Eislaufen/);
});

await test('Mitteilungen: Überraschungen bleiben geheim', async () => {
  // Server-Funktion ohne web-push laden
  const src = readFileSync(join(root, 'supabase/functions/notify/index.ts'), 'utf8').replace(/^import webpush.*$/m, 'const webpush = {};');
  const dir = mkdtempSync(join(tmpdir(), 'dw-'));
  writeFileSync(join(dir, 'notify.mjs'), src);
  globalThis.Deno = { env: { get: () => '' } };
  const { dueNotifications } = await import(pathToFileURL(join(dir, 'notify.mjs')).href);
  const docs = {
    'shared/settings': { nameA: 'Julia', nameB: 'Maxi' },
    'dates/d1': { id: 'd1', date: '2026-11-25', start: '19:00', plannedBy: 'a', surprise: true, hint: 'Warme Schuhe', createdAt: Date.now() },
  };
  const list = dueNotifications({ docs, now: { date: '2026-11-24', time: '18:30' }, secrets: { d1: { title: 'Eislaufen' } } });
  const forB = list.filter((n) => n.role === 'b').map((n) => n.title + n.body).join(' ');
  assert.ok(!forB.includes('Eislaufen'), 'Maxi darf den Titel der Überraschung nicht sehen');
  assert.ok(list.some((n) => n.role === 'a' && n.body.includes('Eislaufen')));
});

await test('Mitteilungen rund um Einladung, Ruhezeit und Abschalten', async () => {
  const src = readFileSync(join(root, 'supabase/functions/notify/index.ts'), 'utf8').replace(/^import webpush.*$/m, 'const webpush = {};');
  const dir = mkdtempSync(join(tmpdir(), 'dw-p-'));
  writeFileSync(join(dir, 'notify.mjs'), src);
  globalThis.Deno = { env: { get: () => '' } };
  const { dueNotifications } = await import(pathToFileURL(join(dir, 'notify.mjs')).href);
  const settings = { nameA: 'Julia', nameB: 'Maxi', members: { a: 'ua', b: 'ub' }, invitee: 'b', partnerJoinedAt: Date.now() - 3600e3, communityPair: { name: 'Die Abenteurer', proposedBy: 'a', consent: { a: true, b: null } } };
  const day = { date: '2026-11-25', time: '10:00' };
  let list = dueNotifications({ docs: { 'shared/settings': settings }, now: day });
  const joined = list.find((n) => n.key.startsWith('joined'));
  assert.equal(joined?.role, 'a');
  assert.match(joined.body, /Maxi ist jetzt dabei/);
  assert.ok(list.some((n) => n.key.startsWith('pair') && n.role === 'b'), 'Maxi wird um Zustimmung gebeten');
  // Ruhezeit: nachts nur Date-Erinnerungen
  assert.equal(dueNotifications({ docs: { 'shared/settings': settings }, now: { date: '2026-11-25', time: '22:30' } }).length, 0);
  // Einzeln abschaltbar
  list = dueNotifications({ docs: { 'shared/settings': { ...settings, pushOff: { a: ['partner'] } } }, now: day });
  assert.ok(!list.some((n) => n.key.startsWith('joined')));
  // Einladung: Erinnerung nach 3 Tagen, Hinweis vor Ablauf
  const solo = { nameA: 'Julia', members: { a: 'ua' } };
  const inv = (createdDaysAgo, expiresInDays) => ({ code: 'DW-ABCDEF', partner_name: 'Maxi', created_by: 'ua', created_at: new Date(Date.now() - createdDaysAgo * 864e5).toISOString(), expires_at: new Date(Date.now() + expiresInDays * 864e5).toISOString() });
  assert.match(dueNotifications({ docs: { 'shared/settings': solo }, now: day, invites: [inv(4, 26)] })[0].title, /Maxi ist noch nicht dabei/);
  assert.match(dueNotifications({ docs: { 'shared/settings': solo }, now: day, invites: [inv(29, 1)] })[0].title, /läuft bald ab/);
  assert.equal(dueNotifications({ docs: { 'shared/settings': solo }, now: day, invites: [inv(1, 29)] }).length, 0);
  // Abends um 22 Uhr eingetragen → nachts Ruhe, morgens um 8:30 kommt die Mitteilung noch
  const lateDate = { 'shared/settings': settings, 'dates/n1': { id: 'n1', date: '2026-11-28', start: '19:00', plannedBy: 'a', title: 'Kino', createdAt: Date.now() - 10.5 * 3600e3 } };
  assert.equal(dueNotifications({ docs: lateDate, now: { date: '2026-11-25', time: '23:00' } }).filter((n) => n.key.startsWith('new')).length, 0, 'nachts still');
  assert.equal(dueNotifications({ docs: lateDate, now: { date: '2026-11-26', time: '08:30' } }).filter((n) => n.key.startsWith('new') && n.role === 'b').length, 1, 'morgens zugestellt');
});

await test('Theaterkarte und Dauer schön formuliert', async () => {
  const util = await import(pathToFileURL(join(root, 'js/util.js')).href);
  assert.equal(util.fmtDuration(150), 'ca. 2,5 Std.');
  assert.equal(util.fmtDuration(120), 'ca. 2 Std.');
  assert.equal(util.fmtDuration(45), '45 Min.');
  assert.equal(gen.soloTitle({ category: 'theatre', name: 'Theaterstadl' }), 'Abend im Theaterstadl');
  assert.equal(gen.soloTitle({ category: 'theatre', name: 'Residenztheater am Max-Joseph-Platz' }), 'Theaterabend');
});

await test('Monatsstand: „Date fällig“ erst in der letzten Woche', async () => {
  const eng = await import(pathToFileURL(join(root, 'js/engine.js')).href);
  const mid = new Date('2026-12-10T12:00:00');
  const late = new Date('2026-12-27T12:00:00');
  assert.deepEqual([eng.rhythmStatus([], 1, mid).due, eng.rhythmStatus([], 1, mid).open], [false, true], 'Mitte des Monats: noch offen');
  assert.equal(eng.rhythmStatus([], 1, new Date('2026-12-01T09:00:00')).due, false, 'am 1. nicht sofort fällig');
  assert.equal(eng.rhythmStatus([], 1, late).due, true, 'letzte Woche, nichts geplant: fällig');
  assert.equal(eng.rhythmStatus([{ date: '2026-12-30' }], 2, late).due, false, 'Date geplant: nicht fällig');
  // Geplant zählt nicht als geschafft; vorbei erst nach Bestätigung oder 3 Tagen; nicht geklappt zählt nie
  const now1 = new Date('2026-12-01T08:39:00');
  const plannedOnly = eng.rhythmStatus([{ date: '2026-12-04', start: '19:00', end: '21:00' }], 1, now1);
  assert.equal(plannedOnly.done, false, 'geplantes Date ist nicht geschafft');
  assert.equal(plannedOnly.planned.length, 1);
  assert.equal(eng.dateState({ date: '2026-12-08' }, new Date('2026-12-09T10:00:00')), 'open');
  assert.equal(eng.dateState({ date: '2026-12-08', ratings: { a: 4 } }, new Date('2026-12-09T10:00:00')), 'done');
  assert.equal(eng.dateState({ date: '2026-12-08' }, new Date('2026-12-11T10:00:00')), 'done', 'nach 3 Tagen automatisch');
  assert.equal(eng.dateState({ date: '2026-12-08', failed: true }, new Date('2026-12-20T10:00:00')), 'failed');
  assert.equal(eng.rhythmStatus([{ date: '2026-12-03', failed: true }], 1, mid).done, false);
  const done = eng.rhythmStatus([{ date: '2026-12-03' }, { date: '2026-12-08', confirmed: true }], 2, mid);
  assert.equal(done.done, true);
  assert.equal(done.due, false);
});

await test('Empfehlungen passen zu Jahreszeit und Wetter', async () => {
  const eng = await import(pathToFileURL(join(root, 'js/engine.js')).href);
  const ideas = JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8'));
  const byId = (id) => ideas.find((i) => i.id === id);
  const frost = { known: true, temp: -2, cold: true, wet: false };
  assert.equal(eng.weatherFit(byId('picknick-see'), { date: '2026-11-29', weather: frost }), false, 'kein Picknick am See im November');
  assert.equal(eng.weatherFit(byId('nachtspaziergang'), { date: '2026-11-29', weather: frost }), 'warm', 'Nachtspaziergang mit „Warm anziehen“');
  assert.equal(eng.weatherFit(byId('picknick-park'), { date: '2026-11-29' }), false, 'ohne Vorhersage gilt November als kalt');
  assert.equal(eng.weatherFit(byId('picknick-park'), { date: '2026-07-10', weather: { known: true, temp: 25, wet: true } }), false, 'bei Regen nichts draußen');
  assert.equal(eng.weatherFit(byId('picknick-park'), { date: '2026-07-10', weather: { known: true, temp: 25, wet: false } }), true);
});

await test('Heute Abend: Sonnenuntergang, Draußen-Gruppen, spontan machbar', async () => {
  const eng = await import(pathToFileURL(join(root, 'js/engine.js')).href);
  const util = await import(pathToFileURL(join(root, 'js/util.js')).href);
  const ideas = JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8'));
  const byId = (id) => ideas.find((i) => i.id === id);
  // Sonnenuntergang Erding (in UTC-Minuten umgerechnet, unabhängig von der Zeitzone des Rechners)
  const utc = (iso) => { const m = util.sunsetMinutes(48.3, 11.9, new Date(`${iso}T12:00:00`)); return (m + new Date(`${iso}T12:00:00`).getTimezoneOffset() + 1440) % 1440; };
  assert.ok(Math.abs(utc('2026-11-29') - (15 * 60 + 22)) < 8, 'Ende November gegen 16:22 Uhr MEZ');
  assert.ok(Math.abs(utc('2026-06-21') - (19 * 60 + 18)) < 8, 'Mittsommer gegen 21:18 Uhr MESZ');
  const ev = (id, date, weather, sunset) => eng.eveningFit(byId(id), { date, weather, sunset });
  const frost = { known: true, temp: -2, cold: true, wet: false, clear: true };
  assert.equal(ev('weihnachtsmarkt', '2026-11-29', frost, 16 * 60 + 22), true, 'Weihnachtsmarkt bei Frost');
  assert.equal(ev('winterspaziergang', '2026-11-29', frost, 16 * 60 + 22), true, 'Winterspaziergang bei Frost');
  assert.equal(ev('weihnachtsmarkt', '2026-11-29', { known: true, temp: -1, wet: true, snow: true, rain: false }, 980), true, 'Schnee ist okay');
  assert.equal(ev('weihnachtsmarkt', '2026-11-29', { known: true, temp: 4, wet: true, rain: true }, 980), false, 'Regen nicht');
  assert.equal(ev('rooftop', '2026-09-20', { known: true, temp: 18, wet: false, clear: true }, 19 * 60 + 16), true, 'September: vor Sonnenuntergang');
  assert.equal(ev('rooftop', '2026-10-15', { known: true, temp: 14, wet: false, clear: true }, 18 * 60 + 24), false, 'Oktober: schon dunkel');
  assert.equal(ev('rooftop', '2026-07-10', { known: true, temp: 10, wet: false, clear: true }, 21 * 60), false, 'zu kalt');
  assert.equal(ev('nachtspaziergang', '2026-11-29', frost, 980), false, 'Nachtspaziergang nicht bei Frost');
  assert.equal(ev('nachtspaziergang', '2026-09-20', { known: true, temp: 14, wet: false }, 1156), true, 'Nachtspaziergang im Dunkeln');
  for (const id of ['salsa', 'kochkurs', 'nachtwaechter', 'escape-room', 'konzertabend']) assert.equal(byId(id).booking, true, `${id} braucht Vorplanung`);
  for (const i of ideas.filter((x) => x.place === 'draußen')) assert.ok(['hell', 'dunkel', 'kalt'].includes(i.outdoor), `${i.id} hat eine Draußen-Gruppe`);
});

await test('Planer: Öffnungszeiten, Ruhetage, Feiertage pro Bundesland', async () => {
  const P = await import(pathToFileURL(join(root, 'js/places.js')).href);
  const H = await import(pathToFileURL(join(root, 'js/holidays.js')).href);
  const at = (iso) => new Date(iso);
  // Montag Ruhetag
  assert.equal(P.isOpenAt('Tu-Su 11:00-22:00; Mo off', at('2026-11-30T19:00')), false, 'montags geschlossen');
  assert.equal(P.isOpenAt('Mo-Fr 09:00-18:00', at('2026-11-28T12:00')), false, 'nicht genannter Tag = geschlossen');
  // Ganzes Zeitfenster bis 30 Min. nach dem Ende
  assert.equal(P.openFor('Mo 14:30-16:30; Tu-Su 10:00-22:00', at('2026-11-30T18:30'), 90), false, 'Eisstadion montags nur nachmittags');
  assert.equal(P.openFor('Mo-Su 11:00-22:00', at('2026-11-30T19:45'), 120), false, 'schließt vor Ende + 30 Min.');
  assert.equal(P.openFor('Mo-Su 11:00-23:00', at('2026-11-30T19:45'), 120), true);
  assert.equal(P.openFor('Mo-Su 18:00-02:00', at('2026-11-30T22:45'), 120), true, 'über Mitternacht');
  assert.equal(P.openFor('', at('2026-11-30T19:45'), 120), null, 'unbekannt');
  assert.equal(P.isOpenAt('Mo-Fr 12:00-20:30; Sa, So 11:00-20:30', at('2026-11-29T12:00')), true, 'deutsche Tageskürzel');
  assert.equal(P.isOpenAt('Mo-Sa 10:00-21:00; Su 10:00-20:00; Dec 24 10:00-14:00', at('2026-11-30T18:00')), true, 'Datums-Ausnahmen werden übersprungen');
  assert.equal(P.isOpenAt('Mo-Sa 14:00-22:00, Su 12:00-22:00', at('2026-11-29T13:00')), true, 'Komma-Regeln: Sonntag ab 12');
  assert.equal(P.isOpenAt('Mo-Sa 14:00-22:00, Su 12:00-22:00', at('2026-11-30T13:00')), false, 'Komma-Regeln: Montag erst ab 14');
  assert.equal(P.isOpenAt('Mo,Tu,Th,Fr 15:00-18:00, Tu-Sa 10:00-13:00', at('2026-12-01T16:00')), true, 'zusätzliche Regel ersetzt nicht');
  assert.equal(P.isOpenAt('Mo,Tu,Th,Fr 15:00-18:00, Tu-Sa 10:00-13:00', at('2026-12-01T11:00')), true);
  assert.equal(P.isOpenAt('We-Su,PH 09:00-17:00; Mo,Tu off', at('2026-11-30T10:00')), false, 'Ruhetage Mo, Di');
  // Öffnungszeiten nach Saison
  assert.equal(P.isOpenAt('Apr-Oct 08:00-18:00; Nov-Mar 09:00-17:00', at('2026-12-05T17:30')), false, 'Winterzeiten');
  assert.equal(P.isOpenAt('Apr-Oct 08:00-18:00; Nov-Mar 09:00-17:00', at('2026-07-05T17:30')), true, 'Sommerzeiten');
  assert.equal(P.isOpenAt('Nov-Mar Mo-Fr 10:00-16:00; Apr-Oct Mo-Su 09:00-19:00', at('2026-12-05T12:00')), false, 'Winter: samstags zu');
  assert.equal(P.isOpenAt('Mo-Su 09:00-18:00; Dec 24 10:00-14:00', at('2026-12-05T12:00')), true, 'Einzeltag Heiligabend bleibt Ausnahme');
  // Feiertage: Fronleichnam 2026 (4. Juni) in Bayern, nicht in Berlin
  assert.equal(H.holidayOn('2026-06-04', 'BY'), 'Fronleichnam');
  assert.equal(H.holidayOn('2026-06-04', 'BE'), null);
  assert.equal(H.holidayOn('2026-11-18', 'SN'), 'Buß- und Bettag');
  assert.equal(H.holidayOn('2026-04-03'), 'Karfreitag');
  assert.equal(H.stateFromText('Landkreis Erding, Bayern'), 'BY');
  assert.equal(H.stateFromText('Sachsen-Anhalt'), 'ST');
  P.setHolidayRegion('BY');
  assert.equal(P.isOpenAt('Mo-Su 11:00-22:00; PH off', at('2026-06-04T19:00')), false, 'Feiertag in Bayern: geschlossen');
  P.setHolidayRegion('BE');
  assert.equal(P.isOpenAt('Mo-Su 11:00-22:00; PH off', at('2026-06-04T19:00')), true, 'in Berlin kein Feiertag');
  P.setHolidayRegion(null);
});

await test('Planer: Weihnachtsmärkte nur im Zeitraum, Ausschlussliste', async () => {
  const P = await import(pathToFileURL(join(root, 'js/places.js')).href);
  const now = { season: P.xmasSeason('2026 Nov 20 - 2026 Dec 24') };
  const old = { season: P.xmasSeason('27.11.2017 - 23.12.2017') };
  assert.equal(P.xmasOpenOn(now, '2026-11-30'), true);
  assert.equal(P.xmasOpenOn(now, '2026-12-27'), false, 'nach dem Ende');
  assert.equal(P.xmasOpenOn(old, '2026-11-30'), null, 'alter Zeitraum = unbekannt');
  assert.equal(P.xmasOpenOn({}, '2026-11-30'), null);
  assert.deepEqual(P.xmasSeason('27.11.2017 - 23.12.2017'), { from: '2017-11-27', to: '2017-12-23' });
  for (const n of ['Fliegerclub Moosburg', 'Vereinsheim FC Wartenberg', 'Clubhaus Tennis', 'Aral Tankstelle', 'Raststätte Holledau', 'Kantine Rathaus']) assert.equal(P.notDateSpot({ name: n }), true, n);
  assert.equal(P.notDateSpot({ name: 'Bar', club: 'sport' }), true, 'Vereinsbar');
  assert.equal(P.notDateSpot({ name: 'Bergcafe' }), false);
  assert.equal(P.notDateSpot({ name: 'Weinbar Vin Hommage' }), false);
});

await test('Orte-Katalog: Einordnung und Kacheln wie in der App', async () => {
  const B = await import(pathToFileURL(join(root, 'tools/katalog/build.mjs')).href);
  const f = (tags, type = 'node', geom = { type: 'Point', coordinates: [11.99, 48.41] }) => ({ type: 'Feature', geometry: geom, properties: { '@type': type, '@id': 42, ...tags } });
  const cafe = B.recordOf(f({ amenity: 'cafe', name: 'Cafe Härtl', opening_hours: 'We-Su 09:00-17:00; Mo,Tu off', phone: '123' }));
  assert.equal(cafe.row[3], 'cafe');
  assert.equal(cafe.key, B.tileKey(48.41, 11.99));
  assert.equal(cafe.row[4].phone, undefined, 'nur benötigte Merkmale');
  assert.equal(B.recordOf(f({ amenity: 'bar', name: 'Fliegerclub Moosburg' })), null, 'Ausschlussliste');
  assert.equal(B.recordOf(f({ amenity: 'restaurant' })), null, 'ohne Namen');
  assert.equal(B.recordOf(f({ amenity: 'marketplace', name: 'Wochenmarkt' })).row[3], 'market', 'kein Weihnachtsmarkt');
  const area = B.recordOf(f({ leisure: 'ice_rink', name: 'Eisstadion' }, 'way', { type: 'Polygon', coordinates: [[[12, 48], [12.002, 48], [12.002, 48.002], [12, 48]]] }));
  assert.equal(area.row[0], 'way42');
  assert.ok(Math.abs(area.row[1] - 48.0005) < 0.001, 'Mittelpunkt einer Fläche');
});

await test('Ideen, die immer gehen: Merkmale und Alkohol-Alternativen', async () => {
  const eng = await import(pathToFileURL(join(root, 'js/engine.js')).href);
  const ideas = JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8'));
  assert.ok(ideas.length >= 290, `rund 300 Ideen (${ideas.length})`);
  const ids = new Set();
  const MOODS = new Set(eng.MOODS.map(([m]) => m));
  for (const i of ideas) {
    assert.ok(!ids.has(i.id), `doppelte ID ${i.id}`);
    ids.add(i.id);
    assert.ok(i.title && i.teaser && i.steps?.length && i.times?.length, `${i.id} vollständig`);
    for (const m of i.moods ?? []) assert.ok(MOODS.has(m), `${i.id}: Stimmung ${m}`);
    // Wo Alkohol vorkommt, steht immer eine Alternative dabei
    const txt = [i.title, i.teaser, i.tip ?? "", i.twist ?? "", i.noalc ?? "", ...(i.ready ?? []), ...(i.shop ?? []), ...i.steps.map((s) => `${s.t} ${s.note ?? ""}`)].join(" ");
    if (/\bWein\b|Glühwein|\bBier\b|Biergarten|Cocktail|\bSekt\b|Punsch|Aperitivo|Aperitif|\bDrinks?\b|anstoßen|Brauerei/i.test(txt)) {
      assert.ok(i.noalc || /alkoholfrei|ohne Alkohol|Kinderpunsch|Mocktail|oder Tee|Traubensaft|Säften/i.test(txt), `${i.id}: Alternative ohne Alkohol`);
    }
  }
  const by = (id) => ideas.find((i) => i.id === id);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => (String(u).includes('ideas.json') ? { ok: true, json: async () => ideas } : realFetch(u));
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = iso(new Date());
  const later = iso(new Date(Date.now() + 5 * 86400000));
  const ctx = (date) => ({ date, daytime: 'abend', budget: 100, reach: 2, moods: [] });
  // Braucht Vorbereitung: nicht heute spontan, aber für später
  const res = async (date) => (await eng.suggest(ctx(date), { known: false }, { count: 400 })).ideas.map((i) => i.id);
  assert.ok(!(await res(today)).includes('raetselbox'), 'Rätselbox nicht heute');
  assert.ok((await res(later)).includes('raetselbox'), 'Rätselbox für später');
  // Eltern- und Fernbeziehungs-Ideen nur mit passender Einstellung
  assert.ok(!(await res(later)).includes('fern-dinner'));
  eng.setAudience(['fern']);
  assert.ok((await res(later)).includes('fern-dinner'));
  eng.setAudience([]);
  // Nur bei Schnee / bei Regen
  assert.equal(eng.weatherFit(by('schnee-date'), { date: '2026-12-10', weather: { known: true, temp: -1, wet: true, snow: true, rain: false } }), 'warm');
  assert.equal(eng.weatherFit(by('schnee-date'), { date: '2026-12-10', weather: { known: true, temp: -1, wet: false } }), false);
  assert.equal(eng.eveningFit(by('regenspaziergang'), { date: '2026-11-10', weather: { known: true, temp: 8, wet: true, rain: true } }), true);
  assert.equal(eng.eveningFit(by('regenspaziergang'), { date: '2026-11-10', weather: { known: true, temp: 8, wet: false } }), false);
  // Braucht Einkauf: nur, wenn die Läden offen haben (nicht sonntags, an Feiertagen, nach 19:30)
  assert.equal(eng.shopsOpenNow(new Date('2026-11-28T18:00:00')), true, 'Samstag 18 Uhr');
  assert.equal(eng.shopsOpenNow(new Date('2026-11-29T11:00:00')), false, 'Sonntag');
  assert.equal(eng.shopsOpenNow(new Date('2026-11-30T20:15:00')), false, 'zu spät');
  eng.setRegion('BY');
  assert.equal(eng.shopsOpenNow(new Date('2026-06-04T11:00:00')), false, 'Fronleichnam in Bayern');
  eng.setRegion('BE');
  assert.equal(eng.shopsOpenNow(new Date('2026-06-04T11:00:00')), true, 'in Berlin kein Feiertag');
  eng.setRegion(null);
  for (const id of ['kochduell', 'zwei-gerichte-ein-preis', 'ramen', 'curry-abend', 'tacos', 'sushi-alternative-bowls', 'dinner-in-weiss', 'fondue-schoko', 'laender-abend', 'backen-plaetzchen']) assert.ok(by(id).shop?.length, `${id}: Einkaufsliste`);
  for (const id of ['kuscheldecke-sterne', 'schachduell', 'fotos-sortieren']) assert.ok(by(id).prep, `${id}: Vorbereitung`);
  // Balkon oder Garten nur mit Einstellung
  for (const id of ['picknick-fensterbank-balkon', 'eltern-balkon', 'haengematte', 'gemuesebeet']) assert.equal(by(id).space, 'balkon');
  assert.ok(!(await res(later)).includes('haengematte'));
  // Sicherheit
  assert.ok(!by('bach-staudamm') && !by('sternzeichen'));
  assert.ok(!/Parkhaus/.test(by('sonnenuntergang-bruecke').teaser));
  assert.ok(/waschen/.test(JSON.stringify(by('pilze-beeren'))) && /Badestelle/.test(JSON.stringify(by('schwimmen-see'))));
  assert.equal(by('stille-kirche').hoursUnsure, true);
  // Dauer: 30 Min., 45 Min. oder volle/halbe Stunden
  for (const i of ideas.filter((x) => x.always)) {
    const m = i.steps.reduce((a, s) => a + s.min, 0);
    assert.ok(m === 30 || m === 45 || (m >= 60 && m % 30 === 0), `${i.id}: Dauer ${m}`);
  }
  // Spielplatz gestrichen, eigene Fragen statt bekannter Liste
  assert.ok(!by('spielplatz'));
  assert.ok(!JSON.stringify(ideas).includes('36 Fragen'));
  globalThis.fetch = realFetch;
});

await test('Saisonale Orte und Stadt/Land', async () => {
  const pl = await import(pathToFileURL(join(root, 'js/places.js')).href);
  const eng = await import(pathToFileURL(join(root, 'js/engine.js')).href);
  assert.equal(pl.offSeason({ name: 'Sommerstockbahn Moosburg' }, '2026-12-07'), true);
  assert.equal(pl.offSeason({ name: 'Sommerstockbahn Moosburg' }, '2026-07-07'), false);
  assert.equal(pl.offSeason({ name: 'Freibad Erding' }, '2026-01-10'), true);
  assert.equal(pl.offSeason({ name: 'Winterzauber am Rathaus' }, '2026-06-01'), true);
  assert.equal(pl.offSeason({ name: 'Winterzauber am Rathaus' }, '2026-12-01'), false);
  assert.equal(pl.offSeason({ name: 'Clariant-Arena Eisstadion' }, '2026-06-01'), false);
  assert.equal(pl.offSeason({ name: 'Gasthof Sommer' }, '2026-12-01'), false);
  const ideas = JSON.parse(readFileSync(join(root, 'data/ideas.json'), 'utf8'));
  const by = (id) => ideas.find((i) => i.id === id);
  assert.equal(by('hofladen-radrunde').area, 'land');
  assert.equal(by('stadt-unbekannt').area, 'stadt');
  eng.setLocality('stadt');
  assert.equal(eng.weatherFit(by('hofladen-radrunde'), { date: '2026-06-01', weather: { known: true, temp: 22 } }), false);
  eng.setLocality('land');
  assert.equal(eng.weatherFit(by('hofladen-radrunde'), { date: '2026-06-01', weather: { known: true, temp: 22 } }), true);
  assert.equal(eng.weatherFit(by('stadt-unbekannt'), { date: '2026-06-01', weather: { known: true, temp: 22 } }), false);
  eng.setLocality(null);
  // Advent: 1. Advent bis 24.12., jedes Jahr neu berechnet
  assert.equal(eng.firstAdvent(2026), '2026-11-29');
  assert.equal(eng.firstAdvent(2027), '2027-11-28');
  const advent = by('plaetzchen-duell');
  assert.equal(eng.inSeason(advent, '2026-11-28'), false);
  assert.equal(eng.inSeason(advent, '2026-11-29'), true);
  assert.equal(eng.inSeason(advent, '2026-12-25'), false);
  assert.equal(eng.inSeason(by('weihnachtskarten'), '2026-12-19'), false, 'Karten nur bis 18.12.');
  // Sternbild nur um Neumond (09.12.2026 ist Neumond), nicht bei Vollmond (24.12.2026)
  assert.equal(eng.nearNewMoon('2026-12-09'), true);
  assert.equal(eng.nearNewMoon('2026-12-24'), false);
  // Neuer Aufbau: Untertitel, Schritte mit Anleitung, Twist und Tipp
  for (const id of ['plaetzchen-duell', 'rezeptbuch', 'raclette', 'sterne-app', 'wichtel-date']) {
    const i = by(id);
    assert.ok(i.teaser && i.twist && i.tip && i.steps.every((st) => st.note), `${id}: Aufbau`);
  }
  // Bewegliche Feste, jedes Jahr berechnet
  assert.equal(eng.easter(2027), '2027-03-28');
  assert.deepEqual(eng.movableWindow('fasching', 2027), ['2027-01-07', '2027-02-10']);
  assert.deepEqual(eng.movableWindow('ostern', 2027), ['2027-03-07', '2027-03-29']);
  assert.deepEqual(eng.movableWindow('zeitumstellung', 2026), ['2026-10-23', '2026-10-25']);
  assert.equal(eng.inSeason(by('nikolaus-stiefel'), '2026-12-04'), false);
  assert.equal(eng.inSeason(by('nikolaus-stiefel'), '2026-12-05'), true);
  assert.equal(eng.inSeason(by('backen-plaetzchen'), '2026-12-10'), false, 'Kekse backen nicht im Advent');
  assert.equal(eng.inSeason(by('backen-plaetzchen'), '2027-01-10'), true);
  // Wochenend-Brunch nur am Wochenende, Sommer-Ideen erst ab Mindesttemperatur
  assert.equal(eng.weatherFit(by('brunch-zuhause'), { date: '2026-12-02', weather: { known: false } }), false);
  assert.equal(eng.weatherFit(by('brunch-zuhause'), { date: '2026-12-05', weather: { known: false } }), true);
  assert.equal(eng.weatherFit(by('picknick-see'), { date: '2027-07-10', weather: { known: true, temp: 19 } }), false);
  // Keine Such-Links (Chefkoch-Suche, Google, YouTube) mehr – Rezepte nur als direkter Link in data/recipes.json
  const SEARCH = /chefkoch\.de\/rs\/|google\.[a-z]+\/search|youtube\.com\/results/;
  for (const i of ideas) assert.ok(!SEARCH.test(JSON.stringify(i)), `${i.id}: Such-Link`);
  const recipes = JSON.parse(readFileSync(join(root, 'data/recipes.json'), 'utf8'));
  for (const [k, r] of Object.entries(recipes.recipes)) assert.ok(r.url && r.name && r.source && Array.isArray(r.ingredients) && !SEARCH.test(r.url), `Rezept ${k} vollständig`);
  // Jede Verknüpfung zeigt auf ein gespeichertes Rezept und auf eine echte Idee (bzw. Variante)
  for (const [k, list] of Object.entries(recipes.ideas)) {
    const [iid, v] = k.split('#');
    assert.ok(by(iid) && (v == null || by(iid).variants?.[Number(v)]), `Verknüpfung ${k}: Idee fehlt`);
    for (const e of list) assert.ok(recipes.recipes[typeof e === 'string' ? e : e.r], `Verknüpfung ${k}: Rezept fehlt`);
  }
  // Abläufe von Ideen mit Rezept: keine eigenen Mengen, Temperaturen oder Backzeiten
  for (const k of Object.keys(recipes.ideas)) {
    const i = by(k.split('#')[0]);
    for (const st of i.steps) assert.ok(!/\d+\s*(°|g\b|ml\b|kg\b)|\d+\s*Minuten/.test(st.note ?? ''), `${i.id}: Menge im Ablauf – „${st.note}“`);
    for (const x of i.shop ?? []) assert.ok(!/^\d|\(\d+\s*(g|ml|kg)\)/.test(x), `${i.id}: Menge in der Einkaufsliste – „${x}“`);
  }
  for (const gone of ['casino', 'eis-selbst', 'sternegucken', 'grillen-balkon', 'kochschule-dinner']) assert.ok(!by(gone), `${gone} entfernt`);
  // Etwa jeder 3. Immer-Vorschlag saisonal
  const pool = [...Array(9)].map((_, k) => ({ id: `x${k}`, always: true })).concat([{ id: 's1', always: true, seasonKey: 'advent' }, { id: 's2', always: true, season: ['12-01', '12-31'] }]);
  const mixed = eng.seasonMix(pool).map((i) => i.id);
  assert.equal(mixed[2], 's1');
  assert.equal(mixed[5], 's2');
});

await test('Rechtliche Seiten sind vorhanden', async () => {
  const legal = await import(pathToFileURL(join(root, 'js/legal.js')).href);
  for (const f of [legal.impressumHTML, legal.datenschutzHTML, legal.agbHTML]) assert.ok(f().length > 500);
});

console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
