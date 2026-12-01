// @ts-nocheck – bewusst ohne Typen, damit die Funktion auch im Supabase-Editor ohne Zusatzschritte läuft
// Datewell – Server-Funktion „links“ (Supabase Edge Function) – Link beim Teilen prüfen und Vorschau holen.
//
// Nur für angemeldete Nutzer: „Enforce JWT verification“ bleibt AN, zusätzlich prüft die Funktion den
// Anmelde-Token selbst (der öffentliche anon-Schlüssel allein reicht nicht). Höchstens 30 Prüfungen pro Konto und Stunde.
// Schutz vor Missbrauch als Proxy: nur https auf Port 443, keine privaten/lokalen Adressen (auch nicht nach
// Weiterleitungen), höchstens 5 Weiterleitungen, 5 Sekunden pro Abruf, höchstens ~500 KB lesen.
// Prüfung mit der Google Web Risk API (für kommerzielle Apps erlaubt), Werbe-/Affiliate-Parameter werden entfernt.
// Gibt { url, domain, title, image, safe, sig } oder { error } zurück. „sig“ ist eine Signatur (HMAC) über die geprüfte
// Adresse – die Datenbank nimmt neue Links nur mit gültiger Signatur an (Geheimnis im Supabase Vault, community2.sql).
// Der monatliche Link-Check liegt in einer eigenen Funktion „links-cron“.
//
// Geheimnisse (Supabase → Edge Functions → Secrets):
//   WEB_RISK_KEY        – API-Schlüssel für die Google Web Risk API (Lookup API, uris.search)
//   LINK_CHECK_REQUIRED – „1“: ohne funktionierende Web-Risk-Prüfung werden keine Links angenommen (vor dem Launch setzen)
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit. Hält sich an robots.txt.

const env = (k, d = '') => (globalThis.Deno?.env.get(k) ?? d);
const SUPABASE_URL = env('SUPABASE_URL');
const SERVICE_KEY = env('SUPABASE_SERVICE_ROLE_KEY');
const RISK_KEY = env('WEB_RISK_KEY');
const REQUIRED = env('LINK_CHECK_REQUIRED') === '1';
const UA = 'Mozilla/5.0 (compatible; Datewell-Linkvorschau/1.0)';
const TIMEOUT_MS = 5000; // pro Abruf
const MAX_REDIRECTS = 5;
const MAX_BYTES = 500_000; // reicht für Titel und Vorschaubild

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export const SHORTENERS = /^(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|rb\.gy|t\.ly|s\.id|lnkd\.in|amzn\.to|kurzelinks\.de)$/i;
const TRACKING = /^(utm_\w+|tag|ref|ref_|referrer|affiliate|aff|aff_id|affid|partner|partnerid|awc|wt_mc|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|igshid|campaign|camp|cmp|source|clickid|subid)$/i;
const NOT_ALLOWED = 'Diese Adresse ist nicht erlaubt.';

/** Adresse bereinigen: nur https auf Port 443, Werbe-/Affiliate-Parameter weg, Anker und Zugangsdaten weg. */
export function cleanUrl(raw) {
  let u;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    throw new Error('Das ist keine gültige Adresse.');
  }
  if (u.protocol !== 'https:') throw new Error('Nur sichere Links (https) sind erlaubt.');
  if (u.port && u.port !== '443') throw new Error(NOT_ALLOWED);
  if (SHORTENERS.test(u.hostname)) throw new Error('Gekürzte Links sind nicht erlaubt – bitte die vollständige Adresse einfügen.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host) || (!host.includes('.') && !host.includes(':'))) throw new Error(NOT_ALLOWED);
  if (isIp(host) && privateIp(host)) throw new Error(NOT_ALLOWED);
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.hash = '';
  u.username = '';
  u.password = '';
  return u;
}

/* ------------------------------------------------------------ Schutz vor Missbrauch als Proxy (SSRF) */

const isV4 = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h);
const isIp = (h) => isV4(h) || h.includes(':');
/** Private, lokale und sonst nicht öffentliche Adressen (IPv4 und IPv6). */
export function privateIp(ip) {
  const x = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (isV4(x)) {
    const [a, b] = x.split('.').map(Number);
    if (x.split('.').some((n) => Number(n) > 255)) return true;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (x === '::1' || x === '::' || x === '0:0:0:0:0:0:0:1') return true;
  const v4 = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return privateIp(v4[1]);
  if (x.startsWith('::ffff:') || x.startsWith('64:ff9b:')) return true; // eingebettete IPv4 nicht durchlassen
  return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x) || /^2001:db8/.test(x);
}
/** Alle Adressen eines Namens (Deno-DNS, sonst DNS über HTTPS). */
async function resolveAll(host) {
  if (isIp(host)) return [host];
  const out = [];
  if (globalThis.Deno?.resolveDns) {
    for (const t of ['A', 'AAAA']) {
      try {
        out.push(...(await Deno.resolveDns(host, t)));
      } catch {
        /* weiter */
      }
    }
  }
  if (!out.length) {
    for (const t of ['A', 'AAAA']) {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${t}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      const j = r?.ok ? await r.json().catch(() => null) : null;
      for (const a of j?.Answer ?? []) if (a.type === 1 || a.type === 28) out.push(a.data);
    }
  }
  return out;
}
/** Vor jedem Abruf (auch nach jeder Weiterleitung): Ziel muss öffentlich sein. */
async function assertPublic(u) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = await resolveAll(host);
  if (!ips.length) throw new Error('Diese Adresse ist nicht erreichbar.');
  if (ips.some(privateIp)) throw new Error(NOT_ALLOWED);
}
/** Nur die ersten MAX_BYTES lesen, dann abbrechen. */
export async function readLimited(res, max = MAX_BYTES) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  const all = new Uint8Array(Math.min(size, max));
  let off = 0;
  for (const c of chunks) {
    const part = c.subarray(0, Math.max(0, all.length - off));
    all.set(part, off);
    off += part.length;
  }
  return new TextDecoder().decode(all);
}
/** Ein Abruf ohne automatische Weiterleitung, mit Zeitlimit, nur zu öffentlichen Zielen. */
async function guardedFetch(u, accept = 'text/html') {
  await assertPublic(u);
  return fetch(u, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

const robots = new Map();
async function robotsAllowed(u) {
  if (!robots.has(u.origin)) {
    const res = await guardedFetch(new URL('/robots.txt', u.origin), 'text/plain').catch(() => null);
    const txt = res?.ok ? await readLimited(res, 100_000).catch(() => '') : '';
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

/** Weiterleitungen selbst auflösen (höchstens 5); jede Station wird neu geprüft. */
async function follow(u) {
  let cur = u;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!(await robotsAllowed(cur))) return { url: cur, res: null, blocked: true };
    const res = await guardedFetch(cur);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      res.body?.cancel().catch(() => {});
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
    if (REQUIRED) throw new Error('Der Link konnte gerade nicht geprüft werden – versucht es später noch einmal.');
    return null;
  }
  const qs = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'].map((t) => `threatTypes=${t}`).join('&');
  const res = await fetch(`https://webrisk.googleapis.com/v1/uris:search?${qs}&uri=${encodeURIComponent(url)}&key=${RISK_KEY}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  // Schlüssel eingerichtet, aber Prüfung nicht möglich: lieber ablehnen als ungeprüft durchlassen
  if (!res?.ok) throw new Error('Der Link konnte gerade nicht geprüft werden – versucht es später noch einmal.');
  const data = await res.json().catch(() => ({}));
  return !data.threat;
}

/** Geheimnis aus dem Supabase Vault (nur mit dem Service-Schlüssel lesbar). */
async function serverSecret(n) {
  const v = await rest('rpc/server_secret', { method: 'POST', body: JSON.stringify({ n }) }).catch(() => null);
  return typeof v === 'string' && v ? v : null;
}

async function rest(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`Datenbank: ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : true;
}

const PER_HOUR = 30;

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

let sigKey = null;
async function sign(url) {
  if (!sigKey) {
    const key = await serverSecret('links');
    if (!key) throw new Error('Die Link-Prüfung ist noch nicht eingerichtet.');
    sigKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }
  const mac = await crypto.subtle.sign('HMAC', sigKey, new TextEncoder().encode(url));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function preview(raw) {
  const first = cleanUrl(raw);
  const { url, res, blocked } = await follow(first);
  const safe = await webRisk(url.href);
  if (safe === false) throw new Error('Dieser Link kann nicht geteilt werden.');
  const out = { url: url.href, domain: url.hostname.replace(/^www\./, ''), title: '', image: '', safe, sig: await sign(url.href) };
  if (blocked || !res) return out; // robots.txt: keine Vorschau, Titel tippt man selbst
  if (res.status === 404 || res.status === 410) throw new Error('Diese Seite gibt es nicht (mehr).');
  if (/text\/html/i.test(res.headers.get('content-type') ?? '')) Object.assign(out, metaFrom(await readLimited(res), url));
  else res.body?.cancel().catch(() => {});
  return out;
}

/** Angemeldete Person aus dem Token (nicht der anon-Schlüssel). */
async function userFromToken(req) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
  if (!res?.ok) return null;
  const u = await res.json().catch(() => null);
  return u?.id && u.aud === 'authenticated' ? u.id : null;
}

/** Höchstens PER_HOUR Prüfungen pro Konto und Stunde (Tabelle link_checks, siehe community2.sql). */
async function withinLimit(userId) {
  const since = new Date(Date.now() - 3600 * 1000).toISOString();
  const rows = await rest(`link_checks?user_id=eq.${encodeURIComponent(userId)}&at=gte.${encodeURIComponent(since)}&select=at&limit=${PER_HOUR}`);
  if ((rows?.length ?? 0) >= PER_HOUR) return false;
  await rest('link_checks', { method: 'POST', body: JSON.stringify({ user_id: userId }) });
  return true;
}

export async function handle(req) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Nur POST' }, 405);
  const userId = await userFromToken(req);
  if (!userId) return json({ error: 'Bitte in Datewell anmelden' }, 401);
  let body = {};
  try {
    body = await req.json();
  } catch {
    /* leer */
  }
  try {
    if (body.action !== 'preview') return json({ error: 'Unbekannte Aktion' }, 400);
    if (!(await withinLimit(userId))) return json({ error: 'Gerade wurden sehr viele Links geprüft. Bitte in einer Stunde noch einmal versuchen.' }, 429);
    return json(await preview(body.url));
  } catch (e) {
    // Eigene Meldungen weitergeben, technische Fehler (Zeitlimit, Netzwerk) verständlich machen
    const msg = /^(Das|Die|Der|Diese|Dieser|Nur|Gekürzte|Gerade)\b/.test(e?.message ?? '') ? e.message : 'Der Link konnte gerade nicht geprüft werden – versucht es später noch einmal.';
    return json({ error: msg });
  }
}

if (globalThis.Deno?.serve) Deno.serve(handle);
