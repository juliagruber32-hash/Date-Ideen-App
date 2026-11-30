// @ts-nocheck – bewusst ohne Typen, damit die Funktion auch im Supabase-Editor ohne Zusatzschritte läuft
// Datewell – Server-Funktion „places“ (Supabase Edge Function)
//
// Holt Orte (OpenStreetMap über Overpass/Nominatim) und Google-Daten (Bewertungen, Fotos, Öffnungszeiten)
// auf dem Server, merkt sie sich 7 Tage in der Tabelle place_cache und gibt sie an die App weiter.
// Vorteile: schnell für alle (ein Abruf pro Region), keine gesperrten Kartenserver im Handy,
// Google-Schlüssel bleibt geheim, Tageslimit gegen Kostenüberraschungen.
//
// Geheimnisse (Supabase → Edge Functions → Secrets):
//   GOOGLE_PLACES_KEY   – Google-Places-Schlüssel (optional)
//   GOOGLE_DAILY_LIMIT  – max. Google-Abfragen pro Tag (optional, Standard 30 ≈ 930 im Monat,
//                         unter dem kostenlosen Kontingent von 1.000 Bewertungs-Abfragen pro Monat)
//   APP_ORIGIN          – Webseite der App (optional, Standard https://juliagruber32-hash.github.io)
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit.

const env = (k, d = '') => (globalThis.Deno?.env.get(k) ?? d);
const SUPABASE_URL = env('SUPABASE_URL');
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');
const GOOGLE_KEY = env('GOOGLE_PLACES_KEY');
const TICKETMASTER_KEY = env('TICKETMASTER_KEY'); // Veranstaltungen – der Schlüssel bleibt auf dem Server
const DAILY_LIMIT = Number(env('GOOGLE_DAILY_LIMIT', '30')) || 30;
const APP_ORIGIN = env('APP_ORIGIN', 'https://juliagruber32-hash.github.io');
const TTL_MS = 7 * 24 * 3600 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/* ------------------------------------------------------------ Hilfen */

async function sha(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function rest(path, init = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : true;
}

async function cacheGet(key) {
  const rows = await rest(`place_cache?key=eq.${encodeURIComponent(key)}&select=data,created_at`).catch(() => null);
  const row = rows?.[0];
  const ttl = /^tm\|/.test(key) ? 3 * 3600 * 1000 : TTL_MS;
  if (!row || Date.now() - new Date(row.created_at).getTime() > ttl) return undefined;
  return row.data;
}

async function cachePut(key, data) {
  await rest('place_cache', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ key, data, created_at: new Date().toISOString() }),
  }).catch(() => null);
}

/** Zählt eine Google-Abfrage; false, wenn das Tageslimit erreicht ist. */
async function googleTake() {
  const ok = await rest('rpc/google_take', { method: 'POST', body: JSON.stringify({ lim: DAILY_LIMIT }) }).catch(() => null);
  return ok === true; // kann nicht gezählt werden → sicherheitshalber keine Google-Abfrage (Freikontingent)
}

/** Ist die Anfrage von einem angemeldeten Datewell-Konto? */
// Test-Zugang für automatische Prüfungen: nur Ortssuche, keine Nutzerdaten. Aus, solange PLACES_TEST_KEY fehlt.
const TEST_KEY = env('PLACES_TEST_KEY');
const TEST_ACTIONS = new Set(['status', 'overpass', 'nominatim', 'events', 'google_details']);
const isTestCall = (req) => TEST_KEY.length >= 24 && req.headers.get('x-test-key') === TEST_KEY;

async function signedIn(req) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || !SUPABASE_URL) return false;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY || token, Authorization: `Bearer ${token}` } });
  return res.ok;
}

/* ------------------------------------------------------------ OpenStreetMap */

// Alle Server gleichzeitig fragen; die erste brauchbare Antwort zählt (höchstens 25 s)
async function overpass(query) {
  const ctrls = OVERPASS.map(() => new AbortController());
  const timer = setTimeout(() => ctrls.forEach((c) => c.abort()), 25000);
  try {
    return await Promise.any(OVERPASS.map(async (url, k) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Datewell/1.0 (Date-Ideen-App)' },
        body: 'data=' + encodeURIComponent(query),
        signal: ctrls[k].signal,
      });
      if (!res.ok) throw new Error(`Kartendienst antwortet mit ${res.status}`);
      const data = await res.json();
      // Fehlermeldungen von Overpass kommen oft mit Status 200
      if (data.remark && /timed out|runtime error|rate|memory|error/i.test(data.remark) && !data.elements?.length) throw new Error('Kartendienst überlastet');
      ctrls.forEach((c, j) => j !== k && c.abort());
      return data;
    }));
  } catch {
    throw new Error('Kartendienst nicht erreichbar');
  } finally {
    clearTimeout(timer);
  }
}

let nominatimNext = 0;
async function nominatim(params) {
  // Höchstens eine Anfrage pro Sekunde (Nutzungsbedingungen von Nominatim)
  const wait = nominatimNext - Date.now();
  nominatimNext = Math.max(Date.now(), nominatimNext) + 1100;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const qs = new URLSearchParams({ format: 'jsonv2', ...params });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, { headers: { 'User-Agent': 'Datewell/1.0 (Date-Ideen-App)', 'Accept-Language': 'de' } });
  if (!res.ok) throw new Error(`Nominatim antwortet mit ${res.status}`);
  return res.json();
}

/* ------------------------------------------------------------ Google */

async function google(path, body, fieldMask) {
  if (!GOOGLE_KEY) throw new Error('Kein Google-Schlüssel auf dem Server');
  if (!(await googleTake())) return { limited: true };
  const res = await fetch(`https://places.googleapis.com/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GOOGLE_KEY, 'X-Goog-FieldMask': fieldMask, Referer: `${APP_ORIGIN}/` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Google antwortet mit ${res.status}`);
  return res.json();
}


// Nur Bewertung, Anzahl und Link – live, ohne Zwischenspeicher (Nutzungsbedingungen der Google Maps Platform)
async function googleDetails({ name, street = '', lat, lon }) {
  const data = await google('places:searchText', {
    textQuery: `${name} ${street}`.trim(),
    languageCode: 'de',
    maxResultCount: 1,
    locationBias: { circle: { center: { latitude: lat, longitude: lon }, radius: 300 } },
  }, 'places.id,places.rating,places.userRatingCount,places.googleMapsUri');
  if (data.limited) return { limited: true };
  const g = data.places?.[0];
  if (!g) return null;
  return { rating: g.rating ?? null, count: g.userRatingCount ?? 0, mapsUri: g.googleMapsUri ?? '' };
}


export async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const self = `${SUPABASE_URL || url.origin}/functions/v1/places`;
  if (req.method === 'GET' && url.searchParams.get('photo')) return new Response('Nicht verfügbar', { status: 404, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405);
  const testCall = isTestCall(req);
  if (!testCall && !(await signedIn(req))) return json({ error: 'Bitte in Datewell anmelden' }, 401);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Ungültige Anfrage' }, 400);
  }
  if (testCall && !TEST_ACTIONS.has(body.action)) return json({ error: 'Im Testzugang nicht erlaubt' }, 403);
  try {
    switch (body.action) {
      case 'status':
        return json({ ok: true, google: !!GOOGLE_KEY, events: !!TICKETMASTER_KEY });
      case 'events': {
        // Ticketmaster Discovery API über den Server
        if (!TICKETMASTER_KEY) return json({ _embedded: { events: [] } });
        const p = body.params ?? {};
        const params = new URLSearchParams({ apikey: TICKETMASTER_KEY });
        for (const k of ['latlong', 'radius', 'unit', 'locale', 'size', 'sort', 'startDateTime', 'endDateTime']) if (p[k] != null) params.set(k, String(p[k]).slice(0, 60));
        const key = `tm|${await sha(params.toString())}`;
        const hit = await cacheGet(key);
        if (hit !== undefined) return json(hit);
        const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${params}`);
        if (!res.ok) return json({ error: 'Veranstaltungen gerade nicht verfügbar' }, 502);
        const data = await res.json();
        await cachePut(key, data);
        return json(data);
      }
      case 'overpass': {
        if (typeof body.query !== 'string' || body.query.length > 20000) return json({ error: 'Ungültige Abfrage' }, 400);
        const key = `op|${await sha(body.query)}`;
        const hit = await cacheGet(key);
        if (hit !== undefined && hit?.elements?.length) return json(hit); // leere alte Einträge ignorieren
        const data = await overpass(body.query);
        if (data?.elements?.length) await cachePut(key, data); // leere Antworten nie merken (oft nur ein Ausfall)
        return json(data);
      }
      case 'nominatim': {
        const p = body.params ?? {};
        const params = Object.fromEntries(['q', 'viewbox', 'bounded', 'limit', 'extratags', 'addressdetails', 'accept-language'].filter((k) => p[k] != null).map((k) => [k, String(p[k])]));
        if (!params.q) return json({ error: 'Suchbegriff fehlt' }, 400);
        const key = `nm|${await sha(JSON.stringify(params))}`;
        const hit = await cacheGet(key);
        if (hit !== undefined) return json(hit);
        const data = await nominatim(params);
        await cachePut(key, data);
        return json(data);
      }
      case 'area_get': {
        // Erkundete Umgebung (für alle Konten gemeinsam, 7 Tage)
        if (typeof body.key !== 'string' || body.key.length > 60) return json({ error: 'Ungültig' }, 400);
        const hit = await cacheGet(`area|${body.key}`);
        return json(hit ?? null);
      }
      case 'area_put': {
        if (typeof body.key !== 'string' || body.key.length > 60 || !body.data?.cats) return json({ error: 'Ungültig' }, 400);
        const text = JSON.stringify(body.data);
        if (text.length > 900000) return json({ error: 'Zu groß' }, 413);
        const total = Object.values(body.data.cats).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
        if (total < 3) return json({ ok: false, skipped: 'leer' }); // leere Umgebung nicht für alle speichern
        await cachePut(`area|${body.key}`, body.data);
        return json({ ok: true });
      }
      case 'google_details': {
        const p = body.place ?? {};
        if (!p.name || p.lat == null) return json({ error: 'Ort fehlt' }, 400);
        return json(await googleDetails(p));
      }
      default:
        return json({ error: 'Unbekannte Aktion' }, 400);
    }
  } catch (e) {
    return json({ error: e.message ?? String(e) }, 502);
  }
}

if (globalThis.Deno?.serve) Deno.serve(handle);
