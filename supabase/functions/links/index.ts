// @ts-nocheck – bewusst ohne Typen, damit die Funktion auch im Supabase-Editor ohne Zusatzschritte läuft
// Datewell – Server-Funktion „links“ (Supabase Edge Function)
//
// 1) action 'preview': Link beim Teilen prüfen und eine Vorschau holen.
//    Nur https, keine gekürzten Links, Weiterleitungen werden aufgelöst (Ziel-Domain wird angezeigt),
//    Werbe-/Affiliate-Parameter werden entfernt, Prüfung mit der Google Web Risk API (für kommerzielle Apps).
//    Gibt { url, domain, title, image, safe } oder { error } zurück.
// 2) action 'cron': monatlicher Link-Check aller Community-Links (Status „broken“ → für andere ausgeblendet,
//    das teilende Paar sieht einen Hinweis). Aufruf nur mit dem cron-Geheimnis (siehe community2.sql).
//
// Geheimnisse (Supabase → Edge Functions → Secrets):
//   WEB_RISK_KEY        – API-Schlüssel für die Google Web Risk API (Lookup API, uris.search).
//                         Die Safe-Browsing-API ist nur für nicht-kommerzielle Nutzung erlaubt – deshalb Web Risk.
//   LINK_CHECK_REQUIRED – „1“: ohne funktionierende Web-Risk-Prüfung werden keine Links angenommen (vor dem Launch setzen).
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit.
// Hält sich an robots.txt (Regeln für alle Programme).

const env = (k, d = '') => (globalThis.Deno?.env.get(k) ?? d);
const SUPABASE_URL = env('SUPABASE_URL');
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');
const RISK_KEY = env('WEB_RISK_KEY');
const REQUIRED = env('LINK_CHECK_REQUIRED') === '1';
const UA = 'Mozilla/5.0 (compatible; Datewell-Linkvorschau/1.0)';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export const SHORTENERS = /^(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|rb\.gy|t\.ly|s\.id|lnkd\.in|amzn\.to|kurzelinks\.de)$/i;
const TRACKING = /^(utm_\w+|tag|ref|ref_|referrer|affiliate|aff|aff_id|affid|partner|partnerid|awc|wt_mc|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|igshid|campaign|camp|cmp|source|clickid|subid)$/i;

/** Adresse bereinigen: nur https, Werbe-/Affiliate-Parameter weg, Anker weg. */
export function cleanUrl(raw) {
  let u;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    throw new Error('Das ist keine gültige Adresse.');
  }
  if (u.protocol !== 'https:') throw new Error('Nur sichere Links (https) sind erlaubt.');
  if (SHORTENERS.test(u.hostname)) throw new Error('Gekürzte Links sind nicht erlaubt – bitte die vollständige Adresse einfügen.');
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname) || !u.hostname.includes('.')) throw new Error('Diese Adresse ist nicht erlaubt.');
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = '';
  u.username = '';
  u.password = '';
  return u;
}

const robots = new Map();
async function robotsAllowed(u) {
  if (!robots.has(u.origin)) {
    const txt = await fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    const rules = [];
    let active = false;
    for (const line of txt.split(/\r?\n/)) {
      const [k, ...rest] = line.split(':');
      const v = rest.join(':').trim();
      if (/^user-agent$/i.test(k.trim())) active = v === '*' || /datewell/i.test(v);
      else if (active && /^disallow$/i.test(k.trim()) && v) rules.push(v);
    }
    robots.set(u.origin, rules);
  }
  const path = u.pathname + u.search;
  return !robots.get(u.origin).some((r) => new RegExp('^' + r.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')).test(path));
}

/** Weiterleitungen selbst auflösen (höchstens 5), jede Station muss erlaubt sein. Gibt { url, res } zurück. */
async function follow(u) {
  let cur = u;
  for (let hop = 0; hop < 6; hop++) {
    if (!(await robotsAllowed(cur))) return { url: cur, res: null, blocked: true };
    const res = await fetch(cur, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(8000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      cur = cleanUrl(new URL(res.headers.get('location'), cur).href);
      continue;
    }
    return { url: cur, res };
  }
  throw new Error('Der Link leitet zu oft weiter.');
}

/** Web Risk (Lookup API): true = unbedenklich, false = gefährlich, null = nicht geprüft. */
async function webRisk(url) {
  if (!RISK_KEY) {
    if (REQUIRED) throw new Error('Links können gerade nicht geprüft werden. Bitte später noch einmal versuchen.');
    return null;
  }
  const qs = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'].map((t) => `threatTypes=${t}`).join('&');
  const res = await fetch(`https://webrisk.googleapis.com/v1/uris:search?${qs}&uri=${encodeURIComponent(url)}&key=${RISK_KEY}`, { signal: AbortSignal.timeout(6000) }).catch(() => null);
  // Schlüssel eingerichtet, aber Prüfung nicht möglich: lieber ablehnen als ungeprüft durchlassen
  if (!res?.ok) throw new Error('Links können gerade nicht geprüft werden. Bitte später noch einmal versuchen.');
  const data = await res.json().catch(() => ({}));
  return !data.threat;
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).trim();
export function metaFrom(html, base) {
  const meta = (name) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i'))?.[1]
    ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${name}["']`, 'i'))?.[1];
  const title = meta('og:title') ?? meta('twitter:title') ?? html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1] ?? '';
  let image = meta('og:image') ?? meta('twitter:image') ?? '';
  try {
    image = image ? new URL(decode(image), base).href : '';
  } catch {
    image = '';
  }
  return { title: decode(title).slice(0, 140), image: image.startsWith('https://') ? image : '' };
}

async function preview(raw) {
  const first = cleanUrl(raw);
  const { url, res, blocked } = await follow(first);
  const safe = await webRisk(url.href);
  if (safe === false) throw new Error('Dieser Link kann nicht geteilt werden.');
  const out = { url: url.href, domain: url.hostname.replace(/^www\./, ''), title: '', image: '', safe };
  if (blocked || !res) return out; // robots.txt: keine Vorschau, Titel tippt man selbst
  if (res.status === 404 || res.status === 410) throw new Error('Diese Seite gibt es nicht (mehr).');
  if (/text\/html/i.test(res.headers.get('content-type') ?? '')) {
    const html = (await res.text()).slice(0, 600_000);
    Object.assign(out, metaFrom(html, url));
  }
  return out;
}

/* ------------------------------------------------------------ Server-Zugriff */

async function rest(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`Datenbank: ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : true;
}
async function userFromToken(req) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` } });
  return res.ok ? (await res.json()).id : null;
}

/** Monatlicher Check: erreichbar? Ergebnis über set_link_status eintragen. */
async function cron() {
  const rows = await rest('community_ideas?select=id,idea&idea->links=not.is.null&hidden=eq.false&limit=2000');
  let checked = 0;
  let broken = 0;
  for (const r of rows) {
    for (const l of r.idea?.links ?? []) {
      if (!l?.url) continue;
      let status = 'ok';
      try {
        const u = cleanUrl(l.url);
        // Links können später gefährlich werden – dann für alle ausblenden
        if (RISK_KEY && (await webRisk(u.href).catch(() => true)) === false) throw Object.assign(new Error('unsafe'), { unsafe: true });
        const { res, blocked } = await follow(u);
        if (blocked) status = 'unchecked';
        else if (res.status === 404 || res.status === 410) status = 'broken';
        else if (res.status >= 500) status = l.status === 'broken' ? 'broken' : 'ok'; // vorübergehend
      } catch (e) {
        status = e?.unsafe ? 'unsafe' : 'broken';
      }
      if (status === 'broken') broken++;
      checked++;
      await rest('rpc/set_link_status', { method: 'POST', body: JSON.stringify({ i: r.id, url: l.url, status }) });
      await new Promise((ok) => setTimeout(ok, 1200)); // höflich
    }
  }
  return { checked, broken };
}

export async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405);
  let body = {};
  try {
    body = await req.json();
  } catch {
    /* leer */
  }
  try {
    if (body.action === 'cron') {
      const rows = await rest('app_secrets?name=eq.cron&select=value');
      if (!rows?.[0]?.value || req.headers.get('x-cron-secret') !== rows[0].value) return json({ error: 'Nicht erlaubt' }, 401);
      return json({ ok: true, ...(await cron()) });
    }
    if (!(await userFromToken(req))) return json({ error: 'Bitte in Datewell anmelden' }, 401);
    if (body.action === 'preview') return json(await preview(body.url));
    return json({ error: 'Unbekannte Aktion' }, 400);
  } catch (e) {
    return json({ error: e.message ?? String(e) });
  }
}

if (globalThis.Deno?.serve) Deno.serve(handle);
