// Monatlicher Link-Check der Rezepte (data/recipes.json).
// Prüft je Rezept: Seite erreichbar? Ohne Anmeldung und ohne Bezahlschranke? Bei Chefkoch: mind. 4 Sterne und 20 Bewertungen?
// Hält sich an robots.txt (Regeln für alle Programme). Schreibt Status und Datum zurück und gibt einen Bericht aus.
import { readFileSync, writeFileSync } from 'node:fs';

const FILE = new URL('../../data/recipes.json', import.meta.url);
const UA = process.env.LINKCHECK_UA || 'Datewell-Linkcheck/1.0 (+https://github.com/juliagruber32-hash/Date-Ideen-App)';
const data = JSON.parse(readFileSync(FILE, 'utf8'));
const today = new Date().toISOString().slice(0, 10);

const robotsCache = new Map();
async function allowed(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    const txt = await fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': UA } }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    // Nur die Regeln für alle Programme („User-agent: *“) und für unseren Namen
    const rules = [];
    let active = false;
    for (const line of txt.split(/\r?\n/)) {
      const [k, ...rest] = line.split(':');
      const v = rest.join(':').trim();
      if (/^user-agent$/i.test(k.trim())) active = v === '*' || /datewell/i.test(v);
      else if (active && /^disallow$/i.test(k.trim()) && v) rules.push(v);
    }
    robotsCache.set(u.origin, rules);
  }
  const path = u.pathname + u.search;
  return !robotsCache.get(u.origin).some((r) => {
    const re = new RegExp('^' + r.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(path);
  });
}

const PAYWALL = /"isAccessibleForFree"\s*:\s*"?false|paywall|plus-artikel|jetzt weiterlesen mit|abo abschließen|mit (e&t|essen & trinken) plus|melde dich an,? um|bitte (melde dich an|einloggen)|login to (view|see) (this )?recipe/i;

const report = [];
// Jedes Rezept nur einmal (unter „recipes“) – auch wenn mehrere Ideen es nutzen
for (const [key, r] of Object.entries(data.recipes ?? {})) {
  if (key.startsWith('_') || !r?.url) continue;
  let status = 'ok';
  let note = '';
  try {
    if (!(await allowed(r.url))) {
      status = 'blocked';
      note = 'robots.txt erlaubt keinen Abruf – bitte von Hand im Browser prüfen';
    } else {
      const res = await fetch(r.url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'follow' });
      if (res.status === 404 || res.status === 410) {
        status = 'broken';
        note = `Seite nicht gefunden (${res.status})`;
      } else if (res.status === 401 || res.status === 403 || res.status === 429) {
        status = 'blocked';
        note = `Server lässt den Prüf-Abruf nicht zu (${res.status}) – bitte von Hand prüfen`;
      } else if (!res.ok) {
        status = 'broken';
        note = `Fehler ${res.status}`;
      } else {
        const html = (await res.text()).slice(0, 2_000_000);
        if (PAYWALL.test(html)) {
          status = 'paywall';
          note = 'Anmeldung oder Bezahlschranke erkannt';
        }
        // Bewertung aus den strukturierten Daten der Seite – Chefkoch: mind. 4 Sterne und 20 Bewertungen, sonst: mind. 4 Sterne
        const val = Number(html.match(/"ratingValue"\s*:\s*"?([\d.,]+)/)?.[1]?.replace(',', '.') ?? 0);
        const cnt = Number(html.match(/"rat(?:ing|e)Count"\s*:\s*"?(\d+)/)?.[1] ?? 0);
        if (val) {
          r.rating = { value: val, count: cnt };
          note = [note, `Bewertung ${val} (${cnt} Stimmen)`].filter(Boolean).join(' · ');
        }
        const chef = /chefkoch\.de/.test(r.url);
        if (val && (val < 4 || (chef && cnt < 20))) {
          status = status === 'ok' ? 'rating' : status;
          note = [note, chef ? 'zu schwach bewertet (mind. 4 Sterne, 20 Bewertungen)' : 'unter 4 Sternen'].filter(Boolean).join(' · ');
        }
        if (res.url !== r.url) note = [note, `leitet weiter auf ${res.url}`].filter(Boolean).join(' · ');
      }
    }
  } catch (e) {
    status = 'broken';
    note = `nicht erreichbar (${e.message})`;
  }
  r.status = status;
  r.checked = today;
  report.push({ key, name: r.name, url: r.url, status, note });
  await new Promise((ok) => setTimeout(ok, 1500)); // höflich: ein Abruf alle 1,5 s
}
writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n');
const bad = report.filter((x) => x.status !== 'ok');
const lines = [`Rezept-Link-Check ${today}: ${report.length} Rezepte, ${bad.length} mit Problem`, ...bad.map((x) => `- ${x.name} (${x.key}): ${x.status} – ${x.note}\n  ${x.url}`)];
console.log(lines.join('\n'));
writeFileSync(new URL('./bericht.md', import.meta.url), lines.join('\n') + '\n');
process.exitCode = 0;
