// Vorschlags-Logik: Ideen filtern, bewerten, auswählen und zu einem Plan mit Uhrzeiten machen.

import { holidayOn } from './holidays.js';
import { addMinutes, daysBetween, isoDate, parseISO, today } from './util.js';
import { learnScore } from './taste.js';

let ideasCache = null;
let extraIdeas = [];
let availability = null; // (idee) => false, wenn es den nötigen Ort in der Umgebung nicht gibt
export function setAvailability(fn) {
  availability = fn;
}

/** Eingebaute Ideen aus data/ideas.json. */
// Beim Link-Check durchgefallene Rezepte (kaputt, Bezahlschranke, zu schlecht bewertet) nicht zeigen
const HIDDEN_RECIPE = new Set(['broken', 'paywall', 'rating']);
export async function loadIdeas() {
  if (!ideasCache) {
    const res = await fetch('data/ideas.json');
    const list = await res.json();
    // Echte Rezepte (direkter Link, Quelle, Zutaten) – jedes nur einmal gespeichert, mit Ideen verknüpft, monatlich geprüft
    const data = await fetch('data/recipes.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const lib = data.recipes ?? {};
    const links = data.ideas ?? {};
    const resolve = (key) => (links[key] ?? [])
      .map((e) => (typeof e === 'string' ? { r: e } : e))
      .map((e) => {
        const r = lib[e.r];
        if (!r?.url || HIDDEN_RECIPE.has(r.status)) return null;
        const v = r.veganRecipe ? lib[r.veganRecipe] : null;
        return { ...r, key: e.r, label: e.label ?? '', choose: e.choose ?? '', optional: !!e.optional, ...(v?.url && !HIDDEN_RECIPE.has(v.status) ? { veganLink: { name: v.name, url: v.url, source: v.source ?? '' } } : {}) };
      })
      .filter(Boolean);
    for (const idea of list) {
      const rs = resolve(idea.id);
      if (rs.length) idea.recipes = rs;
      (idea.variants ?? []).forEach((v, k) => {
        const rv = resolve(`${idea.id}#${k}`);
        if (rv.length) v.recipes = rv;
      });
    }
    ideasCache = list;
  }
  return ideasCache;
}

/** Eigene Ideen des Paares, die bei Vorschlägen mitzählen. */
export function setExtraIdeas(list) {
  extraIdeas = list.filter((i) => i && i.id && Array.isArray(i.steps) && i.steps.length);
}
export const allIdeas = () => [...(ideasCache ?? []), ...extraIdeas];

export const ideaDuration = (idea) => idea.steps.reduce((sum, s) => sum + s.min, 0);

export const REACH = ['Zuhause', 'In der Stadt', 'Ausflug'];

export const MOODS = [
  ['romantisch', 'Romantisch', '💞'],
  ['gemütlich', 'Gemütlich', '🛋️'],
  ['abenteuerlich', 'Abenteuerlich', '🧭'],
  ['aktiv', 'Aktiv', '⚡'],
  ['entspannt', 'Entspannt', '🌿'],
  ['lustig', 'Lustig', '😄'],
  ['kulinarisch', 'Kulinarisch', '🍽️'],
  ['kultur', 'Kultur', '🎭'],
  ['kreativ', 'Kreativ', '🎨'],
];
export const moodLabel = (m) => MOODS.find((x) => x[0] === m)?.[1] ?? m;

/**
 * Geschmacksprofil aus euren Bewertungen: Stimmungen, Orte und Ideen,
 * die euch gefallen (positiv) oder nicht (negativ). Bewertung 1–5, neutral = 3.
 */
let preferences = {}; // { a: { moods, place, diet, budget }, b: {...} }
export function setPreferences(p) {
  preferences = p ?? {};
}

// Für wen passt eine Idee? (Einstellung des Paares: Kinder, Fernbeziehung) – Ideen mit „audience“ nur dann
let audience = [];
export function setAudience(list) {
  audience = list ?? [];
}
// Stadt oder Land (aus der Ortsdichte): Ideen mit „area“ nur dort, wo sie passen
let locality = null;
export const setLocality = (l) => (locality = l || null);
export const getLocality = () => locality;
const areaOk = (idea) => !idea.area || !locality || idea.area === locality;
let region = null; // Bundesland – für Feiertage (Läden zu)
export const setRegion = (state) => (region = state || null);

/**
 * Kann man heute noch einkaufen? Nicht sonntags, nicht an Feiertagen, nicht nach 19:30 Uhr (24./31.12. bis mittags)
 * (die meisten Läden schließen um 20 Uhr). Für spontane Ideen mit Einkauf.
 */
export function shopsOpenNow(now = new Date()) {
  if (now.getDay() === 0 || holidayOn(now, region)) return false;
  const min = now.getHours() * 60 + now.getMinutes();
  // Heiligabend und Silvester: Läden nur bis mittags
  if (now.getMonth() === 11 && [24, 31].includes(now.getDate())) return min <= 12 * 60;
  return min <= 19 * 60 + 30;
}

/** Nur am Wochenende oder Feiertag (z. B. Wochenend-Brunch)? */
function dayOk(idea, iso) {
  if (idea.days !== 'wochenende' || !iso) return true;
  const d = new Date(`${iso}T12:00:00`);
  return d.getDay() === 0 || d.getDay() === 6 || !!holidayOn(d, region);
}
/** Draußen im Sommer: erst ab einer Mindesttemperatur. */
const warmEnough = (idea, weather) => !idea.minTemp || !weather?.known || (weather.temp ?? 99) >= idea.minTemp;

/** Haben die Läden an diesem Tag geöffnet? Heute: noch genug Zeit zum Einkaufen. */
export function shopsOpenOn(iso) {
  if (iso === isoDate(today())) return shopsOpenNow();
  const d = new Date(`${iso}T12:00:00`);
  return d.getDay() !== 0 && !holidayOn(d, region);
}

/** Vollmond (± 1,5 Tage) – für Ideen, die nur bei Vollmond Sinn ergeben. */
/** Alter des Mondes in Tagen (0 = Neumond, ca. 14,8 = Vollmond). */
export function moonAge(iso) {
  const days = (new Date(`${iso}T21:00:00Z`).getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  return ((days % 29.530588853) + 29.530588853) % 29.530588853;
}
/** Um Neumond herum (± 4 Tage): dunkler Himmel, gut für Sterne. */
export const nearNewMoon = (iso) => {
  const a = moonAge(iso);
  return a <= 4 || a >= 25.5;
};
export function nearFullMoon(iso) {
  const days = (new Date(`${iso}T21:00:00Z`).getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
  const age = ((days % 29.530588853) + 29.530588853) % 29.530588853;
  return Math.abs(age - 14.77) <= 1.5;
}

/** Besondere Bedingungen einer Idee: nur bei Schnee, nur bei Vollmond. */
function needsOk(idea, ctx, weather) {
  for (const n of idea.needs ?? []) {
    if (n === 'schnee' && !(weather?.known && weather.snow)) return false;
    if (n === 'vollmond' && !nearFullMoon(ctx.date ?? isoDate(today()))) return false;
    if (n === 'neumond' && !nearNewMoon(ctx.date ?? isoDate(today()))) return false;
    if (n === 'regen' && !(weather?.known && (weather.rain ?? weather.wet))) return false;
  }
  return true;
}

export function tasteProfile(dates) {
  const moods = {};
  const ideas = {};
  const place = { drinnen: 0, draußen: 0 };
  let count = 0;
  // Angegebene Vorlieben: was beide mögen, zählt doppelt
  for (const p of Object.values(preferences)) {
    if (!p) continue;
    for (const m of p.moods ?? []) moods[m] = (moods[m] ?? 0) + 0.5;
    if (p.place in place) place[p.place] += 0.25;
    count += (p.moods?.length ?? 0) > 0 ? 1 : 0;
  }
  const prefCount = count;
  for (const d of dates) {
    const vals = Object.values(d.ratings ?? {}).filter((v) => v > 0);
    if (!vals.length) continue;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    const w = (avg - 3) / 2; // -1 … +1
    const idea = allIdeas().find((i) => i.id === d.ideaId);
    const ms = d.moods ?? idea?.moods ?? [];
    for (const m of ms) moods[m] = (moods[m] ?? 0) + w;
    const pl = d.place ?? idea?.place;
    if (pl in place) place[pl] += w * 0.5;
    if (d.ideaId) ideas[d.ideaId] = avg;
    count++;
  }
  return { moods, ideas, place, count, prefCount };
}

function tasteScore(idea, profile) {
  if (!profile?.count) return 0;
  let s = 0;
  for (const m of idea.moods ?? []) s += (profile.moods[m] ?? 0) * 0.45;
  s += (profile.place[idea.place] ?? 0) * 0.3;
  return s;
}

/** Empfehlungen, die euch nach euren Bewertungen gefallen könnten – mit Begründung. */
// Draußen-Ideen, die auch bei Kälte schön sind (dann mit „Warm anziehen“)
const COLD_OK = new Set(['nachtspaziergang', 'nachtwaechter']);
/**
 * Draußen-Ideen in drei Gruppen (Feld „outdoor“ in ideas.json):
 * 'hell' – nur bei Tageslicht und mildem Wetter (Picknick, Dachterrasse)
 * 'dunkel' – auch im Dunkeln schön (Nachtspaziergang, Sterne schauen)
 * 'kalt' – gerade bei Kälte schön (Weihnachtsmarkt, Eisstockschießen)
 */
export const outdoorKind = (idea) => (idea.place === 'draußen' ? idea.outdoor ?? 'hell' : null);

/**
 * Passt die Idee heute Abend? Draußen nur, wenn es zur Gruppe passt:
 * hell → beginnt vor Sonnenuntergang, trocken, mindestens 12 °C;
 * dunkel → trocken, mindestens 8 °C (bzw. klar, wenn nötig);
 * kalt → kein Regen (Schnee ist okay).
 * Ohne Vorhersage bleiben nur Winter-Ideen in ihrer Saison.
 */
export function eveningFit(idea, { date, weather, sunset = null } = {}) {
  const iso = date ?? isoDate(today());
  if (!inSeason(idea, iso) || !dayOk(idea, iso) || !warmEnough(idea, weather)) return false;
  if (!areaOk(idea)) return false;
  if (idea.prep || idea.hoursUnsure || (idea.audience && !audience.includes(idea.audience)) || (idea.space && !audience.includes(idea.space)) || !needsOk(idea, { date: iso }, weather)) return false;
  if (idea.shop && iso === isoDate(today()) && !shopsOpenNow()) return false;
  if (idea.needsShops && !shopsOpenOn(iso)) return false;
  if (idea.needsClear && !(weather?.known && weather.clear)) return false;
  // Sterne & Co.: frühestens eine Stunde nach Sonnenuntergang
  if (idea.afterSunset && sunset != null) {
    const [h, m] = (idea.start?.abend ?? '20:00').split(':').map(Number);
    if (h * 60 + m < sunset + idea.afterSunset) return false;
  }
  const kind = outdoorKind(idea);
  if (!kind) return true;
  if (idea.needs?.includes('regen')) return true; // Regenspaziergang: gerade bei Regen
  const known = weather?.known;
  const rain = known && (weather.rain ?? weather.wet);
  if (kind === 'kalt') return !rain;
  if (!known || weather.wet) return false;
  if (kind === 'dunkel') return (weather.temp ?? 0) >= 8 && (!idea.needsClear || weather.clear);
  const [h, m] = (idea.start?.abend ?? '18:30').split(':').map(Number);
  return sunset != null && h * 60 + m < sunset && (weather.temp ?? 0) >= 12 && (!idea.needsClear || weather.clear);
}

/**
 * Passt eine Idee zu Jahreszeit und Wetter? Gibt false (raus), true oder 'warm' (passt, aber warm anziehen) zurück.
 * Ohne Wettervorhersage gilt November bis März als kalt.
 */
export function weatherFit(idea, { date, weather } = {}) {
  const iso = date ?? isoDate(today());
  if (!inSeason(idea, iso) || !areaOk(idea) || !dayOk(idea, iso) || !warmEnough(idea, weather)) return false;
  if ((idea.audience && !audience.includes(idea.audience)) || (idea.space && !audience.includes(idea.space)) || !needsOk(idea, { date: iso }, weather)) return false;
  if (idea.place !== 'draußen') return true;
  const m = Number(iso.slice(5, 7));
  const wet = weather?.known && weather.wet && !(idea.outdoor === 'kalt' && weather.snow);
  const cold = weather?.known ? weather.cold || (weather.temp != null && weather.temp < 8) : m >= 11 || m <= 3;
  if (wet && !idea.needs?.includes('regen')) return false;
  if (cold) return COLD_OK.has(idea.id) || ['kalt', 'dunkel'].includes(idea.outdoor) || (idea.season && inSeason(idea, iso)) ? 'warm' : false;
  return true;
}

export function recommend(dates, count = 3, opts = {}) {
  const profile = tasteProfile(dates);
  if (!profile.count) return [];
  const done = new Set(dates.map((d) => d.ideaId));
  const liked = Object.entries(profile.moods).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([m]) => m);
  return allIdeas()
    .filter((i) => !done.has(i.id))
    .filter((i) => weatherFit(i, opts) !== false)
    .map((i) => ({ idea: i, score: tasteScore(i, profile) + Math.random() * 0.15 }))
    .filter((x) => x.score > 0.1)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(({ idea }) => {
      const shared = (idea.moods ?? []).filter((m) => liked.includes(m));
      const best = dates
        .filter((d) => Object.values(d.ratings ?? {}).some((v) => v >= 4))
        .find((d) => (d.moods ?? allIdeas().find((i) => i.id === d.ideaId)?.moods ?? []).some((m) => shared.includes(m)));
      const reason = best?.title ? `Weil euch „${best.title}“ gefallen hat` : shared.length ? `Passt zu euren Vorlieben: ${shared.slice(0, 2).map(moodLabel).join(' & ').toLowerCase()}` : 'Passt zu euren Bewertungen';
      return { idea, reason, warm: weatherFit(idea, opts) === 'warm' };
    });
}

/** Passt die Idee grundsätzlich zu den Eingaben? */
/** 1. Advent: der vierte Sonntag vor dem 25. Dezember. */
export function firstAdvent(year) {
  const xmas = new Date(year, 11, 25);
  const d = new Date(year, 11, 25 - (xmas.getDay() || 7) - 21);
  return `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Hat die Idee ein Zeitfenster (Saison)? */
export const isSeasonal = (idea) => !!(idea.season || idea.seasonKey);
const isoOf = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const shift = (iso, days) => {
  const dt = new Date(`${iso}T12:00:00`);
  dt.setDate(dt.getDate() + days);
  return isoOf(dt);
};
/** Ostersonntag (Gauß/Meeus) – Grundlage für Fasching und Ostern. */
export function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return isoOf(new Date(year, month - 1, day));
}
/** Bewegliche Zeitfenster, jedes Jahr neu berechnet: [von, bis] als Datum. */
export function movableWindow(key, year) {
  if (key === 'advent') return [firstAdvent(year), `${year}-12-24`];
  if (key === 'fasching') return [`${year}-01-07`, shift(easter(year), -46)]; // bis Aschermittwoch
  if (key === 'ostern') return [shift(easter(year), -21), shift(easter(year), 1)]; // ca. 3 Wochen vorher bis Ostermontag
  if (key === 'zeitumstellung') {
    const last = new Date(year, 9, 31);
    const sunday = isoOf(new Date(year, 9, 31 - last.getDay()));
    return [shift(sunday, -2), sunday]; // letztes Oktoberwochenende (Fr–So)
  }
  return null;
}
export function inSeason(idea, iso) {
  if (!iso) return true;
  if (idea.seasonKey) {
    const w = movableWindow(idea.seasonKey, Number(iso.slice(0, 4)));
    if (w && !(iso >= w[0] && iso <= w[1])) return false;
  }
  if (idea.notIn) {
    const w = movableWindow(idea.notIn, Number(iso.slice(0, 4)));
    if (w && iso >= w[0] && iso <= w[1]) return false; // z. B. Kekse backen nicht im Advent (dafür gibt es das Plätzchen-Duell)
  }
  if (!idea.season) return true;
  const md = iso.slice(5);
  const [from, to] = idea.season;
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

function fits(idea, ctx, weather, useMood = true) {
  if (!inSeason(idea, ctx.date) || !dayOk(idea, ctx.date) || !warmEnough(idea, weather)) return false;
  if (idea.audience && !audience.includes(idea.audience)) return false;
  if (idea.space && !audience.includes(idea.space)) return false; // z. B. nur mit Balkon oder Garten
  if (!areaOk(idea)) return false; // z. B. keine Radrunde übers Land mitten in der Stadt
  // Braucht Vorbereitung (Material): nicht für heute spontan, nur für später
  if (idea.prep && ctx.date === isoDate(today())) return false;
  // Braucht Einkauf: heute nur, solange die Läden offen haben
  if (idea.shop && ctx.date === isoDate(today()) && !shopsOpenNow()) return false;
  if (!needsOk(idea, ctx, weather)) return false;
  if (availability && availability(idea, ctx) === false) return false;
  if (useMood && ctx.mood && !(idea.moods ?? []).includes(ctx.mood)) return false;
  if (useMood && ctx.moods?.length && !(idea.moods ?? []).some((m) => ctx.moods.includes(m))) return false;
  if (ctx.placePref && idea.place !== ctx.placePref) return false;
  if (idea.cost > ctx.budget) return false;
  if (idea.reach > ctx.reach) return false;
  if (idea.out && ctx.reach === 0 && ctx.homeOnly !== false) return false; // „kurz raus“ – nicht, wenn ihr zuhause bleiben wollt
  if (idea.needsShops && ctx.date && !shopsOpenOn(ctx.date)) return false;
  if (!idea.times.includes(ctx.daytime)) return false;
  if (weather?.known) {
    if (weather.wet && idea.place === 'draußen' && !(idea.outdoor === 'kalt' && weather.snow) && !idea.needs?.includes('regen')) return false; // bei Regen nur drinnen
    if (idea.needsClear && !weather.clear) return false;
  }
  return true;
}

/**
 * Wünsche aus der Paar-Umfrage zusammenführen: gemeinsamer Tag, Tageszeit, Budget, Entfernung, Stimmung.
 * answers: { a: {...}, b: {...} } mit days[], daytime ('tag'|'abend'|'beides'), moods[], place ('drinnen'|'draußen'|'egal'), budget, reach.
 */
export function combineWishes(answers) {
  const A = answers.a ?? {};
  const B = answers.b ?? {};
  const both = (A.days ?? []).filter((d) => (B.days ?? []).includes(d)).sort();
  const dt = (x, y) => (x === y ? (x === 'beides' ? 'abend' : x) : x === 'beides' ? y : y === 'beides' ? x : null);
  const daytime = dt(A.daytime ?? 'beides', B.daytime ?? 'beides');
  const moodsBoth = (A.moods ?? []).filter((m) => (B.moods ?? []).includes(m));
  const moods = [...new Set([...(A.moods ?? []), ...(B.moods ?? [])])];
  const placePref = A.place && A.place === B.place && A.place !== 'egal' ? A.place : null;
  return {
    date: both[0] ?? null,
    commonDays: both,
    daytime: daytime ?? 'abend',
    daytimeConflict: !daytime,
    budget: Math.min(A.budget ?? 200, B.budget ?? 200),
    reach: Math.min(A.reach ?? 2, B.reach ?? 2),
    moods: moodsBoth.length ? moodsBoth : moods,
    moodsBoth,
    placePref,
  };
}

function score(idea, ctx, weather, recent, profile) {
  let s = Math.random() * 0.8 + tasteScore(idea, profile) + learnScore(idea, { date: ctx.date, weather }).score;
  if (ctx.moods?.length) s += 0.35 * (idea.moods ?? []).filter((m) => ctx.moods.includes(m)).length;
  if (ctx.moodsBoth?.length) s += 0.4 * (idea.moods ?? []).filter((m) => ctx.moodsBoth.includes(m)).length;
  if (idea.rating?.avg) s += (idea.rating.avg - 3) * 0.15; // Community-Bewertung
  if (ctx.special) s += idea.special ? 1.5 : 0;
  else if (idea.special) s -= 0.6; // Besonderes für besondere Tage aufheben
  if (idea.reach === ctx.reach) s += 0.4; // gewählte Entfernung bevorzugen
  if (weather?.known && idea.place === 'draußen') {
    if (weather.cold) s += idea.outdoor === 'kalt' ? 0.8 : -0.7;
    else if (weather.clear && weather.temp >= 15) s += 0.6;
  }
  if (ctx.budget > 0) s += 0.3 * (idea.cost / ctx.budget); // Budget sinnvoll nutzen
  if (recent.has(idea.id)) s -= 1.2; // Wiederholungen vermeiden
  if (idea.custom) s += 0.35; // eigene Ideen etwas bevorzugen
  return s;
}

/**
 * In der Saison ist etwa jeder 3. „Immer möglich“-Vorschlag saisonal (Advent, Sommer …),
 * solange es passende saisonale Ideen gibt. Außerhalb des Zeitfensters fallen sie ohnehin raus.
 */
export function seasonMix(list) {
  const seasonal = list.filter((i) => i.always && isSeasonal(i));
  if (!seasonal.length) return list;
  const rest = list.filter((i) => !seasonal.includes(i));
  const out = [];
  let alwaysCount = 0;
  while (rest.length || seasonal.length) {
    const next = rest[0];
    if (next?.always && (alwaysCount + 1) % 3 === 0 && seasonal.length) out.push(seasonal.shift());
    else if (next) out.push(rest.shift());
    else out.push(seasonal.shift());
    if (out.at(-1).always) alwaysCount++;
  }
  return out;
}

/**
 * Bis zu `count` Vorschläge. `exclude` sind bereits gezeigte Ideen (für „Andere Ideen“).
 * Gibt { ideas, exhausted } zurück; exhausted = alle passenden schon gezeigt.
 */
export async function suggest(ctx, weather, { exclude = new Set(), recentIds = [], count = 3, dates = [] } = {}) {
  await loadIdeas();
  const all = allIdeas();
  const recent = new Set(recentIds);
  const profile = tasteProfile(dates);
  let pool = all.filter((i) => fits(i, ctx, weather));
  let moodRelaxed = false;
  if (!pool.length && (ctx.mood || ctx.moods?.length || ctx.placePref)) {
    ctx = { ...ctx, placePref: null };
    pool = all.filter((i) => fits(i, ctx, weather, false));
    moodRelaxed = pool.length > 0;
  }
  let fresh = pool.filter((i) => !exclude.has(i.id));
  const exhausted = fresh.length === 0 && pool.length > 0;
  if (exhausted) fresh = pool;
  const ranked = fresh
    .map((i) => ({ i, s: score(i, ctx, weather, recent, profile) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.i);
  const ideas = seasonMix(ranked).slice(0, count);
  return { ideas, exhausted, poolSize: pool.length, moodRelaxed };
}

/** Wann geht’s los? */
export function defaultStart(idea, daytime) {
  return idea.start?.[daytime] ?? (daytime === 'abend' ? '18:30' : '14:00');
}

const mapsSearch = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

/** Links für eine Station (Ortssuche und/oder Webseite). */
export function stepLinks(step, idea, opts) {
  const { city, vegan } = opts;
  const links = [];
  if (step.place) {
    links.push({ href: step.place.website || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(step.place.name + ' ' + (step.place.street ?? ''))}`, label: step.place.website ? 'Webseite' : 'Auf der Karte' });
    links.push({ href: `https://www.google.com/maps/dir/?api=1&destination=${step.place.lat},${step.place.lon}`, label: 'Route' });
    const q = encodeURIComponent(`${step.place.name} ${step.place.street ?? ''} ${step.place.city ?? opts.city ?? ''}`.trim());
    links.push({ href: `https://www.google.com/maps/search/?api=1&query=${q}`, label: 'Google-Bewertungen' });
    if (step.food) links.push({ href: `https://www.opentable.de/s?covers=2&term=${encodeURIComponent(`${step.place.name} ${step.place.city ?? opts.city ?? ''}`.trim())}`, label: 'Reservieren' });
    return links;
  }
  if (step.q) {
    const q = `${vegan && step.food ? 'vegan ' : ''}${step.q}${city ? ' ' + city : ''}`;
    links.push({ href: mapsSearch(q), label: step.book ? 'Orte & buchen' : 'Orte finden' });
  }
  if (step.url) links.push({ href: step.url, label: step.q ? 'Webseite' : step.book ? 'Buchen' : 'Webseite' });
  return links;
}

/** Zutaten genau wie im Rezept – vegane Varianten werden nie selbst abgeleitet (dafür veganNote/veganRecipe). */
export function ingredientsFor(recipe) {
  return (recipe?.ingredients ?? []).map((x) => (typeof x === 'string' ? x : x?.std ?? '')).filter(Boolean);
}

/** Fertiger Plan, wie er gespeichert und angezeigt wird. */
export function buildPlan(idea, { date, daytime, start }, settings, weather) {
  const opts = { city: settings.city, vegan: settings.vegan };
  let t = start || defaultStart(idea, daytime);
  const steps = idea.steps.map((s) => {
    const step = { time: t, title: s.t, min: s.min, note: s.note ?? '', links: stepLinks(s, idea, opts) };
    if (s.place) step.place = { name: s.place.name, hours: s.place.hours ?? '', price: s.place.price?.text ?? '', street: s.place.street ?? '', lat: s.place.lat, lon: s.place.lon, website: s.place.website ?? '', image: s.place.image ?? '', category: s.place.category ?? '' };
    t = addMinutes(t, s.min);
    return step;
  });
  return {
    ideaId: idea.id,
    title: idea.title,
    format: idea.format ?? '',
    tagline: !!idea.always,
    ...(idea.twist ? { twist: idea.twist } : {}),
    ...(idea.tip ? { tip: idea.tip } : {}),
    ...(idea.noalc ? { noalc: idea.noalc } : {}),
    ...(idea.shop?.length && (idea.always || idea.keepShop || idea.recipes?.length) ? { shop: idea.shop } : {}),
    ...(idea.ready?.length ? { ready: idea.ready } : {}),
    ...(idea.extraLinks?.length ? { links: idea.extraLinks } : {}),
    ...(idea.ownRecipe ? { ownRecipe: idea.ownRecipe } : {}),
    subtitle: idea.subtitle ?? '',
    emoji: idea.emoji,
    teaser: idea.teaser,
    place: idea.place,
    moods: idea.moods ?? [],
    communityId: idea.communityId ?? null,
    cost: idea.cost,
    duration: ideaDuration(idea),
    date,
    daytime,
    start: steps[0].time,
    end: t,
    steps,
    // Mehrere Rezepte möglich (Teig + Belag, „sucht euch eins aus“, optional)
    ...(idea.recipes?.length ? { recipes: idea.recipes.map((r) => ({ name: r.name, url: r.url ?? '', source: r.source ?? '', servings: r.servings ?? '', scaled: r.scaled !== false, label: r.label ?? '', choose: r.choose ?? '', optional: !!r.optional, note: r.note ?? '', ingredients: ingredientsFor(r), ...(r.vegan ? { vegan: true } : {}), ...(r.veganNote ? { veganNote: r.veganNote } : {}), ...(r.veganLink ? { veganLink: r.veganLink } : {}) })) } : {}),
    todos: idea.steps.filter((s) => s.todo).map((s) => s.todo),
    weather: weather?.known ? { icon: weather.icon, label: weather.label, temp: weather.temp } : null,
  };
}

/** Kalenderdatei (.ics) für Handy-Kalender. */
export function toICS(plan) {
  const dt = (iso, hhmm) => `${iso.replaceAll('-', '')}T${hhmm.replace(':', '')}00`;
  const escTxt = (s) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\n/g, '\\n');
  // Endet das Date nach Mitternacht, liegt das Ende am Folgetag.
  let endDate = plan.date;
  if (plan.end < plan.start) {
    const d = parseISO(plan.date);
    d.setDate(d.getDate() + 1);
    endDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const desc = plan.steps
    .map((s) => `${s.time} ${s.title}${s.links[0] ? ' – ' + s.links[0].href : ''}`)
    .join('\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Datewell//DE',
    'BEGIN:VEVENT',
    `UID:${plan.id || plan.ideaId}-${plan.date}@dately`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${dt(plan.date, plan.start)}`,
    `DTEND:${dt(endDate, plan.end)}`,
    `SUMMARY:${escTxt(`${plan.emoji} Date: ${plan.title}`)}`,
    `DESCRIPTION:${escTxt(desc)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT3H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escTxt('Gleich ist Date-Zeit!')}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/** Ist ein Date „fällig“? (Rhythmus-Erinnerung) */
/**
 * Stand des Monats. „Date fällig“ erst in der letzten Woche des Monats,
 * wenn noch Dates fehlen und keines mehr geplant ist – vorher nur dezent „Noch offen“.
 */
/**
 * Stand eines Dates: 'planned' (noch nicht vorbei), 'open' (vorbei, noch nicht bestätigt),
 * 'done' (bewertet/bestätigt – oder ohne Antwort nach 3 Tagen), 'failed' („Hat leider nicht geklappt“).
 */
export function dateState(d, now = new Date()) {
  if (d.failed) return 'failed';
  const nowIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const over = d.date < nowIso || (d.date === nowIso && !!d.end && d.end > (d.start ?? '') && hhmm >= d.end);
  if (!over) return 'planned';
  if (d.confirmed || Object.values(d.ratings ?? {}).some((v) => v > 0)) return 'done';
  return daysBetween(parseISO(d.date), parseISO(nowIso)) >= 3 ? 'done' : 'open';
}

export function rhythmStatus(dates, perMonth, now = today()) {
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const inMonth = dates.filter((d) => d.date.startsWith(ym)).map((d) => ({ d, st: dateState(d, now) }));
  // Nur stattgefundene (bestätigte) Dates zählen – geplante noch nicht
  const thisMonth = inMonth.filter((x) => x.st === 'done').length;
  const planned = inMonth.filter((x) => x.st === 'planned').map((x) => x.d).sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')));
  const awaiting = inMonth.filter((x) => x.st === 'open').map((x) => x.d);
  const goal = Math.max(1, perMonth);
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  const done = thisMonth >= goal;
  const due = !done && !planned.length && !awaiting.length && daysLeft < 7;
  const past = dates.filter((d) => !d.failed && parseISO(d.date) < now).map((d) => parseISO(d.date));
  const last = past.length ? new Date(Math.max(...past)) : null;
  return { thisMonth, goal, due, done, planned, awaiting, open: !done && !due, daysLeft, sinceLast: last ? daysBetween(last, now) : null };
}
