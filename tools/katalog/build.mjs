// Baut den Orte-Katalog aus OpenStreetMap-Daten: date-taugliche Orte, aufgeteilt in Kacheln (ca. 25 × 25 km).
// Eingabe: GeoJSON-Zeilen von „osmium export -f geojsonseq -a type,id“ (Datei oder stdin).
//   node tools/katalog/build.mjs <eingabe.geojsonseq> <ausgabe-ordner> [land]
// Ausgabe: <ausgabe>/index.json und <ausgabe>/<land>/<kachel>.json
// Daten: © OpenStreetMap-Mitwirkende, Lizenz ODbL (https://www.openstreetmap.org/copyright)
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { categoriesOf, toPlace, categoryById } from '../../js/places.js';

const [, , input = '-', outDir = 'dist/katalog', country = 'de'] = process.argv;
export const TILE = 4; // 1/4 Grad je Kachel
export const tileKey = (lat, lon) => `${Math.floor(lat * TILE)}_${Math.floor(lon * TILE)}`;

// Nur diese Merkmale werden gespeichert (alles, was die App für Anzeige, Öffnungszeiten und Einordnung braucht)
const KEEP = [
  'name', 'opening_hours', 'addr:street', 'addr:housenumber', 'addr:city', 'website', 'contact:website', 'url',
  'cuisine', 'diet:vegan', 'diet:vegetarian', 'reservation', 'reservation:url', 'contact:opentable',
  'image', 'wikidata', 'wikipedia', 'wikimedia_commons', 'charge', 'fee', 'fee:amount', 'food', 'kitchen',
  'amenity', 'tourism', 'leisure', 'shop', 'sport', 'craft', 'historic', 'natural',
  'drink:wine', 'bar', 'cocktails', 'live_music', 'rooftop', 'brunch', 'microbrewery', 'beer_garden', 'open_air', 'cinema:type', 'garden:type',
  'xmas:feature', 'xmas:name', 'xmas:opening_hours', 'xmas:url', 'xmas:day_date', 'xmas:location',
  'christmas:name', 'christmas:opening_hours', 'christmas:website', 'christmas:event', 'theatre:genre', 'min_age',
];

/** Mittelpunkt einer GeoJSON-Geometrie (für Flächen: Mittel der Punkte des äußeren Rings). */
function center(geom) {
  if (!geom) return null;
  if (geom.type === 'Point') return { lon: geom.coordinates[0], lat: geom.coordinates[1] };
  const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.type === 'MultiPolygon' ? geom.coordinates[0][0] : geom.type === 'LineString' ? geom.coordinates : null;
  if (!ring?.length) return null;
  let x = 0;
  let y = 0;
  for (const [lo, la] of ring) {
    x += lo;
    y += la;
  }
  return { lon: x / ring.length, lat: y / ring.length };
}
const r5 = (n) => Math.round(n * 1e5) / 1e5;

export function recordOf(feature) {
  const p = feature.properties ?? {};
  const tags = Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('@')));
  const cats = categoriesOf(tags).filter((c) => c !== 'ort');
  if (!cats.length) return null;
  const c = center(feature.geometry);
  if (!c) return null;
  const type = String(p['@type'] ?? 'node')[0] === 'w' ? 'way' : String(p['@type'] ?? 'node')[0] === 'r' ? 'relation' : 'node';
  const el = { type, id: p['@id'], lat: c.lat, lon: c.lon, tags };
  // Dieselben Regeln wie in der App: ohne Namen, Kinderangebote, Vereinsheime & Co. fallen raus
  const ok = cats.filter((id) => toPlace(el, categoryById(id), c));
  if (!ok.length) return null;
  const kept = Object.fromEntries(KEEP.filter((k) => tags[k] != null).map((k) => [k, String(tags[k]).slice(0, 300)]));
  return { key: tileKey(c.lat, c.lon), row: [`${type}${p['@id']}`, r5(c.lat), r5(c.lon), ok.join(','), kept] };
}

async function main() {
  const rl = createInterface({ input: input === '-' ? process.stdin : createReadStream(input), crlfDelay: Infinity });
  const tiles = new Map();
  let read = 0;
  let kept = 0;
  for await (let line of rl) {
    line = line.replace(/^\x1e/, '').trim(); // GeoJSONSeq: Zeilen beginnen ggf. mit RS
    if (!line) continue;
    read++;
    let f;
    try {
      f = JSON.parse(line);
    } catch {
      continue;
    }
    const r = recordOf(f);
    if (!r) continue;
    kept++;
    if (!tiles.has(r.key)) tiles.set(r.key, []);
    tiles.get(r.key).push(r.row);
  }
  mkdirSync(join(outDir, country), { recursive: true });
  const index = {};
  let bytes = 0;
  for (const [key, rows] of tiles) {
    const text = JSON.stringify(rows);
    bytes += text.length;
    writeFileSync(join(outDir, country, `${key}.json`), text);
    index[key] = rows.length;
  }
  const meta = {
    version: 1,
    built: new Date().toISOString(),
    country,
    tile: TILE,
    source: 'OpenStreetMap',
    attribution: '© OpenStreetMap-Mitwirkende',
    license: 'ODbL 1.0 – https://www.openstreetmap.org/copyright',
    tiles: index,
  };
  writeFileSync(join(outDir, 'index.json'), JSON.stringify(meta));
  console.log(`Gelesen: ${read} · im Katalog: ${kept} Orte · ${tiles.size} Kacheln · ${(bytes / 1e6).toFixed(1)} MB`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
