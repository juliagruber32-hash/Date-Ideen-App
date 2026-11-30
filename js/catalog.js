// Orte-Katalog: vorbereitete Dateien mit date-tauglichen Orten aus OpenStreetMap, pro Region in Kacheln
// (ca. 25 × 25 km). Wird wöchentlich neu gebaut (tools/katalog, GitHub Actions) und mit der Webseite ausgeliefert.
// Gibt es für eine Gegend keinen Katalog (z. B. im Ausland), sucht die App wie bisher live.
// Daten: © OpenStreetMap-Mitwirkende, ODbL.
import { CATEGORIES, FILTER_RE, categoryById, matchesFilter, toPlace } from './places.js';

const BASE = new URL('../katalog/', import.meta.url).href;
export const CATALOG_ATTRIBUTION = '© OpenStreetMap-Mitwirkende';

/** Bedingung für „osmium tags-filter“ zu einem Overpass-Filter – oder null, wenn er nur über den Namen geht. */
const TOO_BROAD = new Set(['shop', 'amenity', 'leisure', 'tourism', 'building', 'sport', 'name', 'craft', 'historic']);
const COMMON = ['amenity', 'leisure', 'tourism', 'shop'];
export function osmCondition(filter) {
  const conds = [...filter.matchAll(FILTER_RE)].map(([, key, op, val]) => ({ key, op, val })).filter((x) => x.key !== 'name');
  const exact = conds.find((x) => x.op === '=' && !COMMON.includes(x.key)) ?? conds.find((x) => x.op === '=');
  if (exact) return `nwr/${exact.key}=${exact.val}`;
  const list = conds.find((x) => x.op === '~' && /^\^?\(?[\w:|-]+\)?\$?$/.test(x.val));
  if (list) return `nwr/${list.key}=${list.val.replace(/[\^$()]/g, '').split('|').join(',')}`;
  const any = conds.find((x) => !x.op && !TOO_BROAD.has(x.key));
  return any ? `nwr/${any.key}` : null;
}
/** Kann der Katalog diese Ortsart vollständig liefern? (Arten, die nur am Namen erkennbar sind, sucht die App live.) */
let inCatalog = null; // erst beim ersten Aufruf berechnen (places.js und catalog.js importieren sich gegenseitig)
export function catalogHas(catId) {
  inCatalog ??= new Map(CATEGORIES.map((c) => [c.id, c.filters.length > 0 && c.filters.every((f) => osmCondition(f))]));
  return !!inCatalog.get(catId);
}

let indexP = null;
let indexAt = 0;
/** Inhaltsverzeichnis (welche Kacheln es gibt). Null, wenn kein Katalog ausgeliefert wird. */
export function catalogIndex() {
  if (!indexP || Date.now() - indexAt > 6 * 3600 * 1000) {
    indexAt = Date.now();
    indexP = fetch(`${BASE}index.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return indexP;
}

const tiles = new Map();
function loadTile(country, key) {
  const k = `${country}/${key}`;
  if (!tiles.has(k)) {
    tiles.set(k, fetch(`${BASE}${country}/${key}.json`).then((r) => (r.ok ? r.json() : [])).catch(() => {
      tiles.delete(k);
      return [];
    }));
  }
  return tiles.get(k);
}

/** Kacheln, die einen Umkreis abdecken. */
function keysAround(center, radiusM, per) {
  const dLat = radiusM / 111000;
  const dLon = radiusM / (111000 * Math.cos((center.lat * Math.PI) / 180));
  const out = [];
  for (let a = Math.floor((center.lat - dLat) * per); a <= Math.floor((center.lat + dLat) * per); a++) {
    for (let b = Math.floor((center.lon - dLon) * per); b <= Math.floor((center.lon + dLon) * per); b++) out.push(`${a}_${b}`);
  }
  return out;
}

/** Zeilen aus dem Katalog im Umkreis – oder null, wenn die Gegend nicht im Katalog liegt. */
async function rowsAround(center, radiusM) {
  const idx = await catalogIndex();
  if (!idx?.tiles) return null;
  // Liegt der Mittelpunkt im Katalog-Gebiet? (eigene Kachel oder eine direkt daneben)
  const near = keysAround(center, 1, idx.tile).concat(keysAround(center, 30000, idx.tile));
  if (!near.some((k) => idx.tiles[k])) return null;
  const keys = keysAround(center, Math.min(radiusM, 120000), idx.tile).filter((k) => idx.tiles[k]);
  return (await Promise.all(keys.map((k) => loadTile(idx.country, k)))).flat();
}

const elOf = (row) => {
  const m = String(row[0]).match(/^(node|way|relation)(\d+)$/);
  return { type: m?.[1] ?? 'node', id: m?.[2] ?? row[0], lat: row[1], lon: row[2], tags: row[4] };
};

/**
 * Orte mehrerer Ortsarten im Umkreis, gruppiert und nach Entfernung sortiert.
 * null = Gegend nicht im Katalog (dann live suchen). extra: zusätzliche Filter (z. B. Küche).
 */
export async function catalogSearch(catIds, center, radiusM, { limit = 40, extra = null } = {}) {
  const rows = await rowsAround(center, radiusM);
  if (!rows) return null;
  const groups = Object.fromEntries(catIds.map((id) => [id, []]));
  const want = new Set(catIds);
  const seen = new Set();
  for (const row of rows) {
    const cats = row[3].split(',').filter((c) => want.has(c));
    if (!cats.length) continue;
    if (extra && !extra.some((f) => matchesFilter(row[4], f))) continue;
    const el = elOf(row);
    for (const id of cats) {
      const p = toPlace(el, categoryById(id), center);
      if (!p || p.km * 1000 > radiusM || seen.has(`${id}|${p.name}|${p.street}`)) continue;
      seen.add(`${id}|${p.name}|${p.street}`);
      p.source = 'katalog';
      groups[id].push(p);
    }
  }
  for (const id of catIds) groups[id] = groups[id].sort((a, b) => a.km - b.km).slice(0, limit);
  return groups;
}

/**
 * Wie dicht ist die Gegend? Anzahl Orte im Katalog im Umkreis (Standard 1,5 km).
 * null = Gegend nicht im Katalog.
 */
export async function catalogDensity(center, radiusM = 1500) {
  const rows = await rowsAround(center, radiusM);
  if (!rows) return null;
  const R = 6371000;
  const rad = Math.PI / 180;
  let n = 0;
  for (const row of rows) {
    const dLat = (row[1] - center.lat) * rad;
    const dLon = (row[2] - center.lon) * rad * Math.cos(center.lat * rad);
    if (Math.sqrt(dLat * dLat + dLon * dLon) * R <= radiusM) n++;
  }
  return n;
}
/** Stadt oder Land? 'stadt' / 'land' / null (dazwischen oder unbekannt). */
export async function localityOf(center) {
  const n = await catalogDensity(center, 1500).catch(() => null);
  if (n == null) return null;
  return n >= 200 ? 'stadt' : n <= 20 ? 'land' : null;
}

/** Orte, deren Name den Suchbegriff enthält (alle Ortsarten). null = Gegend nicht im Katalog. */
export async function catalogByName(term, center, radiusM) {
  const rows = await rowsAround(center, radiusM);
  if (!rows) return null;
  const t = term.toLowerCase();
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const name = String(row[4].name ?? row[4]['xmas:name'] ?? '');
    if (!name.toLowerCase().includes(t)) continue;
    const id = row[3].split(',')[0];
    const p = toPlace(elOf(row), categoryById(id), center);
    if (!p || p.km * 1000 > radiusM || seen.has(p.name + p.street)) continue;
    seen.add(p.name + p.street);
    p.source = 'katalog';
    out.push(p);
  }
  return out.sort((a, b) => a.km - b.km).slice(0, 30);
}
