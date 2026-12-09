import * as store from './store.js';
import { isHiddenFromMe, myRole, nameOf, other } from './store.js';
import { weatherNow, geocode, geocodeList, getWeather, manualWeather } from './weather.js';
import { setAvailability } from './engine.js';
import { agbHTML, datenschutzHTML, impressumHTML, LEGAL, legalComplete } from './legal.js';
import { allIdeas, buildPlan, combineWishes, setPreferences, defaultStart, ideaDuration, loadIdeas, MOODS, moodLabel, REACH, recommend, rhythmStatus, dateState, setExtraIdeas, stepLinks, suggest, toICS, weatherFit, eveningFit, setAudience, setRegion, setLocality, getLocality, inSeason as ideaInSeason, isSeasonal, shopsOpenOn } from './engine.js';
import { isCasualFood, searchNotable } from './places.js';
import { regionName, appleMapsLink, CATEGORIES, CUISINES, catForStep, isXmasSeason, categoryById, directionsLink, distanceKm, fmtKm, fmtMin, formatHours, hoursOn, isOpenAt, locate, mapLink, placeName, reservationLinks, searchByName, searchMixed, searchNearby, travelEstimates } from './places.js';
import { googleRating, googleViaServer, setGoogleProxy } from './gplaces.js';
import { offSeason, openFor, setHolidayRegion, setPlacesProxy, xmasOpenOn } from './places.js';
import { holidayOn, stateFromText } from './holidays.js';
import { generateLocalDates, travelLine } from './generate.js';
import { eventsAvailable, eventWhen, fetchEvents, ideaFromEvent, setEventsProxy } from './events.js';
import { catalogSearch, localityOf } from './catalog.js';
import { allowedImage, findImage, imageCredit, topicFor } from './images.js';
import { areaProgress, ensureArea, getArea, onAreaChange } from './area.js';
import { buildProfile, learnScore, mainCat } from './taste.js';
import { formatOf } from './formats.js';
import * as photos from './photos.js';
import * as CONFIG from './config.js';
const SUPABASE = CONFIG.SUPABASE;
import * as gcal from './gcal.js';
import { callLinks, callNotify, callPlaces, connectSupabase, currentSession, logClientError, deleteAccount, getConfig, lastEmail, setRemember, inviteErrorText, invitationInfo, inviteLinkFor, normCode, onAuthChange, readInvite, resetPassword, saveConfig, sendFeedback, signIn, signInWithApple, signOut, signUp, updatePassword } from './remote.js';
import { nearSpecial, specialsOn, upcomingSpecials } from './special.js';
import { glyph, glyphName, icon } from './icons.js';
import {
  $, $$, addDays, addMinutes, daysBetween, esc, fmtDate, fmtDuration, fmtEuro, fmtShort, isoDate, MONTHS, nextOccurrence, sunsetMinutes,
  parseISO, relDay, toast, today, uid, WD_SHORT, WEEKDAYS,
} from './util.js';

const S = () => store.get();
const L = () => store.getLocal();
const root = $('#view');
const tempIdeas = new Map(); // Ideen aus der Ortssuche, die noch nicht gespeichert sind
const ideaById = (id) => tempIdeas.get(id) ?? allIdeas().find((i) => i.id === id);
let remoteError = null;
// Konto-Zustand (nur mit Supabase): needed = Anmeldung erforderlich
const auth = { cfg: null, user: null, needed: false, mode: null, info: '', error: '' };

// Sitzungszustand des aktuellen Planungsablaufs (wird nicht gespeichert).
const session = { ctx: null, weather: null, shown: new Set(), current: [], exhausted: false, requestId: null, pollId: null };
const drafts = {}; // ungespeicherte Eingaben auf dem Plan-Bildschirm, pro Idee

/* ================================================================ Navigation */

const TAB_OF = { start: 'start', suggest: 'start', plan: 'start', poll: 'start', match: 'start', neu: 'start', impressum: 'mehr', datenschutz: 'mehr', agb: 'mehr', entdecken: 'entdecken', idee: 'entdecken', ort: 'entdecken', cdate: 'entdecken', sammlung: 'entdecken', teilen: 'entdecken', kosten: 'dates', eigen: 'dates', moderation: 'mehr', schnell: 'mehr', titelbilder: 'mehr', stapel: 'mehr', einladen: 'mehr', code: 'mehr', trennen: 'mehr', rueckblick: 'dates', kalender: 'dates', karten: 'karten', pass: 'dates', quest: 'start', ziehen: 'start', streifen: 'start', 'streifen-neu': 'start', listen: 'listen', dates: 'dates', date: 'dates', mehr: 'mehr' };
const RENDER = {};
// Ohne Anmeldung erreichbar: Anmeldung und rechtliche Seiten
const OPEN_ROUTES = new Set(['konto', 'impressum', 'datenschutz', 'agb']);
let current = { name: 'start', param: null };

/* --- Navigation: Seite in der Adresse merken, Zurück per Wischen ------------- */

let navIdx = 0;
const hashOf = (c) => `#${c.name}${c.param ? `/${encodeURIComponent(c.param)}` : c.name === 'entdecken' && discover?.tab && discover.tab !== 'fuereuch' ? `/${discover.tab}` : ''}`;
function parseHash(h = location.hash) {
  const m = h.match(/^#([a-z]+)(?:\/([^&=]+))?$/);
  if (!m || !RENDER[m[1]] || m[1] === 'konto') return null;
  const param = m[2] ? decodeURIComponent(m[2]) : null;
  if (m[1] === 'entdecken') return { name: 'entdecken', param: null, tab: param };
  return { name: m[1], param };
}

function go(name, param = null, { replace = false } = {}) {
  if (auth.needed && !OPEN_ROUTES.has(name)) name = 'konto';
  current = { name, param };
  if (name !== 'konto') {
    if (replace) history.replaceState({ dately: true, idx: navIdx }, '', hashOf(current));
    else history.pushState({ dately: true, idx: ++navIdx }, '', hashOf(current));
  }
  render(true);
}

/** Zurück: zur vorherigen Seite – oder, wenn es keine gibt, zum Start. */
function goBack(fallback = ['start', null]) {
  if (history.state?.dately && history.state.idx > 0) history.back();
  else go(fallback[0], fallback[1], { replace: true });
}

window.addEventListener('popstate', (e) => {
  const c = parseHash();
  if (!c) return;
  navIdx = e.state?.idx ?? 0;
  if (c.tab) discover.tab = c.tab;
  current = { name: c.name, param: c.param };
  render(true);
});

// Von links nach rechts wischen = zurück (nicht in Karussells, Karten und beim Date-Match)
(() => {
  let x0 = null;
  let y0 = 0;
  let edge = false;
  const blocked = (el) => el?.closest?.('.hero-row, .mini-row, .cat-row, .cuis-row, .filter-bar, .h-scroll, .swipe-card, .plan-map, .pl-map, .reco-row, input, textarea, select, .leaflet-container, .match-flash');
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (e.touches.length !== 1 || blocked(e.target)) return (x0 = null);
    x0 = t.clientX;
    y0 = t.clientY;
    edge = x0 < 36;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (x0 == null) return;
    const t = e.touches[0];
    const dx = t.clientX - x0;
    const dy = Math.abs(t.clientY - y0);
    if (dy > 40 && dy > dx) return (x0 = null);
    if (dx > 12) root.style.transform = `translateX(${Math.min(dx, 160) * 0.35}px)`;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - x0;
    const dy = Math.abs(t.clientY - y0);
    x0 = null;
    root.style.transform = '';
    if (current.name === 'start' && !(history.state?.idx > 0)) return;
    if (dx > (edge ? 60 : 110) && dy < 60) goBack();
  }, { passive: true });
})();

// Alter Google-Zwischenspeicher (bis v77) – Google-Inhalte dürfen nicht gespeichert werden
try {
  localStorage.removeItem('date-ideen.gplaces.v1');
} catch {
  /* egal */
}

// Beim Öffnen: ruhiger Startbildschirm, bis klar ist, wer angemeldet ist und wer du im Paar bist.
// Sonst blitzt kurz der alte Zwischenstand auf (z. B. „Wer bist du?“).
const DS2_PREVIEW = true; // neues Design (ohne Rosa, mit Glas) – für alle eingeschaltet
// Vorschau „Für euch“ neu: einmal mit ?ds2 öffnen (mit ?ds2=0 wieder aus)
const FE2 = (() => {
  try {
    const m = location.search.match(/[?&]ds2(?:=(\w+))?/);
    if (m) localStorage.setItem('datewell.fe2', m[1] === '0' ? '0' : '1');
    return localStorage.getItem('datewell.fe2') !== '0';
  } catch {
    return false;
  }
})();
let booting = true;

/* Start-Animation: die Ringe finden sich, dann wandern Logo und Name in den Kopf der Startseite.
   Nicht künstlich verlängert: Sobald die Daten da sind (frühestens nach 0,9 s), geht es los – insgesamt ca. 1,5 s. */
const splash = document.getElementById('splash');
const splashT0 = performance.now();
let splashState = splash ? 'run' : 'done';
// Ab 1,2 s schiebt sich der weinrote Kopf hoch – dann auch die Statusleiste weinrot
if (splash && !matchMedia('(prefers-reduced-motion: reduce)').matches) setTimeout(() => splashState !== 'done' && document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#4D0E12'), 1750);
// Antippen überspringt die Animation
splash?.addEventListener('pointerdown', () => {
  session.splashSkip = true;
  if (splashState === 'run' && !booting) splashFinish();
});
function splashFinish() {
  if (splashState !== 'run') return;
  splashState = 'leaving';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Liebesbrief: 2 s Animation (der weinrote Vorhang ist dann oben), danach blendet die Startseite durch
  const wait = session.splashSkip ? 0 : Math.max(0, (reduced ? 900 : 2000) - (performance.now() - splashT0));
  setTimeout(() => {
    document.documentElement.classList.remove('splashing');
    const onStart = !!document.querySelector('.v2-hero');
    if (onStart && !reduced) {
      // Die Seite wird nie skaliert: nur die Begrüßung blendet zuletzt ein
      document.body.classList.add('hello-in');
      setTimeout(() => document.body.classList.remove('hello-in'), 900);
    }
    splash.classList.add('s3-out');
    setTimeout(() => {
      splash.remove();
      splashState = 'done';
      setThemeColor(getComputedStyle(document.documentElement).getPropertyValue('--page-top').trim() || '#F4EEE3');
      if (FE2) setTimeout(maybeMoments, 300);
    }, 320);
  }, wait);
}

const bootDone = () => {
  const sync = store.syncInfo();
  if (!SUPABASE.url && !getConfig()?.url) return true; // ohne Konto: nur dieses Gerät
  return auth.needed || !!remoteError || sync.stale || (sync.backend === 'supabase' && (sync.ready || !!myRole()));
};
setTimeout(() => {
  if (!booting) return;
  booting = false;
  render();
}, 8000);

const ROUTE_KEY = 'datewell.route';
// Wieder öffnen, wo man war: iOS beendet Web-Apps im Hintergrund und startet sie dann auf der Startseite neu
const RESTORABLE = new Set(['entdecken', 'dates', 'kalender', 'karten', 'mehr', 'date', 'listen', 'kosten', 'idee', 'ort']);
function rememberRoute() {
  try {
    if (RESTORABLE.has(current.name) || current.name === 'start') localStorage.setItem(ROUTE_KEY, JSON.stringify({ h: hashOf(current), at: Date.now() }));
  } catch {
    /* privat/gesperrt – egal */
  }
}

function render(scrollTop = false) {
  rememberRoute();
  if (current.name !== 'ort') gInfo.clear();
  setHolidayRegion(stateFromText(`${S().settings.geo?.sub ?? ''} ${S().settings.geo?.name ?? ''}`));
  if (booting && bootDone()) booting = false;
  if (booting && !OPEN_ROUTES.has(current.name) && !auth.needed) {
    // Keine gespeicherte Anmeldung → gleich im Bordeaux des Intros, damit nichts hell aufblitzt
    let signedIn = true;
    try {
      signedIn = !!(localStorage.getItem('dately-auth') || sessionStorage.getItem('dately-auth'));
    } catch {
      /* egal */
    }
    document.body.classList.add('auth-screen');
    document.body.classList.toggle('intro-screen', !signedIn);
    if (splashState !== 'done') {
      // Am Date-Tag: „It’s date o’clock“ unter dem Namen
      if (S().dates.some((d) => d.date === isoDate(today()) && !d.failed)) splash.classList.add('sp-dateday');
      root.innerHTML = '';
      return;
    }
    root.innerHTML = `<section class="boot-splash ${signedIn ? '' : 'dark'}" aria-label="Datewell wird geladen">${icon('rings', 'boot-rings')}<span class="logo">Date<i>well</i></span></section>`;
    return;
  }
  if (splashState === 'run') {
    if (S().dates.some((d) => d.date === isoDate(today()) && !d.failed)) splash.classList.add('sp-dateday');
    setTimeout(splashFinish, 0); // erst die Seite aufbauen, dann hinfliegen
  }
  if (auth.needed && !OPEN_ROUTES.has(current.name)) current = { name: 'konto', param: null };
  const obStep = !auth.needed && !OPEN_ROUTES.has(current.name) ? onboardingStep() : null;
  document.body.classList.toggle('auth-screen', current.name === 'konto' || !!obStep);
  document.body.classList.remove('intro-screen', 'to-cream');
  // Neues Design – Vorschau, noch nicht freigegeben: nur mit „#…?ds2“ bzw. gespeicherter Vorschau sichtbar
  document.body.classList.toggle('ds2', DS2_PREVIEW);
  document.body.classList.toggle('fe2', FE2);
  document.body.dataset.page = current.name;
  document.body.classList.remove('pg-moos', 'pg-rose', 'pg-quest', 'pg-wein', 'pg-fs');
  document.body.classList.toggle('pg-olive', FE2 && current.name === 'entdecken' && discover.tab === 'fuereuch' && !discover.query);
  document.body.classList.toggle('form-mode', FE2 && ['eigen', 'plan', 'streifen', 'streifen-neu'].includes(current.name));
  setThemeColor(document.body.classList.contains('pg-olive') ? '#71774B' : appBg());
  formDirty = false;
  pendingRender = false;
  setPreferences(S().settings.prefs);
  setAudience([S().settings.kids ? 'eltern' : '', S().settings.longDistance ? 'fern' : '', S().settings.balcony ? 'balkon' : ''].filter(Boolean));
  setRegion(stateFromText(`${S().settings.geo?.sub ?? ''} ${S().settings.geo?.name ?? ''}`));
  syncLocality();
  setAvailability(ideaAvailable);
  try {
    buildProfile({ dates: S().dates.map(fullPlanOrMeta), favorites: S().favorites, learn: S().settings.learn ?? {}, ideaById });
  } catch {
    /* Lernprofil ist optional */
  }
  setExtraIdeas([...S().ideas, ...S().favorites.filter((f) => f.idea).map((f) => ({ ...f.idea, id: f.ideaId }))]);
  // Planer: der Reiter, von dem aus geplant wird (z. B. Entdecken), bleibt markiert
  const tabNow = current.name === 'plan' && session.backTo?.[0] ? TAB_OF[session.backTo[0]] ?? 'start' : TAB_OF[current.name];
  $$('.tabbar button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.tab === tabNow));
  syncTabInd();
  if (!scrollTop) {
    root.classList.remove('enter');
    clearTimeout(enterTimer);
  }
  (obStep ? RENDER.onboarding : RENDER[current.name] ?? RENDER.start)(current.param);
  if (FE2 && !obStep && splashState === 'done') setTimeout(maybeMoments, 350);
  headSlogan();
  offlineNote();
  enhanceDateInputs();
  hydrateMedia();
  if (FE2 && current.name === 'entdecken') wrapDiscoverHead();
  if (current.name === 'entdecken' || current.name === 'sammlung') {
    requestAnimationFrame(fitTileText);
    document.fonts?.ready.then(fitTileText);
  }
  if (current.name === 'plan' || current.name === 'date') drawPlanMap(lastPlan ?? { steps: [] });
  if (scrollTop) {
    window.scrollTo(0, 0);
    // Sanftes Einblenden nur beim Bildschirmwechsel, nicht bei Live-Aktualisierungen
    root.classList.remove('enter');
    void root.offsetWidth;
    root.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => root.classList.remove('enter'), 700);
  }
}

$$('.tabbar button').forEach((b) => b.addEventListener('click', (e) => {
  if (tabDrag.moved) return e.preventDefault();
  if (document.body.classList.contains('tabs-compact')) document.body.classList.remove('tabs-compact');
  go(b.dataset.tab);
}));

/* --- Bedienebene im Glas-Stil (Liquid Glass) ------------------------------- */
const tabbar = document.querySelector('.tabbar');
function tabBtns() {
  return [...document.querySelectorAll('.tabbar button[data-tab]')];
}
function syncTabInd(idx = tabBtns().findIndex((b) => b.hasAttribute('aria-current'))) {
  const bar = document.querySelector('.tabbar');
  bar?.style.setProperty('--ti', String(Math.max(0, idx)));
  bar?.classList.toggle('no-active', idx < 0);
}
// Mit dem Finger über die Leiste ziehen: die Auswahl folgt, beim Loslassen wird gewechselt
const tabDrag = { x0: 0, on: false, moved: false, idx: -1 };
tabbar.addEventListener('pointerdown', (e) => Object.assign(tabDrag, { x0: e.clientX, on: true, moved: false, idx: -1 }));
tabbar.addEventListener('pointermove', (e) => {
  if (!tabDrag.on || Math.abs(e.clientX - tabDrag.x0) < 12) return;
  tabDrag.moved = true;
  const btns = tabBtns();
  const i = btns.findIndex((b) => {
    const r = b.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right;
  });
  if (i >= 0 && i !== tabDrag.idx) {
    tabDrag.idx = i;
    syncTabInd(i);
  }
});
const endDrag = () => {
  if (tabDrag.on && tabDrag.moved && tabDrag.idx >= 0) go(tabBtns()[tabDrag.idx].dataset.tab);
  tabDrag.on = false;
  setTimeout(() => (tabDrag.moved = false), 0);
};
tabbar.addEventListener('pointerup', endDrag);
tabbar.addEventListener('pointercancel', () => {
  tabDrag.on = false;
  syncTabInd();
});
// Beim Runterscrollen kompakt, beim Hochscrollen wieder normal; Kopfzeile gläsern, sobald gescrollt wird
let lastY = 0;
/** Startseite (Vorschau): Slogan wandert wie ein iOS-„Large Title“ in die Kopfzeile – direkt an der Scrollposition. */
function headSlogan() {
  if (!FE2) return;
  const y = current?.name === 'start' ? scrollY : 0;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const st = document.body.style;
  st.setProperty('--hs1', clamp((y - 10) / 20).toFixed(3)); // großer Slogan geht
  st.setProperty('--hs2', clamp((y - 16) / 20).toFixed(3)); // kleiner Slogan kommt (leicht versetzt)
}
addEventListener('scroll', () => {
  const y = scrollY;
  headSlogan();
  document.body.classList.toggle('scrolled', y > 8);
  if (y > lastY + 6 && y > 120) document.body.classList.add('tabs-compact');
  else if (y < lastY - 6 || y < 40) document.body.classList.remove('tabs-compact');
  lastY = y;
}, { passive: true });
// Umschalter („Dates | Kosten“, „Für euch | Orte …“): gleitende Auswahl wie in der Tab-Leiste
const segLast = new Map();
function syncSegTabs() {
  $$('.seg-tabs').forEach((seg, k) => {
    const btns = [...seg.querySelectorAll('button')];
    const i = btns.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    if (i < 0) return;
    let ind = seg.querySelector('.seg-ind');
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'seg-ind';
      ind.setAttribute('aria-hidden', 'true');
      seg.prepend(ind);
    }
    seg.style.setProperty('--n', String(btns.length));
    const key = `${current.name}:${k}`;
    const prev = segLast.get(key);
    if (prev != null && prev !== i && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      seg.style.setProperty('--i', String(prev));
      void ind.offsetWidth;
      requestAnimationFrame(() => seg.style.setProperty('--i', String(i)));
    } else seg.style.setProperty('--i', String(i));
    segLast.set(key, i);
  });
}
new MutationObserver(() => requestAnimationFrame(() => {
  syncSegTabs();
  syncTabInd();
})).observe(document.getElementById('view'), { childList: true });
// Teilen (Detailseiten)
document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-share-page]')) return;
  const title = document.querySelector('.plan-head h1, .topbar h1, h1')?.textContent?.trim() || 'Datewell';
  try {
    if (navigator.share) await navigator.share({ title, text: `${title} – ein Date-Idee aus Datewell`, url: location.href });
    else {
      await navigator.clipboard.writeText(location.href);
      toast('Link kopiert');
    }
  } catch {
    /* abgebrochen */
  }
});

// Änderungen der anderen Person live übernehmen, aber nicht mitten im Tippen neu zeichnen.
let pendingRender = false;
let enterTimer;
let formDirty = false; // ungespeicherte Eingaben im aktuellen Formular
root.addEventListener('input', (e) => e.target.closest('form') && (formDirty = true));
root.addEventListener('change', (e) => e.target.closest('form') && (formDirty = true));
root.addEventListener('click', (e) => e.target.closest('form .chip') && (formDirty = true));
const isTyping = () => {
  const a = document.activeElement;
  if (!a || !root.contains(a)) return false;
  if (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  return a.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'submit'].includes(a.type);
};
if (FE2) setInterval(() => {
  try {
    autoReveal();
  } catch {
    /* später */
  }
}, 60_000);
store.onChange((source) => {
  if (source === 'error' && store.syncInfo().writeError) toast(store.syncInfo().writeError);
  if (source === 'local') return;
  autoClaim();
  cleanDuplicateSurveys();
  autoReveal();
  if (isTyping() || formDirty) pendingRender = true;
  else render();
});
root.addEventListener('focusout', () => {
  if (!pendingRender) return;
  setTimeout(() => {
    if (!isTyping() && !formDirty && pendingRender) {
      pendingRender = false;
      render();
    }
  }, 120);
});

/* ================================================================ Bausteine */

/** Graue Platzhalter-Karten beim Laden (statt Kreisel). */
const skeletons = (n, kind = 'row') => `<div class="skel-list skel-${kind}" aria-busy="true" aria-label="Wird geladen">${Array.from({ length: n }, () => `<div class="skel"><span class="skel-img"></span><span class="skel-lines"><i></i><i></i><i></i></span></div>`).join('')}</div>`;

/** Paar-Funktionen sind ohne verbundenen Partner sichtbar, aber ausgegraut. */
const pairLocked = () => store.syncInfo().backend === 'supabase' && !!myRole() && !partnerJoined();
const lockAttr = () => (pairLocked() ? ' data-pair-lock aria-disabled="true"' : '');
document.addEventListener('click', (e) => {
  const el = e.target.closest?.('[data-pair-lock]');
  if (!el || !pairLocked()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const p = partnerName();
  openSheet('Das macht ihr zusammen', `
    <p>${esc(el.dataset.pairLockText || 'Diese Funktion ist für euch zwei gemacht.')} ${coupleState() === 'offen' ? `Sobald ${esc(p || 'dein Lieblingsmensch')} dabei ist, geht es los.` : ''}</p>
    <button type="button" class="btn primary big" data-sheet-invite>${icon('heart')}${coupleState() === 'offen' ? 'Erinnerung schicken' : 'Partner einladen'}</button>`, (sh) => {
    sh.querySelector('[data-sheet-invite]').addEventListener('click', () => {
      closeSheet();
      if (coupleState() === 'offen') shareInvite(partnerState.invite);
      else go('einladen');
    });
  });
}, true);

/** Leere Datumsfelder zeigen „TT.MM.JJJJ“ (iPhone zeigt sonst ein leeres Feld). */
function enhanceDateInputs(scope = root) {
  $$('input[type="date"]', scope).forEach((inp) => {
    if (inp.parentNode.classList.contains('date-wrap')) return;
    const wrap = document.createElement('span');
    wrap.className = 'date-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    wrap.insertAdjacentHTML('beforeend', '<span class="date-ph" aria-hidden="true">TT.MM.JJJJ</span>');
    const sync = () => wrap.classList.toggle('is-empty', !inp.value);
    inp.addEventListener('input', sync);
    inp.addEventListener('change', sync);
    sync();
  });
}

const chips = (group, options, value, cls = '') => `
  <div class="chips ${cls}" role="group" data-group="${group}">
    ${options.map(([v, label, ic]) => `<button type="button" class="chip" data-value="${esc(v)}" aria-pressed="${String(v) === String(value)}">${ic ? icon(ic) : ''}<span>${label}</span></button>`).join('')}
  </div>`;

function bindChips(scope, group, onChange) {
  const wrap = $(`[data-group="${group}"]`, scope);
  wrap?.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    $$('.chip', wrap).forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    onChange(btn.dataset.value);
  });
}

/* --- Umkreis in Kilometern --------------------------------------------------- */

const RADIUS_STEPS = [5, 15, 40, 100];
/** Budget-Regler: ganz rechts heißt „200 €+“ – dann gibt es keine Obergrenze. */
const budgetVal = (b) => (Number(b) >= 200 ? 100000 : Number(b));
const budgetLabel = (b) => (Number(b) >= 200 ? '200 €+' : `${b} €`);
const kmToReach = (km) => (km === 0 ? 0 : km <= 15 ? 1 : 2);
const reachToKm = (reach) => (reach === 0 ? 0 : reach === 2 ? 60 : 15);

/** Chips: (Zuhause) · 5 · 15 · 40 · 60 · 100 km · Eigener, plus Eingabefeld für den eigenen Wert. */
function radiusChips(group, km, { home = false } = {}) {
  const custom = km > 0 && !RADIUS_STEPS.includes(km);
  const opts = [...(home ? [[0, 'Zuhause', 'home']] : []), ...RADIUS_STEPS.map((k) => [k, `${k} km`]), ['eigen', custom ? `${km} km` : 'Eigene Entfernung']];
  return `
    ${chips(group, opts, custom ? 'eigen' : km, 'radius-chips')}
    <div class="row gap radius-custom" data-custom-for="${group}" ${custom ? '' : 'hidden'}>
      <input class="input narrow" type="number" min="1" max="200" inputmode="numeric" data-km-input="${group}" value="${custom ? km : ''}" placeholder="z. B. 25" aria-label="Eigener Umkreis in km">
      <span class="muted">km Umkreis</span>
    </div>`;
}

function bindRadius(scope, group, onChange) {
  const box = $(`[data-custom-for="${group}"]`, scope);
  const input = $(`[data-km-input="${group}"]`, scope);
  bindChips(scope, group, (v) => {
    if (v === 'eigen') {
      box.hidden = false;
      input.focus();
      return;
    }
    box.hidden = true;
    onChange(Number(v));
  });
  input?.addEventListener('change', () => {
    const km = Math.max(1, Math.min(200, Math.round(Number(input.value) || 0)));
    if (km) onChange(km);
  });
}

const on = (sel, ev, fn) => $$(sel, root).forEach((el) => el.addEventListener(ev, (e) => fn(e, el)));

/* Version 2: Unterseiten-Titel normal geschrieben (Gloock ~30px) mit Kicker neben dem Zurück-Knopf und Pinyon-Zierzeile.
   Großbuchstaben nur auf den Hauptseiten (Entdecken, Unsere Dates, Gesprächskarten) und in Spiel-Momenten. */
const TB_CAPS = new Set(['Entdecken', 'Unsere Dates', 'Gesprächskarten']);
const TB_TAGLINE = { Listen: 'nichts vergessen', 'Verbindung trennen': 'in Ruhe entscheiden', Impressum: 'wer dahintersteckt', Datenschutzerklärung: 'eure Daten, eure Sache', AGB: 'das Kleingedruckte', 'Date-Match': 'wischt, was euch gefällt', Abstimmung: 'gemeinsam entscheiden', 'Eure Vorschläge': 'wie für euch gemacht', Jahresrückblick: 'euer Jahr zu zweit', 'Eigenes Date': 'ganz nach euch', 'Eigene Idee': 'nur ihr kennt sie', 'Mit der Community teilen': 'andere inspirieren', Sammlungen: 'für jede Stimmung', 'Ich habe einen Code': 'gleich seid ihr verbunden', Überraschung: 'psst …', Einstellungen: 'alles für euch zwei' };
function topbar({ title, sub = '', back = null, eyebrow = '', actions = '', script = '' }) {
  const sub2 = FE2 && title && !TB_CAPS.has(title);
  const kicker = sub2 && back ? (back[0] === 'mehr' && back[2] === 'Zurück' ? 'Einstellungen' : back[2] ?? '') : '';
  if (sub2 && !script) script = TB_TAGLINE[title] ?? '';
  const bar = back || actions ? `
    <div class="detail-bar ${kicker ? 'set-bar' : ''}">
      ${back ? `<button class="back" data-back="${esc(back.join('|'))}" aria-label="Zurück zu ${esc(back[2] ?? 'vorher')}">${icon('left')}<span>${esc(back[2] ?? 'Zurück')}</span></button>` : '<span></span>'}
      ${kicker ? `<span class="set-kicker">${esc(kicker.toUpperCase())}</span>` : ''}
      ${actions ? `<div class="glass-actions">${actions}</div>` : ''}
    </div>` : '';
  return `${bar}
    <header class="topbar ${sub2 ? 'tb-sub' : ''}">
      ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
      ${title ? `<h1>${title}</h1>` : ''}
      ${script ? `<p class="v2-script">${esc(script)}</p>` : ''}
      ${sub ? `<p class="sub">${sub}</p>` : ''}
    </header>`;
}
function bindBack() {
  on('[data-back]', 'click', (_, el) => {
    const [name, param] = el.dataset.back.split('|');
    // Wie der Zurück-Knopf des Handys: zur vorherigen Seite, sonst zum angegebenen Ziel
    goBack([name, param || null]);
  });
}

/** Zweistufiges Löschen ohne Browser-Dialog: erster Tipp scharf schalten, zweiter bestätigt. */
function armed(btn, onConfirm, label = 'Nochmal tippen zum Löschen') {
  btn.addEventListener('click', () => {
    if (btn.dataset.armed) return onConfirm();
    btn.dataset.armed = '1';
    const old = btn.innerHTML;
    btn.classList.add('armed');
    btn.textContent = label;
    setTimeout(() => {
      delete btn.dataset.armed;
      btn.classList.remove('armed');
      btn.innerHTML = old;
    }, 3500);
  });
}

async function saveFile(filename, data, type) {
  try {
    const dl = await window.claude?.use?.('downloads');
    if (dl) {
      await dl.save({ filename, data });
      return;
    }
  } catch (e) {
    if (e?.code && e.code !== 'unavailable') return; // abgelehnt oder abgebrochen
  }
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const daytimeLabel = (d) => (d === 'abend' ? 'abends' : 'tagsüber');
/** „Heute Abend“, „Morgen tagsüber“, „Freitagabend“ … */
const whenLabel = (iso, d) => {
  const rel = relDay(iso);
  if (rel) return d === 'abend' ? `${rel} Abend` : `${rel} tagsüber`;
  const wd = new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long' });
  return d === 'abend' ? `${wd}abend` : `${wd} tagsüber`;
};
const ctxLine = (c) => `${relDay(c.date) ?? fmtShort(c.date)} · ${daytimeLabel(c.daytime)}${c.budget != null ? ` · bis ${c.budget} €` : ''}`;

const weatherGlyph = (w) => (w?.wet ? 'rain' : w?.clear ? 'sun' : 'cloud');

function weatherPill(w, daytime = '') {
  if (!w?.icon) return '';
  const g = weatherGlyph(w);
  return `<span class="pill">${icon(g === 'sun' && daytime === 'abend' ? 'moon' : g)}${w.temp != null ? `${w.temp}° · ` : ''}${esc(w.label)}</span>`;
}

function resolveDate(ctx) {
  const t = today();
  if (ctx.when === 'tonight') return isoDate(t);
  if (ctx.when === 'weekend') {
    const dow = t.getDay();
    return isoDate(dow === 6 || dow === 0 ? t : addDays(t, 6 - dow));
  }
  return ctx.date && ctx.date >= isoDate(t) ? ctx.date : isoDate(t);
}

/* --- Dates aus Sicht des aktuellen Nutzers ---------------------------------- */

function fullPlan(d) {
  if (!d.surprise) return d;
  const secret = S().secrets[d.id];
  return secret ? { ...secret, ...pickMeta(d) } : null;
}
const pickMeta = (d) => ({ id: d.id, date: d.date, start: d.start, end: d.end, plannedBy: d.plannedBy, surprise: d.surprise, hint: d.hint, wear: d.wear ?? '', ratings: d.ratings ?? {}, createdAt: d.createdAt, ...(d.openAt ? { openAt: d.openAt, openWhen: d.openWhen } : {}) });
/** Was anziehen / mitnehmen? Aus dem Wetter – darf auch bei Überraschungen jeder sehen. */
function wearHint(w, place = '') {
  const out = [];
  if (w?.temp != null && w.temp <= 5) out.push(`Warm anziehen – ${w.temp} °C`);
  if (w?.label && /regen|schauer|gewitter/i.test(w.label) && place !== 'drinnen') out.push('Regenschirm einpacken');
  return out.join(' · ');
}

function dateTitle(d) {
  if (isHiddenFromMe(d)) return `Überraschung von ${nameOf(d.plannedBy)}`;
  return fullPlan(d)?.title ?? 'Überraschung';
}
// Eigene Dates ohne gewähltes Symbol: aus dem Titel raten (sonst ein Herz)
const OWN_EMOJI = [
  [/weihnachtsmarkt|christkindl|nikolausmarkt|adventsmarkt|advent|glühwein|punsch/i, '🎄'],
  [/lichter|spazier|bummel/i, '🚶'],
  [/konzert|musik|oper|festival|band|jazz|tanz/i, '🎶'],
  [/kino|film/i, '🎬'],
  [/theater|musical|kabarett|comedy|show/i, '🎭'],
  [/kaffee|café|cafe|kuchen/i, '☕'],
  [/\bbar\b|cocktail|wein|drinks|bier/i, '🍷'],
  [/essen|dinner|restaurant|brunch|frühstück|pizza|sushi|koch|grill|italiener|grieche/i, '🍝'],
  [/museum|ausstellung|galerie/i, '🏛️'],
  [/therme|sauna|wellness|\bspa\b|massage/i, '♨️'],
  [/eislauf|schlittschuh|\bski|rodel|schlitten/i, '⛸️'],
  [/wander|spazier|berg|fahrrad|radtour/i, '🥾'],
  [/spiel|bowling|minigolf|escape/i, '🎲'],
  [/picknick|park\b|see\b/i, '🧺'],
  [/reise|urlaub|trip|ausflug|städtetour/i, '🌍'],
  [/geburtstag|jahrestag|hochzeit|geschenk/i, '🎁'],
  [/foto/i, '📸'],
];
const guessOwnEmoji = (text) => OWN_EMOJI.find(([re]) => re.test(text ?? ''))?.[1] ?? '';
// Allgemeine Zeichen ohne Kategorie – dann lieber raten bzw. neutral
const GENERIC_EMOJI = new Set(['✨', '💞', '💡', '⭐', '💘', '']);
function dateEmoji(d) {
  if (isHiddenFromMe(d)) return '🎁';
  const plan = fullPlan(d);
  // 1. Kategorie der Idee (aktueller Katalog), 2. gespeichertes Zeichen, 3. aus Titel und Ablauf raten, 4. neutral: Kalender
  const fromIdea = ideaById(plan?.ideaId ?? d.ideaId)?.emoji;
  if (fromIdea && !GENERIC_EMOJI.has(fromIdea)) return fromIdea;
  const e = plan?.emoji ?? '';
  if (e && !GENERIC_EMOJI.has(e)) return e;
  return guessOwnEmoji([plan?.title ?? d.title ?? '', ...(plan?.steps ?? []).map((x) => x.title ?? x.t ?? ''), ...(plan?.steps ?? []).map((x) => x.place?.category ?? '')].join(' ')) || '📅';
}
function plannerLabel(d) {
  if (d.plannedBy === 'both') return 'Zusammen geplant';
  if (d.plannedBy === myRole()) return d.surprise ? 'Deine Überraschung' : 'Von dir geplant';
  return `Geplant von ${nameOf(d.plannedBy)}`;
}

/* ---------------------------------------------------------------- Liebespost-Umschlag (Überraschung)
   Vorderseite: Luftpost-Rand, Briefmarke, Poststempel, „an …“. Antippen dreht ihn um (0,5 s);
   hinten sitzt das Wachssiegel auf der Klappe. Siegel antippen (ab Öffnungszeit): Siegel bricht,
   Klappe geht auf, die Karte mit dem Date gleitet heraus. */
const WD_CAPS = ['SO', 'MO', 'DI', 'MI', 'DO', 'FR', 'SA'];
const lpOpenAt = (d) => d.openAt || `${d.date}T${d.start || '19:00'}`;
function lpNotBefore(d) {
  const dt = new Date(lpOpenAt(d));
  const h = dt.getHours();
  const m = dt.getMinutes();
  return `NICHT ÖFFNEN VOR ${WD_CAPS[dt.getDay()]}, ${h}${m ? `:${String(m).padStart(2, '0')}` : ''} UHR`;
}
/** Darf der Umschlag jetzt geöffnet werden? (Inhalt ist für mich freigegeben, noch nicht geöffnet) */
const lpReady = (d) => !isHiddenFromMe(d) && !!d.revealed && !!d.openAt && d.plannedBy !== myRole() && d.plannedBy !== 'both' && !L().opened?.[d.id];
/** Zeigt dieses Date (noch) einen Umschlag statt des Plans? */
const lpShows = (d) => isHiddenFromMe(d) || (FE2 && lpReady(d) && !!d.openAt);
const LP_HEART = '<path d="M12 21s-7-4.4-9.3-9A5.3 5.3 0 0 1 12 6.6 5.3 5.3 0 0 1 21.3 12c-2.3 4.6-9.3 9-9.3 9z"/>';
function lpStamp() {
  const holes = [];
  for (let x = 2; x <= 32; x += 4) holes.push(`<circle cx="${x}" cy="0" r="1.6"/><circle cx="${x}" cy="40" r="1.6"/>`);
  for (let y = 2; y <= 38; y += 4) holes.push(`<circle cx="0" cy="${y}" r="1.6"/><circle cx="34" cy="${y}" r="1.6"/>`);
  return `<svg class="lp-stamp" viewBox="0 0 34 40" aria-hidden="true"><rect width="34" height="40" fill="#FBF7F0"/><rect x="3.5" y="3.5" width="27" height="33" fill="#DFB4B5"/><g transform="translate(8 9) scale(.75)" fill="#4D0E12">${LP_HEART}</g><g fill="#F4EEE3">${holes.join('')}</g></svg>`;
}
function lpPostmark(iso) {
  const [y, m, d] = String(iso || '').split('-');
  const waves = [0, 1, 2, 3].map((i) => `<path d="M44 ${12 + i * 6} q6 -4 12 0 t12 0 t12 0 t12 0 t12 0 t12 0"/>`).join('');
  return `<svg class="lp-postmark" viewBox="0 0 120 44" aria-hidden="true" fill="none" stroke="#85383E" stroke-width="1.1"><circle cx="22" cy="22" r="19"/><circle cx="22" cy="22" r="14.5" stroke-width=".7"/><text x="22" y="24.6" text-anchor="middle" font-size="7.2" fill="#85383E" stroke="none" font-family="DM Sans, sans-serif" letter-spacing=".3">${d ?? ''}·${m ?? ''}·${(y ?? '').slice(2)}</text>${waves}</svg>`;
}
function lpSealHTML(d) {
  const lk = look();
  const by = (nameOf(d.plannedBy) || '?').trim()[0]?.toUpperCase() ?? '?';
  const mark = lk.mono ? monogram() : esc(by);
  const half = (k) => `<span class="lp-sh ${k}"><span class="script">${mark}</span></span>`;
  return `<span class="lp-seal ${lk.seal === 'oliv' ? 'oliv' : ''}" role="button" tabindex="0" aria-label="Siegel">${half('l')}${half('r')}</span>`;
}
/** size: 'sm' (Vorschau) | 'lg' (Umschlag-Seite) */
function loveEnvHTML(d, { size = 'sm' } = {}) {
  const ready = lpReady(d);
  const hint = [d.wear, d.hint].filter(Boolean)[0];
  const plan = ready ? fullPlan(d) : null;
  const title = ready ? dateTitle(d) : '';
  const tag = plan?.tagline || plan?.teaser || 'für euch zwei';
  const st = new Date(`${d.date}T${d.start || '19:00'}`);
  const cardDate = `${fmtDate(d.date, { weekday: 'long' }).toUpperCase()} · ${st.getDate()}. ${MONTHS[st.getMonth()].toUpperCase()} · ${st.getHours()}${st.getMinutes() ? `:${String(st.getMinutes()).padStart(2, '0')}` : ''} UHR`;
  const until = ready ? '' : untilText(lpOpenAt(d));
  const cap = ready ? 'ZUM ÖFFNEN SIEGEL ANTIPPEN' : until ? `NOCH ${until.toUpperCase()}` : 'BALD';
  return `
    <div class="lp lp-${size}" data-lp="${esc(d.id)}" data-state="front" data-ready="${ready ? 1 : 0}" role="button" tabindex="0" aria-label="Überraschung von ${esc(nameOf(d.plannedBy))} – antippen zum Umdrehen">
      ${hint ? `<div class="lp-hint" aria-hidden="true"><span class="lp-k">HINWEIS 1</span><span class="script">${esc(hint)}</span></div>` : ''}
      <div class="lp-flip">
        <div class="lp-face lp-front">
          <div class="lp-air"><div class="lp-paper">
            <p class="lp-k lp-per">PER LIEBESPOST</p>
            <p class="lp-from">von ${esc(nameOf(d.plannedBy))}</p>
            ${lpPostmark(d.date)}
            ${lpStamp()}
            <p class="lp-to script">an ${esc(nameOf(myRole()) || 'dich')}</p>
            <p class="lp-k lp-nb">${esc(lpNotBefore(d))}</p>
          </div></div>
        </div>
        <div class="lp-face lp-back">
          <div class="lp-inside"></div>
          <div class="lp-card" ${ready ? 'role="button" tabindex="0" aria-label="Zum Date"' : 'aria-hidden="true"'}>
            ${ready ? `<p class="lp-k">${esc(cardDate)}</p><h3>${esc(title)}</h3><p class="script">${esc(tag)}</p>` : ''}
          </div>
          <div class="lp-pocket"><svg viewBox="0 0 100 62" preserveAspectRatio="none" aria-hidden="true"><path d="M0 62 L50 33 L100 62" fill="none" stroke="#D7CAB7" stroke-width=".35" vector-effect="non-scaling-stroke"/></svg></div>
          <div class="lp-flap"></div>
          ${lpSealHTML(d)}
          <p class="lp-k lp-cap">${esc(cap)}</p>
        </div>
      </div>
    </div>`;
}
function lpFinish(id, sync = true) {
  L().opened = { ...(L().opened ?? {}), [id]: Date.now() };
  store.saveLocal();
  if (!sync) return; // erst beim Antippen der Karte speichern – sonst baut die Seite neu auf und die Karte verschwindet
  const d = S().dates.find((x) => x.id === id);
  if (d && !d.openedAt) store.update((s) => {
    const x = s.dates.find((y) => y.id === id);
    if (x && !x.openedAt) x.openedAt = Date.now();
  });
}
function lpOpen(lp) {
  if (lp.dataset.state === 'opening' || lp.dataset.state === 'open') return;
  const id = lp.dataset.lp;
  if (calmMotion()) {
    lp.dataset.state = 'open';
    lpFinish(id, false);
    return;
  }
  lp.dataset.state = 'opening';
  setTimeout(() => {
    lp.dataset.state = 'open';
    lpFinish(id, false);
  }, 1500);
}
function lpToDate(id) {
  lpFinish(id);
  if (current.name === 'date' && current.param === id) render(true);
  else go('date', id);
}
document.addEventListener('click', (e) => {
  const lp = e.target.closest?.('.lp');
  if (!lp) return;
  e.preventDefault();
  const st = lp.dataset.state;
  const ready = lp.dataset.ready === '1';
  if (st === 'open') {
    if (e.target.closest('.lp-card')) lpToDate(lp.dataset.lp);
    return;
  }
  if (st === 'opening') return;
  if (st === 'back' && e.target.closest('.lp-seal')) {
    if (ready) return lpOpen(lp);
    const seal = lp.querySelector('.lp-seal');
    seal.classList.remove('nope');
    void seal.offsetWidth;
    seal.classList.add('nope');
    return;
  }
  if (st === 'front' && ready && calmMotion()) return lpOpen(lp);
  lp.dataset.state = st === 'front' ? 'back' : 'front';
  lp.setAttribute('aria-label', lp.dataset.state === 'back' ? (ready ? 'Rückseite – Siegel antippen zum Öffnen' : 'Rückseite – noch versiegelt') : 'Vorderseite – antippen zum Umdrehen');
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.lp')) {
    e.preventDefault();
    e.target.click();
  }
});

/** Überraschungs-Umschlag für die überraschte Person. ready = Inhalt ist da, darf geöffnet werden. */
function renderEnvelope(d, ready) {
  const until = !ready && d.openAt ? untilText(d.openAt) : '';
  const hints = [d.hint, d.wear].filter(Boolean);
  if (FE2) {
    document.body.classList.add('pg-moos');
    setThemeColor('#5C5530');
    const target = d.openAt || `${d.date}T${d.start}`;
    const ms = Math.max(0, new Date(target) - new Date());
    const parts = [[Math.floor(ms / 864e5), 'TAGE'], [Math.floor((ms % 864e5) / 36e5), 'STD'], [Math.floor((ms % 36e5) / 6e4), 'MIN']];
    const when = d.openAt ? fmtDate(d.openAt.slice(0, 10), { weekday: 'long' }) + `, ${Number(d.openAt.slice(11, 13))}${d.openAt.slice(14, 16) !== '00' ? `:${d.openAt.slice(14, 16)}` : ''} Uhr` : 'nach dem Date';
    root.innerHTML = `
      ${topbar({ title: '', back: ['dates', '', 'Unsere Dates'] })}
      <section class="v2-envpage">
        <p class="v2-kicker">${ready ? 'ES IST SO WEIT' : 'EIN GEHEIMES DATE'}</p>
        <h1>${ready ? 'Jetzt<br>öffnen' : 'Nicht<br>öffnen'}</h1>
        ${ready ? '' : `<p class="script">bis ${esc(when)}</p>`}
        <div class="lp-stage">${loveEnvHTML(d, { size: 'lg' })}</div>
        ${ready ? '' : `<div class="v2-count">${parts.map(([v, l]) => `<span><b>${String(v).padStart(2, '0')}</b><small>${l}</small></span>`).join('')}</div>`}
        <p class="env-count" id="env-count">${ready ? 'Ihr dürft ihn jetzt öffnen.' : `${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${esc(d.start)} Uhr`}</p>
        ${hints.length ? `<p class="v2-kicker v2-hk">HINWEISE</p><div class="v2-hints">${hints.map((h) => `<span>${esc(h)}</span>`).join('')}</div>` : ''}
        ${ready ? '<button type="button" class="btn primary big" id="lp-open">Umschlag öffnen</button>' : ''}
      </section>
      <div class="actions">${calendarButtons()}</div>
      <div class="v2-stripes v2-envstripes" aria-hidden="true"></div>`;
    bindBack();
    bindCalendarButtons({ ...d, title: `Überraschung von ${nameOf(d.plannedBy)}`, emoji: '🎁', steps: [] });
    lastPlan = null;
    $('#lp-open')?.addEventListener('click', (e) => {
      const lp = $('.lp');
      const btn = e.currentTarget;
      if (lp.dataset.state === 'open') return lpToDate(d.id);
      btn.textContent = 'Zum Date';
      if (lp.dataset.state === 'front' && !calmMotion()) {
        lp.dataset.state = 'back';
        setTimeout(() => lpOpen(lp), 550);
      } else lpOpen(lp);
    });
    return;
  } else root.innerHTML = `
    ${topbar({ title: '', back: ['dates', '', 'Unsere Dates'] })}
    <section class="env-wrap">
      <button type="button" class="env ${ready ? 'ready' : ''}" id="env" aria-label="${ready ? 'Umschlag öffnen' : 'Umschlag ist noch versiegelt'}">
        <span class="env-card"><span class="env-card-t">${ready ? esc(dateTitle(d)) : ''}</span></span>
        <span class="env-back"></span>
        <span class="env-front"></span>
        <span class="env-flap"></span>
        <span class="env-seal"><span class="seal-half l"></span><span class="seal-half r"></span>${icon('rings')}</span>
      </button>
      <p class="eyebrow center">Überraschung von ${esc(nameOf(d.plannedBy))}</p>
      <h1 class="center env-when">${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}<br><small>${esc(d.start)}${d.end ? `–${esc(d.end)}` : ''} Uhr</small></h1>
      ${hints.length ? `<div class="env-hints">${hints.map((h) => `<span>${esc(h)}</span>`).join('')}</div>` : ''}
      <p class="center env-count" id="env-count">${ready ? 'Ihr dürft ihn jetzt öffnen.' : until ? `Öffnet sich in ${until}` : d.openAt ? 'Öffnet sich gleich' : 'Was ihr macht, erfährst du nach dem Date.'}</p>
      ${ready ? '<button type="button" class="btn primary big" id="env-open">Umschlag öffnen</button>' : ''}
    </section>
    <div class="actions">${calendarButtons()}</div>`;
  bindBack();
  bindCalendarButtons({ ...d, title: `Überraschung von ${nameOf(d.plannedBy)}`, emoji: '🎁', steps: [] });
  lastPlan = null;
  const env = $('#env');
  const open = () => {
    if (env.classList.contains('opening')) return;
    env.classList.add('opening');
    const finish = () => {
      L().opened = { ...(L().opened ?? {}), [d.id]: Date.now() };
      store.saveLocal();
      if (!d.openedAt) store.update((s) => {
        const x = s.dates.find((y) => y.id === d.id);
        if (x && !x.openedAt) x.openedAt = Date.now();
      });
      render(true);
    };
    setTimeout(finish, calmMotion() ? 500 : 1800);
    env.addEventListener('click', finish, { once: true }); // antippen überspringt
  };
  env.addEventListener('click', () => {
    if (ready) return open();
    env.classList.remove('wobble');
    void env.offsetWidth;
    env.classList.add('wobble');
    const u = d.openAt ? untilText(d.openAt) : '';
    $('#env-count').textContent = u ? `Noch nicht – noch ${u}` : 'Noch nicht – bis nach dem Date';
  });
  $('#env-open')?.addEventListener('click', open);
}

/** Vergangene eigene Überraschungen automatisch auflösen, damit beide den Plan sehen. */
/** Jetzt als „YYYY-MM-DDTHH:MM“ (Ortszeit) – zum Vergleich mit openAt. */
const nowLocal = () => {
  const n = new Date();
  return `${isoDate(n)}T${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
};
/** Wann darf der Umschlag geöffnet werden? sofort | morgen (8 Uhr am Date-Tag) | 2h (2 Std. vor Start) | start */
function openAtFor(date, start, when = '2h') {
  if (when === 'sofort') return nowLocal();
  if (when === 'morgen') return `${date}T08:00`;
  const [h, m] = String(start || '19:00').split(':').map(Number);
  const dt = new Date(`${date}T00:00:00`);
  dt.setHours(h, m - (when === 'start' ? 0 : 120));
  return `${isoDate(dt)}T${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
}
const OPEN_WHEN = [['sofort', 'Sofort'], ['morgen', 'Am Morgen'], ['2h', '2 Std. vorher'], ['start', 'Erst beim Start']];
/** „1 Tag 4 Std.“ bis zu einem Zeitpunkt */
function untilText(local) {
  const ms = new Date(local) - new Date();
  if (ms <= 0) return '';
  const min = Math.ceil(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  return d ? `${d} ${d === 1 ? 'Tag' : 'Tage'}${h ? ` ${h} Std.` : ''}` : h ? `${h} Std.${m ? ` ${m} Min.` : ''}` : `${m} Min.`;
}

function autoReveal() {
  const sync = store.syncInfo();
  if (sync.mode === 'shared' && !sync.ready) return;
  const role = myRole();
  const t = isoDate(today());
  // Nach dem Date – oder wenn der Umschlag sich öffnen darf (Zeit vom Planer gewählt)
  const due = S().dates.filter((d) => d.surprise && d.plannedBy === role && (d.date < t || (d.openAt && d.openAt <= nowLocal())) && S().secrets[d.id]);
  if (due.length) due.forEach((d) => reveal(d.id, false));
}

function reveal(id, announce = true) {
  store.update((s) => {
    const d = s.dates.find((x) => x.id === id);
    const secret = s.secrets[id];
    if (!d || !secret) return;
    const { checks, ...plan } = secret;
    Object.assign(d, plan, pickMeta(d), { surprise: false, revealed: true });
    delete s.secrets[id];
  });
  if (announce) toast('Überraschung aufgelöst');
}


/* ================================================================ Animationen & kleine Momente (Vorschau ?ds2)
   Ruhig: nur transform/opacity, 0,4–1,8 s, antippen überspringt, nie blockierend.
   „Bewegung reduzieren“ (oder ein langsames Gerät): nur Einblenden. */

const calmMotion = () => {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches || session.slowDevice === true;
  } catch {
    return false;
  }
};
// Langsames Gerät erkennen: ein paar Bilder messen – unter ~45 fps → ruhige Variante
if (FE2 && typeof requestAnimationFrame === 'function') {
  let n = 0;
  const t0 = performance.now();
  const tick = () => (++n < 20 ? requestAnimationFrame(tick) : (session.slowDevice = (performance.now() - t0) / 20 > 22));
  requestAnimationFrame(tick);
}
const ringsSVG = (cls = '') => `<span class="mo-rings ${cls}" aria-hidden="true"><svg class="mo-r l" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16.5"/></svg><svg class="mo-r r" viewBox="0 0 36 36"><circle cx="18" cy="18" r="16.5"/></svg></span>`;

/** Ein Moment über der App: Creme-Fläche, antippen oder nach ms ausblenden. */
function showMoment(html, { ms = 1600, cls = '', onClose = null, keep = false } = {}) {
  document.querySelector('.mo')?.remove();
  const el = document.createElement('div');
  el.className = `mo ${cls} ${calmMotion() ? 'calm' : ''}`;
  el.setAttribute('role', 'dialog');
  el.innerHTML = `<div class="mo-in">${html}</div>`;
  document.body.append(el);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
    session.moment = null;
    onClose?.();
    setTimeout(maybeMoments, 450); // nächster Moment (z. B. Match nach „Erlebt“)
  };
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-mo-keep]')) return;
    close();
  });
  if (!keep) setTimeout(close, ms + (calmMotion() ? 400 : 0));
  session.moment = el;
  return { el, close };
}

/** Welche Momente stehen an? Immer nur einer auf einmal. */
function maybeMoments() {
  if (session.moment || !myRole() || document.querySelector('.sheet-backdrop')) return;
  if (!['start', 'date', 'dates', 'entdecken'].includes(current.name)) return;
  maybeErlebt() || maybeQuestStep() || maybeStamp() || maybeMatchMoment() || maybeMilestone();
}

/* --- 2. Date-Match: einmal pro Match, auch wenn er entstanden ist, während man weg war --- */
function allMatches() {
  const out = [];
  for (const p of S().polls.filter((x) => x.kind === 'swipe' && x.deck)) {
    for (const id of matchState(p).matches) {
      const idea = matchIdea(p, id);
      if (idea) out.push({ key: `${p.id}:${id}`, idea });
    }
  }
  return out;
}
function maybeMatchMoment() {
  if (!partnerJoined()) return false;
  const l = L();
  const all = allMatches();
  if (!Array.isArray(l.matchSeen)) {
    l.matchSeen = all.map((m) => m.key); // ältere Matches nicht nachträglich feiern
    store.saveLocal();
    return false;
  }
  const m = all.find((x) => !l.matchSeen.includes(x.key));
  if (!m) return false;
  l.matchSeen = [...l.matchSeen, m.key].slice(-300);
  store.saveLocal();
  favRegistry.set(m.idea.id, m.idea);
  const card = (cls) => `<span class="mm-card ${cls}"><span class="reco-ico" aria-hidden="true">${glyph(m.idea.emoji ?? '💞')}</span><strong>${esc(m.idea.title)}</strong></span>`;
  const ini = (r) => esc((nameOf(r) || '?').trim()[0]?.toUpperCase() ?? '?');
  const meta = [fmtDuration(ideaTotalMin(m.idea)), fmtEuro(m.idea.cost ?? 0)].filter(Boolean).join(' · ');
  const { close } = FE2 ? showMoment(`
    <div class="v2-match" data-mo-keep>
      <p class="v2-kicker">Ihr habt beide gewischt</p>
      <h2 class="v2-match-h">Date-<br>Match</h2>
      <div class="v2-matchbox v2-checker"><div class="v2-matchbox-in">
        <p class="v2-the">THE</p><p class="v2-perfect">PERFECT</p><p class="script v2-m">Match</p>
        <div class="v2-pair"><span class="v2-ini a">${ini('a')}</span><svg viewBox="0 0 34 22" aria-hidden="true"><path d="M2 11h30" stroke="var(--rosenholz)" stroke-width="1.5" stroke-dasharray="3 4"/><path d="M17 17s-6-3.6-6-7.4A3 3 0 0 1 17 8a3 3 0 0 1 6 1.6C23 13.4 17 17 17 17z" fill="var(--rosenholz)"/></svg><span class="v2-ini b">${ini('b')}</span></div>
        <p class="v2-kicker">Euer gemeinsames Date</p>
        <p class="v2-match-t">${esc(m.idea.title)}</p>
        <p class="v2-match-meta">${esc(meta)}</p>
      </div></div>
      <p class="v2-match-n">${allMatches().length === 1 ? 'Euer erstes Match' : `${allMatches().length} Matches bisher`}</p>
      <div class="v2-match-btns"><button type="button" class="btn" id="mm-plan">Gleich planen</button><button type="button" class="btn ghost" id="mm-all">Alle Matches</button></div>
    </div>`, { cls: 'mo-match v2', keep: true }) : showMoment(`
    <div class="mm-stage">${card('l')}${card('r')}</div>
    <p class="mo-big mm-t">Ihr wollt beide:<br><em>${esc(m.idea.title)}</em></p>
    <div class="row gap mm-btns" data-mo-keep><button type="button" class="btn primary" id="mm-plan">Jetzt planen</button><button type="button" class="btn" id="mm-later">Später</button></div>`, { cls: 'mo-match', keep: true });
  $('#mm-plan')?.addEventListener('click', (e) => {
    close();
    planIdeaNow(m.idea, e.currentTarget);
  });
  $('#mm-later')?.addEventListener('click', close);
  $('#mm-all')?.addEventListener('click', () => {
    close();
    const pid = m.key.split(':')[0];
    go('match', pid);
  });
  return true;
}
/* --- 10. Meilensteine: kleine Karte auf der Startseite (siehe milestoneCard) --- */
function maybeMilestone() {
  return false;
}
const MILESTONES = [1, 10, 25, 50, 100];
function currentMilestone() {
  const done = doneDates();
  const l = L();
  const seen = l.milestonesSeen ?? [];
  const n = done.length;
  // Nur zeigen, wenn der Meilenstein frisch ist (in den letzten 14 Tagen erreicht)
  const recent = isoDate(addDays(today(), -3));
  const hit = [...MILESTONES].reverse().find((x) => n >= x && !seen.includes(`n${x}`) && done[x - 1]?.date >= recent);
  // Nur den zuletzt erreichten zeigen, frühere still abhaken
  if (hit) {
    const first = done[0];
    const firstPlan = first ? fullPlan(first) : null;
    const hitDate = done[hit - 1];
    return { key: `n${hit}`, older: MILESTONES.filter((x) => x < hit).map((x) => `n${x}`), text: hit === 1 ? `Euer erstes Date: „${dateTitle(hitDate)}“. Schön, dass ihr hier seid.` : `Euer ${hit}. Date. Das erste war „${firstPlan?.title ?? dateTitle(first)}“ im ${MONTHS[Number(first.date.slice(5, 7)) - 1]}.` };
  }
  const joined = S().settings.partnerJoinedAt;
  if (n > 0 && typeof joined === 'number' && Date.now() - joined >= 365 * 86400000 && !seen.includes('jahr1')) return { key: 'jahr1', older: [], text: `Ein Jahr Datewell zu zweit – ${plural(n, 'Date', 'Dates')} erlebt.` };
  return null;
}
function milestoneCard() {
  if (!FE2 || !myRole()) return '';
  const m = currentMilestone();
  if (!m) return '';
  return `
    <article class="ms-card" data-ms="${m.key}" data-ms-old="${m.older.join(',')}">
      ${ringsSVG()}
      <p class="grow">${esc(m.text)}</p>
      <button type="button" class="icon-btn small" data-ms-close aria-label="Ausblenden">${icon('x')}</button>
    </article>`;
}
function bindMilestone() {
  const el = $('.ms-card');
  if (!el) return;
  const done = () => {
    L().milestonesSeen = [...new Set([...(L().milestonesSeen ?? []), el.dataset.ms, ...el.dataset.msOld.split(',').filter(Boolean)])];
    // Für den Jahresrückblick merken, wann der Meilenstein erreicht war
    L().milestoneLog = { ...(L().milestoneLog ?? {}), [el.dataset.ms]: isoDate(today()) };
    store.saveLocal();
    el.classList.add('gone');
    setTimeout(() => el.remove(), 300);
  };
  el.querySelector('[data-ms-close]').addEventListener('click', done);
  // Wegwischen
  let x0 = null;
  el.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (x0 == null) return;
    const dx = e.touches[0].clientX - x0;
    el.style.transform = `translateX(${dx}px)`;
    el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / 220));
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const dx = (e.changedTouches[0]?.clientX ?? x0) - x0;
    x0 = null;
    if (Math.abs(dx) > 90) done();
    else {
      el.style.transform = '';
      el.style.opacity = '';
    }
  });
}

/* --- 5. „Lasst den Zufall entscheiden“ --- */
function openShuffle(pool, { title = 'Lasst den Zufall entscheiden' } = {}) {
  const f = { heute: false, zuhause: false, billig: false };
  let rounds = 0;
  const fit = (i) => (!f.zuhause || i.reach === 0) && (!f.billig || (i.cost ?? 0) <= 20)
    && (!isSeasonal(i) || ideaInSeason(i, isoDate(today())))
    && (!f.heute || weatherFit(i, { date: isoDate(today()), weather: discover.feedWeather ?? { known: false } }));
  const draw = (el) => {
    const list = pool.filter(fit);
    const stage = el.querySelector('.sh-stage');
    const msg = el.querySelector('.sh-msg');
    if (!list.length) {
      stage.innerHTML = '';
      msg.textContent = 'Dafür passt gerade nichts – lockert die Auswahl.';
      return;
    }
    const pick = list[Math.floor(Math.random() * list.length)];
    favRegistry.set(pick.id, pick);
    const fan = [...list].sort(() => Math.random() - 0.5).slice(0, 4).filter((x) => x.id !== pick.id).slice(0, 3);
    stage.innerHTML = [...fan, pick].map((i, k, arr) => `<span class="sh-card ${k === arr.length - 1 ? 'top' : ''}" style="--k:${k};--n:${arr.length}"><span class="reco-ico" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span><strong>${esc(i.title)}</strong><small>${esc([fmtEuro(i.cost ?? 0), fmtDuration(ideaTotalMin(i))].join(' · '))}</small></span>`).join('');
    stage.classList.remove('go');
    void stage.offsetWidth;
    stage.classList.add('go');
    msg.textContent = rounds >= 3 ? 'Na gut – dann die hier? ;)' : '';
    el.querySelector('#sh-plan').dataset.id = pick.id;
    el.querySelector('#sh-again').disabled = rounds >= 3;
  };
  openSheet(title, `
    <div class="chips sh-filter">${[['heute', 'Heute'], ['zuhause', 'Zuhause'], ['billig', 'Unter 20 €']].map(([k, l]) => `<button type="button" class="chip" data-shf="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
    <div class="sh-stage ${calmMotion() ? 'calm' : ''}" aria-live="polite"></div>
    <p class="muted small center sh-msg"></p>
    <div class="row gap"><button type="button" class="btn primary grow" id="sh-plan">Planen</button><button type="button" class="btn grow" id="sh-again">Nochmal mischen</button></div>`, (sh) => {
    sh.querySelectorAll('[data-shf]').forEach((b) => b.addEventListener('click', () => {
      f[b.dataset.shf] = !f[b.dataset.shf];
      b.setAttribute('aria-pressed', String(f[b.dataset.shf]));
      draw(sh);
    }));
    sh.querySelector('#sh-again').addEventListener('click', () => {
      rounds++;
      draw(sh);
    });
    sh.querySelector('#sh-plan').addEventListener('click', (e) => {
      const idea = favRegistry.get(e.currentTarget.dataset.id) ?? ideaById(e.currentTarget.dataset.id);
      closeSheet();
      if (idea) planIdeaNow(idea, e.currentTarget);
    });
    draw(sh);
  });
}

/* --- 3. „It's date o'clock“: Uhr in der Karte des heutigen Dates --- */
function oclockHTML(d) {
  const [h, m] = String(d.start || '19:00').split(':').map(Number);
  const start = new Date(`${d.date}T00:00:00`);
  start.setHours(h, m);
  const from = Math.max(new Date(`${d.date}T00:00:00`).getTime(), d.createdAt && d.createdAt < start.getTime() ? d.createdAt : 0);
  const now = Date.now();
  const due = now >= start.getTime();
  const p = due ? 1 : Math.max(0, Math.min(1, (now - from) / Math.max(1, start.getTime() - from)));
  const C = 2 * Math.PI * 21;
  const min = Math.max(0, Math.ceil((start.getTime() - now) / 60000));
  const played = !!L().oclock?.[d.id];
  const play = due && !played && now - start.getTime() < 2 * 3600 * 1000;
  return `
    <div class="oc ${due ? 'due' : ''} ${play ? 'play' : ''}" data-oclock="${d.id}" data-start="${start.getTime()}" data-from="${from}">
      <svg class="oc-clock" viewBox="0 0 48 48" aria-hidden="true">
        <circle class="oc-track" cx="24" cy="24" r="21"/>
        <circle class="oc-ring" cx="24" cy="24" r="21" style="stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - p)).toFixed(1)}"/>
        <g class="oc-hands"><line x1="24" y1="24" x2="24" y2="13"/><line x1="24" y1="24" x2="31" y2="24"/></g>
      </svg>
      <span class="oc-text">${due ? '<em>It’s date o’clock</em>' : `Noch ${min >= 60 ? `${Math.floor(min / 60)} Std. ${min % 60} Min.` : `${min} Min.`}`}</span>
    </div>`;
}
function tickOclock() {
  const el = $('[data-oclock]');
  if (!el) return;
  const id = el.dataset.oclock;
  if (el.classList.contains('play')) {
    L().oclock = { ...(L().oclock ?? {}), [id]: Date.now() };
    store.saveLocal();
  }
  const start = Number(el.dataset.start);
  if (!el.classList.contains('due') && Date.now() >= start) return render(); // jetzt ist es so weit
  const from = Number(el.dataset.from);
  const C = 2 * Math.PI * 21;
  const p = Math.max(0, Math.min(1, (Date.now() - from) / Math.max(1, start - from)));
  el.querySelector('.oc-ring')?.style.setProperty('stroke-dashoffset', (C * (1 - p)).toFixed(1));
  const min = Math.max(0, Math.ceil((start - Date.now()) / 60000));
  const t = el.querySelector('.oc-text');
  if (t && !el.classList.contains('due')) t.textContent = `Noch ${min >= 60 ? `${Math.floor(min / 60)} Std. ${min % 60} Min.` : `${min} Min.`}`;
}
if (FE2) setInterval(() => current.name === 'start' && tickOclock(), 30_000);

/* --- 1. „Erlebt“-Moment --- */
const doneDates = () => S().dates.filter((d) => dateState(d) === 'done' && !d.failed && !isHiddenFromMe(d)).sort((a, b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')));
function maybeErlebt() {
  const done = doneDates();
  const l = L();
  // Beim ersten Mal: ältere Dates still als „gefeiert“ merken
  if (!Array.isArray(l.celebrated)) {
    const old = isoDate(addDays(today(), -7));
    l.celebrated = done.filter((d) => d.date < old).map((d) => d.id);
    store.saveLocal();
  }
  const fresh = done.filter((d) => !l.celebrated.includes(d.id));
  if (!fresh.length) return false;
  const d = fresh.at(-1);
  l.celebrated = [...l.celebrated, ...fresh.map((x) => x.id)].slice(-500);
  store.saveLocal();
  const nr = done.findIndex((x) => x.id === d.id) + 1;
  showMoment(`${ringsSVG()}<p class="mo-big">Date Nr. ${nr}</p><p class="mo-small">erlebt · ${esc(dateTitle(d))}</p>`, { ms: 1600, cls: 'mo-erlebt' });
  return true;
}

/* ================================================================ Wer bin ich? */

const noRoleMsg = () => (store.syncInfo().backend === 'supabase' ? 'Einen Moment – dein Konto wird noch geladen' : 'Wähle zuerst auf der Startseite, wer du bist');

function whoAmICard() {
  const role = myRole();
  if (role) return '';
  // Mit Konto ordnet Datewell dich automatisch zu
  if (store.syncInfo().backend === 'supabase') {
    const m = S().settings.members ?? {};
    return m.a && m.b && store.syncInfo().ready ? `<section class="panel who"><p>Dieses Paar ist schon vollständig verbunden. Prüfe in den Einstellungen, ob du den richtigen Einladungslink geöffnet hast.</p></section>` : '';
  }
  const st = S().settings;
  const taken = st.members ?? {};
  const shared = store.syncInfo().backend === 'claude';
  return `
    <section class="panel who">
      <div class="panel-head">${icon('user')}<h2>Wer bist du?</h2></div>
      <p class="muted">Damit die App weiß, wer plant und wer überrascht wird.${!st.nameA && !st.nameB ? ' Eure Namen tragt ihr in den Einstellungen ein.' : ''}</p>
      <div class="row gap">
        ${['a', 'b'].map((r) => `<button class="btn grow" data-claim="${r}" ${shared && taken[r] ? 'disabled' : ''}>${esc(nameOf(r))}${shared && taken[r] ? ' (vergeben)' : ''}</button>`).join('')}
      </div>
    </section>`;
}
function bindWhoAmI() {
  on('[data-claim]', 'click', (_, el) => {
    store.claimRole(el.dataset.claim);
    toast(`Hallo ${nameOf(el.dataset.claim)}!`);
    render();
  });
}

/** Dezenter Hinweis unten, wenn die Verbindung zum gemeinsamen Speicher fehlt. */
function offlineNote() {
  let el = document.getElementById('offline-note');
  if (!el) {
    el = document.createElement('div');
    el.id = 'offline-note';
    el.className = 'offline-note';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  const offline = navigator.onLine === false;
  const stale = store.syncInfo().stale || offline || (!!remoteError && store.syncInfo().mode !== 'shared');
  el.hidden = !stale || current.name === 'konto';
  el.innerHTML = `${icon('cloud')}<span>${offline ? 'Offline – Änderungen werden gespeichert, sobald die Verbindung zurück ist.' : 'Verbindung zum Konto wird wiederhergestellt …'}</span>`;
}
window.addEventListener('online', () => offlineNote());
window.addEventListener('offline', () => offlineNote());

function syncChip() {
  const s = store.syncInfo();
  if (s.mode !== 'shared' || s.stale) return ''; // Verbindungshinweis erscheint dezent unten
  return partnerJoined() ? `<span class="sync ok">${icon('rings')}Mit ${esc(nameOf(other(myRole())))} verbunden</span>` : '';
}

/** Oberste Karte: allein → einladen; Einladung offen → erinnern/zurückziehen. Dazu Hinweise in der App. */
function inviteCard() {
  if (!myRole() || store.syncInfo().backend !== 'supabase') return '';
  const st = S().settings;
  const notes = [];
  if (st.notice?.type === 'getrennt') notes.push(['getrennt', `Die Verbindung mit ${st.notice.name || 'deinem Partner'} wurde getrennt.`]);
  if (st.notice?.type === 'getrennt-selbst') notes.push(['getrennt', `Ihr seid nicht mehr verbunden. Eure vergangenen Dates findest du weiter unter „Dates“.`]);
  if (st.pairNotice && st.pairNotice.by !== myRole()) notes.push(['pair', st.pairNotice.text]);
  if (session.inviteError && !/eigener Code/.test(session.inviteError)) notes.push(['invite', session.inviteError]);
  const noteHTML = notes.map(([k, t]) => `<div class="banner neutral-row note-${k}">${icon('users')}<span class="grow">${esc(t)}</span><button type="button" class="icon-btn small" data-dismiss-note="${k}" aria-label="Ausblenden">${icon('x')}</button></div>`).join('');
  const state = coupleState();
  if (state === 'verbunden' || !canInvite()) return noteHTML;
  const p = partnerName();
  if (state === 'offen') {
    return `${noteHTML}
    <section class="invite-row">
      <span class="invite-ico">${icon('clock')}</span>
      <span class="grow"><strong>${esc(p || 'Dein Lieblingsmensch')} ist noch nicht dabei</strong><span class="invite-sub">Code <button type="button" class="code-chip" id="invite-code" aria-label="Code ${esc(partnerState.invite.code)} kopieren" aria-live="polite">${esc(partnerState.invite.code)}</button></span></span>
      <button type="button" class="btn sm ${L().inviteShared ? '' : 'primary'}" id="invite-remind">${L().inviteShared ? 'Erinnern' : 'Einladen'}</button>
    </section>`;
  }
  return `${noteHTML}
    <section class="invite-row">
      <span class="invite-ico">${icon('heart')}</span>
      <span class="grow"><strong>Partner einladen</strong><small>Zu zweit plant ihr gemeinsam.</small></span>
      <button type="button" class="btn sm primary" data-go="einladen">Einladen</button>
    </section>`;
}
function bindInviteCard() {
  $('#invite-remind')?.addEventListener('click', () => {
    shareInvite(partnerState.invite);
    L().inviteShared = true;
    store.saveLocal();
  });
  $('#invite-code')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(partnerState.invite.code);
    } catch {
      return prompt('Einladungscode', partnerState.invite.code);
    }
    btn.textContent = 'Kopiert ✓';
    btn.classList.add('ok');
    setTimeout(() => {
      btn.textContent = `Code ${partnerState.invite.code}`;
      btn.classList.remove('ok');
    }, 1800);
  });
  const rv = $('#invite-revoke');
  if (rv) armed(rv, async () => {
    try {
      await partnerState.api.revoke();
      partnerState.invite = null;
      toast('Einladung zurückgezogen');
      render();
    } catch (err) {
      toast(err.message);
    }
  }, 'Nochmal tippen zum Zurückziehen');
  on('[data-dismiss-note]', 'click', (_, el) => {
    const k = el.dataset.dismissNote;
    if (k === 'invite') session.inviteError = null;
    else store.update((st) => (k === 'pair' ? delete st.settings.pairNotice : delete st.settings.notice));
    render();
  });
}
const settingsButton = () => `<button class="icon-btn" data-go="mehr" aria-label="Einstellungen">${icon('gear')}</button>`;

/* ================================================================ Standort */

function currentPlaceName() {
  const g = L().geo;
  if (g && Date.now() - g.at < 6 * 3600 * 1000 && g.name) return g.name;
  return S().settings.city;
}

async function useGps() {
  const pos = await locate();
  let name = '';
  try {
    name = await placeName(pos.lat, pos.lon);
  } catch {
    /* Name optional */
  }
  L().geo = { lat: pos.lat, lon: pos.lon, name: name || 'Mein Standort', at: Date.now() };
  store.saveLocal();
  return L().geo;
}

/** Standort still aktualisieren, wenn die Erlaubnis schon erteilt ist. */
async function refreshGpsSilently() {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    if (p?.state !== 'granted') return;
    const g = L().geo;
    if (g && Date.now() - g.at < 30 * 60 * 1000) return;
    await useGps();
    if (current.name === 'start' && !isTyping()) render();
  } catch {
    /* kein GPS: Stadt bleibt */
  }
}

/* ================================================================ Kalender-Verbindung */

function partnerBusy(iso) {
  const partner = other(myRole());
  const doc = S().busy.find((b) => b.id === partner);
  return (doc?.items ?? []).filter((x) => x.date === iso);
}

/** Hinweis, wenn an dem Tag schon Termine stehen. */
function conflictsHTML(iso) {
  const mine = L().gcal.events.filter((e) => e.date === iso);
  const own = S().events.filter((e) => e.date === iso);
  const dates = S().dates.filter((d) => d.date === iso);
  const theirs = partnerBusy(iso);
  const lines = [
    ...dates.map((d) => `${d.start} ${esc(dateTitle(d))}`),
    ...mine.map((e) => `${e.allDay ? 'ganztägig' : e.start} ${esc(e.title)}`),
    ...own.map((e) => `${e.time} ${esc(e.title)}`),
    ...theirs.map((b) => `${b.allDay ? 'ganztägig' : `${b.start}–${b.end}`} ${esc(nameOf(other(myRole())))} hat einen Termin`),
  ];
  if (!lines.length) return '';
  return `<div class="conflicts">${icon('calendar')}<div><strong>${relDay(iso) ?? fmtShort(iso)} habt ihr schon:</strong><br>${lines.join('<br>')}</div></div>`;
}

function calendarEvent(plan) {
  const desc = (plan.steps ?? []).map((s) => `${s.time} ${s.title}${s.links?.[0] ? ` – ${s.links[0].href}` : ''}`).join('\n');
  const loc = (plan.steps ?? []).find((s) => s.place)?.place;
  return { title: plan.title.startsWith('Überraschung') ? plan.title : `Date: ${plan.title}`, description: desc, location: loc ? `${loc.name}${loc.street ? ', ' + loc.street : ''}` : '', date: plan.date, start: plan.start, end: plan.end };
}

function calendarButtons() {
  const apple = isIOS() || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPhone, iPad
  const g = `<button class="btn${apple ? '' : ' primary'}" id="cal-google">${icon('calendar')}${gcal.isConnected() ? 'In Google Kalender eintragen' : 'Zu Google Kalender'}</button>`;
  const a = `<button class="btn${apple ? ' primary' : ''}" id="cal-ics">${icon('calendar')}${apple ? 'In Apple Kalender eintragen' : 'Apple Kalender'}</button>`;
  return `
    <div class="cal-actions">
      ${apple ? a + g : g + a}
    </div>`;
}

function bindCalendarButtons(plan) {
  const evt = calendarEvent(plan);
  $('#cal-google')?.addEventListener('click', async (e) => {
    if (gcal.isConnected()) {
      await withBusy(e.currentTarget, async () => {
        try {
          await gcal.createEvent(evt);
          toast('In Google Kalender eingetragen');
        } catch (err) {
          toast(err.message);
        }
      });
    } else {
      window.open(gcal.templateLink(evt), '_blank', 'noopener');
    }
  });
  $('#cal-ics')?.addEventListener('click', () => saveFile(`date-${plan.date}.ics`, toICS(plan), 'text/calendar'));
}

/** Blatt, das von unten einfährt. Gibt das Element zurück; close() schließt es. */
/* Sicherheitsnetz: technische Platzhalter („undefined“, „NaN“, „null €“) nie anzeigen */
const BAD_TXT = /\b(?:undefined|NaN)\b|\bnull(?=\s*(?:€|Min\.|Std\.|km\b|Uhr\b))/;
function scrubText(t) {
  let s = t.replace(/ca\.[\s\u00a0]*(?:undefined|NaN|null)[\s\u00a0]*€/g, '').replace(/[\s\u00a0]*\b(?:undefined|NaN)\b[\s\u00a0]*(?:€|Min\.|Std\.|km|Uhr)?/g, ' ').replace(/\bnull[\s\u00a0]*(?:€|Min\.|Std\.|km|Uhr)/g, ' ');
  s = s.replace(/(\s*·\s*){2,}/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '').replace(/ {2,}/g, ' ');
  return s;
}
function scrubBad(node) {
  if (!node) return;
  if (node.nodeType === 3) {
    if (BAD_TXT.test(node.nodeValue)) {
      console.warn('Platzhalter im Text entfernt:', node.nodeValue);
      node.nodeValue = scrubText(node.nodeValue);
      const el = node.parentElement;
      if (el && !el.textContent.trim() && el.matches('.pill, .chip, span, small, dd')) el.hidden = true;
    }
    return;
  }
  if (node.nodeType !== 1 || !BAD_TXT.test(node.textContent)) {
    if (node.nodeType === 1) for (const a of ['aria-label', 'title', 'alt', 'placeholder']) if (BAD_TXT.test(node.getAttribute?.(a) ?? '')) node.setAttribute(a, scrubText(node.getAttribute(a)));
    return;
  }
  const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const list = [];
  while (w.nextNode()) list.push(w.currentNode);
  list.forEach(scrubBad);
}
/* Uhrzeiten immer im 24-Stunden-Format – auch wenn das Gerät auf Englisch (AM/PM) steht.
   Das native Feld bleibt zum Tippen, sichtbar ist unsere Anzeige „18:30“. */
function enhanceTime(node) {
  if (node?.nodeType !== 1) return;
  const list = node.matches?.('input[type="time"]') ? [node] : [...(node.querySelectorAll?.('input[type="time"]') ?? [])];
  for (const inp of list) {
    if (inp.dataset.t24 || inp.closest('.own2-time, .own2-start')) continue;
    inp.dataset.t24 = '1';
    const wrap = document.createElement('span');
    wrap.className = `t24${inp.classList.contains('narrow') ? ' narrow' : ''}`;
    const show = document.createElement('span');
    show.className = 't24-show';
    show.setAttribute('aria-hidden', 'true');
    inp.before(wrap);
    wrap.append(inp, show);
    inp.classList.add('t24-in');
    const sync = () => {
      const v = /^\d{1,2}:\d{2}/.test(inp.value) ? inp.value.slice(0, 5).padStart(5, '0') : '';
      show.textContent = v ? `${v} Uhr` : '--:--';
      show.classList.toggle('empty', !v);
    };
    sync();
    inp.addEventListener('input', sync);
    inp.addEventListener('change', sync);
    // Werte, die per Skript gesetzt werden
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(inp, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); sync(); } });
  }
}
/* Lange Titel: an Wortgrenzen umbrechen; passt ein einzelnes Wort nicht, wird die Schrift etwas kleiner */
function fitTitles(node) {
  if (node?.nodeType !== 1) return;
  const SEL = '.reco-title, .fd-half strong, .v2-qname';
  const list = node.matches?.(SEL) ? [node] : [...(node.querySelectorAll?.(SEL) ?? [])];
  if (!list.length) return;
  requestAnimationFrame(() => {
    for (const el of list) {
      el.style.fontSize = '';
      let px = parseFloat(getComputedStyle(el).fontSize);
      for (let i = 0; i < 8 && el.scrollWidth > el.clientWidth + 1 && px > 13; i++) el.style.fontSize = `${(px -= 1)}px`;
    }
  });
}
new MutationObserver((ms) => {
  for (const m of ms) {
    if (m.type === 'characterData') scrubBad(m.target);
    else m.addedNodes.forEach((n) => (scrubBad(n), enhanceTime(n), fitTitles(n)));
  }
}).observe(document.body, { childList: true, subtree: true, characterData: true });

function openSheet(title, html, bind = () => {}) {
  closeSheet();
  const wrap = document.createElement('div');
  wrap.className = 'sheet-backdrop';
  wrap.innerHTML = `
    <section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-grip" aria-hidden="true"></div>
      <header class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-sheet-close aria-label="Schließen">${icon('x')}</button></header>
      <div class="sheet-body">${html}</div>
    </section>`;
  document.body.append(wrap);
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => wrap.classList.add('in'));
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-sheet-close]')) closeSheet();
  });
  const sheet = wrap.querySelector('.sheet');
  bind(sheet);
  sheet.querySelector('input, select, textarea')?.focus({ preventScroll: true });
  return sheet;
}
function closeSheet() {
  const w = document.querySelector('.sheet-backdrop');
  if (!w) return;
  document.body.classList.remove('sheet-open');
  w.classList.remove('in');
  w.classList.add('out');
  setTimeout(() => w.parentNode?.removeChild(w), 220);
}
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());
window.addEventListener('hashchange', closeSheet);

/* --- Kalender verbinden: Apple (Abo) und Google ---------------------------- */

const feedToken = () => S().secrets['calendar-feed']?.token ?? '';
function ensureFeedToken(renew = false) {
  if (feedToken() && !renew) return feedToken();
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  store.update((st) => (st.secrets['calendar-feed'] = { kind: 'feed', token, createdAt: Date.now() }));
  return token;
}
const feedUrl = (token) => `${(getConfig()?.url || SUPABASE.url).replace(/\/$/, '')}/functions/v1/calendar?t=${token}`;
const feedAvailable = () => store.syncInfo().mode === 'shared' && store.syncInfo().backend === 'supabase' && !!store.syncInfo().uid;

function upcomingICS() {
  const plans = S().dates.filter((d) => d.date >= isoDate(today())).map((d) => (isHiddenFromMe(d) ? { ...d, title: dateTitle(d), emoji: '🎁', steps: [] } : fullPlanOrMeta(d)));
  const parts = plans.map((p) => toICS({ ...p, steps: (p.steps ?? []).map((x) => ({ ...x, title: x.title ?? x.t ?? '', time: x.time ?? '', links: x.links ?? [] })), emoji: p.emoji ?? '', title: p.title ?? 'Date' }));
  const events = parts.map((t) => t.split('BEGIN:VEVENT')[1]?.split('END:VEVENT')[0]).filter(Boolean).map((e) => `BEGIN:VEVENT${e}END:VEVENT`);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Datewell//DE', 'X-WR-CALNAME:Datewell', ...events, 'END:VCALENDAR'].join('\r\n');
}

function openCalendarSheet() {
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  const gId = googleClientId();
  const hasFeed = feedAvailable();
  const tok = hasFeed ? feedToken() : '';
  const order = apple ? ['apple', 'google'] : ['google', 'apple'];
  const blocks = {
    apple: `
      <article class="cal-choice">
        <div class="cal-choice-head"><span class="cal-logo apple">${icon('calendar')}</span><div><h3>Apple Kalender</h3><p class="muted small">iPhone, iPad und Mac</p></div></div>
        ${hasFeed ? `
        <p class="small">Eure Dates erscheinen in deinem Apple Kalender und bleiben automatisch aktuell. Überraschungen für dich zeigen nur Uhrzeit und Hinweis.</p>
        <button type="button" class="btn primary" id="feed-apple">${icon('calendar')}${tok ? 'Erneut im Apple Kalender öffnen' : 'Im Apple Kalender abonnieren'}</button>`
        : `<p class="small">Ladet eure kommenden Dates als Kalenderdatei und öffnet sie im Apple Kalender.</p>
        <button type="button" class="btn primary" id="ics-all">${icon('download')}Kommende Dates hinzufügen</button>`}
        <p class="muted small">Apple erlaubt Web-Apps keinen Zugriff auf deine anderen Termine. Deshalb zeigt Datewell sie hier nicht an.</p>
      </article>`,
    google: `
      <article class="cal-choice">
        <div class="cal-choice-head"><span class="cal-logo google">${icon('calendar')}</span><div><h3>Google Kalender</h3><p class="muted small">Android, Web und iPhone mit Google-Konto</p></div></div>
        ${gId ? (gcal.isConnected()
          ? `<p class="small">Verbunden: ${L().gcal.events.length} Termine geladen. Belegte Zeiten (ohne Titel) helfen bei der Planung.</p><button type="button" class="btn" id="gcal-refresh-s">${icon('repeat')}Aktualisieren</button>`
          : `<p class="small">Datewell zeigt deine Termine im Kalender und trägt Dates direkt ein.</p><button type="button" class="btn primary" id="gcal-connect-s">${icon('calendar')}Mit Google verbinden</button>`)
          : hasFeed ? '<p class="small">Abonniere eure Dates in Google: Kopiere den Link und füge ihn bei Google Kalender unter „Weitere Kalender → Per URL“ ein.</p>' : '<p class="small">Tippe beim Date auf „Zu Google Kalender“, dann landet es direkt dort.</p>'}
        ${hasFeed ? `<button type="button" class="btn soft" id="feed-copy">${icon('share')}Kalender-Link kopieren</button>` : ''}
      </article>`,
  };
  openSheet('Kalender verbinden', `
    ${order.map((k) => blocks[k]).join('')}
    ${hasFeed && tok ? '<button type="button" class="linkish small" id="feed-renew">Link erneuern (alter Link wird ungültig)</button>' : ''}`, (sh) => {
    const openFeed = () => {
      const url = feedUrl(ensureFeedToken());
      // Kurz warten, damit der neue Schlüssel auf dem Server gespeichert ist
      setTimeout(() => (location.href = url.replace(/^https:/, 'webcal:')), feedToken() ? 0 : 1200);
    };
    sh.querySelector('#feed-apple')?.addEventListener('click', openFeed);
    sh.querySelector('#feed-copy')?.addEventListener('click', async () => {
      const url = feedUrl(ensureFeedToken());
      try {
        await navigator.clipboard.writeText(url);
        toast('Link kopiert');
      } catch {
        prompt('Kalender-Link', url);
      }
    });
    sh.querySelector('#feed-renew')?.addEventListener('click', () => {
      ensureFeedToken(true);
      toast('Neuer Link erstellt – bitte neu abonnieren');
      closeSheet();
    });
    sh.querySelector('#ics-all')?.addEventListener('click', () => saveFile('datewell-dates.ics', upcomingICS(), 'text/calendar'));
    sh.querySelector('#gcal-connect-s')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      await connectGcal();
      closeSheet();
    }));
    sh.querySelector('#gcal-refresh-s')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      await syncGcal();
      closeSheet();
    }));
  });
}

function gcalBar() {
  if (store.inArtifact()) return '';
  const parts = [feedToken() ? 'Apple/Abo' : '', gcal.isConnected() ? 'Google' : ''].filter(Boolean);
  return `<button type="button" class="banner neutral-row" id="cal-connect">${icon(parts.length ? 'check' : 'calendar')}<span class="grow"><strong>${parts.length ? 'Kalender verbunden' : 'Kalender verbinden'}</strong><br><small class="muted">${parts.length ? parts.join(' · ') : 'Apple oder Google – eure Dates automatisch im Kalender'}</small></span>${icon('right')}</button>`;
}

function bindGcalBar() {
  $('#cal-connect')?.addEventListener('click', openCalendarSheet);
}

async function connectGcal() {
  try {
    await gcal.connect(googleClientId());
    await syncGcal();
  } catch (e) {
    toast(e.message);
  }
}

/** Eigene Google-Termine laden; belegte Zeiten (ohne Titel) für die andere Person teilen. */
async function syncGcal() {
  try {
    const from = isoDate(addDays(today(), -7));
    const to = isoDate(addDays(today(), 120));
    const events = await gcal.listEvents(from, to);
    L().gcal = { events, fetchedAt: Date.now() };
    store.saveLocal();
    const role = myRole();
    if (role) {
      const items = events.map(({ date, start, end, allDay }) => ({ date, start, end, allDay }));
      store.update((s) => {
        const doc = s.busy.find((b) => b.id === role);
        if (doc) Object.assign(doc, { items, updatedAt: Date.now() });
        else s.busy.push({ id: role, items, updatedAt: Date.now() });
      });
    }
    toast(`${events.length} Termine aus Google geladen`);
    render();
  } catch (e) {
    toast(e.message);
  }
}

/* ================================================================ Einstellungen: Verbindungen */

let connecting = null; // nur ein Verbindungsaufbau gleichzeitig (sonst entstehen doppelte Paare)
function connectRemote(cfg, announce = false) {
  if (!connecting) connecting = doConnectRemote(cfg, announce).finally(() => (connecting = null));
  return connecting;
}

/** Server-Funktion „places“ nutzen, falls sie eingerichtet ist (Orte & Google über Supabase). */
/* --- Mitteilungen aufs Handy ------------------------------------------------- */

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const PUSH_KINDS = [['dates', 'Erinnerungen an eure Dates'], ['wishes', 'Date-Wünsche'], ['match', 'Date-Match'], ['idle', '„Mal wieder Zeit für ein Date?“'], ['partner', 'Einladung und Verbindung'], ['community', 'Community']];
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const b64ToBytes = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

async function enablePush() {
  if (!auth.cfg) throw new Error('Mitteilungen gibt es mit gemeinsamem Konto.');
  if (!pushSupported()) throw new Error(isIOS() && !isStandalone() ? 'Auf dem iPhone: Datewell zuerst über Teilen → „Zum Home-Bildschirm“ hinzufügen und von dort öffnen.' : 'Dieses Gerät unterstützt keine Mitteilungen.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt. Du kannst sie in den Einstellungen des Handys für Datewell erlauben.');
  const { publicKey } = await callNotify(auth.cfg, { action: 'vapid' });
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await callNotify(auth.cfg, { action: 'subscribe', subscription: sub.toJSON(), role: myRole() });
  L().push = { on: true, at: Date.now() };
  store.saveLocal();
}

async function disablePush() {
  const reg = await navigator.serviceWorker?.ready;
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await callNotify(auth.cfg, { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  L().push = { on: false, at: Date.now() };
  store.saveLocal();
}

/** Nach einer Änderung (neues Date, Match …) den Server sofort prüfen lassen. */
let nudgeTimer = null;
function nudgePush() {
  if (!auth.cfg) return;
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => callNotify(auth.cfg, { action: 'nudge' }).catch(() => {}), 2500);
}

async function enableServerPlaces(cfg) {
  try {
    const st = await callPlaces(cfg, { action: 'status' });
    if (!st?.ok) return;
    setPlacesProxy((body) => callPlaces(cfg, body));
    if (st.google) setGoogleProxy((body) => callPlaces(cfg, body));
    if (st.events) setEventsProxy((body) => callPlaces(cfg, body));
    serverStatus = st;
    if (current.name === 'entdecken' || current.name === 'plan') render();
  } catch {
    serverStatus = null; // noch nicht eingerichtet – die App sucht wie bisher selbst
  }
}
let serverStatus = null;
/** Google-Daten verfügbar (eigener Schlüssel oder über den Server)? Liefert den Schlüssel bzw. 'server'. */
const googleClientId = () => CONFIG.GOOGLE?.clientId || S().settings.googleClientId || '';
const googleKey = () => (googleViaServer() ? 'server' : ''); // Google nur über den Server – kein Schlüssel in der App

async function doConnectRemote(cfg, announce) {
  remoteError = null;
  auth.cfg = cfg;
  try {
    const pend = pendingInvite();
    const res = await connectSupabase(pend?.code ? { ...cfg, invite: pend.code } : cfg);
    const { db, uid, user, community: api, photos: photosApi } = res;
    if (pend) setPendingInvite(null);
    partnerState.api = res.partner;
    if (res.inviteError) session.inviteError = res.inviteError;
    if (res.joined) {
      setJoinInfo({ oldSettings: res.joined.oldSettings, oldRole: res.joined.oldRole, inviter: res.joined.inviter });
      try {
        localStorage.removeItem('date-ideen.v1'); // alter Zwischenspeicher gehört zum bisherigen Konto
      } catch {
        /* egal */
      }
    }
    auth.user = user;
    auth.needed = false;
    store.attach(db, uid, { backend: 'supabase' });
    community.api = api;
    loadCoverImages();
    photos.setRemote(photosApi);
    enableServerPlaces(cfg);
    loadInvite();
    if (announce && !res.joined) toast('Willkommen bei Datewell!');
    if (current.name === 'konto') current = { name: 'start', param: null };
    connectTries = 0;
    clearTimeout(retryConnect);
  } catch (e) {
    if (e.code === 'auth') {
      auth.needed = true;
      current = { name: 'konto', param: null };
    } else {
      remoteError = e.message;
      // Automatisch erneut versuchen: nach 3 s, 8 s, 20 s, dann alle 60 s
      connectTries++;
      clearTimeout(retryConnect);
      retryConnect = setTimeout(() => connectRemote(cfg), [3000, 8000, 20000][connectTries - 1] ?? 60000);
    }
  }
  render(current.name === 'konto');
}
// Fehlerprotokoll: höchstens 5 Meldungen pro Sitzung, nur mit Konto, ohne Inhalte
const APP_VERSION = 'v155';
let errorsSent = 0;
function reportError(err) {
  if (!auth.user || !auth.cfg || errorsSent >= 5 || navigator.onLine === false) return;
  const message = String(err?.message ?? err ?? '').slice(0, 600);
  if (!message || /Failed to fetch|NetworkError|Load failed|AbortError|ResizeObserver/i.test(message)) return;
  errorsSent++;
  logClientError(auth.cfg, { version: APP_VERSION, screen: current.name, message, stack: String(err?.stack ?? '').slice(0, 2000) }).catch(() => {});
}
window.addEventListener('error', (e) => reportError(e.error ?? e.message));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));
let connectTries = 0;
let retryConnect = null;
// Sobald wieder Netz da ist bzw. die App wieder geöffnet wird: Verbindung erneut aufbauen
const reconnectIfNeeded = () => {
  if (auth.cfg && remoteError && store.syncInfo().mode !== 'shared') connectRemote(auth.cfg);
};
window.addEventListener('online', reconnectIfNeeded);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reconnectIfNeeded());

/** Doppelte, noch unbeantwortete Umfragen derselben Art entfernen (ältere Versionen legten sie mehrfach an). */
let surveysCleaned = false;
function cleanDuplicateSurveys() {
  const sync = store.syncInfo();
  if (surveysCleaned || (sync.mode === 'shared' && !sync.ready)) return;
  surveysCleaned = true;
  const open = S().polls.filter((p) => p.status === 'open' && p.stage === 'survey');
  const keep = new Set();
  for (const k of ['full', 'day']) {
    const list = open.filter((p) => (p.kind ?? 'full') === k).sort((a, b) => Object.keys(b.survey ?? {}).length - Object.keys(a.survey ?? {}).length || b.createdAt - a.createdAt);
    if (list[0]) keep.add(list[0].id);
  }
  if (open.some((p) => (p.kind ?? 'full') === 'full')) open.filter((p) => p.kind === 'day').forEach((p) => keep.delete(p.id));
  const drop = open.filter((p) => !keep.has(p.id) && !Object.keys(p.survey ?? {}).length).map((p) => p.id);
  if (drop.length) store.update((st) => (st.polls = st.polls.filter((p) => !drop.includes(p.id))));
}

/** Nach dem ersten Anmelden automatisch „Ich bin“ setzen und den Benutzernamen als Namen übernehmen. */
let autoClaimed = false;
function autoClaim() {
  const sync = store.syncInfo();
  if (autoClaimed || !auth.user || sync.backend !== 'supabase' || !sync.ready || myRole()) return;
  autoClaimed = true;
  const m = S().settings.members ?? {};
  const role = !m.a ? 'a' : !m.b ? 'b' : null;
  if (!role) return;
  store.claimRole(role);
}

function sharingHTML() {
  const sync = store.syncInfo();
  if (sync.backend === 'claude') {
    return `
      <p>${sync.stale ? 'Die Verbindung zum gemeinsamen Speicher fehlt gerade.' : 'Dates, Kalender, Listen und Abstimmungen werden für euch beide gespeichert.'}</p>
      <ol class="steps-list">
        <li>Oben rechts auf <strong>Teilen</strong> tippen.</li>
        <li>Die E-Mail-Adresse der anderen Person eintragen und als <strong>Editor</strong> einladen.</li>
        <li>Die andere Person öffnet den Link und wählt unter „Ich bin“ den eigenen Namen.</li>
      </ol>
      ${!sync.canWrite || sync.writeError ? `<p class="warn-text">${esc(sync.writeError ?? 'Du kannst hier nur lesen.')}</p>` : ''}
      <p class="muted small">Standort, Wetter und Ortssuche funktionieren nur in der Webseiten-Version der App.</p>`;
  }
  const cfg = getConfig();
  // Eingebautes Konto vorhanden, aber Verbindung gerade weg: Status statt Technik-Felder zeigen
  if (SUPABASE.url && auth.cfg) {
    return `
      <p>${remoteError ? 'Die Verbindung zu eurem Konto ist gerade unterbrochen. Datewell versucht es automatisch weiter – eure Daten gehen nicht verloren.' : 'Verbindung zu eurem Konto wird hergestellt …'}</p>
      ${remoteError ? `<p class="muted small">${esc(remoteError)}</p>` : ''}
      <button class="btn primary" id="sb-retry" type="button">${icon('repeat')}Jetzt erneut verbinden</button>`;
  }
  return `
    <p>Gerade liegen die Daten nur auf diesem Gerät. Mit einem kostenlosen Supabase-Projekt seht ihr beide dieselben Dates, Listen und Abstimmungen.</p>
    ${remoteError ? `<p class="warn-text">${esc(remoteError)}</p>` : ''}
    <div class="field"><label class="label" for="sb-url">Project URL</label><input class="input" id="sb-url" placeholder="https://xxxx.supabase.co" value="${esc(cfg?.url ?? '')}" autocomplete="off"></div>
    <div class="field"><label class="label" for="sb-key">Publishable / anon key</label><input class="input" id="sb-key" placeholder="eyJ… oder sb_publishable_…" value="${esc(cfg?.key ?? '')}" autocomplete="off"></div>
    <div class="field"><label class="label" for="sb-code">Einladungscode (nur wenn die andere Person schon verbunden ist)</label><input class="input" id="sb-code" placeholder="leer lassen beim ersten Einrichten" value="${esc(cfg?.code ?? '')}" autocomplete="off"></div>
    <button class="btn primary" id="sb-connect" type="button">${icon('users')}Verbinden</button>
`;
}

function bindSharing() {
  $('#pt-share')?.addEventListener('click', () => shareInvite(partnerState.invite));
  $('#pt-copy')?.addEventListener('click', () => copyCode(partnerState.invite.code));
  $('#copy-invite')?.addEventListener('click', async () => {
    const input = $('#invite');
    try {
      await navigator.clipboard.writeText(input.value);
      toast('Link kopiert');
    } catch {
      input.select();
      toast('Link markiert – jetzt kopieren');
    }
  });
  $('#logout')?.addEventListener('click', async () => {
    await signOut(auth.cfg).catch(() => {});
    store.clearDeviceData();
    location.reload();
  });
  $('#pw-reset')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      try {
        await resetPassword(auth.cfg, auth.user.email);
        toast('Link zum Ändern des Passworts ist per E-Mail unterwegs');
      } catch (err) {
        toast(err.message);
      }
    });
  });
  const del = $('#delete-account');
  if (del) armed(del, async () => {
    try {
      await deleteAllStrips().catch(() => {});
      await deleteAccount(auth.cfg);
      store.clearDeviceData();
      const c = getConfig();
      if (c) saveConfig({ url: c.url, key: c.key });
      location.reload();
    } catch (err) {
      toast(err.message);
    }
  }, 'Nochmal tippen: Konto endgültig löschen');
  $('#join-btn')?.addEventListener('click', async (e) => {
    const v = $('#join-code').value.trim();
    const code = readInvite(v.includes('#') ? v.slice(v.indexOf('#')) : '')?.code ?? v;
    if (!code) return;
    await withBusy(e.currentTarget, async () => {
      const c = getConfig();
      saveConfig({ url: c.url, key: c.key, code, coupleId: null });
      location.reload();
    });
  });
  $('#sb-retry')?.addEventListener('click', async (e) => {
    connectTries = 0;
    await withBusy(e.currentTarget, () => connectRemote(auth.cfg));
    toast(store.syncInfo().mode === 'shared' ? 'Verbunden' : 'Noch keine Verbindung – Datewell versucht es weiter.');
  });
  $('#sb-connect')?.addEventListener('click', async (e) => {
    const url = $('#sb-url').value.trim().replace(/\/+$/, '');
    const key = $('#sb-key').value.trim();
    const code = $('#sb-code').value.trim();
    if (!/^https:\/\/.+/.test(url) || key.length < 20) {
      remoteError = 'Bitte Project URL und Schlüssel aus Supabase eintragen.';
      return render();
    }
    saveConfig({ url, key, code: code || null, coupleId: null });
    await withBusy(e.currentTarget, () => startAccount({ url, key, code: code || null, coupleId: null }));
  });
}

/* ================================================================ Entdecken */

const discover = { tab: 'fuereuch', query: '', search: null, searchLoading: false, cat: 'restaurant', radius: 15000, results: null, error: null, loading: false, cuisine: '', mood: '', sort: 'beste', community: null, cError: null, cLoading: false, myRatings: {} };
const placeIndex = new Map(); // id -> Ort (für die Detailansicht)

/* --- Umgebung: erst schauen, was es gibt, dann Dates daraus bilden --------- */

const GOOGLE_FINDABLE = new Set(['dance', 'planetarium', 'massage', 'brewery', 'karting', 'highropes', 'casino', 'rooftop', 'livemusic', 'botanic', 'blacklight', 'xmas', 'karaoke', 'escape', 'climbing', 'cooking', 'pottery', 'arcade', 'bowling', 'spa', 'icerink', 'boat', 'bookshop']);
const feedRadiusKm = () => (feedFilter.radiusInit ? feedFilter.radiusKm : L().lastSearch?.radiusKm ?? feedFilter.radiusKm) || 15;
function currentArea() {
  const c = discoverCenter();
  return c && !store.inArtifact() ? getArea(c, feedRadiusKm()) : null;
}

/** Gibt es für die Hauptstation dieser Idee einen Ort im Umkreis? (null = noch unbekannt) */
function ideaAvailable(idea, ctx = null) {
  if (idea.reach === 0 || idea.custom || idea.generated || idea.event) return true;
  const a = currentArea();
  if (!a) return null;
  const date = ctx?.date ?? feedDate();
  const main = idea.steps.map((s) => catForStep(s, date)).find(Boolean);
  if (!main || !(main in a.cats)) return null;
  if (main === 'xmas' && date.slice(5) > '12-23') return a.cats.xmas.some((p) => xmasOpenOn(p, date) === true);
  const fb = categoryById(main)?.fallback;
  const list = a.cats[main].length ? a.cats[main] : fb ? a.cats[fb] ?? [] : [];
  if (!list.length) return googleKey() && GOOGLE_FINDABLE.has(main) ? null : false;
  // Haben alle nahen Orte zur geplanten Zeit sicher zu (z. B. Planetarium abends)? Dann nicht vorschlagen.
  const dt = ctx?.daytime ?? feedFilter.daytime;
  const k = idea.steps.findIndex((s) => catForStep(s, date));
  const at = addMinutes(idea.start?.[dt] ?? defaultStart(idea, dt), idea.steps.slice(0, k).reduce((x, s) => x + s.min, 0) + 15);
  const near = [...list].sort((x, y) => x.km - y.km).slice(0, 8);
  if (near.every((p) => stationOpen(p, date, at, idea.steps[k].min) === false)) return false;
  return true;
}

/** Umgebung im Hintergrund erkunden, sobald Ort und Umkreis bekannt sind. */
function kickArea() {
  const c = discoverCenter();
  const r = feedRadiusKm();
  if (!c || !r || store.inArtifact() || areaProgress()) return;
  if (getArea(c, r)?.done) return;
  ensureArea(c, r, isoDate(today())).catch(() => {});
}

onAreaChange((a, finished) => {
  const el = document.getElementById('area-progress');
  const pr = areaProgress();
  if (!finished && el && pr) el.textContent = `Datewell erkundet eure Umgebung … (${pr.done}/${pr.total})`;
  // Wichtige Ortsarten sind da (aus dem Katalog), der Rest läuft still weiter: Anzeige gleich aktualisieren
  const quietNow = !finished && !pr && el;
  if (finished || quietNow) {
    discover.feed = null;
    discover.gen = null;
    discover.near = null;
    if (current.name === 'entdecken' && !formDirty) render();
  }
});

const AREA_LABELS = { restaurant: 'Restaurants', cafe: 'Cafés', bar: 'Bars', cinema: 'Kinos', museum: 'Museen', theatre: 'Theater', spa: 'Thermen', icerink: 'Eishallen', bowling: 'Bowling', escape: 'Escape Rooms', climbing: 'Boulderhallen', zoo: 'Zoos & Tierparks', xmas: 'Weihnachtsmärkte', minigolf: 'Minigolf', gallery: 'Galerien', park: 'Parks', viewpoint: 'Aussichtspunkte', beergarden: 'Biergärten', wine: 'Weinbars', icecream: 'Eisdielen', botanic: 'Botanische Gärten', livemusic: 'Live-Musik', rooftop: 'Rooftop-Bars', cooking: 'Kochkurse', pottery: 'Töpfereien', arcade: 'Lasertag', blacklight: 'Schwarzlicht-Minigolf', lake: 'Badeseen', dance: 'Tanzschulen', planetarium: 'Planetarien', massage: 'Massage', brewery: 'Brauereien', castle: 'Schlösser', market: 'Wochenmärkte', karting: 'Kartbahnen', billiards: 'Billard', highropes: 'Kletterwälder', casino: 'Spielbanken' };

function areaSection() {
  const c = discoverCenter();
  const r = feedRadiusKm();
  if (!c || !r || store.inArtifact()) return '';
  const a = getArea(c, r);
  const pr = areaProgress();
  const counts = a ? Object.keys(AREA_LABELS).filter((id) => a.cats[id]?.length).map((id) => [id, a.cats[id].length]) : [];
  return `
    <section class="stack area">
      <h2 class="section-title">Bei euch im Umkreis von ${r} km</h2>
      ${pr ? `<p class="muted small"><span class="spinner tiny"></span> <span id="area-progress">Datewell erkundet eure Umgebung … (${pr.done}/${pr.total})</span></p>` : ''}
      ${counts.length ? `<div class="area-chips">${counts.map(([id, n]) => `<button type="button" class="area-chip" data-area-cat="${id}">${esc(AREA_LABELS[id])} <strong>${n >= 15 ? '15+' : n}</strong></button>`).join('')}</div>` : !pr ? '<p class="muted small">Noch nicht erkundet.</p>' : ''}
      ${a?.done ? '<p class="muted small">Vorschläge gibt es nur für Dates, die hier auch wirklich möglich sind.</p>' : ''}
    </section>`;
}

// Stadt oder Land – aus der Ortsdichte im Katalog, einmal pro Standort
const localities = new Map();
function syncLocality() {
  const c = discoverCenter();
  if (!c || store.inArtifact()) return setLocality(null);
  const key = `${c.lat.toFixed(2)},${c.lon.toFixed(2)}`;
  if (localities.has(key)) return setLocality(localities.get(key));
  localities.set(key, null);
  setLocality(null);
  localityOf(c).then((l) => {
    localities.set(key, l);
    if (!l) return;
    setLocality(l);
    discover.feed = null; // Immer-Ideen passend zu Stadt oder Land neu wählen
    if (current.name === 'entdecken') render();
  });
}

function discoverCenter() {
  const g = L().geo;
  if (g && Date.now() - g.at < 6 * 3600 * 1000) return { lat: g.lat, lon: g.lon, name: g.name, gps: true };
  const sg = S().settings.geo;
  if (sg) return { lat: sg.lat, lon: sg.lon, name: sg.name, gps: false };
  return null;
}

function placeLine(p, dateIso, time) {
  const when = new Date(`${dateIso}T${time}:00`);
  const open = isOpenAt(p.hours, when);
  const day = hoursOn(p.hours, when);
  const parts = [];
  if (day) parts.push(`${when.toLocaleDateString('de-DE', { weekday: 'short' })}: ${day}`);
  else if (p.hours) parts.push(formatHours(p.hours));
  if (p.price) parts.push(p.price);
  return `
    <p class="place-line">${parts.map(esc).join(' · ') || 'Öffnungszeiten auf der Webseite prüfen'}</p>
    ${open === false ? `<p class="warn-text small">${icon('clock')} Um ${time} laut Öffnungszeiten geschlossen</p>` : ''}`;
}

// Bilder und Google-Sterne werden nach dem Zeichnen nachgeladen
const imgJobs = new Map();
let imgSeq = 0;
const imgJob = (job, target) => {
  const id = `j${++imgSeq}`;
  imgJobs.set(id, { job, target });
  return id;
};
// Google-Fotos brauchen die Herkunft der Seite (Schlüssel ist auf die Webseite beschränkt)
const refPol = (src) => (/googleapis\.com/.test(src) ? 'strict-origin-when-cross-origin' : 'no-referrer');
const imgTag = (src) => `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="${refPol(src)}" onerror="this.parentNode.classList.add('noimg');this.remove()">`;

/** Urheber und Lizenz unter freie Fotos schreiben; Fotos ohne freie Lizenz ausblenden. */
function creditImages() {
  $$('.thumb > img, .hero-img > img', root).forEach((img) => {
    if (img.dataset.cr) return;
    img.dataset.cr = '1';
    const src = img.getAttribute('src');
    if (!/upload\.wikimedia\.org/.test(src)) return;
    imageCredit(src).then((cr) => {
      if (cr === null) {
        img.parentNode?.classList.add('noimg');
        img.hidden = true;
      } else if (cr && img.isConnected && !img.parentNode.querySelector('.img-credit')) {
        img.insertAdjacentHTML('afterend', `<span class="img-credit">${esc(cr)}</span>`);
      }
    });
  });
}

function hydrateMedia() {
  $$('[data-img]', root).forEach((el) => {
    const j = imgJobs.get(el.dataset.img);
    el.removeAttribute('data-img');
    if (!j) return;
    findImage(j.job).then((url) => {
      if (!url) return;
      if (j.target) j.target.image = url;
      el.classList.remove('noimg');
      el.insertAdjacentHTML('afterbegin', imgTag(url));
      creditImages();
    });
  });
  creditImages();
}

/** Vorschaubild für eine Idee: Foto des Orts oder ein passendes Themenbild. */
function ideaThumb(i, cls) {
  const img = i.photos?.[0] || i.image || i.steps?.find((s) => s.place?.image)?.place.image;
  return thumb(img, i.emoji ?? '💡', cls, ideaJobFor(i), i);
}

// Google-Bewertungen gibt es nur noch live auf der Detailseite eines Orts (nicht in Listen, Karten und Plänen)
const gRating = () => '';

// Farbstimmung für Karten ohne Foto – passend zur Art des Dates
const TONES = { romantisch: 'rose', kultur: 'ink', aktiv: 'olive', abenteuerlich: 'olive', kulinarisch: 'clay', gemütlich: 'sand', entspannt: 'sage', lustig: 'plum', kreativ: 'plum' };
const toneOf = (t) => TONES[t?.moods?.[0]] ?? TONES[categoryById(t?.category)?.moods?.[0]] ?? 'rose';
const thumb = (src, emoji, cls = '', job = null, target = null) => thumbHTML(allowedImage(src) ? src : '', emoji, cls, job, target);
const thumbHTML = (src, emoji, cls = '', job = null, target = null) =>
  !src && job ? `<span class="thumb noimg ${cls}" data-tone="${toneOf(target)}" data-img="${imgJob(job, target)}"><span class="thumb-emoji" aria-hidden="true">${glyph(emoji)}</span></span>`
  : !src ? `<span class="thumb noimg ${cls}" data-tone="${toneOf(target)}"><span class="thumb-emoji" aria-hidden="true">${glyph(emoji)}</span></span>`
  : src ? `<span class="thumb ${cls}"><img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="${refPol(src)}" onerror="this.parentNode.classList.add('noimg');this.remove()"><span class="thumb-emoji" aria-hidden="true">${glyph(emoji)}</span></span>`
    : `<span class="thumb noimg ${cls}"><span class="thumb-emoji" aria-hidden="true">${glyph(emoji)}</span></span>`;

function placeCard(p, mini = false) {
  const cat = categoryById(p.category);
  const pJob = { place: p };
  const favIdea = ideaFromPlace(p);
  const now = new Date();
  const open = isOpenAt(p.hours, now);
  const todayHours = hoursOn(p.hours, now);
  return `
    <article class="place ${mini ? 'mini' : ''}" data-open-place="${p.id}" tabindex="0" role="button" aria-label="${esc(p.name)} öffnen">
      ${thumb(p.image, cat.emoji, 'wide', pJob, p)}
      ${favBtn(favIdea, 'on-img')}
      <div class="place-body">
        ${mini ? `<span class="kicker">${esc(cat.label)}</span>` : ''}
        <div class="row between top"><h3>${esc(p.name)}</h3><span class="muted small nowrap">${fmtKm(p.km)}</span></div>
        <p class="muted small">${[p.cuisine, p.street].filter(Boolean).map(esc).join(' · ') || (mini ? '' : cat.label)}</p>
        <p class="small">
          ${open === true ? '<span class="tag ok">Geöffnet</span>' : open === false ? '<span class="tag">Geschlossen</span>' : ''}
          ${todayHours ? `Heute ${esc(todayHours)}` : p.hours ? '' : '<span class="fe2-chip">Öffnungszeiten prüfen</span>'}
          ${p.price ? ` · ${esc(p.price.text)}` : ''}${p.vegan ? ' · <span class="tag ok">vegan</span>' : ''}
        </p>
      </div>
    </article>`;
}

/** Aus einem Ort eine Date-Idee machen (Vorlage der Kategorie). */
function ideaFromPlace(p) {
  const cat = categoryById(p.category);
  const [first, ...rest] = cat.plan;
  const placeRef = { name: p.name, street: p.street, city: p.city, lat: p.lat, lon: p.lon, website: p.website, hours: p.hours, price: p.price, image: p.image, category: p.category };
  const cost = p.price?.amount != null ? Math.round(p.price.amount * 2 + (rest.length ? 15 : 0)) : cat.cost;
  return {
    id: `ort-${p.id}`,
    title: p.name,
    emoji: cat.emoji,
    teaser: `${cat.label} · ${fmtKm(p.km)} entfernt${p.street ? ` · ${p.street}` : ''}`,
    place: cat.place,
    moods: cat.moods,
    cost,
    reach: p.km > 15 ? 2 : 1,
    times: cat.times,
    image: p.image,
    steps: [
      { t: `${first[0]}: ${p.name}`, min: first[1], place: placeRef, food: !!cat.food },
      ...rest.map(([t, min, q]) => ({ t, min, q, food: !!q && /Café|Restaurant|Eisdiele/.test(q) })),
    ],
    custom: true,
    fromPlace: true,
  };
}

async function planIdeaNow(idea, el) {
  if (!myRole()) return toast(noRoleMsg());
  tempIdeas.set(idea.id, idea);
  const ls = L().lastSearch;
  await withBusy(el, async () => {
    await prepareSession({ date: idea.fixedDate ?? (idea.generated && idea.date) ?? resolveDate(ls), daytime: idea.times?.includes(ls.daytime) ? ls.daytime : idea.times?.[0] ?? 'abend', budget: Math.max(ls.budget, idea.cost ?? 0), reach: 2, radiusKm: (feedFilter.radiusInit ? feedFilter.radiusKm : L().lastSearch?.radiusKm) || 15 }, null);
    drafts[idea.id] = { start: idea.fixedStart ?? defaultStart(idea, session.ctx.daytime), surprise: true, hint: '', picks: {}, near: null, openAlt: null, duration: idea.fixedStart || idea.reach === 0 ? null : feedFilter.duration, variant: 0 };
    session.backTo = [current.name, current.param ?? '', current.name === 'ort' ? 'Ort' : 'Entdecken'];
    go('plan', idea.id);
  });
}

function moodChips(group, value) {
  return chips(group, [['', 'Alle'], ...MOODS.map(([v, l]) => [v, l])], value);
}

RENDER.entdecken = () => {
  const d = discover;
  if (d.tab === 'eigene') d.tab = 'gemerkt';
  const tabs = FE2 ? `
    <nav class="seg-tabs four fe2-tabs" role="tablist">
      <button role="tab" data-dtab="fuereuch" aria-selected="${d.tab === 'fuereuch'}">Für euch</button>
      <button role="tab" data-dtab="orte" aria-selected="${d.tab === 'orte'}">Orte</button>
      <button role="tab" data-dtab="community" aria-selected="${d.tab === 'community'}">Community</button>
      <button role="tab" data-dtab="gemerkt" aria-selected="${d.tab === 'gemerkt'}">Gemerkt</button>
    </nav>` : `
    <nav class="seg-tabs four" role="tablist">
      <button role="tab" data-dtab="fuereuch" aria-selected="${d.tab === 'fuereuch'}">${icon('sparkle')}Für euch</button>
      <button role="tab" data-dtab="orte" aria-selected="${d.tab === 'orte'}">${icon('pin')}Orte</button>
      <button role="tab" data-dtab="community" aria-selected="${d.tab === 'community'}">${icon('users')}Community</button>
      <button role="tab" data-dtab="gemerkt" aria-selected="${d.tab === 'gemerkt'}">${icon('heart')}Gemerkt</button>
    </nav>`;
  const subs = { fuereuch: '', orte: 'Restaurants, Bars, Museen & mehr in eurer Nähe.', community: 'Dates, die andere Paare geplant und bewertet haben.', gemerkt: 'Eure Favoriten und eigenen Ideen.' };
  const fe2Loc = () => {
    const c = discoverCenter();
    const w = d.feedWeather;
    return `<button type="button" class="fe2-loc" data-ftoggle aria-label="Ort und Umkreis ändern">${icon('pin')}<span><span class="fe2-loc-name">${esc(c?.name ?? 'Ort wählen')}</span>${w?.known && w.temp != null ? `<small>${w.temp}° · ${esc(w.label ?? '')}</small>` : ''}</span></button>`;
  };
  const head = (FE2 ? `<header class="topbar fe2-head"><h1>Entdecken</h1><p class="v2-script">was wollt ihr erleben?</p>${d.tab === 'fuereuch' && !d.query ? fe2Loc() : ''}</header>${subs[d.tab] && d.tab !== 'fuereuch' ? `<p class="sub fe2-sub">${esc(subs[d.tab])}</p>` : ''}` : topbar({ title: 'Entdecken', sub: subs[d.tab], script: 'was wollt ihr erleben?' })) + `
    <form class="search-bar ${FE2 ? 'fe2-search' : ''}" id="d-search-form" role="search">
      ${icon('search')}
      <input class="input" id="d-search" type="search" placeholder="Therme, Sushi, Picknick …" value="${esc(d.query)}" autocomplete="off" enterkeyhint="search">
      ${d.query ? `<button type="button" class="icon-btn small" id="d-search-clear" aria-label="Suche leeren">${icon('x')}</button>` : FE2 && d.tab === 'fuereuch' ? `<button type="button" class="icon-btn small sb-filter" data-ftoggle aria-label="Filter">${icon('sliders')}</button>` : ''}
    </form>`;
  if (d.query) return renderSearch(head);

  if (d.tab === 'fuereuch') return renderForYou(head + tabs);
  if (d.tab === 'community') return renderCommunity(head + tabs);
  if (d.tab === 'gemerkt') return renderSaved(head + tabs);

  return renderPlaces(head + tabs);
};

/* --- Entdecken: „Für euch“ neu (Vorschau ?ds2) ------------------------------ */

/** Gedämpfte Farbfläche mit großem Kategorie-Icon – bis echte Bilder da sind. */
const TONE_OF = { utensils: 'rose', glass: 'plum', cup: 'clay', film: 'ink', frame: 'sand', music: 'plum', mask: 'ink', game: 'olive', leaf: 'sage', mountain: 'olive', moon: 'ink', snow: 'ink', tree: 'sage', home: 'clay', heart: 'rose', book: 'sand', walk: 'sage' };
const phTone = (emoji) => TONE_OF[glyphName(emoji ?? '💡')] ?? 'sand';
const fe2Ph = (emoji, cls = '') => `<div class="fe2-ph ${cls}" data-tone="${phTone(emoji)}" aria-hidden="true">${glyph(emoji ?? '💡')}</div>`;
const creditTag = (c) => (c?.credit ? `<small class="img-credit-tag">Foto: ${esc(c.credit)}${c.license ? ` · ${esc(c.license)}` : ''}</small>` : '');
const fe2Img = (i, cls = '') => {
  const src = ideaImg(i);
  const cov = ideaCover(i);
  return allowedImage(src) ? `<div class="fe2-img ${cls}"><img src="${esc(src)}" alt="" loading="lazy" decoding="async">${cov?.url === src ? creditTag(cov) : ''}</div>` : fe2Ph(i.emoji, cls);
};
const collCover = (c, cls) => {
  const cov = coverFor(`coll:${c.key}`);
  return cov?.url ? `<div class="fe2-img ${cls}"><img src="${esc(cov.url)}" alt="" loading="lazy" decoding="async">${creditTag(cov)}</div>` : fe2Ph(c.emoji, cls);
};

/** Kurze Namen für die Kacheln (höchstens zwei Zeilen) */
const COLL_SHORT = { maerkte: 'Weihnachtsmärkte', neustart: 'Nach langer Zeit', zuhause: 'Zuhause' };
/** Sammlungen – saisonal und nach Wetter sortiert. */
const COLLECTIONS = [
  { key: 'advent', title: 'Advent zu zweit', emoji: '🎄', when: () => isXmasSeason(isoDate(today())), test: (i) => i.seasonKey === 'advent' || /advent|weihnacht|plätzchen|punsch|lebkuchen|nikolaus|christkind|glühwein|bratapfel|maronen/i.test(i.title) },
  { key: 'frost', title: 'Wenn’s friert', emoji: '❄️', boost: (w) => w?.temp != null && w.temp <= 2, test: (i) => i.outdoor === 'kalt' || (i.place === 'drinnen' && (i.moods ?? []).includes('gemütlich')) },
  { key: 'regen', title: 'Für Regentage', emoji: '🎬', boost: (w) => !!w?.wet, test: (i) => i.place === 'drinnen' },
  { key: 'unter10', title: 'Unter 10 €', emoji: '🧺', test: (i) => (i.cost ?? 0) <= 10 },
  { key: 'ohneauto', title: 'Ohne Auto', emoji: '🚶', test: (i) => i.reach === 0 || i.reach === 1 },
  { key: 'zuhause', title: 'Zuhause & gemütlich', emoji: '🕯️', test: (i) => i.reach === 0 && (i.moods ?? []).some((m) => ['gemütlich', 'romantisch', 'entspannt'].includes(m)) },
  { key: 'neustart', title: 'Erstes Date nach langer Zeit', emoji: '💞', test: (i) => (i.moods ?? []).includes('romantisch') && i.reach >= 1 && (i.cost ?? 0) <= 80 },
];
/** Weihnachtsmärkte im Umkreis (Orte, keine Ideen) – nach Ende des Zeitraums bzw. nach dem 23.12. ausgeblendet. */
function xmasMarkets() {
  const t = isoDate(today());
  if (!isXmasSeason(t)) return [];
  const c = discoverCenter();
  const a = c ? getArea(c, feedRadiusKm() || 25) : null;
  const list = (a?.cats?.xmas ?? []).filter((pl) => {
    const z = pl.season;
    if (z && z.to.slice(0, 4) === t.slice(0, 4)) return t <= z.to;
    return t.slice(5) <= '12-23';
  });
  return list.map((pl) => ({ ...pl, km: pl.km ?? (c && pl.lat != null ? distanceKm(c, pl) : null) })).sort((x, y) => (x.km ?? 1e9) - (y.km ?? 1e9));
}
const fmtSeason = (z) => (z && z.to.slice(0, 4) === isoDate(today()).slice(0, 4) ? `${fmtShort(z.from)}–${fmtShort(z.to)}` : '');

const collPool = () => allIdeas().filter((i) => !i.generated && !i.event && !i.audience && !i.space && (!isSeasonal(i) || ideaInSeason(i, isoDate(today()))));
function collections(w) {
  const pool = collPool();
  const normal = COLLECTIONS.filter((c) => !c.when || c.when())
    .map((c) => ({ ...c, list: pool.filter(c.test) }))
    .filter((c) => c.list.length >= 3)
    .sort((a, b) => (b.when ? 2 : 0) + (b.boost?.(w) ? 1 : 0) - ((a.when ? 2 : 0) + (a.boost?.(w) ? 1 : 0)));
  // Im Advent zuerst: Weihnachtsmärkte in eurer Nähe (Orte)
  const markets = xmasMarkets();
  return markets.length ? [{ key: 'maerkte', title: 'Weihnachtsmärkte in eurer Nähe', emoji: '🎄', places: true, list: markets }, ...normal] : normal;
}

/** Kontextsatz zur großen Empfehlung. */
function fe2Context(i, w, emptyNow) {
  if (i.event && i.eventWhenText) return `Nur ${i.eventWhenText}`;
  if (emptyNow && i.reach === 0) return 'Draußen hat heute wenig offen – deshalb was für zuhause.';
  const day = relDay(feedDate()) ?? fmtDate(feedDate(), { weekday: 'long' });
  const lbl = (w?.label ?? '').toLowerCase();
  if (w?.known && w.temp != null && w.temp <= 2 && i.place === 'drinnen') return `${day} ${w.temp}°${lbl ? ` und ${lbl}` : ''} – lieber drinnen.`;
  if (w?.wet && i.place === 'drinnen') return `${day} ${lbl || 'Regen'} – lieber drinnen.`;
  if (i.generated && i.km != null) return `Nur ${fmtKm(i.km)} entfernt.`;
  return learnScore(i, { date: feedDate(), weather: w }).reason || i.teaser || '';
}

/** Kleine Kartenvorschau (OpenStreetMap, gedämpft) mit Pins. */
function fe2MapHTML(c, r) {
  const a = getArea(c, r);
  if (!a || !c) return '';
  const z = r > 25 ? 11 : r > 10 ? 12 : 13;
  const n = 2 ** z;
  const tx = (lon) => ((lon + 180) / 360) * n;
  const ty = (lat) => {
    const l = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(l) + 1 / Math.cos(l)) / Math.PI) / 2) * n;
  };
  const cx = tx(c.lon);
  const cy = ty(c.lat);
  const x0 = Math.floor(cx) - 1;
  const y0 = Math.floor(cy) - 1;
  const tiles = [];
  for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) tiles.push(`<img src="https://tile.openstreetmap.org/${z}/${x0 + dx}/${y0 + dy}.png" alt="" loading="lazy" style="left:${dx * 256}px;top:${dy * 256}px">`);
  const pins = Object.entries(a.cats).filter(([id]) => ['restaurant', 'cafe', 'bar', 'cinema', 'spa', 'museum', 'theatre', 'wine'].includes(id))
    .flatMap(([, list]) => list.slice(0, 6)).filter((p) => p.lat != null).slice(0, 30)
    .map((p) => `<i class="fe2-pin" style="left:${((tx(p.lon) - x0) * 256).toFixed(0)}px;top:${((ty(p.lat) - y0) * 256).toFixed(0)}px"></i>`).join('');
  return `<button type="button" class="fe2-map" data-fe2-map aria-label="Orte auf der Karte ansehen"><div class="fe2-map-in" style="left:calc(50% - ${((cx - x0) * 256).toFixed(0)}px);top:calc(50% - ${((cy - y0) * 256).toFixed(0)}px)">${tiles.join('')}${pins}<i class="fe2-home" style="left:${((cx - x0) * 256).toFixed(0)}px;top:${((cy - y0) * 256).toFixed(0)}px"></i></div></button>`;
}
const FE2_CHIPS = [['restaurant', 'Essen'], ['cafe', 'Café'], ['bar', 'Bar'], ['cinema', 'Kino'], ['spa', 'Wellness'], ['museum', 'Museum'], ['theatre', 'Theater'], ['bowling', 'Bowling']];

function forYou2HTML({ head, filterPanel, heroes, genOpen, emptyNow, allBusy, w, f, center }) {
  const d = discover;
  // Große Empfehlung – am Date-Tag die Karte des geplanten Dates
  const t = isoDate(today());
  const dd = S().dates.find((x) => x.date === t && !x.failed && !dateIsOver(x));
  const idx = session.fe2Pick ?? 0;
  // Ideen an Orten ohne sichere Öffnungszeiten: nicht als erste Empfehlung, aber über „Andere Idee“ erreichbar
  const pool2 = [...heroes, ...genOpen.filter((g) => !heroes.includes(g))];
  session.fe2Pool = pool2;
  const pick = pool2.length ? pool2[idx % pool2.length] : null;
  if (pick) favRegistry.set(pick.id, pick);
  const label = `${whenLabel(feedDate(), f.daytime)} für euch`;
  const big = dd ? `
    <article class="fe2-hero">
      <div class="fe2-hero-media">${fe2Ph(dateEmoji(dd), 'wide')}<span class="fe2-label">Heute ist Date-Tag</span></div>
      <div class="fe2-hero-body">
        <h2>${esc(dateTitle(dd))}</h2>
        <p class="fe2-meta">${esc(dd.start)} Uhr${dd.end ? `–${esc(dd.end)} Uhr` : ''}</p>
        <div class="row gap"><button class="btn primary" data-open-date="${dd.id}">Zum Date</button></div>
      </div>
    </article>`
    : allBusy && !pick ? `<div class="fe2-hero skel">${skeletons(1, 'hero')}</div>`
      : pick ? `
    <article class="v2-tonight">
      ${scallopSVG(350, 200, 12, 'var(--creme)')}
      <div class="v2-tonight-in">
        <div class="grow">
        <p class="v2-kicker">${esc(label)}</p>
        <h2>${esc(pick.title)}</h2>
        <p class="fe2-meta">${[pick.reach === 0 ? 'Zuhause' : pick.mainPlace?.name || pick.subtitle || (pick.km != null ? fmtKm(pick.km) : ''), fmtEuro(pick.cost ?? 0), fmtDuration(ideaTotalMin(pick))].filter(Boolean).map(esc).join(' · ')}</p>
        ${pick.hoursSure === false && !pick.program ? '<span class="fe2-chip">Öffnungszeiten prüfen</span>' : ''}
        ${fe2Context(pick, w, emptyNow) ? `<p class="fe2-ctx">${esc(fe2Context(pick, w, emptyNow))}</p>` : ''}
        <div class="row gap"><button class="btn primary" data-feed-plan="${esc(pick.id)}">Planen</button>${pool2.length > 1 ? '<button class="linkish small" id="fe2-next">Andere Idee</button>' : ''}</div>
        </div>
        <span class="v2-illu" aria-hidden="true">${glyph(pick.emoji ?? '💡')}</span>
        ${favBtn(pick, 'fav-pos')}
      </div>
    </article>` : '<p class="muted">Gerade passt nichts – lockert die Filter.</p>';

  const colls = collections(w);
  const near = (d.community ?? []).filter((r) => r.idea?.photos?.length && comSuggestable(r.idea))
    .map((r) => ({ ...r, km: center && r.lat != null ? distanceKm(center, { lat: r.lat, lon: r.lon }) : null }))
    .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9)).slice(0, 3);
  const a = center && f.radiusKm !== 0 ? getArea(center, feedRadiusKm()) : null;
  const chipsHTML = a ? FE2_CHIPS.filter(([id]) => a.cats[id]?.length).map(([id, l]) => `<button type="button" class="chip" data-area-cat="${id}">${glyph(categoryById(id)?.emoji ?? '📍')}${l}</button>`).join('') : '';

  return `
    ${head}
    ${filterPanel}
    <section class="fe2-sec">${big}</section>

    ${colls.length ? `
    <section class="fe2-sec">
      ${secHead('Sammlungen', '<button type="button" class="linkish small" data-coll="alle">Alle</button>')}
      <div class="fe2-colls v2-arches">${colls.map((c) => `
        <button type="button" class="fe2-coll" data-coll="${c.key}">
          ${collCover(c, 'tile')}
          <span class="fe2-coll-t">${esc(COLL_SHORT[c.key] ?? c.title)}</span><span class="fe2-coll-n">${c.list.length}</span>
        </button>`).join('')}</div>
    </section>` : ''}

    ${near.length ? `
    <section class="fe2-sec">
      ${secHead('Von Paaren in eurer Nähe', '<button type="button" class="linkish small" data-dtab="community">Alle</button>')}
      <div class="fe2-crows">${near.map((r) => `
        <article class="fe2-crow" data-open-com="${r.id}" role="button" tabindex="0">
          <img src="${esc(r.idea.photos[0])}" alt="" loading="lazy">
          <div class="grow"><h3>${esc(r.idea.title)}</h3>
            <p class="fe2-meta">${[r.rating_count >= 3 ? `★ ${String(r.avg_stars).replace('.', ',')}` : 'Neu', r.did_count ? `${r.did_count}× nachgemacht` : '', r.km != null ? fmtKm(r.km) : ''].filter(Boolean).map(esc).join(' · ')}</p>
            ${r.idea.tip ? `<p class="fe2-quote">„${esc(r.idea.tip)}“</p>` : ''}</div>
        </article>`).join('')}</div>
    </section>` : ''}

    ${a ? `
    <section class="fe2-sec">
      ${secHead('Orte in der Nähe', '<button type="button" class="linkish small" data-dtab="orte">Karte</button>')}
      ${fe2MapHTML(center, feedRadiusKm())}
      ${chipsHTML ? `<div class="chips fe2-cat-chips">${chipsHTML}</div>` : ''}
      ${osmCredit('Karte und Orte')}
    </section>` : ''}

`;
}

/** Entdecken: Titel, Suche und Reiter in einem olivgrünen Kopf mit Wellenkante – auf allen Reitern gleich */
function wrapDiscoverHead() {
  setThemeColor('#71774B');
  const tabs = root.querySelector(':scope > .fe2-tabs, :scope > nav.seg-tabs');
  if (!tabs || root.querySelector(':scope > .v2-enthead')) return;
  const box = document.createElement('div');
  box.className = 'v2-enthead v2-wave';
  box.style.setProperty('--wave', 'var(--oliv)');
  root.insertBefore(box, root.firstElementChild);
  let el = box.nextElementSibling;
  while (el) {
    const next = el.nextElementSibling;
    box.append(el);
    if (el === tabs) break;
    el = next;
  }
}
/** Kachelnamen: lieber kleiner als überlaufen (bis 12 px) */
function fitTileText() {
  const g = document.createElement('canvas').getContext('2d');
  $$('.v2-arches .fe2-coll-t').forEach((el) => {
    const cs = getComputedStyle(el);
    const w = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const words = el.textContent.trim().split(/\s+/);
    let px = 15;
    const widest = () => {
      g.font = `400 ${px}px ${cs.fontFamily}`;
      return Math.max(...words.map((x) => g.measureText(x).width));
    };
    while (widest() > w && px > 12) px -= 0.5;
    el.style.fontSize = `${px}px`;
    // Passt ein Wort auch mit 12 px nicht: etwas enger setzen statt abschneiden
    el.style.letterSpacing = widest() > w ? '-0.035em' : '';
  });
}
function bindForYou2(heroes) {
  requestAnimationFrame(fitTileText);
  setTimeout(fitTileText, 120);
  document.fonts?.ready.then(fitTileText);
  // „Andere Idee“ lange drücken: der Zufall entscheidet
  const nx = $('#fe2-next');
  if (nx) {
    let t = null;
    const startPress = () => (t = setTimeout(() => {
      t = 'fired';
      nx.dataset.longpress = '1';
      openShuffle(heroes.filter((i) => !i.event));
    }, 550));
    const endPress = (e) => {
      if (t === 'fired') {
        e.preventDefault();
        e.stopImmediatePropagation();
      } else clearTimeout(t);
      t = null;
    };
    nx.addEventListener('pointerdown', startPress);
    nx.addEventListener('pointerup', endPress, true);
    nx.addEventListener('pointerleave', () => t !== 'fired' && clearTimeout(t));
    nx.addEventListener('click', (e) => {
      if (nx.dataset.longpress === '1') {
        e.stopImmediatePropagation();
        delete nx.dataset.longpress;
      }
    }, true);
    nx.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  // Kartenkacheln, die nicht laden (offline), unsichtbar statt kaputtes Bild
  $$('.fe2-map img').forEach((img) => img.addEventListener('error', () => (img.style.visibility = 'hidden')));
  $('#fe2-next')?.addEventListener('click', () => {
    session.fe2Pick = ((session.fe2Pick ?? 0) + 1) % Math.max(1, (session.fe2Pool ?? heroes).length);
    render();
  });
  on('[data-coll]', 'click', (_, el) => go('sammlung', el.dataset.coll));
  on('[data-open-com]', 'click', (_, el) => go('cdate', el.dataset.openCom));
  $('[data-fe2-map]')?.addEventListener('click', () => {
    discover.tab = 'orte';
    render(true);
  });
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
}

/** Liste einer Sammlung mit Titelbild oben. */
RENDER.sammlung = (key) => {
  const w = discover.feedWeather;
  const all = collections(w);
  const one = all.find((c) => c.key === key);
  root.innerHTML = one ? `
    ${topbar({ title: '', back: ['entdecken', '', 'Entdecken'] })}
    ${FE2 ? (() => {
    const cov = coverFor(`coll:${one.key}`);
    setThemeColor('#71774B');
    return `<header class="sm-head v2-bleed v2-wave ${cov?.url ? 'has-img' : ''}" style="--wave: #71774B">
      ${cov?.url ? `<img class="sm-bg" src="${esc(cov.url)}" alt="" loading="lazy">` : `<span class="sm-ico" aria-hidden="true">${glyph(one.emoji)}</span>`}
      <div class="sm-cap"><h1>${esc(one.title)}</h1><p>${one.list.length} ${one.places ? (one.list.length === 1 ? 'Markt' : 'Märkte') : 'Ideen'}</p></div>
    </header>`;
  })() : `<div class="fe2-coll-head">${collCover(one, 'wide')}<div class="fe2-coll-cap"><h1>${esc(one.title)}</h1><p>${one.list.length} ${one.places ? (one.list.length === 1 ? 'Markt' : 'Märkte') : 'Ideen'}</p></div></div>`}
    ${one.places ? `<div class="stack">${one.list.slice(0, 40).map((pl) => {
      placeIndex.set(pl.id, pl);
      const per = fmtSeason(pl.season);
      return `
      <button type="button" class="mk-row" data-open-place="${esc(pl.id)}">
        <span class="reco-ico" aria-hidden="true">${glyph('🎄')}</span>
        <span class="grow"><strong>${esc(pl.name)}</strong><small>${[pl.km != null ? fmtKm(pl.km) : '', per].filter(Boolean).map(esc).join(' · ')}</small>${per ? '' : '<span class="fe2-chip">Öffnungszeiten prüfen</span>'}</span>
        ${icon('right')}
      </button>`;
    }).join('')}</div>${osmCredit('Ortsdaten')}` : `<div class="stack">${one.list.slice(0, 60).map(ideaRow).join('')}</div>`}`
    : `
    ${topbar({ title: 'Sammlungen', back: ['entdecken', '', 'Entdecken'] })}
    <div class="fe2-colls all">${all.map((c) => `
      <button type="button" class="fe2-coll" data-coll="${c.key}">${collCover(c, 'tile')}<span class="fe2-coll-t">${esc(c.title)}</span><span class="fe2-coll-n">${c.list.length}</span></button>`).join('')}</div>`;
  bindBack();
  on('[data-coll]', 'click', (_, el) => go('sammlung', el.dataset.coll));
  on('[data-open-place]', 'click', (_, el) => (session.ortBack = null, go('ort', el.dataset.openPlace)));
  on('[data-open-idea]', 'click', (e, el) => {
    if (e.target.closest('[data-fav]')) return;
    const idea = favRegistry.get(el.dataset.openIdea) ?? ideaById(el.dataset.openIdea);
    if (idea) planIdeaNow(idea, el);
  });
};

/* --- Entdecken: Orte (mehrere Kategorien, Küchen, Karte) ------------------- */

const PLACE_TILES = ['restaurant', 'cafe', 'bar', 'wine', 'cinema', 'museum', 'theatre', 'spa', 'icerink', 'bowling', 'escape', 'climbing', 'minigolf', 'zoo', 'park', 'viewpoint', 'gallery', 'beergarden', 'icecream', 'xmas', 'brewery', 'castle', 'karting', 'dance', 'livemusic', 'rooftop', 'cocktail', 'massage', 'planetarium', 'lake', 'openair'];

// Ohne Filter: das Wichtigste in der Nähe
const PLACE_DEFAULT = ['restaurant', 'cafe', 'bar', 'wine', 'museum', 'cinema', 'theatre', 'spa', 'bowling', 'escape', 'icerink'];

function renderPlaces(head) {
  const d = discover;
  const home = discoverCenter();
  // „In diesem Bereich suchen“: Kartenausschnitt statt Zuhause
  const center = d.areaCenter ?? home;
  const area = currentArea();
  const m = today().getMonth() + 1;
  const seasonOk = (c) => !c.seasonal || (c.seasonal === 'summer' ? m >= 5 && m <= 9 : isXmasSeason(isoDate(today())));
  // Nur Arten zeigen, die es im Umkreis gibt (sofern schon erkundet)
  const tiles = PLACE_TILES.map(categoryById).filter((c) => c && seasonOk(c) && !(area && area.cats[c.id]?.length === 0));
  d.sel ??= new Set();
  d.cuis ??= new Set();
  for (const id of [...d.sel]) if (!tiles.some((c) => c.id === id)) d.sel.delete(id);
  const km = Math.round((d.areaCenter ? d.areaRadius : d.radius) / 1000);
  const count = d.sel.size + d.cuis.size + (d.openNow ? 1 : 0);
  const now = new Date();
  let list = (d.loading ? d.partial : null) ?? d.results ?? [];
  if (d.openNow) list = list.filter((p) => isOpenAt(p.hours, now) === true);
  const label = (id) => AREA_LABELS[id] ?? categoryById(id)?.label ?? id;
  const cuisLabel = (id) => CUISINES.find((c) => c.id === id)?.label ?? id;
  // Entwurf, solange das Filter-Menü offen ist (erst „Anzeigen“ übernimmt)
  const dr = d.filterOpen ? (d.draft ??= { sel: new Set(d.sel), cuis: new Set(d.cuis), openNow: !!d.openNow }) : null;

  root.innerHTML = `
    ${head}
    <button type="button" class="ctx-strip" id="pl-loc" aria-expanded="${!!d.locOpen}">
      <span class="ctx-main">${icon('pin')}<span>${d.areaCenter ? 'Kartenausschnitt' : esc(center?.name ?? 'Standort wählen')} · ${km} km</span></span>
      <span class="ctx-filter">${icon(d.locOpen ? 'chevup' : 'chevdown')}</span>
    </button>
    <section class="panel form" id="pl-loc-panel" ${d.locOpen ? '' : 'hidden'}>
      <div class="field"><span class="label">Standort</span>${locField('pl-city', home ? { name: home.name, sub: home.gps ? 'Aktueller Standort' : S().settings.geo?.sub ?? '' } : null)}</div>
      <div class="field"><span class="label">Umkreis</span>${radiusChips('radius', km)}</div>
    </section>

    <div class="pl-bar">
      <button type="button" class="pl-filter-btn ${count ? 'active' : ''}" id="pl-filter" aria-expanded="${!!d.filterOpen}">
        ${icon('sliders')}<span>Filter</span>${count ? `<b>${count}</b>` : ''}${icon(d.filterOpen ? 'chevup' : 'chevdown')}
      </button>
      <button type="button" class="chip ${d.showMap ? 'on' : ''}" id="pl-map" aria-pressed="${!!d.showMap}">${icon('pin')}<span>Karte</span></button>
      ${d.areaCenter && home ? `<button type="button" class="chip" id="pl-area-reset">${icon('x')}<span>Zurück zu ${esc(home.name)}</span></button>` : ''}
      ${d.results ? `<span class="muted small pl-count">${list.length} ${list.length === 1 ? 'Ort' : 'Orte'}</span>` : ''}
    </div>

    ${count && !d.filterOpen ? `
    <div class="pl-active">
      ${[...d.sel].map((id) => `<button type="button" class="act-chip" data-rm-cat="${id}">${esc(label(id))}${icon('x')}</button>`).join('')}
      ${[...d.cuis].map((id) => `<button type="button" class="act-chip" data-rm-cuis="${id}">${esc(cuisLabel(id))}${icon('x')}</button>`).join('')}
      ${d.openNow ? `<button type="button" class="act-chip" data-rm-open>Jetzt geöffnet${icon('x')}</button>` : ''}
      <button type="button" class="linkish small" id="pl-clear">Alle löschen</button>
    </div>` : !d.filterOpen ? '<p class="muted small">Ohne Filter: das Wichtigste in eurer Nähe.</p>' : ''}

    ${dr ? `
    <section class="panel pl-dropdown" id="pl-dropdown">
      <div class="field">
        <span class="label">Was sucht ihr? <small class="muted">(mehrere möglich)</small></span>
        <div class="tile-grid">
          ${tiles.map((c) => {
            const n = area?.cats[c.id]?.length;
            return `<button type="button" class="cat-tile ${dr.sel.has(c.id) ? 'on' : ''}" data-tile="${c.id}" aria-pressed="${dr.sel.has(c.id)}">${glyph(c.emoji)}<span>${esc(label(c.id))}</span>${n ? `<small>${n >= 15 ? '15+' : n}</small>` : ''}</button>`;
          }).join('')}
        </div>
      </div>
      <div class="field" id="pl-cuis-field" ${dr.sel.has('restaurant') ? '' : 'hidden'}>
        <span class="label">Küche</span>
        <div class="chips wrap">${CUISINES.map((c) => `<button type="button" class="chip ${dr.cuis.has(c.id) ? 'on' : ''}" data-cuis="${c.id}" aria-pressed="${dr.cuis.has(c.id)}"><span>${esc(c.label)}</span></button>`).join('')}</div>
      </div>
      <label class="switch"><input type="checkbox" id="pl-open" ${dr.openNow ? 'checked' : ''}><span><strong>Nur jetzt geöffnet</strong></span></label>
      <div class="row gap pl-dd-actions">
        <button type="button" class="btn ghost" id="pl-dd-clear">Alle löschen</button>
        <button type="button" class="btn primary grow" id="pl-dd-apply">Anzeigen</button>
      </div>
    </section>` : ''}

    ${d.showMap && center && !d.filterOpen ? '<div class="plan-map pl-map" id="pl-mapbox"><button type="button" class="map-here" id="pl-here" hidden>' + icon('search') + 'In diesem Bereich suchen</button></div>' : ''}
    <section class="stack" id="results">
      ${d.loading && list.length ? `<div class="idea-rows">${list.map(placeRow).join('')}</div><p class="muted small center"><span class="spinner tiny"></span> Weitere Orte werden gesucht …</p>`
        : d.loading ? skeletons(4, 'row')
        : d.error ? `<div class="empty"><p>${esc(d.error)}</p></div>`
          : !center ? '<div class="empty"><p>Wähle oben euren Standort, dann zeigt Datewell Orte in der Nähe.</p></div>'
            : d.results ? (list.length ? `<div class="idea-rows">${list.map(placeRow).join('')}</div>` : `<div class="empty"><p>${d.openNow ? 'Gerade hat nichts davon geöffnet.' : 'Nichts gefunden.'} Vergrößere den Umkreis oder ändere die Filter.</p></div>`)
              : ''}
      ${list.length ? `<p class="muted small center">Tippe auf einen Ort für Anfahrt, Reservierung und Bewertungen.</p>${osmCredit('Orte')}` : ''}
    </section>`;

  const load = async () => {
    const c = d.areaCenter ?? discoverCenter();
    const radius = d.areaCenter ? d.areaRadius : d.radius;
    if (!c) return;
    d.loading = true;
    d.error = null;
    d.partial = null;
    render();
    try {
      const ids = d.sel.size ? [...d.sel] : PLACE_DEFAULT.filter((id) => tiles.some((t) => t.id === id));
      const byCuisine = d.sel.has('restaurant') && d.cuis.size;
      const plain = byCuisine ? ids.filter((x) => x !== 'restaurant') : ids;
      // Erste Treffer sofort zeigen, die Liste füllt sich dann weiter
      let shownAt = 0;
      const partial = (g) => {
        if (!d.loading || byCuisine || Date.now() - shownAt < 500) return;
        shownAt = Date.now();
        const seen = new Set();
        d.partial = plain.flatMap((id) => g[id] ?? []).filter((p) => !seen.has(p.id) && seen.add(p.id)).sort((x, y) => x.km - y.km);
        d.partial.forEach((p) => placeIndex.set(p.id, p));
        if (current.name === 'entdecken' && !isTyping()) render();
      };
      const groups = plain.length ? await searchMixed(plain, c, radius, 1, { onPartial: partial }) : {};
      d.partial = null;
      let all = plain.flatMap((id) => groups[id] ?? []);
      if (byCuisine) {
        // Restaurants der Umgebung nach Küche filtern – zusätzlich gezielt suchen (falls der Kartendienst antwortet)
        const rest = (await searchMixed(['restaurant'], c, radius, 1).catch(() => ({}))).restaurant ?? [];
        for (const cu of d.cuis) {
          const def = CUISINES.find((x) => x.id === cu);
          const words = [def?.label, ...(def?.tags ?? [])].filter(Boolean).map((w) => w.toLowerCase());
          all = all.concat(rest.filter((p) => words.some((w) => `${p.cuisine ?? ''} ${p.name}`.toLowerCase().includes(w))));
          all = all.concat(await searchNearby('restaurant', c, radius, cu).catch(() => []));
        }
      }
      const seen = new Set();
      d.results = all.filter((p) => !seen.has(p.id) && seen.add(p.id)).sort((x, y) => x.km - y.km);
      d.results.forEach((p) => placeIndex.set(p.id, p));
    } catch (e) {
      d.results = null;
      d.error = store.inArtifact() ? 'Die Ortssuche funktioniert nur in der Webseiten-Version der App.' : e.message === 'Failed to fetch' ? 'Keine Verbindung zur Ortssuche.' : e.message;
    }
    d.loading = false;
    if (current.name === 'entdecken') render();
  };

  bindDiscoverTabs();
  $('#pl-loc').addEventListener('click', () => {
    d.locOpen = !d.locOpen;
    $('#pl-loc-panel').hidden = !d.locOpen;
    $('#pl-loc .ctx-filter').innerHTML = icon(d.locOpen ? 'chevup' : 'chevdown');
  });
  const leaveArea = () => {
    d.areaCenter = null;
    d.mapView = null;
  };
  $('#pl-area-reset')?.addEventListener('click', () => {
    leaveArea();
    d.results = null;
    load();
  });
  bindLocField('pl-city', (g) => {
    leaveArea();
    setHome(g);
    d.locOpen = false;
    d.results = null;
    load();
  });
  bindRadius(root, 'radius', (k) => {
    leaveArea();
    d.radius = k * 1000;
    load();
  });
  $('#pl-filter').addEventListener('click', () => {
    d.filterOpen = !d.filterOpen;
    d.draft = null;
    render();
  });
  // Im Menü: nur markieren, ohne neu zu laden (nichts springt)
  on('[data-tile]', 'click', (_, el) => {
    const id = el.dataset.tile;
    if (dr.sel.has(id)) dr.sel.delete(id);
    else dr.sel.add(id);
    el.classList.toggle('on', dr.sel.has(id));
    el.setAttribute('aria-pressed', dr.sel.has(id));
    const cf = $('#pl-cuis-field');
    if (cf) cf.hidden = !dr.sel.has('restaurant');
    if (!dr.sel.has('restaurant')) dr.cuis.clear();
    updApply();
  });
  on('[data-cuis]', 'click', (_, el) => {
    const id = el.dataset.cuis;
    if (dr.cuis.has(id)) dr.cuis.delete(id);
    else dr.cuis.add(id);
    el.classList.toggle('on', dr.cuis.has(id));
    el.setAttribute('aria-pressed', dr.cuis.has(id));
    updApply();
  });
  $('#pl-open')?.addEventListener('change', (e) => {
    dr.openNow = e.target.checked;
    updApply();
  });
  function updApply() {
    const n = dr.sel.size + dr.cuis.size + (dr.openNow ? 1 : 0);
    const btn = $('#pl-dd-apply');
    if (btn) btn.textContent = n ? `Anzeigen (${n} ${n === 1 ? 'Filter' : 'Filter'})` : 'Alles anzeigen';
  }
  if (dr) updApply();
  $('#pl-dd-clear')?.addEventListener('click', () => {
    dr.sel.clear();
    dr.cuis.clear();
    dr.openNow = false;
    $$('#pl-dropdown .on').forEach((x) => x.classList.remove('on'));
    $('#pl-open').checked = false;
    $('#pl-cuis-field').hidden = true;
    updApply();
  });
  $('#pl-dd-apply')?.addEventListener('click', () => {
    d.sel = new Set(dr.sel);
    d.cuis = new Set(dr.cuis);
    d.openNow = dr.openNow;
    d.filterOpen = false;
    d.draft = null;
    load();
  });
  // Aktive Filter einzeln entfernen
  on('[data-rm-cat]', 'click', (_, el) => {
    d.sel.delete(el.dataset.rmCat);
    if (!d.sel.has('restaurant')) d.cuis.clear();
    load();
  });
  on('[data-rm-cuis]', 'click', (_, el) => {
    d.cuis.delete(el.dataset.rmCuis);
    load();
  });
  on('[data-rm-open]', 'click', () => {
    d.openNow = false;
    render();
  });
  $('#pl-clear')?.addEventListener('click', () => {
    d.sel.clear();
    d.cuis.clear();
    d.openNow = false;
    load();
  });
  $('#pl-map').addEventListener('click', () => {
    d.showMap = !d.showMap;
    render();
  });
  on('[data-open-place]', 'click', (_, el) => (session.ortBack = null, go('ort', el.dataset.openPlace)));
  on('[data-open-place]', 'keydown', (e, el) => e.key === 'Enter' && (session.ortBack = null, go('ort', el.dataset.openPlace)));
  if (d.showMap && center && !d.filterOpen) {
    drawPlacesMap(list, center, {
      view: d.mapView,
      // Karte verschoben oder gezoomt: „In diesem Bereich suchen“ anbieten
      onMove: (map) => {
        const btn = $('#pl-here');
        if (!btn) return;
        btn.hidden = false;
        btn.onclick = () => {
          btn.hidden = true;
          const c = map.getCenter();
          const b = map.getBounds();
          // Umkreis: halbe kürzere Seite des Ausschnitts (1–50 km)
          const half = Math.min(c.distanceTo([b.getNorth(), c.lng]), c.distanceTo([c.lat, b.getEast()]));
          d.areaCenter = { lat: c.lat, lon: c.lng, name: 'Kartenausschnitt' };
          d.areaRadius = Math.round(Math.max(1000, Math.min(50000, half)) / 500) * 500;
          d.mapView = { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
          d.results = null;
          load();
        };
      },
    });
  }
  if (center && !d.results && !d.loading && !d.error) load();
}

/** Kompakte Zeile für einen Ort. */
function placeRow(p) {
  const cat = categoryById(p.category);
  const open = isOpenAt(p.hours, new Date());
  const meta = [fmtKm(p.km), p.cuisine || (AREA_LABELS[p.category] ?? cat?.label ?? ''), open === true ? 'Jetzt geöffnet' : open === false ? 'Gerade geschlossen' : ''].filter(Boolean);
  return `
    <article class="idea-row" data-open-place="${esc(p.id)}" role="button" tabindex="0">
      ${thumb(p.image, cat?.emoji ?? '📍', 'row', { place: p }, p)}
      <div class="grow">
        <h3>${esc(p.name)}</h3>
        <p class="clamp muted small">${esc([p.street, p.city].filter(Boolean).join(', ') || cat?.label || '')}</p>
        <p class="ir-meta ${open === false ? 'closed' : ''}">${meta.map(esc).join(' · ')}</p>
        ${gRating(p)}
      </div>
      ${icon('right')}
    </article>`;
}

let placesMap = null;
let placesMapEl = null; // Container der Karte – bleibt über Neuzeichnen hinweg bestehen
let placesLayer = null;
let placesMapKey = '';
let placesMapMoved = false; // von der Person verschoben/gezoomt → nicht mehr automatisch einpassen
let placesMapQuiet = false; // gerade verschiebt die App selbst
let placesMapOnMove = null;

/**
 * Aufklappbare Karte mit allen gefundenen Orten.
 * Die Karte wird nur einmal gebaut und danach wiederverwendet – sonst würde jedes Neuzeichnen
 * (z. B. während die Liste nachlädt) ein laufendes Verschieben abbrechen.
 */
function drawPlacesMap(list, center, { view = null, onMove = null } = {}) {
  const slot = document.getElementById('pl-mapbox');
  if (!slot) return;
  placesMapOnMove = onMove;
  loadLeaflet().then((Lf) => {
    if (!document.body.contains(slot) && !document.body.contains(placesMapEl)) return;
    const quiet = (fn) => {
      placesMapQuiet = true;
      try {
        fn();
      } finally {
        placesMapQuiet = false;
      }
    };
    if (placesMap && placesMapEl) {
      if (placesMapEl !== slot && document.body.contains(slot)) slot.replaceWith(placesMapEl);
      quiet(() => placesMap.invalidateSize({ pan: false }));
    } else {
      placesMapEl = slot;
      placesMap = Lf.map(slot, { zoomControl: true, scrollWheelZoom: false });
      Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: MAP_ATTR }).addTo(placesMap);
      placesLayer = Lf.layerGroup().addTo(placesMap);
      const here = slot.querySelector('.map-here');
      if (here) Lf.DomEvent.disableClickPropagation(here);
      const map = placesMap;
      map.on('dragstart', () => (placesMapMoved = true));
      map.on('zoomstart', () => !placesMapQuiet && (placesMapMoved = true));
      map.on('dragend zoomend', () => !placesMapQuiet && placesMapOnMove?.(map));
      // Größe nach dem Einblenden neu messen (sonst bleibt rechts ein grauer Rand)
      setTimeout(() => quiet(() => map.invalidateSize({ pan: false })), 450);
    }
    // Pins aktualisieren
    placesLayer.clearLayers();
    const pts = [];
    if (center) {
      Lf.circleMarker([center.lat, center.lon], { radius: 7, color: '#F4EEE3', weight: 3, fillColor: '#231815', fillOpacity: 1 }).addTo(placesLayer).bindTooltip('Ihr');
      pts.push([center.lat, center.lon]);
    }
    list.slice(0, 60).forEach((p, i) => {
      const mk = Lf.marker([p.lat, p.lon], { icon: Lf.divIcon({ className: 'map-pin', html: `<span>${i + 1}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }), title: p.name }).addTo(placesLayer);
      mk.bindPopup(`<strong>${esc(p.name)}</strong><br>${esc(fmtKm(p.km))}<br><a href="#" data-map-open="${esc(p.id)}">Details</a>`);
      mk.on('popupopen', (e) => e.popup.getElement()?.querySelector('[data-map-open]')?.addEventListener('click', (ev) => {
        ev.preventDefault();
        session.ortBack = null;
        go('ort', p.id);
      }));
      pts.push([p.lat, p.lon]);
    });
    // Neue Suche (anderer Mittelpunkt): wieder automatisch einpassen
    const key = `${center?.lat?.toFixed(4)},${center?.lon?.toFixed(4)}`;
    if (key !== placesMapKey) {
      placesMapKey = key;
      placesMapMoved = false;
      if (view) {
        placesMapMoved = true; // „In diesem Bereich suchen“: Ausschnitt halten
        quiet(() => placesMap.setView([view.lat, view.lon], view.zoom, { animate: false }));
      }
    }
    if (!placesMapMoved) {
      quiet(() => {
        if (pts.length === 1) placesMap.setView(pts[0], 12, { animate: false });
        else placesMap.fitBounds(pts, { padding: [24, 24], maxZoom: 15, animate: false });
      });
    }
  }).catch(() => slot.remove());
}

function bindSearchBar() {
  const input = $('#d-search');
  if (!input) return;
  let t;
  const run = () => {
    const q = input.value.trim();
    if (q === discover.query) return;
    discover.query = q;
    discover.search = null;
    render();
    const again = $('#d-search');
    again?.focus();
    again?.setSelectionRange(again.value.length, again.value.length);
  };
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(run, 450);
  });
  $('#d-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(t);
    run();
    input.blur();
  });
  $('#d-search-clear')?.addEventListener('click', () => {
    discover.query = '';
    discover.search = null;
    render();
  });
}

const norm = (x) => String(x ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Suchergebnisse: passende Ideen (eingebaut, eigene, Community) und Orte mit diesem Namen. */
function renderSearch(head) {
  const d = discover;
  const tokens = norm(d.query).split(/\s+/).filter(Boolean);
  const hay = (i) => norm([i.title, i.teaser, ...(i.steps ?? []).flatMap((s) => [s.t, s.q, s.place?.name]), ...(i.moods ?? []).map(moodLabel), i.place].join(' '));
  const match = (i) => tokens.every((t) => hay(i).includes(t));
  const ideas = allIdeas().filter(match).slice(0, 12);
  const com = (d.community ?? []).map(communityIdea).filter(match).slice(0, 6);
  const center = discoverCenter();
  if (center && !d.search && !d.searchLoading && !store.inArtifact()) {
    d.searchLoading = true;
    (async () => {
      const radiusKm = feedFilter.radiusKm || Math.round(d.radius / 1000) || 15;
      const cuisine = CUISINES.find((c) => norm(c.label).includes(norm(d.query)) || norm(d.query).includes(norm(c.label)));
      const catId = catForStep({ q: d.query, t: d.query }, isoDate(today())) ?? CATEGORIES.find((c) => !c.hidden && norm(c.label).includes(norm(d.query)))?.id ?? null;
      const base = { center, radiusKm, daytime: feedFilter.daytime, date: feedDate(), moods: preferredMoods(), weather: d.feedWeather, prio: 1 };
      let gen = [];
      if (cuisine) {
        const list = await searchNearby('restaurant', center, radiusKm * 1000, cuisine.id);
        gen = await generateLocalDates({ ...base, mainList: list });
      } else if (catId) {
        gen = await generateLocalDates({ ...base, onlyCategory: catId });
      }
      if (gen.length < 3) {
        const byName = await searchByName(d.query, center, radiusKm * 1000);
        gen = [...gen, ...(byName.length ? await generateLocalDates({ ...base, mainList: byName }) : [])];
      }
      const seen = new Set();
      d.search = gen.filter((i) => !seen.has(i.id) && seen.add(i.id));
      d.search.forEach((i) => tempIdeas.set(i.id, i));
    })()
      .catch(() => (d.search = []))
      .finally(() => {
        d.searchLoading = false;
        if (current.name === 'entdecken' && d.query) render();
      });
  }
  const evMatch = (d.events ?? []).filter(match);
  if (community.api && !d.community && !d.cLoading) loadCommunity();
  const gens = d.search ?? [];

  root.innerHTML = `
    ${head}
    <p class="muted small">Ergebnisse für „${esc(d.query)}“</p>
    ${center && !store.inArtifact() ? `
    <section class="stack">
      <h2 class="section-title">Dates in eurer Nähe</h2>
      ${d.searchLoading && !d.search ? skeletons(3, 'row')
        : gens.length ? gens.map(feedCard).join('') : '<p class="muted">Im Umkreis nichts Passendes gefunden. Vergrößert den Umkreis unter „Für euch → Filter“.</p>'}
    </section>` : ''}
    ${evMatch.length ? `<section class="stack"><h2 class="section-title">Veranstaltungen</h2>${evMatch.map(feedCard).join('')}</section>` : ''}
    <section class="stack">
      <h2 class="section-title">Date-Ideen</h2>
      ${ideas.length ? ideas.map(feedCard).join('') : '<p class="muted">Keine passende Idee. Versuch einen anderen Begriff oder leg eine eigene Idee an.</p>'}
    </section>
    ${com.length ? `<section class="stack"><h2 class="section-title">Aus der Community</h2>${com.map(feedCard).join('')}</section>` : ''}`;

  bindSearchBar();
  on('[data-feed-plan]', 'click', (_, el) => {
    const idea = favRegistry.get(el.dataset.feedPlan) ?? ideaById(el.dataset.feedPlan);
    if (idea) planIdeaNow(idea, el);
  });
  on('[data-open-place]', 'click', (_, el) => (session.ortBack = null, go('ort', el.dataset.openPlace)));
}

function bindDiscoverTabs() {
  bindSearchBar();
  on('[data-dtab]', 'click', (_, el) => {
    discover.tab = el.dataset.dtab;
    history.replaceState(history.state, '', hashOf(current));
    render();
  });
}

/* --- Ort im Detail: Bilder, Bewertungen, Reservierung, Anfahrt -------------- */

// Google-Bewertung nur für den gerade geöffneten Ort (beim Verlassen der Seite verworfen – kein Zwischenspeicher)
const gInfo = new Map();

const ssGet = (k) => {
  try {
    return JSON.parse(sessionStorage.getItem(k));
  } catch {
    return null;
  }
};
const ssSet = (k, v) => {
  try {
    sessionStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* egal */
  }
};

RENDER.ort = (id) => {
  // Nach dem Neuladen: zuletzt geöffneten Ort wiederherstellen
  if (!placeIndex.has(id) && ssGet('dately.place')?.id === id) placeIndex.set(id, ssGet('dately.place'));
  const p = placeIndex.get(id);
  if (!p) return go('entdecken', null, { replace: true });
  ssSet('dately.place', p);
  const cat = categoryById(p.category);
  const g = gInfo.get(id);
  const ls = L().lastSearch;
  const date = resolveDate(ls);
  const week = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((label, i) => {
    const day = addDays(today(), ((i + 1) - today().getDay() + 7) % 7);
    return [label, hoursOn(p.hours, day)];
  });
  const hasWeek = week.some(([, h]) => h);
  const img = allowedImage(p.image) ? p.image : '';
  const est = travelEstimates(p.km);
  const apple = /iPhone|iPad|Mac/.test(navigator.userAgent);

  root.innerHTML = `
    ${topbar({ title: '', back: session.ortBack ?? ['entdecken', '', 'Entdecken'] })}
    ${FE2 ? detailHeadHTML({ color: '#4D0E12', img, ref: img ? refPol(img) : '', sym: glyph(cat.emoji) }) : `<div class="hero-img ${img ? '' : 'noimg'}">
      ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" referrerpolicy="${refPol(img)}" onerror="this.parentNode.classList.add('noimg');this.remove()">` : ''}
      <span class="thumb-emoji" aria-hidden="true">${glyph(cat.emoji)}</span>
    </div>`}
    <header class="topbar">
      <p class="eyebrow">${esc(cat.label)} · ${fmtKm(p.km)}</p>
      <h1>${esc(p.name)}</h1>
      <p class="sub">${[p.cuisine, p.street, p.city].filter(Boolean).map(esc).join(' · ')}</p>
    </header>

    <section class="panel rating-box">
      ${g?.rating ? `<div class="g-rating"><strong>${String(g.rating).replace('.', ',')}</strong>${stars(g.rating)}<span class="muted small">${g.count.toLocaleString('de-DE')} Bewertungen</span></div><p class="g-attrib" aria-label="Bewertungen von Google Maps"><span class="g-logo">Google Maps</span></p>`
        : g === undefined && googleKey() ? '<p class="muted small"><span class="spinner tiny"></span> Bewertung wird geladen …</p>'
          : g?.limited || !googleKey() ? '' : '<p class="muted small">Keine Google-Bewertung gefunden.</p>'}
      <a class="link" href="${esc(g?.mapsUri || mapLink(p))}" target="_blank" rel="noopener">Bewertungen bei Google Maps ansehen${icon('external')}</a>
    </section>

    <section class="panel stack">
      <div class="panel-head">${icon('clock')}<h2>Öffnungszeiten</h2></div>
      ${hasWeek ? `<table class="hours-table">${week.map(([l, h]) => `<tr${l === ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][today().getDay()] ? ' class="today"' : ''}><th>${l}</th><td>${esc(h ?? '–')}</td></tr>`).join('')}</table>`
        : p.hours ? `<p>${esc(formatHours(p.hours))}</p>` : '<p class="muted">Nicht bekannt – bitte auf der Webseite prüfen.</p>'}
      ${p.price ? `<p>${icon('euro')} ${esc(p.price.text)}</p>` : ''}
      ${p.phone ? `<p>Telefon: <a href="tel:${esc(p.phone.replace(/\s/g, ''))}">${esc(p.phone)}</a></p>` : ''}
    </section>

    ${cat.food || p.reservation ? `
    <section class="panel stack">
      <div class="panel-head">${icon('calendar')}<h2>Reservieren</h2></div>
      ${p.reservation === 'required' ? '<p class="warn-text small">Reservierung erforderlich.</p>' : ''}
      <div class="link-grid">${reservationLinks(p, { date, time: ls.daytime === 'tag' ? '12:30' : '19:00', city: currentPlaceName() }).map((l) => `<a class="btn ${l.primary ? 'primary' : ''}" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}${icon('external')}</a>`).join('')}</div>
      <p class="muted small">OpenTable zeigt das Restaurant, wenn es dort gelistet ist. Sonst über die Webseite oder telefonisch reservieren.</p>
    </section>` : p.website ? `<a class="btn" href="${esc(p.website)}" target="_blank" rel="noopener">Webseite${icon('external')}</a>` : ''}

    <section class="panel stack">
      <div class="panel-head">${icon('route')}<h2>So kommt ihr hin</h2></div>
      <div class="travel">
        ${est.map((t) => `<a class="travel-opt" href="${esc(directionsLink(p, t.mode))}" target="_blank" rel="noopener">${icon(t.icon)}<strong>ca. ${fmtMin(t.min)}</strong><span>${t.label}</span></a>`).join('')}
      </div>
      <p class="muted small">Geschätzt aus der Entfernung. Tippe für die genaue Route in Google Maps.</p>
      ${apple ? `<a class="btn" href="${esc(appleMapsLink(p, 'd'))}" target="_blank" rel="noopener">In Apple Karten öffnen${icon('external')}</a>` : ''}
    </section>

    <div class="actions">
      <button class="btn primary big" id="o-plan">${icon('sparkle')}Als Date planen</button>
      <button class="btn" id="o-save">${icon('heart')}${isFav(`ort-${p.id}`) ? 'Favorit ✓' : 'Als Favorit speichern'}</button>
    </div>
    ${osmCredit()}`;

  bindBack();
  $('#o-plan').addEventListener('click', (e) => planIdeaNow(ideaFromPlace(p), e.currentTarget));
  $('#o-save').addEventListener('click', async () => {
    favRegistry.set(`ort-${p.id}`, ideaFromPlace(p));
    await toggleFav(`ort-${p.id}`);
    render();
  });
  if (googleKey() && !gInfo.has(id)) {
    gInfo.set(id, undefined);
    googleRating(p)
      .then((info) => {
        gInfo.set(id, info);
        if (current.name === 'ort' && current.param === id) render();
      })
      .catch(() => {
        gInfo.set(id, { limited: true }); // nicht erreichbar: nur der Link zu Google Maps
        if (current.name === 'ort' && current.param === id) render();
      });
  }
};

function stars(v) {
  return `<span class="stars-ro" aria-label="${v} von 5">${[1, 2, 3, 4, 5].map((n) => `<i class="${v >= n - 0.25 ? 'on' : v >= n - 0.75 ? 'half' : ''}"></i>`).join('')}</span>`;
}

/* --- Community ---------------------------------------------------------------- */

const community = { api: null };

async function loadCommunity() {
  const d = discover;
  if (!community.api) return;
  d.cLoading = true;
  d.cError = null;
  try {
    const [list, mine, wants] = await Promise.all([community.api.list(), community.api.myRatings(), community.api.myWants().catch(() => [])]);
    d.community = list;
    d.myRatings = mine;
    d.myWants = new Set(wants);
  } catch (e) {
    d.cError = e.message;
  }
  d.cLoading = false;
  if (current.name === 'entdecken' && discover.tab === 'community') render();
}

/** Titelbild eines geteilten Dates: erstes öffentliches Foto, sonst ein Ortsfoto. */
const comCover = (i) => [i.photos?.[0], i.image, i.steps?.find((s) => s.place?.image)?.place.image].find((u) => u && (i.photos?.includes(u) || allowedImage(u))) ?? '';
/** Bewertung: Durchschnitt und Anzahl – unter 3 Bewertungen „Neu“. */
const comScore = (r) => (r.rating_count >= 3 ? `<span class="score">${icon('star')}${String(r.avg_stars).replace('.', ',')}<small class="muted"> (${r.rating_count})</small></span>` : '<span class="cc-new">Neu</span>');
/** Tipp-Chips nach dem Date (statt freier Kommentare) */
const TIP_CHIPS = [['offen', 'Hatte geöffnet'], ['geschlossen', 'War geschlossen'], ['reservieren', 'Unbedingt reservieren'], ['parken', 'Parken schwierig'], ['oepnv', 'Gut mit Bus/Bahn'], ['regen', 'Bei Regen nicht gut'], ['guenstiger', 'Günstiger als gedacht'], ['teurer', 'Teurer als gedacht'], ['ruhig', 'Ruhig'], ['voll', 'Sehr voll']];
/** Beste Zeit/Wetter für ein geteiltes Date */
function bestTime(i) {
  const ev = (i.links ?? []).find((l) => l.kind === 'event' && l.yearly && l.date);
  const when = ev ? `im ${MONTHS[Number(ev.date.slice(5, 7)) - 1]}` : '';
  const day = (i.times ?? []).length === 1 ? (i.times[0] === 'abend' ? 'abends' : 'tagsüber') : '';
  const wx = i.place === 'draußen' ? 'bei trockenem Wetter' : '';
  const parts = [when, day, wx].filter(Boolean);
  return parts.length ? `Am schönsten ${parts.join(', ')}` : '';
}
/* „Wollen wir auch!“: merkt das Date vor und zählt mit (nur die Summe ist sichtbar) */
const wantsIt = (id) => !!discover.myWants?.has(id);
async function toggleWant(r, btn) {
  const on = !wantsIt(r.id);
  discover.myWants ??= new Set();
  on ? discover.myWants.add(r.id) : discover.myWants.delete(r.id);
  r.want_count = Math.max(0, (r.want_count ?? 0) + (on ? 1 : -1));
  const idea = communityIdea(r);
  favRegistry.set(idea.id, idea);
  if (isFav(idea.id) !== on) await toggleFav(idea.id);
  community.api?.want(r.id, on).catch(() => {});
  if (btn) toast(on ? 'Gemerkt – ihr wollt das auch' : 'Nicht mehr gemerkt');
  render();
}
const comBy = (r) => (r.curated ? 'Von Datewell empfohlen' : r.display_name ? `von ${r.display_name}` : 'Von einem Paar aus der Nähe');

function communityIdea(row) {
  const links = (row.idea.links ?? []).filter((l) => l?.url && l.status !== 'broken');
  const recipes = links.filter((l) => l.kind === 'rezept').map((l) => ({ name: l.title || l.domain, url: l.url, source: l.domain, servings: l.people ? `${l.people} Personen` : '', scaled: true, ingredients: [], note: l.tip ?? '' }));
  return {
    ...row.idea, id: `com-${row.id}`, communityId: row.id, custom: true, rating: { avg: Number(row.avg_stars), count: row.rating_count },
    ...(recipes.length ? { recipes } : {}),
    ...(links.some((l) => l.kind !== 'rezept') ? { extraLinks: links.filter((l) => l.kind !== 'rezept') } : {}),
    ...(row.idea.ownRecipe && !row.idea.ownRecipeHidden ? { ownRecipe: { ...row.idea.ownRecipe, by: row.display_name || '' } } : {}),
  };
}
function ownRecipeHTML(rc, { report = false } = {}) {
  if (!rc || (!rc.ingredients && !rc.steps)) return '';
  return `
    <section class="panel own-recipe-view">
      <div class="panel-head">${icon('book')}<h2>Rezept${rc.by ? ` von ${esc(rc.by)}` : ''}</h2></div>
      ${rc.ingredients ? `<p class="label">Zutaten</p><ul class="needs">${rc.ingredients.split(/\n+/).filter(Boolean).map((x) => `<li>${icon('cart')}<span>${esc(x)}</span></li>`).join('')}</ul>` : ''}
      ${rc.steps ? `<p class="label">So geht’s</p><p class="pre">${esc(rc.steps)}</p>` : ''}
      ${report ? '<button type="button" class="linkish small" id="cd-report-recipe">Rezept melden</button>' : ''}
    </section>`;
}

/** Kuratierte App-Ideen als „Von Datewell empfohlen“ (nur solange es wenig echte Dates gibt). */
function curatedPicks() {
  const pool = allIdeas().filter((i) => i.always && !i.audience && !i.space && !i.custom && (!isSeasonal(i) || ideaInSeason(i, isoDate(today()))));
  const seed = Number(isoDate(today()).replaceAll('-', '')) % 97;
  return pool.filter((_, k) => (k * 7 + seed) % 11 === 0).slice(0, 6);
}
function curatedCard(i) {
  return `
    <article class="community-card compact curated" data-open-cur="${esc(i.id)}" role="button" tabindex="0">
      <div class="place-body">
        <div class="row between top"><span class="reco-ico" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span><h3 class="grow">${esc(i.title)}</h3></div>
        <p class="muted small">Von Datewell empfohlen · ${esc(fmtEuro(i.cost ?? 0))}</p>
        <p class="teaser">${esc(i.teaser ?? '')}</p>
      </div>
    </article>`;
}

function renderCommunity(head) {
  const d = discover;
  const center = discoverCenter();
  let list = (d.community ?? []).map((r) => ({ ...r, km: center && r.lat != null ? distanceKm(center, { lat: r.lat, lon: r.lon }) : null }));
  if (d.mood) list = list.filter((r) => (r.moods ?? []).includes(d.mood));
  // In der Nähe: vorbei ist vorbei; zu wenig im Umkreis → Region → ganz Deutschland
  let nearHint = '';
  if (d.sort === 'nah') {
    list = list.filter((r) => comSuggestable(r.idea));
    const rad = feedRadiusKm() || 40;
    const within = (km) => list.filter((r) => r.km != null && r.km <= km);
    if (within(rad).length >= 5) list = within(rad);
    else if (within(150).length >= 5) {
      list = within(150);
      nearHint = 'In eurer Nähe gibt’s noch wenig – hier Dates aus der Region.';
    } else if (list.length) nearHint = 'In eurer Nähe gibt’s noch wenig – hier Dates aus ganz Deutschland.';
  }
  // Solange es wenig echte Dates gibt: Empfehlungen von Datewell (klar gekennzeichnet)
  const curated = (d.community ?? []).length < 10 && !d.mood ? curatedPicks() : [];
  list.sort((a, b) => d.sort === 'neu' ? b.created_at.localeCompare(a.created_at)
    : d.sort === 'nah' ? (a.km ?? 1e9) - (b.km ?? 1e9)
      : (b.avg_stars - a.avg_stars) || (b.rating_count - a.rating_count) || (b.uses - a.uses));

  const card = (r) => {
    const i = r.idea;
    const img = comCover(i);
    const mine = d.myRatings[r.id];
    return `
      <article class="community-card ${img ? 'has-img' : 'compact'}" data-open-com="${r.id}" role="button" tabindex="0" aria-label="${esc(i.title)} öffnen">
        ${img ? `<div class="cc-img"><img src="${esc(img)}" alt="" loading="lazy">${r.mine ? '<span class="cc-mine">Euer Date</span>' : ''}</div>` : ''}
        <div class="place-body">
          <div class="row between top">${img || FE2 ? '' : `<span class="reco-ico" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span>`}<h3 class="grow">${esc(i.title)}${!img && r.mine ? ' <span class="cc-mine inline">Euer Date</span>' : ''}</h3>${comScore(r)}</div>
          <p class="muted small">${[comBy(r), r.city, r.did_count ? `${r.did_count}× nachgemacht` : '', r.want_count ? `${r.want_count} ${r.want_count === 1 ? 'Paar will' : 'Paare wollen'} das auch` : '', r.km != null ? fmtKm(r.km) : '', fmtEuro(i.cost ?? 0), r.uses ? `${r.uses}× übernommen` : ''].filter(Boolean).map(esc).join(' · ')}</p>
          <p class="teaser">${esc(i.teaser ?? '')}</p>
          <p class="flow">${(i.steps ?? []).map((s) => esc(s.t)).join('<span aria-hidden="true"> → </span>')}</p>
          <div class="row gap wrap">
            <button class="btn primary sm" data-adopt="${r.id}">${icon('sparkle')}Übernehmen</button>
            ${r.mine ? '' : `<button class="btn sm ${wantsIt(r.id) ? 'on' : ''}" data-want="${r.id}" aria-pressed="${wantsIt(r.id)}">${icon('heart')}${wantsIt(r.id) ? 'Wollen wir auch ✓' : 'Wollen wir auch!'}</button>`}
            ${r.mine ? '' : `<button class="icon-btn small more-btn" data-cmenu="${r.id}" aria-label="Mehr">⋯</button>`}
          </div>
          ${mine ? `<p class="muted small">Eure Bewertung: ${'★'.repeat(mine.stars)}</p>` : ''}
        </div>
      </article>`;
  };

  root.innerHTML = `
    ${head}
    ${!community.api ? `
      <div class="empty">
        <p><strong>Die Community braucht die Webseiten-Version mit Supabase.</strong><br>Sobald die App verbunden ist, seht ihr hier Dates von anderen Paaren und könnt eigene teilen.</p>
        <button class="btn" data-go="mehr">Zu den Einstellungen</button>
      </div>` : `
      ${myCommunityHTML()}
      <div class="cat-scroll">${moodChips('mood', d.mood)}</div>
      ${chips('csort', [['beste', 'Beste'], ['nah', 'In der Nähe'], ['neu', 'Neu']], d.sort, FE2 ? '' : 'seg')}
      ${d.cLoading ? skeletons(2, 'card')
        : d.cError ? `<div class="empty"><p>${esc(d.cError)}</p></div>`
          : list.length || curated.length ? `${nearHint ? `<p class="muted small">${esc(nearHint)}</p>` : ''}<div class="places">${list.map(card).join('')}${curated.map(curatedCard).join('')}</div>`
            : FE2 ? emptyArch({ tone: 'rose', ic: 'globe', title: 'Noch keine geteilten Ideen', line: 'ihr könntet die Ersten sein', text: 'Teilt euer nächstes Date über „Mit der Community teilen“.', btn: '<button type="button" class="btn primary" data-go="idee">Idee teilen</button>' })
              : '<div class="empty"><p>Noch keine geteilten Ideen. Teilt euer nächstes Date über „Mit der Community teilen“ – ihr seid die Ersten!</p></div>'}`}`;

  bindDiscoverTabs();
  on('[data-go]', 'click', (_, el) => go(el.dataset.go));
  bindChips(root, 'mood', (v) => {
    d.mood = v;
    render();
  });
  bindChips(root, 'csort', (v) => {
    d.sort = v;
    render();
  });
  const row = (id) => d.community.find((r) => r.id === id);
  on('[data-want]', 'click', (_, el) => toggleWant(row(el.dataset.want), el));
  on('[data-open-cur]', 'click', (_, el) => {
    const idea = ideaById(el.dataset.openCur);
    if (idea) planIdeaNow(idea, el);
  });
  // Ganze Karte öffnet die Detailseite (außer Knöpfe)
  on('[data-open-com]', 'click', (e, el) => {
    if (e.target.closest('button, a, input, label')) return;
    go('cdate', el.dataset.openCom);
  });
  on('[data-open-com]', 'keydown', (e, el) => {
    if (e.key === 'Enter' && e.target === el) go('cdate', el.dataset.openCom);
  });
  on('[data-adopt]', 'click', (_, el) => {
    const r = row(el.dataset.adopt);
    community.api.use(r.id).catch(() => {});
    planIdeaNow(communityIdea(r), el);
  });
  on('[data-csave]', 'click', (_, el) => {
    const r = row(el.dataset.csave);
    store.update((s) => s.ideas.push({ ...communityIdea(r), id: `eigen-${uid()}`, createdBy: myRole(), createdAt: Date.now() }));
    community.api.use(r.id).catch(() => {});
    toast('Bei euren Ideen gemerkt');
  });
  on('[data-creviews]', 'click', async (_, el) => {
    const box = $(`#rev-${el.dataset.creviews}`);
    if (!box.hidden) return (box.hidden = true);
    box.hidden = false;
    box.innerHTML = '<span class="spinner"></span>';
    try {
      const reviews = await community.api.reviews(el.dataset.creviews);
      box.innerHTML = reviews.length ? reviews.map((v) => `<p><span class="gold">${'★'.repeat(v.stars)}</span> ${esc(v.comment ?? '')} <small class="muted">${fmtShort(v.created_at.slice(0, 10))}</small>${v.id && v.comment && !v.mine ? ` <button type="button" class="linkish small" data-rreport="${v.id}" data-ridea="${el.dataset.creviews}">Melden</button>` : ''}</p>`).join('') : '<p class="muted small">Noch keine Bewertungen.</p>';
      box.querySelectorAll('[data-rreport]').forEach((btn) => btn.addEventListener('click', () => openReportSheet(btn.dataset.ridea, btn.dataset.rreport)));
    } catch (e) {
      box.textContent = e.message;
    }
  });
  on('[data-creport]', 'click', (_, el) => openReportSheet(el.dataset.creport));
  on('[data-go-com]', 'click', (_, el) => go('cdate', el.dataset.goCom));
  on('[data-edit-links]', 'click', (_, el) => {
    const r = (d.cMine ?? []).find((x) => x.id === el.dataset.editLinks);
    if (!r) return;
    const links = (r.idea.links ?? []).filter((l) => l.status !== 'broken').map((l) => ({ ...l }));
    openSheet('Links bearbeiten', `<div class="link-editor" id="ed-links"></div><button type="button" class="btn primary big" id="ed-save">Speichern</button>`, (sh) => {
      bindLinkEditor(sh.querySelector('#ed-links'), links);
      sh.querySelector('#ed-save').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
        const lp = linksProblem(links);
        if (lp) return toast(lp);
        try {
          await community.api.updateIdea(r.id, (idea) => ({ ...idea, links: cleanLinks(links) }));
          closeSheet();
          toast('Gespeichert');
          d.cMine = null;
          d.community = null;
          loadMyCommunity();
        } catch (err) {
          toast(err.message);
        }
      }));
    });
  });
  on('[data-cmenu]', 'click', (_, el) => {
    const id = el.dataset.cmenu;
    const r = row(id);
    openSheet(r?.idea?.title ?? 'Date', `
      <button type="button" class="btn big" data-m-report>${icon('bell')}Melden</button>
      <button type="button" class="btn big ghost" data-m-hide>${icon('x')}Diese Person ausblenden</button>
      <p class="muted small">Ausgeblendete Personen siehst du nicht mehr. Das lässt sich in den Einstellungen rückgängig machen.</p>`, (sh) => {
      sh.querySelector('[data-m-report]').addEventListener('click', () => openReportSheet(id));
      sh.querySelector('[data-m-hide]').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
        try {
          await community.api.block(id);
          closeSheet();
          toast('Ausgeblendet');
          d.community = null;
          loadCommunity();
        } catch (err) {
          toast(err.message);
        }
      }));
    });
  });
  on('[data-cdel]', 'click', async (_, el) => {
    try {
      await community.api.remove(el.dataset.cdel);
      toast('Idee zurückgezogen');
      d.cMine = null;
      loadCommunity();
      loadMyCommunity();
    } catch (e) {
      toast(e.message);
    }
  });
  on('[data-appeal]', 'click', async (_, el) => {
    const text = $(`[data-appeal-text="${el.dataset.appeal}"]`).value.trim();
    if (text.length < 5) return toast('Bitte kurz begründen');
    await withBusy(el, async () => {
      try {
        await community.api.appeal(el.dataset.appeal, text);
        toast('Einspruch eingereicht – wir prüfen das');
        d.cMine = null;
        loadMyCommunity();
      } catch (e) {
        toast(e.message);
      }
    });
  });
  if (community.api && !d.community && !d.cLoading && !d.cError) loadCommunity();
  if (community.api && !d.cMine && !d.cMineLoading) {
    d.cMineLoading = true;
    loadMyCommunity().finally(() => (d.cMineLoading = false));
  }
  syncCommunityNames();
}

/* --- Links an geteilten Dates ------------------------------------------------- */

const LINK_KINDS = [['rezept', 'Rezept', 'book'], ['event', 'Veranstaltung', 'calendar'], ['ort', 'Ort', 'pin'], ['tickets', 'Tickets', 'bookmark'], ['sonst', 'Sonstiges', 'external']];
const linkKind = (k) => LINK_KINDS.find(([v]) => v === k) ?? LINK_KINDS[4];
const isoToday = () => isoDate(today());
/** Veranstaltung vorbei? (bei „jedes Jahr“ nur für dieses Jahr) */
const linkOver = (l) => l.kind === 'event' && !!(l.dateTo || l.date) && (l.dateTo || l.date) < isoToday();
function eventLine(l) {
  if (l.kind !== 'event' || !l.date) return '';
  if (linkOver(l)) return l.yearly ? `Vermutlich wieder im ${MONTHS[Number(l.date.slice(5, 7)) - 1]}` : 'Diese Veranstaltung ist vorbei';
  return `${fmtShort(l.date)}${l.dateTo && l.dateTo !== l.date ? `–${fmtShort(l.dateTo)}` : ''}${l.time ? `, ${l.time} Uhr` : ''}`;
}
/** Geteiltes Date noch vorschlagen? Einmalige Veranstaltung vorbei → nur noch über die Suche; jährliche → im passenden Zeitraum. */
function comSuggestable(i) {
  const ev = (i.links ?? []).filter((l) => l.kind === 'event' && l.date);
  if (!ev.length) return true;
  const m = today().getMonth();
  return ev.some((l) => {
    if (!linkOver(l)) return true;
    if (!l.yearly) return false;
    const from = Number(l.date.slice(5, 7)) - 1;
    const to = Number((l.dateTo || l.date).slice(5, 7)) - 1;
    const prev = (from + 11) % 12; // schon einen Monat vorher vorschlagen
    return from <= to ? (m >= from && m <= to) || m === prev : m >= from || m <= to || m === prev;
  });
}
function linkCardHTML(l, { report = false, mine = false } = {}) {
  const [, label, ic] = linkKind(l.kind);
  const over = linkOver(l);
  const info = [eventLine(l), l.kind === 'rezept' && l.people ? `für ${l.people} Personen` : '', l.price ?? ''].filter(Boolean).join(' · ');
  const state = mine && l.review === 'pending' ? 'wird geprüft' : mine && l.status === 'broken' ? 'funktioniert nicht mehr' : '';
  return `
    <div class="link-card ${over && !l.yearly ? 'over' : ''}">
      <a class="lc-main" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
        <span class="lc-ico" aria-hidden="true">${icon(ic)}</span>
        <span class="grow"><strong>${esc(l.title || label)}</strong><small><b>${esc(l.domain || '')}</b>${info ? ` · ${esc(info)}` : ''}${state ? ` · <em>${state}</em>` : ''}</small>${l.tip ? `<small class="lc-tip">${esc(l.tip)}</small>` : ''}</span>
        ${icon('external')}
      </a>
      ${report ? `<button type="button" class="ph-flag inline" data-flag-link="${esc(l.url)}" aria-label="Link melden">${icon('alert')}</button>` : ''}
    </div>`;
}
const linksSectionHTML = (links, opts) => (links?.length ? `<section class="panel"><div class="panel-head">${icon('external')}<h2>Links</h2></div><div class="link-list">${links.map((l) => linkCardHTML(l, opts)).join('')}</div></section>` : '');

/** Link prüfen: auf dem Server (Weiterleitungen, Safe Browsing, Vorschau) – sonst die Grundregeln hier. */
const SHORT_RE = /^(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|rb\.gy|t\.ly|s\.id|lnkd\.in|amzn\.to|kurzelinks\.de)$/i;
async function checkLink(raw) {
  let u;
  try {
    u = new URL(String(raw).trim().replace(/^(?!https?:\/\/)/i, 'https://'));
  } catch {
    throw new Error('Das ist keine gültige Adresse.');
  }
  if (u.protocol !== 'https:') throw new Error('Nur sichere Links (https) sind erlaubt.');
  if (SHORT_RE.test(u.hostname)) throw new Error('Gekürzte Links sind nicht erlaubt – bitte die vollständige Adresse einfügen.');
  for (const k of [...u.searchParams.keys()]) if (/^(utm_\w+|tag|ref|ref_|affiliate|aff|aff_id|affid|partner|awc|fbclid|gclid|msclkid|mc_cid|mc_eid|igshid)$/i.test(k)) u.searchParams.delete(k);
  u.hash = '';
  // Jeder Link wird auf dem Server geprüft und signiert – ohne Prüfung kein Link
  return callLinks(auth.cfg, { action: 'preview', url: u.href });
}

function linkEditorHTML(links) {
  const kind = session.leKind ?? 'rezept';
  return `
    ${links.map((l, k) => {
      const [, label, ic] = linkKind(l.kind);
      return `
      <div class="le-item">
        <div class="row gap le-top"><span class="lc-ico" aria-hidden="true">${icon(ic)}</span><span class="grow small">${label} · <b>${esc(l.domain)}</b>${l.review === 'pending' ? ' · <em>wird geprüft</em>' : ''}</span><button type="button" class="icon-btn small" data-le-del="${k}" aria-label="Link entfernen">${icon('x')}</button></div>
        <input class="input" data-le="${k}" data-f="title" maxlength="120" value="${esc(l.title ?? '')}" placeholder="Titel" aria-label="Titel">
        ${l.kind === 'rezept' ? `<div class="row gap"><input class="input le-small" data-le="${k}" data-f="people" inputmode="numeric" maxlength="3" value="${esc(l.people ?? '')}" placeholder="Personen" aria-label="Personen (optional)"><input class="input grow" data-le="${k}" data-f="tip" maxlength="140" value="${esc(l.tip ?? '')}" placeholder="Tipp (optional)" aria-label="Tipp (optional)"></div>` : ''}
        ${l.kind === 'event' ? `
          <div class="row gap"><label class="grow"><span class="label">Von *</span><input class="input" type="date" data-le="${k}" data-f="date" value="${esc(l.date ?? '')}"></label><label class="grow"><span class="label">Bis</span><input class="input" type="date" data-le="${k}" data-f="dateTo" value="${esc(l.dateTo ?? '')}"></label></div>
          <div class="row gap"><label class="grow"><span class="label">Uhrzeit</span><input class="input" type="time" data-le="${k}" data-f="time" value="${esc(l.time ?? '')}"></label><label class="grow"><span class="label">Preis</span><input class="input" data-le="${k}" data-f="price" maxlength="30" value="${esc(l.price ?? '')}" placeholder="z. B. 12 €"></label></div>
          <label class="switch"><input type="checkbox" data-le="${k}" data-f="yearly" ${l.yearly ? 'checked' : ''}><span>Findet jedes Jahr statt</span></label>` : ''}
        ${l.kind === 'ort' ? '<small class="muted">Wird mit dem Ort des Dates verknüpft – Öffnungszeiten wie gewohnt.</small>' : ''}
      </div>`;
    }).join('')}
    ${links.length < 3 ? `
      <div class="le-add">
        ${chips('le-kind', LINK_KINDS.map(([v, l, ic]) => [v, l, ic]), kind)}
        <div class="row gap"><input class="input grow" id="le-url" type="url" inputmode="url" autocomplete="off" placeholder="Link einfügen (https://…)"><button type="button" class="btn sm" id="le-add">Hinzufügen</button></div>
        <small class="muted">Höchstens 3 Links. Nur vollständige, sichere Links – keine gekürzten. Bei neuen Konten prüfen wir Links, bevor andere sie sehen.</small>
      </div>` : ''}`;
}
function bindLinkEditor(box, links) {
  const draw = () => {
    box.innerHTML = linkEditorHTML(links);
    bindChips(box, 'le-kind', (v) => (session.leKind = v));
    box.querySelectorAll('[data-le]').forEach((el) => el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      const l = links[Number(el.dataset.le)];
      if (l) l[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value.trim();
    }));
    box.querySelectorAll('[data-le-del]').forEach((el) => el.addEventListener('click', () => {
      links.splice(Number(el.dataset.leDel), 1);
      draw();
    }));
    box.querySelector('#le-add')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      const raw = box.querySelector('#le-url').value.trim();
      if (!raw) return toast('Bitte einen Link einfügen');
      try {
        const pv = await checkLink(raw);
        if (links.some((l) => l.url === pv.url)) return toast('Diesen Link habt ihr schon');
        links.push({ kind: session.leKind ?? 'rezept', url: pv.url, domain: pv.domain, title: pv.title ?? '', ...(pv.image ? { image: pv.image } : {}), ...(pv.sig ? { sig: pv.sig } : {}) });
        draw();
      } catch (err) {
        toast(err.message);
      }
    }));
  };
  draw();
}
/** Links vor dem Speichern prüfen: Veranstaltungen brauchen ein Datum. */
function linksProblem(links) {
  if (links.some((l) => l.kind === 'event' && !l.date)) return 'Bitte bei der Veranstaltung das Datum angeben.';
  if (links.some((l) => unsafeText(l.title, l.tip))) return 'Bitte formuliere den Text ohne anstößige Wörter';
  return '';
}
const cleanLinks = (links) => links.slice(0, 3).map((l) => Object.fromEntries(Object.entries(l).filter(([k, v]) => v !== '' && v != null && k !== 'review' && k !== 'status' && k !== 'checked')));

/* --- Detailseite eines geteilten Dates --------------------------------------- */

const comDetail = new Map(); // id -> Zeile (auch für direkte Links)

RENDER.cdate = (id) => {
  const d = discover;
  const r = (d.community ?? []).find((x) => x.id === id) ?? comDetail.get(id);
  if (!r) {
    root.innerHTML = `${topbar({ title: '', back: ['entdecken', '', 'Community'] })}<div class="empty"><span class="spinner"></span></div>`;
    bindBack();
    if (community.api && !comDetail.has(id)) {
      comDetail.set(id, null);
      community.api.get(id).then((row) => {
        if (row) comDetail.set(id, row);
        else comDetail.delete(id);
        if (current.name === 'cdate' && current.param === id) {
          if (!row) {
            toast('Dieses Date gibt es nicht mehr');
            go('entdecken');
          } else render();
        }
      }).catch(() => comDetail.delete(id));
    }
    return;
  }
  discover.tab = 'community';
  const i = r.idea;
  const pics = (i.photos ?? []).filter(Boolean);
  const idea = communityIdea(r);
  favRegistry.set(idea.id, idea);
  const mine = d.myRatings?.[r.id];
  const total = (i.steps ?? []).reduce((a, x) => a + (x.min ?? 0), 0);
  const where = r.city || (i.reach === 0 ? 'Zuhause' : '');
  root.innerHTML = `
    ${topbar({ title: '', back: ['entdecken', '', 'Community'], actions: `${favBtn(idea)}<button type="button" class="share-btn" id="cd-share" aria-label="Teilen">${icon('share')}</button>` })}
    ${pics.length ? `<div class="cd-gallery" aria-label="Fotos">${pics.map((u) => `<figure class="cd-pic"><img src="${esc(u)}" alt="" loading="lazy">${r.mine ? '' : `<button type="button" class="ph-flag" data-flag-photo="${esc(u)}" aria-label="Foto melden">${icon('alert')}</button>`}</figure>`).join('')}</div>${pics.length > 1 ? `<p class="muted small center">${pics.length} Fotos · wischen</p>` : ''}`
      : `<div class="cd-noimg"><span class="reco-ico big" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span></div>`}
    <header class="cd-head">
      <p class="eyebrow">${esc(comBy(r))}${r.mine ? ' · Euer Date' : ''}</p>
      <h1>${esc(i.title)}</h1>
      <p class="muted">${[where, fmtEuro(i.cost ?? 0), total ? fmtDuration(total) : '', i.place === 'draußen' ? 'Draußen' : 'Drinnen'].filter(Boolean).map(esc).join(' · ')}</p>
      <div class="row gap wrap cd-stats">${comScore(r)}${r.uses ? `<span class="muted small">${r.uses}× übernommen</span>` : ''}${r.want_count ? `<span class="muted small">${r.want_count} ${r.want_count === 1 ? 'Paar will' : 'Paare wollen'} das auch</span>` : ''}</div>
      ${bestTime(i) ? `<p class="muted small">${icon('sun')} ${esc(bestTime(i))}</p>` : ''}
    </header>
    ${i.teaser ? `<p class="cd-teaser">${esc(i.teaser)}</p>` : ''}
    ${i.tip ? `<section class="panel idea-tip"><div class="panel-head">${icon('heart')}<h2>Unser Tipp</h2></div><p>${esc(i.tip)}</p></section>` : ''}
    <div id="cd-chips"></div>
    <section class="panel">
      <div class="panel-head">${icon('clock')}<h2>Ablauf</h2></div>
      <ol class="cd-steps">${(i.steps ?? []).map((st) => `<li><strong>${esc(st.t)}</strong>${st.place?.name ? `<br><small class="muted">${icon('pin')}${esc(st.place.name)}${st.place.city ? `, ${esc(st.place.city)}` : ''}</small>` : ''}<small class="muted cd-min">${fmtDuration(st.min ?? 0)}</small></li>`).join('')}</ol>
    </section>
    ${(r.moods ?? []).length ? `<div class="mood-tags">${r.moods.map((m) => `<span class="tag">${esc(moodLabel(m))}</span>`).join('')}</div>` : ''}
    ${linksSectionHTML(i.links, { report: !r.mine, mine: r.mine })}
    ${i.ownRecipeHidden ? '' : ownRecipeHTML(i.ownRecipe ? { ...i.ownRecipe, by: r.display_name || '' } : null, { report: !r.mine })}
    <div id="cd-did"></div>
    <section class="panel">
      <div class="panel-head">${icon('star')}<h2>Bewertungen</h2></div>
      ${mine ? `<p class="muted small">Eure Bewertung: ${'★'.repeat(mine.stars)}</p>` : ''}
      <div class="reviews" id="cd-reviews"><span class="spinner"></span></div>
    </section>
    <p class="center">${r.mine ? `<button type="button" class="linkish small danger" id="cd-del">Zurückziehen</button>` : `<button type="button" class="linkish small" id="cd-report">Melden</button>`}</p>
    <div class="sticky-actions cd-actions">
      <button class="btn primary big" id="cd-adopt">${icon('sparkle')}Übernehmen</button>
      ${r.mine ? '' : `<button class="btn big" id="cd-want" aria-pressed="${wantsIt(r.id)}">${icon('heart')}${wantsIt(r.id) ? 'Wollen wir auch ✓' : 'Wollen wir auch!'}</button>`}
    </div>`;
  bindBack();
  $('#cd-adopt').addEventListener('click', (e) => {
    community.api?.use(r.id).catch(() => {});
    planIdeaNow(idea, e.currentTarget);
  });
  $('#cd-report')?.addEventListener('click', () => openReportSheet(r.id));
  on('[data-flag-photo]', 'click', (_, el) => openReportSheet(r.id, null, { target: 'photo', ref: el.dataset.flagPhoto }));
  on('[data-flag-link]', 'click', (_, el) => openReportSheet(r.id, null, { target: 'link', ref: el.dataset.flagLink }));
  $('#cd-report-recipe')?.addEventListener('click', () => openReportSheet(r.id, null, { target: 'recipe', ref: '' }));
  $('#cd-want')?.addEventListener('click', (e) => toggleWant(r, e.currentTarget));
  // Tipp-Chips und „Nachgemacht“ nachladen
  community.api?.details(r.id).then((x) => {
    if (!x || current.name !== 'cdate' || current.param !== r.id) return;
    const chipsObj = typeof x.chips === 'string' ? JSON.parse(x.chips) : x.chips ?? {};
    const list = Object.entries(chipsObj).filter(([k]) => TIP_CHIPS.some(([v]) => v === k)).sort((a, b) => b[1] - a[1]);
    if (list.length) $('#cd-chips').innerHTML = `<div class="tip-chips">${list.map(([k, n]) => `<span class="tip-chip">${esc(TIP_CHIPS.find(([v]) => v === k)[1])} · ${n}</span>`).join('')}</div>`;
    const pics2 = (x.did_photos ?? []).filter(Boolean);
    if (x.did_count) {
      $('#cd-did').innerHTML = `<section class="panel"><div class="panel-head">${icon('users')}<h2>Von ${x.did_count} ${x.did_count === 1 ? 'Paar' : 'Paaren'} nachgemacht</h2></div>
        ${pics2.length ? `<div class="did-row">${pics2.map((u) => `<figure class="did-pic"><img src="${esc(u)}" alt="" loading="lazy">${r.mine ? '' : `<button type="button" class="ph-flag" data-flag-did="${esc(u)}" aria-label="Foto melden">${icon('alert')}</button>`}</figure>`).join('')}</div>` : ''}</section>`;
      $$('[data-flag-did]').forEach((b) => b.addEventListener('click', () => openReportSheet(r.id, null, { target: 'photo', ref: b.dataset.flagDid })));
    }
  }).catch(() => {});
  $('#cd-del')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      try {
        await community.api.remove(r.id);
        toast('Date zurückgezogen');
        d.community = null;
        d.cMine = null;
        go('entdecken');
      } catch (err) {
        toast(err.message);
      }
    });
  });
  $('#cd-share').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#cdate/${r.id}`;
    if (navigator.share) return navigator.share({ title: i.title, url }).catch(() => {});
    await navigator.clipboard?.writeText(url).catch(() => {});
    toast('Link kopiert');
  });
  community.api?.reviews(r.id).then((reviews) => {
    const box = $('#cd-reviews');
    if (!box) return;
    box.innerHTML = reviews.length ? reviews.map((v) => `<p><span class="gold">${'★'.repeat(v.stars)}</span> ${esc(v.comment ?? '')} <small class="muted">${fmtShort(v.created_at.slice(0, 10))}</small>${v.id && v.comment && !v.mine ? ` <button type="button" class="linkish small" data-rreport="${v.id}">Melden</button>` : ''}</p>`).join('') : '<p class="muted small">Noch keine Bewertungen.</p>';
    box.querySelectorAll('[data-rreport]').forEach((btn) => btn.addEventListener('click', () => openReportSheet(r.id, btn.dataset.rreport)));
  }).catch(() => {
    const box = $('#cd-reviews');
    if (box) box.innerHTML = '';
  });
};

/* --- Community: Anzeigename, Paarname mit Zustimmung, Melden, Blockieren ------- */

const REPORT_REASONS = [
  ['unangemessen', 'Unangemessen'],
  ['person', 'Person erkennbar'],
  ['spam', 'Spam oder Werbung'],
  ['gefahr', 'Gefährlich'],
  ['falsch', 'Falsche Infos'],
  ['kaputt', 'Funktioniert nicht (kaputt)'],
];
// Grobe Vorprüfung vor dem Teilen – die eigentliche Kontrolle sind Meldungen und Moderation
const BLOCKED_WORDS = /\b(fick\w*|fotze|hure\w*|nutte\w*|schlampe|wichs\w*|porn\w*|sex(?:treff|date|party)\w*|escort\w*|nazi\w*|hitler|heil\s+h|kanake\w*|neger\w*|schwuchtel\w*|missgeburt|kill\s+yourself|bitch|whore|cunt|nigg\w*)\b/i;
const unsafeText = (...texts) => texts.some((t) => BLOCKED_WORDS.test(String(t ?? '')));
/** Anzeigenamen prüfen: 2–24 Zeichen, nichts Beleidigendes, keine E-Mail-Adresse oder Telefonnummer. */
function nameProblem(n) {
  const v = String(n ?? '').trim();
  if (v.length < 2 || v.length > 24) return 'Der Name braucht 2 bis 24 Zeichen.';
  if (/@|\bwww\.|https?:/i.test(v)) return 'Bitte keine E-Mail-Adresse oder Webadresse.';
  if ((v.match(/\d/g) ?? []).length >= 5) return 'Bitte keine Telefonnummer.';
  if (unsafeText(v)) return 'Bitte wähle einen freundlichen Namen.';
  return '';
}

const commPrefs = (role = myRole()) => S().settings.community?.[role] ?? {};
const pairName = () => S().settings.communityPair ?? null;
const pairAgreed = () => {
  const p = pairName();
  return !!(p?.name && p.consent?.a === true && p.consent?.b === true);
};
const firstName = (role) => (S().settings[role === 'b' ? 'nameB' : 'nameA'] ?? '').trim().split(/\s+/)[0] || '';

/** Unter welchem Namen erscheinen meine geteilten Dates? null = ohne Namen. */
const coupleNames = () => [firstName('a'), firstName('b')].filter(Boolean).join(' & ');
function displayNameFor(role = myRole()) {
  const mode = commPrefs(role).mode ?? 'anonym';
  if (mode === 'anonym') return null;
  if (mode === 'namen') return (partnerJoined() ? coupleNames() : firstName(role)) || null;
  if (mode === 'fantasie' && commPrefs(role).alias) return commPrefs(role).alias;
  if (mode === 'paar' && pairAgreed()) return pairName().name;
  return firstName(role) || null;
}

/** Hat der Partner einen Paarnamen vorgeschlagen, dem ich noch nicht zugestimmt habe? */
function pairConsentPending() {
  const p = pairName();
  const role = myRole();
  return !!(role && p?.name && p.proposedBy && p.proposedBy !== role && p.consent?.[role] == null);
}

/** Wenn sich der Anzeigename ändert (z. B. Zustimmung kam später): eigene geteilte Dates nachziehen. */
async function syncCommunityNames() {
  if (!community.api || !myRole() || session.namesSynced === displayNameFor()) return;
  const name = displayNameFor();
  try {
    const mine = await community.api.mine();
    const ids = mine.filter((r) => 'display_name' in r && (r.display_name ?? null) !== name).map((r) => r.id);
    await community.api.setDisplayName(ids, name);
    session.namesSynced = name;
    if (ids.length) discover.community = null;
  } catch {
    /* später erneut */
  }
}

/** Ort nur grob: Stadt/Region, Koordinaten auf ca. 10 km gerundet, bei „Zuhause“ gar keine. */
function coarseLocation(pub, cityText) {
  const venue = pub.steps.find((s) => s.place?.lat != null)?.place;
  // Nur ein öffentlicher Ort (Restaurant, Kino …) ergibt einen Punkt – nie euer Standort oder Zuhause
  const base = pub.reach === 0 ? null : venue ?? null;
  const round = (v) => (v == null ? null : Math.round(v * 10) / 10);
  return { city: cityText.replace(/\d{4,5}|\b\d+[a-z]?\b/g, '').replace(/\s{2,}/g, ' ').trim().slice(0, 50), lat: round(base?.lat), lon: round(base?.lon) };
}

function defaultCity() {
  const g = S().settings.geo;
  const raw = g?.city || S().settings.city || currentPlaceName() || '';
  // Adresse → nur der Ort (letzter Teil ohne Hausnummer/PLZ)
  const parts = raw.split(',').map((x) => x.trim()).filter(Boolean);
  return (parts.length > 1 ? parts.at(-1) : parts[0] ?? '').replace(/\b\d{4,5}\b/g, '').trim();
}

/** Blatt „Melden“ – für geteilte Dates und Kommentare. */
function openReportSheet(ideaId, reviewId = null, item = null) {
  const what = item?.target === 'photo' ? 'Foto' : item?.target === 'link' ? 'Link' : item?.target === 'recipe' ? 'Rezept' : reviewId ? 'Kommentar' : 'Date';
  openSheet(`${what} melden`, `
    <p class="muted small">Was stimmt nicht? Wir prüfen jede Meldung und entfernen Inhalte, die gegen die Regeln verstoßen. Die meldende Person bleibt anonym.</p>
    <div class="report-reasons" role="radiogroup">
      ${REPORT_REASONS.map(([v, l], k) => `<label class="radio-row"><input type="radio" name="rr" value="${v}" ${k === 0 ? '' : ''}><span>${l}</span></label>`).join('')}
    </div>
    <div class="field"><label class="label" for="rr-note">Was genau? <small class="muted">(optional)</small></label><textarea class="input" id="rr-note" rows="2" maxlength="500"></textarea></div>
    <label class="switch" ${item ? 'hidden' : ''}><input type="checkbox" id="rr-block"><span><strong>Inhalte dieser Person nicht mehr anzeigen</strong><br><small class="muted">Du siehst ihre Dates und Kommentare dann nicht mehr. Aufheben in den Einstellungen.</small></span></label>
    <button type="button" class="btn primary big" id="rr-send">Meldung senden</button>
    ${reviewId || item ? '' : '<button type="button" class="linkish center" id="rr-only-block">Nur ausblenden, ohne zu melden</button>'}
    <p class="muted small">Bei Gefahr für Leib und Leben wende dich bitte direkt an die Polizei (110).</p>`, (sh) => {
    sh.querySelector('#rr-send').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      const reason = sh.querySelector('input[name=rr]:checked')?.value;
      if (!reason) return toast('Bitte einen Grund wählen');
      try {
        if (item) await community.api.reportItem(ideaId, item.target, item.ref, reason, sh.querySelector('#rr-note').value.trim());
        else await community.api.report(ideaId, { reviewId, reason, note: sh.querySelector('#rr-note').value.trim(), block: sh.querySelector('#rr-block').checked });
        closeSheet();
        toast('Danke – wir sehen uns das an');
        if (sh.querySelector('#rr-block').checked) {
          discover.community = null;
          loadCommunity();
        }
      } catch (err) {
        toast(err.message);
      }
    }));
    sh.querySelector('#rr-only-block')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      try {
        await community.api.block(ideaId);
        closeSheet();
        toast('Blockiert – du siehst diese Inhalte nicht mehr');
        discover.community = null;
        loadCommunity();
      } catch (err) {
        toast(err.message);
      }
    }));
  });
}

/** Eigene geteilte Dates mit Status (auch ausgeblendete, mit Begründung und Einspruch). */
function myCommunityHTML() {
  const list = discover.cMine ?? [];
  if (!list.length) return '';
  return `
    <details class="panel my-shared" ${list.some((r) => r.hidden) ? 'open' : ''}>
      <summary><strong>Eure geteilten Dates</strong> <span class="muted small">(${list.length})</span></summary>
      ${list.map((r) => `
        <div class="my-shared-row">
          <div class="grow"><button type="button" class="linkish strong" data-go-com="${r.id}">${esc(r.idea?.title ?? 'Date')}</button><br>
            <small class="muted">${r.hidden ? `${icon('lock')} Ausgeblendet${r.mod_reason ? ` – ${esc(r.mod_reason)}` : ''}` : r.pending ? `${icon('clock')} Wartet auf die Zustimmung von ${esc(partnerLabel())}` : [`${r.uses ?? 0}× übernommen`, `${r.did_count ?? 0}× nachgemacht`, r.rating_count ? `★ ${String(r.avg_stars).replace('.', ',')}` : ''].filter(Boolean).join(' · ')}</small>
            ${(r.idea?.links ?? []).some((l) => l.status === 'broken') ? `<p class="warn-text small">Ein Link in eurem geteilten Date funktioniert nicht mehr – <button type="button" class="linkish small" data-edit-links="${r.id}">ersetzen?</button></p>` : ''}
            ${(r.idea?.links ?? []).some((l) => l.review === 'pending') ? `<p class="muted small">${icon('clock')} Links werden geprüft</p>` : ''}
            ${r.hidden ? (r.appeal ? `<p class="muted small">Einspruch eingereicht: „${esc(r.appeal)}“ – wir melden uns.</p>` : `
              <div class="appeal"><textarea class="input" rows="2" maxlength="500" data-appeal-text="${r.id}" placeholder="Warum ist das ein Irrtum?"></textarea>
              <button type="button" class="btn sm" data-appeal="${r.id}">Einspruch einlegen</button></div>`) : ''}
          </div>
          <button type="button" class="btn sm ghost danger" data-cdel="${r.id}">Zurückziehen</button>
        </div>`).join('')}
    </details>`;
}

async function loadMyCommunity() {
  if (!community.api) return;
  try {
    discover.cMine = await community.api.mine();
  } catch {
    discover.cMine = [];
  }
  if (current.name === 'entdecken' && discover.tab === 'community') render();
}

/* --- Moderation (nur für eingetragene Moderator:innen) ------------------------ */

const MOD_REASONS = ['Verstoß gegen die Community-Regeln', 'Anstößige oder sexuelle Inhalte', 'Beleidigung oder Hass', 'Persönliche Daten anderer', 'Werbung oder Spam', 'Falsche oder gefährliche Angaben'];

RENDER.moderation = () => {
  const m = session.mod ??= { list: null, loading: false, error: '' };
  if (!m.list && !m.loading && community.api) {
    m.loading = true;
    community.api.queue().then((l) => (m.list = l)).catch((e) => (m.error = e.message)).finally(() => {
      m.loading = false;
      if (current.name === 'moderation') render();
    });
  }
  const label = (v) => REPORT_REASONS.find(([k]) => k === v)?.[1] ?? v ?? '–';
  root.innerHTML = `
    ${topbar({ title: 'Moderation', sub: 'Gemeldete Inhalte und Einsprüche. Bitte zeitnah entscheiden (Ziel: innerhalb von 24 Stunden).', back: ['start', '', 'Start'] })}
    ${community.api ? `<div class="row gap wrap"><button type="button" class="btn" data-go="schnell">${icon('plus')}Date direkt eintragen</button><button type="button" class="btn" data-go="titelbilder">${icon('camera')}Titelbilder</button><button type="button" class="btn" data-go="stapel">${icon('chat')}Gesprächskarten</button></div>` : ''}
    ${!community.api ? '<p class="muted">Nur mit Konto verfügbar.</p>'
      : m.loading ? '<div class="loading"><span class="spinner"></span>Lade Meldungen …</div>'
        : m.error ? `<p class="warn-text">${esc(m.error)}</p>`
          : !m.list?.length ? '<div class="empty"><p>Keine offenen Meldungen. 🎉</p></div>'
            : m.list.map((q, k) => `
      <article class="panel mod-card">
        <div class="row between"><strong>${esc(q.title ?? 'Date')}</strong>${q.hidden ? '<span class="tag">ausgeblendet</span>' : '<span class="tag ok">sichtbar</span>'}</div>
        <p class="muted small">${q.review_id ? 'Kommentar' : ({ photo: 'Foto', link: 'Link', 'link-review': 'Link von neuem Konto – Freigabe', recipe: 'Eigenes Rezept' })[q.target] ?? 'Geteiltes Date'} · ${esc(q.display_name ?? 'ohne Namen')}${q.city ? ` · ${esc(q.city)}` : ''} · ${q.reports} Meldung${q.reports === 1 ? '' : 'en'}</p>
        ${q.target === 'photo' ? `<img class="mod-photo" src="${esc(q.ref ?? '')}" alt="Gemeldetes Foto">`
          : ['link', 'link-review'].includes(q.target) ? `<p class="small"><a class="link" href="${esc(q.ref ?? '')}" target="_blank" rel="noopener noreferrer">${esc(q.ref ?? '')}</a></p>`
            : q.target === 'recipe' ? `<blockquote>${esc(q.content?.ownRecipe?.text ?? '')}</blockquote>`
              : q.review_id ? `<blockquote>${esc(q.comment ?? '')}</blockquote>` : `<p class="small">${esc(q.content?.teaser ?? '')}</p><p class="flow">${(q.content?.steps ?? []).map((s) => esc(s.t)).join(' → ')}</p>`}
        ${q.reports ? `<p class="small"><strong>Gründe:</strong> ${(q.reasons ?? []).filter(Boolean).map((r) => esc(label(r))).join(', ') || '–'}</p>` : ''}
        ${(q.notes ?? []).length ? `<p class="small muted">${q.notes.map((n) => `„${esc(n)}“`).join(' · ')}</p>` : ''}
        ${q.appeal ? `<p class="small"><strong>Einspruch:</strong> „${esc(q.appeal)}“</p>` : ''}
        <div class="field"><label class="label" for="mr-${k}">Begründung für die Person</label>
          <select class="input" id="mr-${k}">${MOD_REASONS.map((r) => `<option>${esc(r)}</option>`).join('')}</select></div>
        ${q.target && q.target !== 'date' ? `<div class="row gap wrap">
          <button class="btn sm ${q.target === 'link-review' ? 'primary' : ''}" data-mod-item="keep" data-k="${k}">${q.target === 'link-review' ? 'Freigeben' : 'In Ordnung'}</button>
          <button class="btn sm ${q.target === 'link-review' ? '' : 'primary'}" data-mod-item="remove" data-k="${k}">${q.target === 'link-review' ? 'Ablehnen' : 'Entfernen'}</button>
          <button class="btn sm ghost danger" data-mod-item="ban" data-k="${k}">Person sperren</button>
        </div>` : `<div class="row gap wrap">
          <button class="btn sm" data-mod="keep" data-k="${k}">In Ordnung${q.hidden ? ' – wieder zeigen' : ''}</button>
          <button class="btn sm primary" data-mod="hide" data-k="${k}">Ausblenden</button>
          <button class="btn sm ghost danger" data-mod="delete" data-k="${k}">Löschen</button>
          <button class="btn sm ghost danger" data-mod="ban" data-k="${k}">Person sperren</button>
        </div>`}
      </article>`).join('')}`;
  bindBack();
  on('[data-go]', 'click', (_, el) => go(el.dataset.go));
  on('[data-mod-item]', 'click', async (_, el) => {
    const q = m.list[Number(el.dataset.k)];
    const action = el.dataset.modItem;
    if (action === 'ban' && !confirm('Diese Person kann dann nichts mehr teilen oder bewerten. Sperren?')) return;
    await withBusy(el, async () => {
      try {
        await community.api.moderateItem(q.idea_id, q.target, q.ref, action, $(`#mr-${el.dataset.k}`)?.value ?? '');
        m.list = null;
        discover.community = null;
        toast('Erledigt');
        render();
      } catch (e) {
        toast(e.message);
      }
    });
  });
  on('[data-mod]', 'click', async (_, el) => {
    const q = m.list[Number(el.dataset.k)];
    const action = el.dataset.mod;
    if (action === 'ban' && !confirm('Diese Person kann dann nichts mehr teilen oder bewerten, und alle ihre Inhalte sind ausgeblendet. Sperren?')) return;
    if (action === 'delete' && !confirm('Endgültig löschen?')) return;
    await withBusy(el, async () => {
      try {
        await community.api.moderate(q.idea_id, q.review_id, action, $(`#mr-${el.dataset.k}`).value);
        m.list = null;
        discover.community = null;
        toast('Erledigt');
        render();
      } catch (e) {
        toast(e.message);
      }
    });
  });
};

/* --- Gesprächskarten-Stapel (nur Moderation) ----------------------------------- */

RENDER.stapel = () => {
  if (session.isMod !== true) {
    root.innerHTML = `${topbar({ title: 'Gesprächskarten', back: ['moderation', '', 'Moderation'] })}<div class="empty"><span class="spinner"></span></div>`;
    bindBack();
    if (session.isMod == null && community.api) {
      session.isMod = 'check';
      community.api.isModerator().then((ok) => {
        session.isMod = ok;
        if (current.name === 'stapel') ok ? render() : go('start', null, { replace: true });
      });
    } else if (session.isMod === false || !community.api) go('start', null, { replace: true });
    return;
  }
  const st = session.stapel ??= { list: null };
  if (!st.list) {
    community.api.talkDecks().then((l) => {
      st.list = l ?? [];
      if (current.name === 'stapel') render();
    });
  }
  root.innerHTML = `
    ${topbar({ title: 'Gesprächskarten', sub: 'Neue Stapel erscheinen sofort in der App – ohne Update. Gleicher Schlüssel ersetzt einen vorhandenen Stapel.', back: ['moderation', '', 'Moderation'] })}
    <form class="panel form" id="tk-form" novalidate>
      <div class="field"><label class="label" for="tk-title">Name des Stapels</label><input class="input" id="tk-title" maxlength="60" placeholder="z. B. Winter"></div>
      <div class="field"><label class="label" for="tk-key">Schlüssel</label><input class="input" id="tk-key" maxlength="40" placeholder="z. B. winter (klein, ohne Leerzeichen)"></div>
      <div class="field"><label class="label" for="tk-sub">Untertitel <small class="muted">(optional)</small></label><input class="input" id="tk-sub" maxlength="140"></div>
      <div class="field"><label class="label" for="tk-q">Fragen</label><textarea class="input" id="tk-q" rows="8" placeholder="Eine Frage pro Zeile"></textarea></div>
      <button class="btn primary big" type="submit">Speichern</button>
    </form>
    ${st.list?.length ? `<section class="stack"><h2 class="section-title">Zusätzliche Stapel</h2>${st.list.map((x) => `
      <div class="ti-row"><div class="grow"><strong>${esc(x.title)}</strong><br><small class="muted">${esc(x.key)} · ${x.questions.length} Fragen${x.active === false ? ' · ausgeblendet' : ''}</small></div><button type="button" class="icon-btn small" data-tk-del="${esc(x.key)}" aria-label="Löschen">${icon('trash')}</button></div>`).join('')}</section>` : ''}`;
  bindBack();
  $('#tk-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('#tk-title').value.trim();
    const key = ($('#tk-key').value.trim() || title).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const questions = $('#tk-q').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (title.length < 2) return toast('Bitte einen Namen eingeben');
    if (questions.length < 3) return toast('Bitte mindestens 3 Fragen eintragen');
    await withBusy(e.submitter ?? $('#tk-form button[type=submit]'), async () => {
      try {
        await community.api.saveTalkDeck({ key, title, subtitle: $('#tk-sub').value.trim() || null, questions, active: true });
        st.list = null;
        talkCache = null;
        toast('Stapel gespeichert');
        render();
      } catch (err) {
        toast(err.message);
      }
    });
  });
  on('[data-tk-del]', 'click', (_, el) => withBusy(el, async () => {
    try {
      await community.api.removeTalkDeck(el.dataset.tkDel);
      st.list = null;
      talkCache = null;
      render();
    } catch (err) {
      toast(err.message);
    }
  }));
};

/* --- Titelbilder für Ideen und Sammlungen (nur Moderation) -------------------- */

const IMAGE_LICENSES = ['Eigenes Foto', 'Unsplash-Lizenz', 'CC0', 'CC BY 4.0', 'CC BY-SA 4.0'];
RENDER.titelbilder = () => {
  if (session.isMod !== true) {
    root.innerHTML = `${topbar({ title: 'Titelbilder', back: ['moderation', '', 'Moderation'] })}<div class="empty"><span class="spinner"></span></div>`;
    bindBack();
    if (session.isMod == null && community.api) {
      session.isMod = 'check';
      community.api.isModerator().then((ok) => {
        session.isMod = ok;
        if (current.name === 'titelbilder') ok ? render() : go('start', null, { replace: true });
      });
    } else if (session.isMod === false || !community.api) go('start', null, { replace: true });
    return;
  }
  const targets = [...COLLECTIONS.map((c) => [`coll:${c.key}`, `Sammlung: ${c.title}`]), ...allIdeas().filter((i) => !i.generated && !i.custom).map((i) => [i.id, i.title])];
  const have = Object.entries(coverImages);
  root.innerHTML = `
    ${topbar({ title: 'Titelbilder', sub: 'Bild hochladen und einer Idee oder Sammlung zuordnen. Warm, ruhig, ohne erkennbare fremde Personen – Lizenz bitte immer angeben.', back: ['moderation', '', 'Moderation'] })}
    <form class="panel form" id="ti-form" novalidate>
      <div class="field"><label class="label" for="ti-key">Für</label><input class="input" id="ti-key" list="ti-keys" placeholder="Idee oder Sammlung suchen" autocomplete="off">
        <datalist id="ti-keys">${targets.map(([k, l]) => `<option value="${esc(l)}" data-k="${esc(k)}"></option>`).join('')}</datalist></div>
      <div class="field"><label class="label" for="ti-file">Bild</label><input class="input" id="ti-file" type="file" accept="image/*"></div>
      <div class="field"><label class="label" for="ti-credit">Quelle / Fotograf</label><input class="input" id="ti-credit" maxlength="120" placeholder="z. B. Julia oder Anna Muster / Unsplash"></div>
      <div class="field"><label class="label" for="ti-license">Lizenz</label><select class="input" id="ti-license">${IMAGE_LICENSES.map((l) => `<option>${esc(l)}</option>`).join('')}</select></div>
      <div class="field"><label class="label" for="ti-source">Link zur Bildquelle <small class="muted">(optional)</small></label><input class="input" id="ti-source" type="url" placeholder="https://unsplash.com/photos/…"></div>
      <button class="btn primary big" type="submit">${icon('camera')}Hochladen</button>
    </form>
    ${have.length ? `<section class="stack"><h2 class="section-title">Vorhanden (${have.length})</h2>${have.map(([k, c]) => `
      <div class="ti-row"><img src="${esc(c.url)}" alt="" loading="lazy"><div class="grow"><strong>${esc(targets.find(([t]) => t === k)?.[1] ?? k)}</strong><br><small class="muted">${esc(c.credit)} · ${esc(c.license)}</small></div><button type="button" class="icon-btn small" data-ti-del="${esc(k)}" aria-label="Entfernen">${icon('trash')}</button></div>`).join('')}</section>` : ''}`;
  bindBack();
  $('#ti-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = $('#ti-key').value.trim();
    const key = targets.find(([k, l]) => l === label || k === label)?.[0];
    const file = $('#ti-file').files[0];
    const credit = $('#ti-credit').value.trim();
    const source = $('#ti-source').value.trim();
    if (!key) return toast('Bitte eine Idee oder Sammlung aus der Liste wählen');
    if (!file) return toast('Bitte ein Bild wählen');
    if (credit.length < 2) return toast('Bitte Quelle oder Fotograf angeben');
    if (source && !/^https:\/\//.test(source)) return toast('Der Quell-Link muss mit https:// beginnen');
    await withBusy(e.submitter ?? $('#ti-form button[type=submit]'), async () => {
      try {
        const { blob } = await photos.resizeImage(file, 1600, 0.82, 'image/webp');
        await community.api.uploadCover(key, blob, { credit, license: $('#ti-license').value, source: source || null });
        await loadCoverImages();
        toast('Titelbild gespeichert');
        render();
      } catch (err) {
        toast(err.message);
      }
    });
  });
  on('[data-ti-del]', 'click', (_, el) => withBusy(el, async () => {
    try {
      await community.api.removeCover(el.dataset.tiDel);
      await loadCoverImages();
      render();
    } catch (err) {
      toast(err.message);
    }
  }));
};

/* --- Schnell eintragen: eigene Dates direkt in die Community (vor dem Start) --- */

RENDER.schnell = () => {
  if (session.isMod !== true) {
    root.innerHTML = `${topbar({ title: 'Date direkt eintragen', back: ['moderation', '', 'Moderation'] })}<div class="empty"><span class="spinner"></span></div>`;
    bindBack();
    if (session.isMod == null && community.api) {
      session.isMod = 'check';
      community.api.isModerator().then((ok) => {
        session.isMod = ok;
        if (current.name === 'schnell') ok ? render() : go('start', null, { replace: true });
      });
    } else if (session.isMod === false || !community.api) go('start', null, { replace: true });
    return;
  }
  const links = session.quickLinks ??= [];
  const moods = session.quickMoods ??= new Set();
  root.innerHTML = `
    ${topbar({ title: 'Date direkt eintragen', sub: 'Für den Start der Community: eure eigenen Dates schnell teilen – ohne sie vorher als Date anzulegen.', back: ['moderation', '', 'Moderation'] })}
    <form class="panel form" id="q-form" novalidate>
      <div class="field"><label class="label" for="q-title">Titel</label><input class="input" id="q-title" maxlength="60" required></div>
      <div class="field"><label class="label" for="q-teaser">Was macht es besonders?</label><input class="input" id="q-teaser" maxlength="140"></div>
      <div class="field"><label class="label" for="q-steps">Ablauf</label><textarea class="input" id="q-steps" rows="4" placeholder="Ein Schritt pro Zeile, z. B.
Lichter-Safari | 60
Kakao-Pause | 30"></textarea><small class="muted">Optional mit „| Minuten“ am Ende.</small></div>
      <div class="row gap">
        <div class="field grow"><label class="label" for="q-cost">Kosten für zwei (€)</label><input class="input" id="q-cost" inputmode="numeric" value="20"></div>
        <div class="field grow"><label class="label" for="q-city">Ort (ungefähr)</label><input class="input" id="q-city" maxlength="50" value="${esc(defaultCity())}"></div>
      </div>
      <div class="field"><span class="label">Wo?</span>${chips('q-place', [['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun']], session.quickPlace ?? 'drinnen', 'seg')}</div>
      <div class="field"><span class="label">Wie weit?</span>${chips('q-reach', [[0, 'Zuhause'], [1, 'In der Stadt'], [2, 'Ausflug']], session.quickReach ?? 1, 'seg')}</div>
      <div class="field"><span class="label">Stimmung</span><div class="chips" id="q-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${moods.has(v)}">${l}</button>`).join('')}</div></div>
      <div class="field"><label class="label" for="q-tip">Unser Tipp</label><input class="input" id="q-tip" maxlength="140"></div>
      <div class="field"><span class="label">Links</span><div class="link-editor" id="q-links"></div></div>
      <button class="btn primary big" type="submit">${icon('share')}Teilen</button>
    </form>`;
  bindBack();
  bindChips(root, 'q-place', (v) => (session.quickPlace = v));
  bindChips(root, 'q-reach', (v) => (session.quickReach = Number(v)));
  $('#q-moods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    moods.has(b.dataset.m) ? moods.delete(b.dataset.m) : moods.add(b.dataset.m);
    b.setAttribute('aria-pressed', String(moods.has(b.dataset.m)));
  });
  bindLinkEditor($('#q-links'), links);
  $('#q-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('#q-title').value.trim();
    if (!title) return toast('Bitte einen Titel eingeben');
    const steps = $('#q-steps').value.split('\n').map((x) => x.trim()).filter(Boolean).map((line) => {
      const [t, m] = line.split('|').map((x) => x.trim());
      return { t: t.slice(0, 60), min: Math.min(600, Math.max(10, Number(m) || 60)) };
    });
    const lp = linksProblem(links);
    if (lp) return toast(lp);
    const teaser = $('#q-teaser').value.trim();
    const tip = $('#q-tip').value.trim();
    if (unsafeText(title, teaser, tip, ...steps.map((x) => x.t))) return toast('Bitte formuliere den Text ohne anstößige Wörter');
    const reach = session.quickReach ?? 1;
    const idea = { title, emoji: '💞', teaser, place: session.quickPlace ?? 'drinnen', cost: Math.max(0, Math.round(Number($('#q-cost').value.replace(',', '.')) || 0)), reach, times: ['abend'], moods: [...moods], steps: steps.length ? steps : [{ t: title, min: 90 }], ...(tip ? { tip } : {}), ...(links.length ? { links: cleanLinks(links) } : {}) };
    await withBusy(e.submitter ?? $('#q-form button[type=submit]'), async () => {
      try {
        await community.api.publish(idea, { city: $('#q-city').value.trim().slice(0, 50), lat: null, lon: null, displayName: displayNameFor() });
        session.quickLinks = null;
        session.quickMoods = null;
        discover.community = null;
        toast('Geteilt – das nächste?');
        render();
      } catch (err) {
        toast(err.message);
      }
    });
  });
};

/* --- Mit der Community teilen ------------------------------------------------- */

/** Nur Inhalte der Idee teilen – keine Namen, Hinweise, Kosten-Einträge, Adressen oder privaten Daten. */
function publicIdea(src) {
  const isVenue = (pl) => pl?.lat != null && (pl.category || (pl.kind && pl.kind !== 'adresse'));
  const steps = (src.steps ?? []).map((s) => {
    const out = { t: s.t ?? s.title, min: s.min ?? 60 };
    if (s.q && src.reach !== 0) out.q = s.q;
    if (s.url) out.url = s.url;
    if (s.food) out.food = true;
    const pl = s.place;
    // Nur öffentliche Orte (Restaurant, Kino …) – nie eine Wohnadresse oder den Startpunkt
    if (src.reach !== 0 && isVenue(pl)) out.place = { name: pl.name, street: pl.street ?? '', city: pl.city ?? '', lat: pl.lat, lon: pl.lon, website: pl.website ?? '', hours: pl.hours ?? '', image: pl.image ?? '', category: pl.category ?? '' };
    return out;
  });
  return {
    title: src.title, emoji: src.emoji ?? '💡', teaser: src.teaser ?? '', place: src.place || 'drinnen', cost: src.cost ?? 0,
    reach: src.reach ?? 1, times: src.times ?? [src.daytime ?? 'abend'], moods: src.moods ?? [], steps,
    image: src.image && allowedImage(src.image) ? src.image : steps.find((s) => allowedImage(s.place?.image))?.place.image ?? '',
  };
}

RENDER.teilen = (param) => {
  const [kind, id] = param.split(':');
  const src = kind === 'idea' ? ideaById(id) : (() => {
    const d = S().dates.find((x) => x.id === id);
    if (!d) return null;
    const plan = fullPlan(d);
    if (!plan) return null;
    const idea = allIdeas().find((i) => i.id === plan.ideaId);
    // Ablauf genau wie im Date (ohne Wege); Extras der Idee (Suche, Link) bleiben, wenn die Schritte zusammenpassen
    const own = plan.steps.filter((x) => !x.travel && !/^(anfahrt|weg zu|heimweg|rückfahrt)/i.test(x.title ?? '')).map((x) => ({ t: x.title, min: x.min, place: x.place }));
    const cat = idea?.steps ?? [];
    const steps = cat.length === own.length ? own.map((x, k) => ({ ...cat[k], t: x.t, min: x.min, ...(x.place ? { place: x.place } : {}) })) : own;
    return { ...plan, steps, times: idea?.times, reach: idea?.reach };
  })();
  if (!src || !community.api) {
    toast('Teilen geht nur mit Konto und Internetverbindung');
    return go(kind === 'idea' ? 'entdecken' : 'date', kind === 'idea' ? null : id, { replace: true });
  }
  const role = myRole();
  const pub = publicIdea(src);
  const draft = { moods: new Set(pub.moods) };
  const prefs = commPrefs();
  const firstTime = !prefs.rulesAt;
  const mode = session.shareMode ?? 'anonym'; // Standard: ohne Namen – Vornamen nur, wenn man es aktiv wählt
  const shownAs = displayNameFor();
  const shareDate = kind === 'date' ? S().dates.find((x) => x.id === id) : null;
  const shareablePhotos = shareDate && photos.canShare() ? photoList(shareDate).filter((ph) => !ph.local) : [];

  const nameChooser = `
    <div class="field"><span class="label">Anzeigen als</span>
      <div class="radio-list" role="radiogroup">
        <label class="radio-row"><input type="radio" name="sh-mode" value="namen" ${mode === 'namen' ? 'checked' : ''}><span><strong>${esc((partnerJoined() ? coupleNames() : firstName(role)) || 'Mit Vornamen')}</strong><br><small class="muted">Eure Vornamen</small></span></label>
        <label class="radio-row"><input type="radio" name="sh-mode" value="anonym" ${mode === 'anonym' ? 'checked' : ''}><span><strong>Ein Paar aus der Nähe</strong><br><small class="muted">Ohne Namen</small></span></label>
      </div>
    </div>`;

  root.innerHTML = `
    ${topbar({ title: 'Mit der Community teilen', sub: 'Andere Paare sehen Titel, Ablauf, öffentliche Orte und Kosten – nie eure Adresse, Fotos nur, wenn ihr sie freigebt.', back: kind === 'idea' ? ['entdecken', '', 'Entdecken'] : ['date', id, 'Date'] })}
    <form class="panel form" id="share-form" novalidate>
      <div class="field"><label class="label" for="sh-title">Titel</label><input class="input" id="sh-title" maxlength="60" value="${esc(pub.title)}"></div>
      <div class="field"><label class="label" for="sh-teaser">Was macht das Date besonders?</label><input class="input" id="sh-teaser" maxlength="140" value="${esc(pub.teaser)}" placeholder="z. B. Perfekt für Regentage, das Café hat die beste Torte"></div>
      <div class="field"><span class="label">Stimmung</span><div class="chips" id="sh-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${draft.moods.has(v)}">${l}</button>`).join('')}</div></div>
      <div class="field"><label class="label" for="sh-tip">Unser Tipp <small class="muted">(optional)</small></label><input class="input" id="sh-tip" maxlength="140" placeholder="z. B. Unbedingt vorher reservieren"></div>
      <div class="field"><span class="label">Links hinzufügen <small class="muted">(optional)</small></span><div class="link-editor" id="sh-links"></div></div>
      <details class="own-recipe">
        <summary>Eigenes Rezept eintragen</summary>
        <p class="muted small">Bitte nur eigene Rezepte. Rezepte von anderen Seiten einfach oben verlinken.</p>
        <div class="field"><label class="label" for="sh-ingr">Zutaten</label><textarea class="input" id="sh-ingr" rows="4" maxlength="1500" placeholder="Eine Zutat pro Zeile"></textarea></div>
        <div class="field"><label class="label" for="sh-steps">Zubereitung</label><textarea class="input" id="sh-steps" rows="5" maxlength="3000" placeholder="So geht’s"></textarea></div>
      </details>
      <div class="field"><label class="label" for="sh-city">Ort (ungefähr)</label><input class="input" id="sh-city" maxlength="50" value="${esc(pub.steps.find((st) => st.place?.city)?.place.city || defaultCity())}" placeholder="z. B. Landkreis Erding">
        <small class="muted">${pub.reach === 0 ? 'Ein Date zuhause: Wir zeigen nur die Region, keinen Ort auf der Karte.' : 'Wir zeigen den Landkreis oder die nächste größere Stadt – genaue Orte nur bei öffentlichen Orten wie Restaurant oder Markt.'}</small></div>
      ${kind === 'date' && shareablePhotos.length ? `
      <div class="field"><span class="label">Welche Fotos sollen andere sehen?</span>
        <div class="share-photos">${shareablePhotos.map((ph) => `<label class="share-photo"><input type="checkbox" data-share-ph="${ph.id}" ${ph.public ? 'checked' : ''}>${photoImg(ph)}<span class="tick">${icon('check')}</span></label>`).join('')}</div>
        <small class="muted">Achtet darauf, dass keine anderen Personen erkennbar sind. Das erste Foto ist das Titelbild.</small></div>` : ''}
      <div class="panel inset"><strong>So sehen es andere</strong><p class="flow">${pub.steps.map((s) => esc(s.t) + (s.place ? ` <small class="muted">(${esc(s.place.name)})</small>` : '')).join(' → ')}</p><p class="muted small">${fmtEuro(pub.cost) ? `${fmtEuro(pub.cost)} für zwei · ` : ''}${firstTime ? 'von euch' : shownAs ? `von „${esc(shownAs)}“` : 'ohne Namen'}</p></div>
      ${firstTime ? `
      <section class="first-share">
        <h2>Bevor ihr zum ersten Mal teilt</h2>
        ${nameChooser}
        <label class="switch"><input type="checkbox" id="sh-rules"><span>Ich halte mich an die <a href="#agb" data-legal="agb">Community-Regeln</a>: nichts Anstößiges, Beleidigendes oder Werbung und keine Fotos oder Daten anderer ohne Erlaubnis. Verstöße werden entfernt.</span></label>
      </section>` : `
      <details class="share-name"><summary>Erscheint ${shownAs ? `als „${esc(shownAs)}“` : 'ohne Namen'} · ändern</summary>${nameChooser}</details>`}
      <button class="btn primary big" type="submit">${icon('share')}Teilen</button>
    </form>`;

  bindBack();
  bindLegalLinks();
  photos.hydratePhotos(root);
  const shareLinks = session.shareLinks?.key === param ? session.shareLinks.list : [];
  session.shareLinks = { key: param, list: shareLinks };
  bindLinkEditor($('#sh-links'), shareLinks);
  $$('input[name=sh-mode]').forEach((r) => r.addEventListener('change', () => {
    session.shareMode = r.value;
  }));
  // Ort ungefähr: Landkreis oder größere Stadt – genau nur bei öffentlichen Orten (Restaurant, Markt …)
  const cityField = $('#sh-city');
  const venueCity = pub.steps.find((st) => st.place?.city)?.place.city;
  const g = S().settings.geo;
  if (!venueCity && g?.lat != null && cityField) {
    regionName(g.lat, g.lon).then((n) => {
      if (n && cityField.dataset.touched !== '1') cityField.value = n;
    }).catch(() => {});
  }
  cityField?.addEventListener('input', () => (cityField.dataset.touched = '1'));
  $('#sh-moods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    draft.moods.has(b.dataset.m) ? draft.moods.delete(b.dataset.m) : draft.moods.add(b.dataset.m);
    b.setAttribute('aria-pressed', String(draft.moods.has(b.dataset.m)));
  });
  $('#share-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (firstTime && !$('#sh-rules').checked) return toast('Bitte bestätige die Community-Regeln');
    const chosen = $('input[name=sh-mode]:checked')?.value ?? mode;
    const title = $('#sh-title').value.trim() || pub.title;
    const teaser = $('#sh-teaser').value.trim();
    const tipText = $('#sh-tip')?.value.trim() ?? '';
    const ingr = $('#sh-ingr')?.value.trim() ?? '';
    const how = $('#sh-steps')?.value.trim() ?? '';
    if (unsafeText(title, teaser, tipText, ingr, how, ...pub.steps.map((s) => s.t))) return toast('Bitte formuliere den Text ohne anstößige Wörter');
    const lp = linksProblem(shareLinks);
    if (lp) return toast(lp);
    // Auswahl speichern (Paarname braucht die Zustimmung beider)
    store.update((st) => {
      st.settings.community = { ...(st.settings.community ?? {}), [role]: { ...(st.settings.community?.[role] ?? {}), mode: chosen, rulesAt: st.settings.community?.[role]?.rulesAt ?? Date.now() } };
    });
    session.shareMode = null;
    // Abgewählte Fotos sofort privat; neu gewählte werden erst nach Zustimmung des Partners öffentlich
    const wanted = [];
    for (const ph of shareablePhotos) {
      const want = !!$(`[data-share-ph="${ph.id}"]`)?.checked;
      if (!want && ph.public) await changePhotoVisibility(id, ph.id, false).catch((err) => toast(err.message));
      if (want && !ph.public) wanted.push(ph.id);
    }
    const pubPhotos = kind === 'date' ? sharedPhotoUrls(S().dates.find((x) => x.id === id) ?? {}) : [];
    const needsOk = partnerJoined();
    const idea = { ...pub, title, teaser, moods: [...draft.moods], ...(tipText ? { tip: tipText } : {}), ...(pubPhotos.length ? { photos: pubPhotos } : {}),
      ...(shareLinks.length ? { links: cleanLinks(shareLinks) } : {}), ...(ingr || how ? { ownRecipe: { ingredients: ingr, steps: how } } : {}) };
    const loc = coarseLocation(pub, $('#sh-city').value.trim());
    await withBusy(e.submitter ?? $('#share-form button[type=submit]'), async () => {
      try {
        const cid = await community.api.publish(idea, { ...loc, displayName: displayNameFor(), pending: needsOk });
        if (needsOk) requestConsent({ kind: 'share', cid, dateId: kind === 'date' ? id : null, phIds: wanted, title });
        else if (wanted.length) requestConsent({ kind: 'photo', dateId: id, phIds: wanted, title });
        store.update((s) => {
          if (kind === 'idea') {
            const i = s.ideas.find((x) => x.id === id);
            if (i) i.communityId = cid;
          } else {
            const d = s.dates.find((x) => x.id === id);
            if (d) d.sharedId = cid;
          }
        });
        discover.community = null;
        discover.cMine = null;
        session.shareLinks = null;
        session.namesSynced = displayNameFor();
        toast(needsOk ? `Gesendet – sichtbar, sobald ${partnerLabel()} zustimmt` : wanted.length ? `Geteilt – die Fotos werden öffentlich, sobald ${partnerLabel()} zustimmt` : 'Geteilt – danke!');
        go(kind === 'idea' ? 'entdecken' : 'date', kind === 'idea' ? null : id);
      } catch (err) {
        toast(err.message);
      }
    });
  });
};

/* ================================================================ Umfrage: Tag & Lust */

const SURVEY_DAYS = 14;
const surveyDays = () => Array.from({ length: SURVEY_DAYS }, (_, i) => isoDate(addDays(today(), i)));

function createSurvey(kind) {
  // Läuft schon eine offene Umfrage dieser Art? Dann diese öffnen statt eine neue anzulegen.
  const openSurveys = S().polls.filter((p) => p.status === 'open' && p.stage === 'survey').sort((a, b) => b.createdAt - a.createdAt);
  const same = openSurveys.find((p) => (p.kind ?? 'full') === kind);
  if (same) return same.id;
  // Die große Umfrage fragt die Tage mit ab – keine zweite Tagesabfrage daneben.
  const full = openSurveys.find((p) => (p.kind ?? 'full') === 'full');
  if (kind === 'day' && full) return full.id;
  const emptyDay = openSurveys.filter((p) => p.kind === 'day' && !Object.keys(p.survey ?? {}).length).map((p) => p.id);
  if (kind === 'full' && emptyDay.length) store.update((st) => (st.polls = st.polls.filter((p) => !emptyDay.includes(p.id))));
  const id = uid();
  const ls = L().lastSearch;
  store.update((s) =>
    s.polls.push({
      id,
      kind, // 'full' = Tag + Lust, danach Vorschläge und Abstimmung; 'day' = nur Tag
      stage: 'survey',
      createdBy: myRole(),
      createdAt: Date.now(),
      survey: {},
      status: 'open',
      round: 0,
      rounds: {},
      ctx: { date: isoDate(today()), daytime: ls.daytime ?? 'abend', budget: ls.budget ?? 60, reach: ls.reach ?? 1 },
    }),
  );
  return id;
}

/** Kurzer Hinweis, was an dem Tag schon ansteht (für die Tagesauswahl). */
function dayHint(iso) {
  const date = parseISO(iso);
  const n = [
    ...L().gcal.events.filter((e) => e.date === iso),
    ...S().events.filter((e) => e.date === iso),
    ...S().settings.fixed.filter((f) => f.weekday === date.getDay()),
    ...S().dates.filter((d) => d.date === iso),
  ].length;
  const partner = partnerBusy(iso).length;
  return { n, partner };
}

const weatherSnap = (w) => (w?.known ? { known: true, icon: w.icon, label: w.label, temp: w.temp ?? null, wet: w.wet, cold: w.cold, clear: w.clear } : { known: false, reason: w?.reason ?? '' });

/** Aus beiden Antworten Vorschläge erzeugen und in die Abstimmung wechseln. */
async function generateFromSurvey(pollId, date) {
  const p = S().polls.find((x) => x.id === pollId);
  if (!p || p.stage !== 'survey') return;
  const w = combineWishes(p.survey);
  const ctx = { date, daytime: w.daytime, budget: w.budget, reach: w.reach, moods: w.moods, moodsBoth: w.moodsBoth, placePref: w.placePref };
  const center = discoverCenter();
  session.ctx = ctx;
  session.weather = await getWeather(center, date, ctx.daytime);
  session.shown = new Set();
  const ideas = await reroll();
  if (!ideas.length) return toast('Keine Idee passt zu euren Wünschen – erhöht das Budget in der Umfrage.');
  const builtin = new Set((await loadIdeas()).map((i) => i.id));
  store.update((s) => {
    const x = s.polls.find((y) => y.id === pollId);
    if (!x || x.stage !== 'survey') return;
    Object.assign(x, {
      stage: 'vote',
      ctx,
      weather: weatherSnap(session.weather),
      summary: { moodsBoth: w.moodsBoth, moods: w.moods, budget: w.budget, daytime: w.daytime, placePref: w.placePref },
      round: 1,
      rounds: { r1: { ideas: ideas.map((i) => i.id), votes: { a: {}, b: {} }, snap: Object.fromEntries(ideas.filter((i) => !builtin.has(i.id)).map((i) => [i.id, i])) } },
    });
  });
  render(true);
}

function renderSurvey(p) {
  const role = myRole();
  const partner = other(role);
  const mine = p.survey?.[role];
  const theirs = p.survey?.[partner];
  const full = p.kind !== 'day';
  const title = full ? 'Worauf habt ihr Lust?' : 'Welcher Tag passt euch?';

  // Beide fertig: Ergebnis
  if (mine && theirs && session.editSurvey !== p.id) {
    const w = combineWishes(p.survey);
    const union = [...new Set([...(mine.days ?? []), ...(theirs.days ?? [])])].sort();
    const dayBtn = (iso, primary) => `<button class="btn ${primary ? 'primary' : ''}" data-pick-day="${iso}">${full ? icon('sparkle') : icon('calendar')}${full ? 'Ideen für' : 'Date am'} ${esc(relDay(iso) ?? fmtDate(iso, { weekday: 'short', day: 'numeric', month: 'short' }))}${full ? ' finden' : ' planen'}</button>`;
    root.innerHTML = `
      ${topbar({ title, sub: 'Ihr habt beide geantwortet.', back: ['start', '', 'Start'] })}
      <section class="panel stack result">
        ${w.commonDays.length ? `
          <span class="kicker">Gemeinsame Tage</span>
          <div class="day-result">${w.commonDays.map((d, i) => `<span class="tag ${i === 0 ? 'ok' : ''}">${esc(fmtShort(d))}</span>`).join('')}</div>
          <p>Am besten passt <strong>${esc(relDay(w.date) ?? fmtDate(w.date))}</strong>, ${daytimeLabel(w.daytime)}.${w.daytimeConflict ? ' (Ihr wolltet unterschiedliche Tageszeiten – wir nehmen den Abend.)' : ''}</p>`
          : `<span class="kicker">Kein gemeinsamer Tag</span><p>Wählt einen der Tage, die einer von euch angegeben hat – oder startet die Umfrage neu.</p>`}
        ${full ? `
          <span class="kicker">Eure Wünsche</span>
          <p>${w.moodsBoth.length ? `Beide haben Lust auf <strong>${w.moodsBoth.map(moodLabel).join(', ')}</strong>.` : `Zusammen: ${w.moods.map(moodLabel).join(', ') || 'alles offen'}.`} ${w.budget != null ? `Budget bis ${w.budget} € · ` : ''}${REACH[w.reach] ?? ''}${w.placePref ? ` · ${w.placePref === 'drinnen' ? 'Drinnen' : 'Draußen'}` : ''}</p>` : ''}
      </section>
      <div class="actions">
        ${w.commonDays.length ? dayBtn(w.date, true) + w.commonDays.slice(1, 3).map((d) => dayBtn(d, false)).join('') : union.slice(0, 5).map((d) => dayBtn(d, false)).join('')}
        <button class="btn ghost" id="survey-edit">Meine Antworten ändern</button>
        <button class="btn ghost danger" id="survey-del">${icon('trash')}Umfrage löschen</button>
      </div>
      ${full ? '<p class="hint center">Nach der Tageswahl schlägt die App drei Ideen vor, über die ihr abstimmt.</p>' : ''}`;
    bindBack();
    on('[data-pick-day]', 'click', async (_, el) => {
      const iso = el.dataset.pickDay;
      if (full) return withBusy(el, () => generateFromSurvey(p.id, iso));
      store.update((s) => {
        const x = s.polls.find((y) => y.id === p.id);
        if (x) Object.assign(x, { status: 'planned', ctx: { ...x.ctx, date: iso, daytime: w.daytime } });
      });
      Object.assign(L().lastSearch, { when: 'date', date: iso, daytime: w.daytime });
      store.saveLocal();
      session.plannerTouched = false;
      toast(`Tag steht fest: ${fmtShort(iso)}`);
      go('start');
    });
    $('#survey-edit').addEventListener('click', () => {
      session.editSurvey = p.id;
      render();
    });
    armed($('#survey-del'), () => {
      store.update((s) => (s.polls = s.polls.filter((x) => x.id !== p.id)));
      go('start');
    });
    return;
  }

  // Ich habe geantwortet, die andere Person noch nicht
  if (mine && session.editSurvey !== p.id) {
    root.innerHTML = `
      ${topbar({ title, back: ['start', '', 'Start'] })}
      <section class="surprise-card">
        <div class="gift-mark">${icon('check')}</div>
        <h1>Danke!</h1>
        <p class="sub">Sobald ${esc(nameOf(partner))} geantwortet hat, zeigt euch die App den besten Tag${full ? ' und passende Ideen' : ''}.</p>
      </section>
      <button class="btn" id="survey-edit">Meine Antworten ändern</button>`;
    bindBack();
    $('#survey-edit').addEventListener('click', () => {
      session.editSurvey = p.id;
      render();
    });
    return;
  }

  // Fragebogen
  const ls = L().lastSearch;
  const draft = {
    days: new Set(mine?.days ?? []),
    daytime: mine?.daytime ?? 'beides',
    moods: new Set(mine?.moods ?? []),
    place: mine?.place ?? 'egal',
    budget: mine?.budget ?? ls.budget ?? 60,
    reach: mine?.reach ?? 1,
  };
  root.innerHTML = `
    ${topbar({ title, sub: `Deine Antworten sieht ${esc(nameOf(partner))} erst, wenn ihr beide fertig seid.`, back: ['start', '', 'Start'] })}
    <form class="panel form" id="survey-form" novalidate>
      <div class="field">
        <span class="label">Wann hast du Zeit? <small class="muted">(mehrere möglich)</small></span>
        <div class="day-grid">
          ${surveyDays().map((iso) => {
            const d = parseISO(iso);
            const h = dayHint(iso);
            return `<button type="button" class="day-btn" data-day-opt="${iso}" aria-pressed="${draft.days.has(iso)}">
              <span class="wd">${WD_SHORT[d.getDay()]}</span><strong>${d.getDate()}</strong>
              <span class="dmarks">${h.n ? `<i class="dot gcal" title="Du hast Termine"></i>` : ''}${h.partner ? `<i class="dot busy" title="${esc(nameOf(partner))} hat Termine"></i>` : ''}</span>
            </button>`;
          }).join('')}
        </div>
        <small class="muted">Punkte zeigen Termine: <i class="dot gcal"></i> deine, <i class="dot busy"></i> ${esc(nameOf(partner))} (aus Google Kalender).</small>
      </div>
      <div class="field"><span class="label">Tageszeit</span>${chips('s-daytime', [['tag', 'Tagsüber', 'sun'], ['abend', 'Abends', 'moon'], ['beides', 'Egal']], draft.daytime, 'seg')}</div>
      ${full ? `
        <div class="field"><span class="label">Worauf hast du Lust? <small class="muted">(bis zu 3)</small></span>
          <div class="chips" id="s-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${draft.moods.has(v)}">${l}</button>`).join('')}</div></div>
        <div class="field"><span class="label">Drinnen oder draußen?</span>${chips('s-place', [['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun'], ['egal', 'Egal']], draft.place, 'seg')}</div>
        <div class="field">
          <div class="label-row"><span class="label">Budget für euch beide</span><output id="s-budget-out" class="budget-out">${draft.budget} €</output></div>
          <input type="range" id="s-budget" min="0" max="200" step="5" value="${draft.budget}" aria-label="Budget in Euro">
        </div>
        <div class="field"><span class="label">Wie weit?</span>${chips('s-reach', [[0, 'Zuhause'], [1, 'In der Stadt'], [2, 'Ausflug']], draft.reach, 'seg')}</div>` : ''}
      <button class="btn primary big" type="submit">${icon('check')}Antworten senden</button>
    </form>`;

  bindBack();
  const form = $('#survey-form');
  form.addEventListener('click', (e) => {
    const day = e.target.closest('[data-day-opt]');
    if (day) {
      const iso = day.dataset.dayOpt;
      draft.days.has(iso) ? draft.days.delete(iso) : draft.days.add(iso);
      day.setAttribute('aria-pressed', String(draft.days.has(iso)));
    }
    const m = e.target.closest('#s-moods [data-m]');
    if (m) {
      const v = m.dataset.m;
      if (draft.moods.has(v)) draft.moods.delete(v);
      else if (draft.moods.size < 3) draft.moods.add(v);
      else toast('Höchstens drei – entferne erst eine');
      m.setAttribute('aria-pressed', String(draft.moods.has(v)));
    }
  });
  bindChips(form, 's-daytime', (v) => (draft.daytime = v));
  bindChips(form, 's-place', (v) => (draft.place = v));
  bindChips(form, 's-reach', (v) => (draft.reach = Number(v)));
  $('#s-budget')?.addEventListener('input', (e) => {
    draft.budget = Number(e.target.value);
    $('#s-budget-out').textContent = `${draft.budget} €`;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!draft.days.size) return toast('Wähle mindestens einen Tag');
    const answer = { days: [...draft.days].sort(), daytime: draft.daytime, at: Date.now() };
    if (full) Object.assign(answer, { moods: [...draft.moods], place: draft.place, budget: draft.budget, reach: draft.reach });
    store.update((s) => {
      const x = s.polls.find((y) => y.id === p.id);
      if (x) x.survey = { ...(x.survey ?? {}), [role]: answer };
    });
    session.editSurvey = null;
    toast('Antworten gespeichert');
    render(true);
  });
}

/* ================================================================ Favoriten */

const favRegistry = new Map();
const isFav = (id) => S().favorites.some((f) => f.ideaId === id);

function favBtn(idea, cls = '') {
  favRegistry.set(idea.id, idea);
  const on = isFav(idea.id);
  return `<button type="button" class="fav ${on ? 'on' : ''} ${cls}" data-fav="${esc(idea.id)}" aria-pressed="${on}" aria-label="${on ? 'Aus Favoriten entfernen' : 'Als Favorit speichern'}">${icon('heart')}</button>`;
}

async function toggleFav(id, { quiet = false } = {}) {
  if (!myRole()) return toast(noRoleMsg());
  const idea = favRegistry.get(id) ?? ideaById(id);
  if (!idea) return;
  const builtin = (await loadIdeas()).some((i) => i.id === id);
  const was = isFav(id);
  store.update((s) => {
    if (was) s.favorites = s.favorites.filter((f) => f.ideaId !== id);
    else s.favorites.push({ id: `fav-${id}`.slice(0, 180), ideaId: id, idea: builtin ? null : { ...idea, custom: true }, by: myRole(), at: Date.now() });
  });
  if (!quiet) toast(was ? 'Aus Favoriten entfernt' : 'Als Favorit gespeichert');
  $$(`[data-fav="${CSS.escape(id)}"]`).forEach((b) => {
    b.classList.toggle('on', !was);
    b.setAttribute('aria-pressed', String(!was));
  });
}

// Herz-Knöpfe sitzen oft in anklickbaren Karten: in der Capture-Phase abfangen.
root.addEventListener('click', (e) => {
  const b = e.target.closest('[data-fav]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  if (!isFav(b.dataset.fav) && !calmMotion()) {
    const r = b.getBoundingClientRect();
    const h = document.createElement('span');
    h.className = 'v2-heartup';
    h.setAttribute('aria-hidden', 'true');
    h.textContent = '♥';
    h.style.left = `${r.left + r.width / 2}px`;
    h.style.top = `${r.top}px`;
    document.body.append(h);
    setTimeout(() => h.remove(), 800);
  }
  toggleFav(b.dataset.fav);
}, true);

/* ================================================================ Entdecken: Für euch */

const feedFilter = { budget: null, mood: '', place: '', reach: 1, radiusKm: 15, duration: null, daytime: new Date().getHours() >= 14 ? 'abend' : 'tag', open: false };
const DUR_OPTS = [['', 'Wie vorgeschlagen'], ['120', '2 Std.'], ['180', '3 Std.'], ['240', '4 Std.'], ['300', '5 Std.'], ['480', 'Ganzer Tag']];
const durLabel = (m) => DUR_OPTS.find(([v]) => v === String(m))?.[1] ?? fmtDuration(m);

const NEAR_CATS = { abend: ['restaurant', 'bar', 'cinema', 'theatre', 'wine', 'escape'], tag: ['cafe', 'museum', 'park', 'zoo', 'icecream', 'gallery'] };

function feedDate() {
  if (feedFilter.day && feedFilter.day >= isoDate(today())) return feedFilter.day;
  const t = today();
  const late = new Date().getHours() >= (feedFilter.daytime === 'abend' ? 21 : 16);
  return isoDate(late ? addDays(t, 1) : t);
}

async function loadFeed() {
  const d = discover;
  d.feedLoading = true;
  const center = discoverCenter();
  const date = feedDate();
  const budget = budgetVal(feedFilter.budget ?? L().lastSearch.budget ?? 60);
  const ctx = { date, daytime: feedFilter.daytime, budget, reach: kmToReach(feedFilter.radiusKm), radiusKm: feedFilter.radiusKm, mood: feedFilter.mood, placePref: feedFilter.place || null };
  try {
    d.feedWeather = await getWeather(center, date, ctx.daytime);
  } catch {
    d.feedWeather = { known: false };
  }
  const res = await suggest(ctx, d.feedWeather, { count: 60, dates: S().dates.map(fullPlanOrMeta), recentIds: S().dates.slice(-8).map((x) => x.ideaId) });
  // Heute Abend: nur, was zu Wetter, Dunkelheit und Läden passt
  const sunset = ctx.date === isoDate(today()) && center ? sunsetMinutes(center.lat, center.lon, today()) : null;
  const fitsNow = res.ideas.filter((i) => (ctx.daytime === 'abend' ? eveningFit(i, { date, weather: d.feedWeather, sunset }) : weatherFit(i, { date, weather: d.feedWeather })) !== false);
  const list = fitsNow.length >= 4 ? fitsNow : res.ideas;
  const feed = list.slice(0, 4);
  // In der Saison (Advent, Ostern, Sommer …) mindestens eine saisonale Idee für zuhause oder um die Ecke
  const seasonalHome = (i) => i.always && isSeasonal(i) && i.reach === 0;
  const seasonal = list.find((i) => seasonalHome(i) && !feed.includes(i));
  if (seasonal && !feed.some(seasonalHome)) {
    feed.splice(Math.min(1, feed.length), 0, seasonal);
    feed.splice(4);
  }
  d.feed = feed;
  d.feedCtx = ctx;
  d.feedLoading = false;
  if (current.name === 'entdecken' && d.tab === 'fuereuch') render();
}

async function loadNear() {
  const d = discover;
  const center = discoverCenter();
  if (!center) return;
  d.nearLoading = true;
  d.nearError = null;
  let cats = [...(isXmasSeason(feedDate()) ? ['xmas'] : []), ...NEAR_CATS[feedFilter.daytime]];
  if (feedFilter.mood) cats = CATEGORIES.filter((c) => c.moods.includes(feedFilter.mood) && c.times.includes(feedFilter.daytime)).map((c) => c.id).slice(0, 6);
  if (feedFilter.place) cats = cats.filter((id) => categoryById(id).place === feedFilter.place);
  if (feedFilter.radiusKm === 0) cats = [];
  try {
    const groups = cats.length ? await searchMixed(cats, center, feedFilter.radiusKm * 1000) : {};
    const now = new Date();
    // Pro Kategorie die zwei nächsten, geöffnete zuerst
    d.near = Object.values(groups)
      .flatMap((list) => list.slice(0, 2))
      .sort((a, b) => (isOpenAt(b.hours, now) === true) - (isOpenAt(a.hours, now) === true) || a.km - b.km);
    d.near.forEach((p) => placeIndex.set(p.id, p));
  } catch (e) {
    d.near = null;
    d.nearError = store.inArtifact() ? 'Orte in der Nähe gibt es in der Webseiten-Version.' : e.message === 'Failed to fetch' ? 'Keine Verbindung zur Ortssuche.' : e.message;
  }
  d.nearLoading = false;
  if (current.name === 'entdecken' && d.tab === 'fuereuch') render();
}

function feedCard(i) {
  const img = i.photos?.[0] || i.image || i.steps?.find((s) => s.place?.image)?.place.image;
  const mp = i.mainPlace ?? i.steps?.find((s) => s.place?.lat != null)?.place;
  const job = mp ? { place: mp, topic: topicFor(i) } : topicFor(i) ? { topic: topicFor(i) } : null;
  return `
    <article class="feed-card">
      ${thumb(img, i.emoji ?? '💡', 'sq big', job, i)}
      <div class="grow">
        <div class="row between top"><h3>${esc(i.title)}</h3>${favBtn(i)}</div>
        <p class="muted small">${fmtEuro(i.cost ?? 0)} · ${fmtDuration(ideaTotalMin(i))} · ${i.place === 'drinnen' ? 'Drinnen' : 'Draußen'}${i.rating?.count ? ` · ★ ${String(i.rating.avg).replace('.', ',')}` : ''}</p>
        <p class="teaser">${esc(i.teaser ?? '')}</p>
        ${genExtras(i)}
        <button class="btn sm primary" data-feed-plan="${esc(i.id)}">${icon('sparkle')}Planen</button>
      </div>
    </article>`;
}

/** Gezeigt, aber nicht gewählt → beim nächsten Mal etwas seltener vorschlagen. */
function rememberSkips(list) {
  if (!list.length) return;
  store.update((s) => {
    const L = (s.settings.learn ??= {});
    L.skip ??= {};
    L.catSkip ??= {};
    const now = Date.now();
    for (const i of list.slice(0, 8)) {
      if (i.generated) {
        const c = mainCat(i);
        if (c) L.catSkip[c] = [Math.min((L.catSkip[c]?.[0] ?? 0) + 1, 6), now];
      } else if (i.id && !i.event) {
        L.skip[i.id] = [Math.min((L.skip[i.id]?.[0] ?? 0) + 1, 6), now];
      }
    }
  });
}

/* --- Bausteine für „Für euch“ ------------------------------------------------ */

const secHead = (title, action = '') => `<div class="sec-head"><h2 class="section-title">${esc(title)}</h2>${action}</div>`;

function ideaJobFor(i) {
  let mp = i.mainPlace ?? i.steps?.find((s) => s.place?.lat != null)?.place;
  if (!mp && i.reach !== 0) {
    // Allgemeine Idee: Foto des nächsten passenden Orts aus eurer Umgebung
    const c = mainCat(i);
    const near = c ? currentArea()?.cats[c]?.find((p) => p.lat != null) : null;
    if (near) mp = near;
  }
  const t = topicFor(i);
  return mp ? { place: mp, topic: t } : t ? { topic: t } : null;
}
/** Titelbilder aus der Moderation (Tabelle idea_images) – Schlüssel Ideen-ID oder „coll:<Sammlung>“ */
const coverImages = (() => {
  try {
    return JSON.parse(localStorage.getItem('datewell.covers') || '{}');
  } catch {
    return {};
  }
})();
const coverFor = (key) => coverImages[key] ?? null;
async function loadCoverImages() {
  if (!community.api?.coverImages) return;
  const rows = await community.api.coverImages().catch(() => null);
  if (!rows) return;
  for (const k of Object.keys(coverImages)) delete coverImages[k];
  for (const r of rows) coverImages[r.key] = { url: r.url, credit: r.credit, license: r.license, source: r.source ?? '' };
  try {
    localStorage.setItem('datewell.covers', JSON.stringify(coverImages));
  } catch {
    /* egal */
  }
}
const ideaCover = (i) => (i.cover_image ? { url: i.cover_image, credit: i.image_credit ?? '', license: i.image_license ?? '' } : coverFor(i.id));
const ideaImg = (i) => i.photos?.[0] || ideaCover(i)?.url || i.image || i.steps?.find((s) => s.place?.image)?.place.image;
const hasPhoto = (i) => !!allowedImage(ideaImg(i));

/** Was gerade zur Jahreszeit passt – solange ihr noch nichts bewertet habt. */
const SEASON_WORDS = {
  advent: ['Beliebt in der Adventszeit', /weihnacht|advent|punsch|glüh|plätzchen|fondue|eislauf|eisstock|lichter|therme|kamin|raclette/i],
  winter: ['Beliebt im Winter', /fondue|eislauf|eisstock|therme|sauna|kamin|raclette|schnee|rodel|kino|museum/i],
  fruehling: ['Beliebt im Frühling', /picknick|radtour|blüte|garten|wander|markt|café|spazier/i],
  sommer: ['Beliebt im Sommer', /see|picknick|open-air|biergarten|eis|sonnenuntergang|rooftop|radtour|baden/i],
  herbst: ['Beliebt im Herbst', /wander|weinfest|wein|kürbis|museum|kino|töpfer|koch|therme|café/i],
};
function seasonalPicks(iso) {
  const m = Number(iso.slice(5, 7));
  const key = isXmasSeason(iso) ? 'advent' : m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'fruehling' : m <= 8 ? 'sommer' : 'herbst';
  const [title, re] = SEASON_WORDS[key];
  const list = allIdeas()
    .filter((i) => ideaInSeason(i, iso) && !i.generated && !i.event && ideaAvailable(i) !== false)
    .map((i) => ({ i, s: (isSeasonal(i) ? 2 : 0) + (re.test(`${i.title} ${i.teaser ?? ''}`) ? 1 : 0) + Math.random() * 0.5 }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 4)
    .map((x) => x.i);
  return { title, list };
}

/**
 * Vorbereitung einer Idee: was besorgt (braucht Einkauf) und was hergerichtet werden muss – mit Kosten
 * und einem Hinweis, wenn die Läden an dem Tag zu haben (Sonntag, Feiertag) oder nur bis mittags offen sind.
 */
/** Grundzutaten, die fast jeder zuhause hat – stehen getrennt und kommen nicht auf die Einkaufsliste. */
// Salz, Pfeffer, Öl, Essig, Wasser (auch „1 EL Öl“); Zucker nur ohne Mengenangabe – „Zucker (100 g)“ fürs Backen kauft man ggf.
const BASIC_RE = /^(etwas |1 prise |eine prise |ein paar |\d+\s*(el|tl|prise)\s+)?(salz|pfeffer|salz (und|&) pfeffer|(oliven|raps|sonnenblumen|pflanzen)?öl|wasser|essig)\b/i;
const isBasic = (x) => BASIC_RE.test(String(x).trim()) || /^zucker$/i.test(String(x).trim());
/** Rezepte eines Plans (ältere Pläne hatten genau ein „recipe“). */
const planRecipes = (p) => p?.recipes ?? (p?.recipe?.url ? [p.recipe] : []);
/** Zutaten zum Einkaufen: nur feste Rezepte (nicht „sucht euch eins aus“, nicht optional). */
const recipeIngredients = (list) => list.filter((r) => !r.choose && !r.optional).flatMap((r) => r.ingredients ?? []);
/** Ein Rezept-Link mit Quelle; Mengenhinweis nur, wenn die Zutaten eingetragen sind. */
const recipeLine = (r) => {
  const amount = !r.ingredients?.length ? '' : r.scaled === false ? ` · Originalmenge${r.servings ? ` (${r.servings})` : ''}` : ' · für 2 Personen';
  return `<p class="recipe-link"><a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">${icon('book')}${r.label && r.label !== r.name ? `${esc(r.label)}: ` : 'Rezept: '}${esc(r.name)}${icon('external')}</a><small class="muted"> ${r.source ? `von ${esc(r.source)}` : ''}${amount}${r.vegan ? ' · vegan' : ''}</small>${r.note ? `<small class="recipe-note">${esc(r.note)}</small>` : ''}${r.veganNote ? `<small class="recipe-note">Vegan laut Rezept: ${esc(r.veganNote)}</small>` : ''}${r.veganLink?.url ? `<small class="recipe-note">Vegan: <a class="link" href="${esc(r.veganLink.url)}" target="_blank" rel="noopener">${esc(r.veganLink.name)}</a>${r.veganLink.source ? ` von ${esc(r.veganLink.source)}` : ''}</small>` : ''}</p>`;
};
/** Alle Rezepte – Gruppen zum Aussuchen mit Überschrift. */
function recipesHTML(list) {
  const out = [];
  const seen = new Set();
  for (const r of list.filter((x) => x?.url)) {
    if (r.choose) {
      if (seen.has(r.choose)) continue;
      seen.add(r.choose);
      out.push(`<div class="recipe-choose"><p class="label">${esc(r.choose)}</p>${list.filter((x) => x.choose === r.choose).map(recipeLine).join('')}</div>`);
    } else out.push(recipeLine(r));
  }
  return out.join('');
}
function ideaPrepHTML(idea, date, recipes = [], shopList = null) {
  // Mit eingetragenen Rezept-Zutaten: diese (auf 2 Portionen umgerechnet) – sonst die Einkaufsliste der Idee ohne Mengen
  const ingr = recipeIngredients(recipes);
  const shop = ingr.length ? ingr : shopList ?? idea.shop ?? [];
  const ready = idea.ready ?? [];
  if (!shop.length && !ready.length && !recipes.length) return '';
  const md = (date ?? '').slice(5);
  const shopNote = !shop.length ? ''
    : md === '12-24' || md === '12-31' ? `Am ${md === '12-24' ? 'Heiligabend' : 'Silvestertag'} haben die Läden nur bis mittags offen – am besten vorher besorgen.`
      : date && !shopsOpenOn(date) ? `${date === isoDate(today()) ? 'Heute' : `Am ${fmtDate(date, { weekday: 'long' })}`} haben die Läden zu – am besten vorher besorgen.` : '';
  const li = (x, ic) => `<li>${icon(ic)}<span>${esc(x)}</span></li>`;
  // Grundzutaten (Salz, Pfeffer, Öl, Zucker …) getrennt: die habt ihr sicher zuhause
  const basics = shop.filter(isBasic);
  const buy = shop.filter((x) => !isBasic(x));
  return `
    <section class="panel prep-box">
      <div class="panel-head">${icon('cart')}<h2>Vorbereitung</h2>${idea.cost ? `<span class="prep-cost">${esc(fmtEuro(idea.cost))}</span>` : ''}</div>
      ${recipesHTML(recipes)}
      ${recipes.length && recipes.filter((r) => !r.optional && !r.choose).every((r) => r.vegan) ? '<p class="prep-tag">Vegan möglich</p>' : ''}
      ${buy.length ? `<p class="prep-tag">Braucht Einkauf</p>${shopNote ? `<p class="muted small">${icon('clock')}${esc(shopNote)}</p>` : ''}<ul class="needs">${buy.map((x) => li(x, 'cart')).join('')}</ul>` : ''}
      ${basics.length ? `<p class="label">Habt ihr sicher zuhause</p><ul class="needs basics">${basics.map((x) => li(x, 'check')).join('')}</ul>` : ''}
      ${ready.length ? `${shop.length ? '<p class="label">Außerdem bereitlegen</p>' : ''}<ul class="needs">${ready.map((x) => li(x, 'check')).join('')}</ul>` : ''}
    </section>`;
}

/** Twist, Tipp fürs nächste Mal und die alkoholfreie Alternative. */
function ideaExtrasHTML(x) {
  if (!x) return '';
  return `
    ${x.twist ? `<section class="panel idea-twist"><div class="panel-head">${icon('sparkle')}<h2>Der Twist</h2></div><p>${esc(x.twist)}</p></section>` : ''}
    ${x.tip ? (x.twist ? `<section class="panel idea-tip"><div class="panel-head">${icon('heart')}<h2>Fürs nächste Mal</h2></div><p>${esc(x.tip)}</p></section>` : `<p class="hint">${icon('sparkle')} Tipp: ${esc(x.tip)}</p>`) : ''}
    ${x.noalc ? `<p class="hint">${icon('cup')} Ohne Alkohol: ${esc(x.noalc)}</p>` : ''}`;
}

/** Kurze Angaben: Entfernung, Preis, Dauer, Bewertung. */
function ideaMeta(i) {
  const r = communityRatingFor(i);
  const t = i.travel?.find((x) => x.mode === (i.km < 1.5 ? 'walking' : 'driving'));
  return [
    i.eventWhenText,
    i.km != null ? `${fmtKm(i.km)}${t ? ` · ${fmtMin(t.min)}` : ''}` : '',
    fmtEuro(i.cost ?? 0),
    i.event ? '' : fmtDuration(ideaTotalMin(i)),
    i.generated && i.hoursSure === false && !i.program ? (i.steps?.some((st) => st.cat === 'xmas') ? 'Zeitraum bitte vorher prüfen' : 'Zeiten bitte vorher prüfen') : '',
    i.program ? 'Uhrzeit nach Kinoprogramm' : '',
    i.shop?.length && i.always ? 'braucht Einkauf' : '',
    i.out === 'kurz' ? 'kurz raus' : '',
    r ? `★ ${r.avg}` : i.rating?.count ? `★ ${String(i.rating.avg).replace('.', ',')}` : '',
  ].filter(Boolean);
}

const shownWhy = new Set();
/** Große Fotokarte zum Durchwischen. */
/**
 * Abwechslung: nie zweimal hintereinander dasselbe Format oder derselbe Ort –
 * auch nicht direkt nach eurem letzten Date. Etwa jeder 5. Vorschlag ist bewusst etwas Neues.
 */
const formatKey = (i) => i.family || i.format || formatOf(mainCat(i))?.name || (i.reach === 0 ? `zuhause:${i.moods?.[0] ?? ''}` : `${i.place ?? ''}:${i.moods?.[0] ?? ''}`);
const placeNames = (i) => (i.steps ?? []).map((st) => st.place?.name).filter(Boolean);
function varyOrder(list) {
  const past = [...S().dates].filter((x) => x.date).sort((a, b) => (a.date < b.date ? 1 : -1));
  const doneFormats = new Set(past.map(formatKey));
  const doneIdeas = new Set(past.map((x) => x.ideaId));
  const isNew = (i) => !doneIdeas.has(i.id) && !doneFormats.has(formatKey(i));
  const pool = [...list];
  const out = [];
  let prev = past[0] ?? null;
  while (pool.length) {
    const ok = (i) => !prev || (formatKey(i) !== formatKey(prev) && !placeNames(i).some((n) => placeNames(prev).includes(n)));
    const wantNew = (out.length + 1) % 5 === 0;
    let k = wantNew ? pool.findIndex((i) => ok(i) && isNew(i)) : -1;
    if (k < 0) k = pool.findIndex(ok);
    if (k < 0) k = 0; // nichts anderes übrig
    prev = pool.splice(k, 1)[0];
    out.push(prev);
  }
  return out;
}

/** „lieber Dienstagabend?“ – für Dates, deren Ort am gewünschten Tag sicher zu hat. */
const altDayLabel = (iso, daytime) => `lieber ${whenLabel(iso, daytime).replace(/^(Heute|Morgen|Übermorgen)\b/, (w) => w.toLowerCase())}?`;
function heroCard(i) {
  favRegistry.set(i.id, i);
  const nearMin = i.travel?.find((x) => x.mode === (i.km < 1.5 ? 'walking' : 'driving'))?.min ?? Infinity;
  const tag = i.event ? 'Veranstaltung' : i.generated && i.km != null && (i.km <= 5 || nearMin <= 10) ? 'In eurer Nähe' : '';
  // Begründung – jede höchstens einmal, damit nicht überall dasselbe steht
  let why = learnScore(i, { date: feedDate(), weather: discover.feedWeather }).reason;
  if (!why || shownWhy.has(why)) {
    const prefMoods = preferredMoods();
    const m = i.moods?.[0];
    why = m && prefMoods.includes(m) ? `Passt zu eurer Vorliebe: ${moodLabel(m)}` : '';
    if (shownWhy.has(why)) why = '';
  }
  if (why) shownWhy.add(why);
  if (!hasPhoto(i)) {
    return `
    <article class="hero-card compact" data-open-idea="${esc(i.id)}" role="button" tabindex="0">
      <div class="hc-body">
        <div class="hc-head"><span class="reco-ico" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span><h3>${esc(i.title)}${i.altDay ? ` <span class="hc-alt">· ${esc(altDayLabel(i.altDay, feedFilter.daytime))}</span>` : ''}</h3>${favBtn(i)}</div>
        ${tag ? `<span class="hc-tag">${tag}</span>` : ''}
        ${i.subtitle ? `<p class="hc-places">${icon('pin')}${esc(i.subtitle)}</p>` : ''}
        <p class="hc-teaser">${esc(i.teaser ?? '')}</p>
        <p class="hc-meta">${ideaMeta(i).map(esc).join(' · ')}</p>
        ${why ? `<p class="hc-why">${icon('sparkle')}${esc(why)}</p>` : ''}
      </div>
    </article>`;
  }
  return `
    <article class="hero-card" data-open-idea="${esc(i.id)}" role="button" tabindex="0">
      ${thumb(ideaImg(i), i.emoji ?? '💡', 'cover', ideaJobFor(i), i)}
      ${tag ? `<span class="hc-tag">${tag}</span>` : ''}
      ${favBtn(i, 'fav-pos')}
      <div class="hc-body">
        <h3>${esc(i.title)}${i.altDay ? ` <span class="hc-alt">· ${esc(altDayLabel(i.altDay, feedFilter.daytime))}</span>` : ''}</h3>
        ${i.subtitle ? `<p class="hc-places">${icon('pin')}${esc(i.subtitle)}</p>` : ''}
        <p class="hc-teaser">${esc(i.teaser ?? '')}</p>
        <p class="hc-meta">${ideaMeta(i).map(esc).join(' · ')}</p>
        ${why ? `<p class="hc-why">${icon('sparkle')}${esc(why)}</p>` : ''}
      </div>
    </article>`;
}

/** Kompakte Zeile in der Ideen-Liste. */
function ideaRow(i) {
  favRegistry.set(i.id, i);
  return `
    <article class="idea-row" data-open-idea="${esc(i.id)}" role="button" tabindex="0">
      ${thumb(ideaImg(i), i.emoji ?? '💡', 'row', ideaJobFor(i), i)}
      <div class="grow">
        <h3>${esc(i.title)}</h3>
        <p class="clamp muted small">${esc(i.subtitle ?? i.teaser ?? '')}</p>
        <p class="ir-meta">${ideaMeta(i).map(esc).join(' · ')}</p>
      </div>
      ${favBtn(i)}
    </article>`;
}

/** Kleine Karte im Karussell. */
function miniCard(i, opt = {}) {
  favRegistry.set(i.id, i);
  const title = opt.title ?? i.title;
  const meta = opt.meta ?? ideaMeta(i).slice(0, 2);
  if (!hasPhoto(i)) {
    return `
    <article class="mini-card compact" data-open-idea="${esc(i.id)}" role="button" tabindex="0">
      <div class="mc-body"><span class="reco-ico" aria-hidden="true">${glyph(i.emoji ?? '💡')}</span><h3>${esc(title)}</h3><p class="ir-meta">${meta.map(esc).join(' · ')}</p>${opt.chip ? `<span class="fe2-chip">${esc(opt.chip)}</span>` : ''}</div>
    </article>`;
  }
  return `
    <article class="mini-card" data-open-idea="${esc(i.id)}" role="button" tabindex="0">
      ${thumb(ideaImg(i), i.emoji ?? '💡', 'cover', ideaJobFor(i), i)}
      <div class="mc-body"><h3>${esc(title)}</h3><p class="ir-meta">${meta.map(esc).join(' · ')}</p>${opt.chip ? `<span class="fe2-chip">${esc(opt.chip)}</span>` : ''}</div>
    </article>`;
}

/** Kacheln: was es im Umkreis gibt. */
function areaTiles() {
  const c = discoverCenter();
  const r = feedRadiusKm();
  if (!c || !r || store.inArtifact()) return '';
  const a = getArea(c, r);
  const pr = areaProgress();
  const counts = a ? Object.keys(AREA_LABELS).filter((id) => a.cats[id]?.length).map((id) => [id, a.cats[id].length]) : [];
  if (!counts.length && !pr) return '';
  return `
    <section class="stack">
      ${secHead(`Bei euch in der Nähe`, '<button type="button" class="linkish small" data-dtab="orte">Alle Orte</button>')}
      ${pr ? `<p class="muted small"><span class="spinner tiny"></span> <span id="area-progress">Datewell erkundet eure Umgebung … (${pr.done}/${pr.total})</span></p>` : ''}
      ${counts.length ? `<div class="cat-row">${counts.map(([id, n]) => `<button type="button" class="cat-tile" data-area-cat="${id}">${glyph(categoryById(id)?.emoji ?? '📍')}<strong>${n >= 15 ? '15+' : n}</strong><span>${esc(AREA_LABELS[id])}</span></button>`).join('')}</div>` : ''}
    </section>`;
}

/** Bewertung anderer Paare für ein Date mit demselben Hauptort (aus der Community). */
function communityRatingFor(i) {
  const names = new Set((i.steps ?? []).map((s) => s.place?.name).filter(Boolean).map(norm));
  if (!names.size || !discover.community) return null;
  let sum = 0;
  let n = 0;
  for (const r of discover.community) {
    if (!r.rating_count) continue;
    if ((r.idea.steps ?? []).some((s) => s.place?.name && names.has(norm(s.place.name)))) {
      sum += Number(r.avg_stars) * r.rating_count;
      n += r.rating_count;
    }
  }
  return n ? { avg: (sum / n).toFixed(1).replace('.', ','), count: n } : null;
}

/** Zusatzangaben für selbst erstellte Dates: Weg, Preis, Bewertungen, Links. */
function genExtras(i) {
  if (!i.generated) return '';
  const r = communityRatingFor(i);
  const mp = i.mainPlace ?? i.steps?.find((s) => s.place?.lat != null)?.place;
  const g = mp ? encodeURIComponent(`${mp.name} ${mp.street ?? ''} ${mp.city ?? ''}`.trim()) : '';
  const facts = [i.eventWhenText, i.km != null ? travelLine(i) : '', i.priceText, r ? `★ ${r.avg} von ${r.count} ${r.count === 1 ? 'Bewertung' : 'Bewertungen'} anderer Paare` : ''].filter(Boolean);
  const places = (i.steps ?? []).map((s) => s.place).filter((p) => p?.lat != null);
  return `
    ${facts.length ? `<p class="gen-meta">${facts.map(esc).join(' · ')}</p>` : ''}
    <div class="links">
      ${mp?.lat != null ? `<a class="link" href="https://www.google.com/maps/dir/?api=1&destination=${mp.lat},${mp.lon}" target="_blank" rel="noopener">Route${icon('external')}</a>
      <a class="link" href="https://www.google.com/maps/search/?api=1&query=${g}" target="_blank" rel="noopener">Bewertungen bei Google Maps ansehen${icon('external')}</a>` : ''}
      ${i.ticketUrl ? `<a class="link" href="${esc(i.ticketUrl)}" target="_blank" rel="noopener">Tickets${icon('external')}</a>` : ''}
    </div>`;
}

/** Vorlieben beider Personen + gewählte Stimmung. */
function preferredMoods() {
  const prefs = S().settings.prefs ?? {};
  const moods = [...(prefs.a?.moods ?? []), ...(prefs.b?.moods ?? [])];
  if (feedFilter.mood) moods.push(feedFilter.mood, feedFilter.mood);
  return moods;
}

async function loadGenerated() {
  const d = discover;
  const center = discoverCenter();
  if (!center) return;
  d.genLoading = true;
  try {
    if (d.feedWeatherFor !== `${feedDate()}|${feedFilter.daytime}`) d.feedWeather = null;
    if (!d.feedWeather) {
      d.feedWeather = await getWeather(center, feedDate(), feedFilter.daytime).catch(() => ({ known: false }));
      d.feedWeatherFor = `${feedDate()}|${feedFilter.daytime}`;
    }
    const prefPlace = feedFilter.place || null;
    const budget = budgetVal(feedFilter.budget ?? L().lastSearch.budget ?? 200);
    d.genError = null;
    const area = currentArea();
    const all = await generateLocalDates({ center, radiusKm: feedFilter.radiusKm || 15, daytime: feedFilter.daytime, date: feedDate(), moods: preferredMoods(), weather: d.feedWeather, place: prefPlace, count: 6, budget, groups: area?.done ? area.cats : null });
    const fits = all.filter((i) => i.cost <= budget * 1.2);
    // Lieber etwas über Budget zeigen als gar nichts
    d.gen = (fits.length ? fits : [...all].sort((a, b) => a.cost - b.cost)).slice(0, 4);
    d.genOverBudget = !fits.length && all.length > 0;
    d.gen.forEach((i) => tempIdeas.set(i.id, i));
  } catch (e) {
    d.gen = [];
    d.genError = e.message || 'Ortssuche gerade nicht erreichbar.';
  }
  d.genLoading = false;
  if (current.name === 'entdecken') render();
}

async function loadEvents() {
  const d = discover;
  const center = discoverCenter();
  d.eventsLoading = true;
  d.eventsError = null;
  try {
    const from = isoDate(today());
    const to = isoDate(addDays(today(), 14));
    const evs = await fetchEvents({ center, radiusKm: Math.max(feedFilter.radiusKm || 15, 10), from, to });
    d.events = evs.map((ev) => ({ ...ideaFromEvent(ev), eventWhenText: eventWhen(ev) }));
    d.events.forEach((i) => tempIdeas.set(i.id, i));
  } catch (e) {
    d.events = [];
    d.eventsError = e.message;
  }
  d.eventsLoading = false;
  if (current.name === 'entdecken') render();
}

function renderForYou(head) {
  const d = discover;
  // Zuletzt gewählten Umkreis übernehmen (auch nach dem Neuladen)
  if (!feedFilter.radiusInit) {
    feedFilter.radiusInit = true;
    if (L().lastSearch?.radiusKm != null) feedFilter.radiusKm = L().lastSearch.radiusKm;
  }
  const center = discoverCenter();
  if (!center && !d.autoLocTried && !store.inArtifact()) {
    d.autoLocTried = true;
    useGps().then(() => {
      d.near = null;
      d.feed = null;
      if (current.name === 'entdecken') render();
    }).catch(() => {});
  }
  kickArea();
  if (!d.feed && !d.feedLoading) loadFeed();
  if (center && !d.gen && !d.genLoading && !store.inArtifact() && feedFilter.radiusKm !== 0) loadGenerated();
  if (center && eventsAvailable() && !d.events && !d.eventsLoading && !store.inArtifact()) loadEvents();
  // Persönliche Empfehlungen erst, wenn ihr schon Dates bewertet habt
  const rated = S().dates.filter((x) => Object.values(x.ratings ?? {}).some((v) => v > 0)).length >= 3;
  const recos = rated ? recommend(S().dates.map(fullPlanOrMeta), 3, { date: feedDate(), weather: discover.feedWeather }) : [];
  const season = recos.length ? null : seasonalPicks(feedDate());
  const topCommunity = (d.community ?? []).filter((r) => r.rating_count).sort((a, b) => b.avg_stars - a.avg_stars).slice(0, 3);
  if (community.api && !d.community && !d.cLoading) loadCommunity();
  const w = d.feedWeather;
  const budget = feedFilter.budget ?? L().lastSearch.budget ?? 60;
  const f = feedFilter;

  // Ein gemeinsamer Bereich: Dates aus echten Orten in der Nähe und passende Ideen, abwechselnd
  const heroes = [];
  // Zwei Arten: fertige Pläne (alle Zeiten sicher) und Ideen zum Selbstplanen (Zeiten unsicher)
  // Am gewünschten Tag sicher zu → mit Verschiebe-Vorschlag (nicht „zum Selbstplanen“)
  const genSure = (d.gen ?? []).filter((g) => !g.altDay && (g.hoursSure !== false || g.program));
  const genShift = (d.gen ?? []).filter((g) => g.altDay && (g.hoursSure !== false || g.program));
  const genOpen = (d.gen ?? []).filter((g) => !g.altDay && g.hoursSure === false && !g.program);
  const genDone = center && f.radiusKm !== 0 && !store.inArtifact() && d.gen && !d.genLoading && !d.genError;
  const emptyNow = genDone && !genSure.length;
  const gq = [...genSure, ...genShift];
  const fq = [...(d.feed ?? [])];
  // Nichts Fertiges offen: zuerst Ideen für zuhause, die verschobenen Pläne danach
  if (emptyNow) fq.sort((a, b) => (a.reach === 0 ? 0 : 1) - (b.reach === 0 ? 0 : 1));
  while (gq.length || fq.length) {
    if (emptyNow) {
      if (fq.length) heroes.push(fq.shift());
      if (gq.length) heroes.push(gq.shift());
      continue;
    }
    if (gq.length) heroes.push(gq.shift());
    if (fq.length) heroes.push(fq.shift());
  }
  const nextDay = genShift.map((g) => g.altDay).sort()[0];
  heroes.splice(0, heroes.length, ...varyOrder(heroes));
  heroes.splice(2, 0, ...(d.events ?? []).slice(0, 2));
  const genBusy = center && f.radiusKm !== 0 && !store.inArtifact() && d.genLoading && !d.gen;
  const allBusy = (d.feedLoading && !d.feed) && (genBusy || !center);
  const ctxParts = [center?.name ?? 'Standort wählen', f.radiusKm === 0 ? 'Zuhause' : `${f.radiusKm} km`];
  const extras = [f.mood ? moodLabel(f.mood) : '', f.place === 'drinnen' ? 'Drinnen' : f.place === 'draußen' ? 'Draußen' : '', f.duration ? durLabel(f.duration) : ''].filter(Boolean);

  const filterPanel = `
    <section class="panel form filter-panel" ${f.open ? '' : 'hidden'}>
      <div class="field"><span class="label">Standort</span>
        ${locField('ff-city', center ? { name: center.name, sub: center.gps ? 'Aktueller Standort' : S().settings.geo?.sub ?? '' } : null)}
      </div>
      <div class="field"><span class="label">Tageszeit</span>${chips('ff-daytime', [['tag', 'Tagsüber', 'sun'], ['abend', 'Abends', 'moon']], f.daytime, 'seg')}</div>
      <div class="field">
        <div class="label-row"><span class="label">Budget für euch beide</span><output id="ff-budget-out" class="budget-out">${budgetLabel(budget)}</output></div>
        <input type="range" id="ff-budget" min="0" max="200" step="5" value="${budget}" aria-label="Budget in Euro">
      </div>
      <div class="field"><span class="label">Stimmung</span>${chips('ff-mood', [['', 'Alle'], ...MOODS.map(([v, l]) => [v, l])], f.mood)}</div>
      <div class="field"><span class="label">Drinnen oder draußen</span>${chips('ff-place', [['', 'Beides'], ['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun']], f.place, 'seg')}</div>
      <div class="field"><span class="label">Wie weit?</span>${radiusChips('ff-reach', f.radiusKm, { home: true })}</div>
      <div class="field"><span class="label">Wie lange soll das Date dauern?</span>${chips('ff-dur', DUR_OPTS, String(f.duration ?? ''))}<small class="muted">Datewell verteilt die Zeit auf die Stationen und rechnet die Wege mit ein.</small></div>
      <button type="button" class="btn primary" id="ff-apply">Anwenden</button>
    </section>`;
  shownWhy.clear();
  root.innerHTML = FE2 ? forYou2HTML({ head, filterPanel, heroes, genOpen, emptyNow, allBusy, w, f, center }) : `
    ${head}
    <button type="button" class="ctx-strip" data-ftoggle aria-expanded="${f.open}">
      <span class="ctx-main">${icon('pin')}<span>${ctxParts.map(esc).join(' · ')}</span></span>
      ${w?.known ? `<span class="ctx-weather">${icon(weatherGlyph(w) === 'sun' && f.daytime === 'abend' ? 'moon' : weatherGlyph(w))}${w.temp != null ? `${w.temp}°` : ''}</span>` : ''}
      <span class="ctx-filter">${icon('sliders')}${extras.length ? `<b>${extras.length}</b>` : ''}</span>
    </button>
    ${extras.length ? `<p class="ctx-extras">${extras.map(esc).join(' · ')}${w?.wet ? ' · bei Regen nur drinnen' : ''}</p>` : w?.wet ? '<p class="ctx-extras">Regen angesagt – Ideen für drinnen</p>' : ''}
    ${filterPanel}

    <section class="stack">
      ${secHead(whenLabel(feedDate(), f.daytime), f.day ? `<button type="button" class="linkish small" id="feed-today">Zurück zu heute</button>` : heroes.length ? `<button type="button" class="linkish small" id="mix-all">${icon('dice')}Neu mischen</button>` : '')}
      ${emptyNow ? `<div class="empty-now">
        <p class="small">${esc(whenLabel(feedDate(), f.daytime))} ist nichts sicher geöffnet.</p>
        <div class="row wrap" style="gap:8px"><button type="button" class="btn sm soft" id="feed-home">${icon('home')}Ideen für zuhause</button>
        ${nextDay ? `<button type="button" class="btn sm soft" data-feed-day="${esc(nextDay)}">${icon('calendar')}Fertige Pläne ${esc(relDay(nextDay) ? `für ${relDay(nextDay).toLowerCase()}` : `am ${fmtDate(nextDay, { weekday: 'long' })}`)} ansehen</button>` : ''}</div>
      </div>` : ''}
      ${heroes.length && myRole() && partnerJoined() ? `<button type="button" class="match-inline" id="start-match"${lockAttr()} data-pair-lock-text="Beim Date-Match wischt ihr beide und seht, worauf ihr gemeinsam Lust habt.">${icon('heart')}<span><strong>Date-Match</strong> · Gemeinsam wischen – findet heraus, worauf ihr beide Lust habt</span>${icon('right')}</button>` : ''}
      ${allBusy && !heroes.length ? `<div class="hero-row">${skeletons(2, 'hero')}</div>`
        : heroes.length ? `<div class="hero-row">${heroes.map(heroCard).join('')}</div>${genBusy ? '<p class="muted small"><span class="spinner tiny"></span> Stelle zusätzlich Dates aus euren Orten zusammen …</p>' : ''}`
          : '<p class="muted">Gerade passt nichts – lockert die Filter oben.</p>'}
      ${d.genError ? `<p class="muted small">Die Kartendaten sind gerade nicht erreichbar. <button type="button" class="linkish small" id="gen-retry">Nochmal versuchen</button></p>` : ''}
    </section>
    ${genOpen.length ? `
    <section class="stack">
      ${secHead('Zum Selbstplanen')}
      <p class="muted small">Schöne Orte in eurer Nähe – ohne sichere Öffnungszeiten. Bitte vorher kurz prüfen.</p>
      <div class="mini-row">${genOpen.map((g) => miniCard(g, g.mainPlace?.name && !g.subtitle?.includes(' · ') ? { title: g.mainPlace.name, meta: [g.title, ...ideaMeta(g).slice(0, 1)] } : {})).join('')}</div>` : '<section hidden>'}
    </section>

    ${f.radiusKm !== 0 ? areaTiles() : ''}

    ${recos.length ? `
    <section class="stack">
      ${secHead('Weil es euch gefallen hat')}
      <div class="mini-row">${recos.map(({ idea }) => miniCard(idea)).join('')}</div>
    </section>` : season?.list.length ? `
    <section class="stack">
      ${secHead(season.title)}
      <div class="mini-row">${season.list.map(miniCard).join('')}</div>
    </section>` : ''}

    ${topCommunity.length ? `
    <section class="stack">
      ${secHead('Beliebt bei anderen Paaren', '<button type="button" class="linkish small" data-dtab="community">Alle</button>')}
      <div class="mini-row">${topCommunity.map((r) => miniCard(communityIdea(r))).join('')}</div>
    </section>` : ''}
    ${(d.gen ?? []).length || (d.events ?? []).length || getArea(discoverCenter() ?? { lat: 0, lon: 0 }, feedRadiusKm()) ? osmCredit('Orte in eurer Nähe') : ''}`;

  bindDiscoverTabs();
  on('[data-area-cat]', 'click', (_, el) => {
    d.tab = 'orte';
    d.cat = el.dataset.areaCat;
    d.results = null;
    render(true);
  });
  $('#start-match')?.addEventListener('click', (e) => startMatch(e.currentTarget));
  on('[data-open-idea]', 'click', (e, el) => {
    if (e.target.closest('[data-fav]')) return;
    const idea = favRegistry.get(el.dataset.openIdea) ?? ideaById(el.dataset.openIdea);
    if (idea) planIdeaNow(idea, el);
  });
  // Anderer Tag für die fertigen Pläne – und zurück zu heute
  const setDay = (iso) => {
    f.day = iso;
    d.feedWeather = null;
    d.feed = null;
    d.gen = null;
    d.events = null;
    render(true);
  };
  on('[data-feed-day]', 'click', (_, el) => setDay(el.dataset.feedDay));
  $('#feed-today')?.addEventListener('click', () => setDay(null));
  $('#feed-home')?.addEventListener('click', () => {
    f.radiusKm = 0; // „Zuhause“
    d.feed = null;
    render(true);
  });
  $('#gen-retry')?.addEventListener('click', () => {
    d.gen = null;
    d.genError = null;
    render();
  });
  $('#gen-more')?.addEventListener('click', () => {
    d.gen = null;
    render();
  });
  const refresh = () => {
    d.feed = null;
    d.gen = null;
    d.events = null;
    d.near = null;
    d.nearError = null;
    render();
  };
  on('[data-ftoggle]', 'click', () => {
    f.open = !f.open;
    $('.filter-panel').hidden = !f.open;
  });
  const panel = $('.filter-panel');
  bindChips(panel, 'ff-daytime', (v) => (f.daytime = v));
  bindChips(panel, 'ff-mood', (v) => (f.mood = v));
  bindChips(panel, 'ff-place', (v) => (f.place = v));
  bindRadius(panel, 'ff-reach', (km) => {
    f.radiusKm = km;
    L().lastSearch = { ...L().lastSearch, radiusKm: km };
    store.saveLocal();
  });
  bindChips(panel, 'ff-dur', (v) => (f.duration = v ? Number(v) : null));
  $('#ff-budget').addEventListener('input', (e) => {
    f.budget = Number(e.target.value);
    $('#ff-budget-out').textContent = budgetLabel(f.budget);
  });
  let pickedLoc = null;
  bindLocField('ff-city', (g) => (pickedLoc = g));
  $('#ff-apply').addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      if (pickedLoc) setHome(pickedLoc);
      else {
        // Nur getippt, nichts gewählt: besten Treffer nehmen
        const city = $('#ff-city').value.trim();
        if (city && city !== center?.name) {
          const best = (await geocodeList(city).catch(() => []))[0];
          if (best) setHome(best);
        }
      }
    });
    f.open = false;
    refresh();
  });
  $('#mix-all')?.addEventListener('click', async (e) => {
    rememberSkips([...(d.gen ?? []), ...(d.feed ?? [])]);
    await withBusy(e.currentTarget, async () => {
      const shown = new Set((d.feed ?? []).map((i) => i.id));
      const res = await suggest(d.feedCtx, d.feedWeather, { count: 4, exclude: shown, dates: S().dates.map(fullPlanOrMeta) });
      d.feed = res.ideas;
      d.gen = null; // neue Kombinationen aus euren Orten
    });
    render();
  });
  $('#feed-more')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      const shown = new Set(d.feed.map((i) => i.id));
      const res = await suggest(d.feedCtx, d.feedWeather, { count: 4, exclude: shown, dates: S().dates.map(fullPlanOrMeta) });
      d.feed = res.ideas;
    });
    render();
  });
  on('[data-feed-plan]', 'click', (_, el) => {
    const idea = favRegistry.get(el.dataset.feedPlan) ?? ideaById(el.dataset.feedPlan);
    if (idea) planIdeaNow(idea, el);
  });
  on('[data-open-place]', 'click', (_, el) => (session.ortBack = null, go('ort', el.dataset.openPlace)));
  if (FE2) bindForYou2(heroes);
}

/* ================================================================ Entdecken: Gemerkt */

function renderSaved(head) {
  const favs = [...S().favorites].sort((a, b) => b.at - a.at);
  const custom = S().ideas;
  const favIdeas = favs.map((f) => ({ f, idea: f.idea ?? ideaById(f.ideaId) })).filter((x) => x.idea);
  // Zurückgezogene Community-Ideen bleiben gemerkt, sind aber nicht mehr verfügbar
  const needFeed = community.api && favIdeas.some(({ idea }) => idea.communityId);
  if (needFeed && !discover.community && !discover.cLoading) loadCommunity().then(() => current.name === 'entdecken' && discover.tab === 'gemerkt' && render());
  const gone = (idea) => !!(idea.communityId && discover.community && !discover.community.some((r) => r.id === idea.communityId));
  root.innerHTML = `
    ${head}
    ${FE2 && favIdeas.filter(({ idea }) => !gone(idea)).length >= 3 ? `<button type="button" class="btn big shuffle-btn" id="shuffle-favs">${icon('dice')}Lasst den Zufall entscheiden</button>` : ''}
    <section class="stack">
      ${FE2 && !favIdeas.length ? '' : '<h2 class="section-title">Favoriten</h2>'}
      ${favIdeas.length ? favIdeas.map(({ f, idea }) => `
        <article class="feed-card">
          ${ideaThumb(idea, 'sq big')}
          <div class="grow">
            <div class="row between top"><h3>${esc(idea.title)}</h3>${favBtn(idea)}</div>
            <p class="muted small">${fmtEuro(idea.cost ?? 0)} · ${fmtDuration(ideaTotalMin(idea))} · gemerkt von ${f.by === myRole() ? 'dir' : esc(nameOf(f.by))}</p>
            ${gone(idea) ? '<span class="tag">Nicht mehr verfügbar</span>' : `<button class="btn sm primary" data-feed-plan="${esc(idea.id)}">${icon('sparkle')}Planen</button>`}
          </div>
        </article>`).join('') : FE2 ? emptyArch({ tone: 'butter', ic: 'heart', title: 'Noch nichts gemerkt', line: 'das Herz ist geduldig', text: `Tippt bei einer Idee oder einem Ort auf ${icon('heart', 'inline')}. Was ihr beide mögt, schlägt Datewell öfter vor.`, btn: '<button type="button" class="btn primary" data-ea-discover>Ideen entdecken</button>' }) : `<p class="muted">Tippe bei einer Idee, einem Ort oder einer Community-Idee auf ${icon('heart', 'inline')}, um sie für später zu speichern. Favoriten kommen auch bei Vorschlägen bevorzugt vor.</p>`}
    </section>
    <section class="stack">
      <div class="row between"><h2 class="section-title">Eigene Ideen</h2>${FE2 && !custom.length ? '' : `<button class="btn sm soft" data-go="idee">${icon('plus')}Neue Idee</button>`}</div>
      ${custom.length ? `<div class="list-card">${custom.map((i) => `
        <div class="date-item static">
          ${ideaThumb(i, 'sq')}
          <span class="grow"><strong>${esc(i.title)}</strong><small class="muted">${[i.place === 'drinnen' ? 'Drinnen' : 'Draußen', fmtEuro(i.cost), fmtDuration(ideaTotalMin(i))].filter(Boolean).join(' · ')}${(i.moods ?? []).length ? ` · ${i.moods.map(moodLabel).join(', ')}` : ''}</small></span>
          ${FE2 ? `<button class="icon-btn small" data-idea-more="${i.id}" aria-label="Mehr"><span class="dots3" aria-hidden="true">•••</span></button>` : `<button class="icon-btn small" data-feed-plan="${i.id}" aria-label="Planen">${icon('sparkle')}</button>
          ${community.api ? (i.communityId ? `<button class="btn sm ghost" data-unshare-idea="${i.id}">Nicht mehr teilen</button>` : `<button class="icon-btn small" data-share-idea="${i.id}" aria-label="Mit der Community teilen">${icon('share')}</button>`) : ''}
          <button class="icon-btn small" data-del-idea="${i.id}" aria-label="Löschen">${icon('trash')}</button>`}
        </div>`).join('')}</div>` : FE2 ? emptyArch({ tone: 'rose', ic: 'sparkle', title: 'Eure erste eigene Idee', line: 'nur ihr kennt sie', text: 'Eigene Ideen erscheinen auch bei den Vorschlägen, wenn sie zu Budget, Wetter und Stimmung passen.', btn: '<button type="button" class="btn primary" data-go="idee">Neue Idee</button>' }) : '<p class="muted">Eigene Ideen erscheinen auch bei den Vorschlägen, wenn sie zu Budget, Wetter und Stimmung passen.</p>'}
    </section>`;

  bindDiscoverTabs();
  on('[data-ea-discover]', 'click', () => {
    discover.tab = 'fuereuch';
    render();
    scrollTo(0, 0);
  });
  $('#shuffle-favs')?.addEventListener('click', () => openShuffle(favIdeas.filter(({ idea }) => !gone(idea)).map(({ idea }) => idea)));
  on('[data-go]', 'click', (_, el) => go(el.dataset.go));
  on('[data-feed-plan]', 'click', (_, el) => {
    const idea = favRegistry.get(el.dataset.feedPlan) ?? ideaById(el.dataset.feedPlan);
    if (idea) planIdeaNow(idea, el);
  });
  on('[data-idea-more]', 'click', (_, el) => {
    const i = S().ideas.find((x) => x.id === el.dataset.ideaMore);
    if (!i) return;
    openSheet(i.title, `
      <button type="button" class="btn big primary" data-m="plan">${icon('sparkle')}Planen</button>
      ${community.api ? `<button type="button" class="btn big" data-m="share">${icon('share')}${i.communityId ? 'Nicht mehr teilen' : 'Mit der Community teilen'}</button>` : ''}
      <button type="button" class="btn big danger" data-m="del">${icon('trash')}Löschen</button>`, (sh) => {
      sh.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
        closeSheet();
        const m = b.dataset.m;
        const t = document.createElement('button');
        t.dataset[m === 'plan' ? 'feedPlan' : m === 'del' ? 'delIdea' : i.communityId ? 'unshareIdea' : 'shareIdea'] = i.id;
        t.hidden = true;
        root.append(t);
        t.click();
        t.remove();
      }));
    });
  });
  on('[data-del-idea]', 'click', (_, el) => {
    store.update((s) => (s.ideas = s.ideas.filter((i) => i.id !== el.dataset.delIdea)));
    render();
  });
  on('[data-share-idea]', 'click', (_, el) => go('teilen', `idea:${el.dataset.shareIdea}`));
  on('[data-unshare-idea]', 'click', async (_, el) => {
    const i = S().ideas.find((x) => x.id === el.dataset.unshareIdea);
    if (!i?.communityId) return;
    await withBusy(el, async () => {
      try {
        await community.api.remove(i.communityId);
        store.update((st) => delete st.ideas.find((x) => x.id === i.id).communityId);
        discover.community = null;
        toast('Nicht mehr geteilt');
        render();
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

/* ================================================================ Eigene Idee */

const EMOJIS = ['💡', '🍷', '🍝', '☕', '🎬', '🏛️', '🎶', '🎭', '🎮', '🌲', '🥾', '🌃', '📸', '📚', '🎁', '✨'];

RENDER.idee = () => {
  const draft = { emoji: '💡', place: 'drinnen', times: 'beides', reach: 1 };
  root.innerHTML = `
    ${topbar({ title: 'Eigene Idee', sub: 'Erscheint bei euren Vorschlägen, wenn Budget, Wetter und Stimmung passen.', back: ['entdecken', '', 'Entdecken'] })}
    <form class="panel form" id="idea-form" novalidate>
      <div class="field"><label class="label" for="i-title">Titel</label><input class="input" id="i-title" required maxlength="60" placeholder="z. B. Picknick am Lieblingssee"></div>
      <div class="field"><span class="label">Symbol</span>${chips('emoji', EMOJIS.map((e) => [e, glyph(e)]), draft.emoji, 'emoji-chips')}</div>
      <div class="field"><label class="label" for="i-teaser">Beschreibung</label><input class="input" id="i-teaser" maxlength="120" placeholder="Ein Satz, worum es geht"></div>
      <div class="field"><span class="label">Wo?</span>${chips('place', [['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun']], draft.place, 'seg')}</div>
      <div class="field"><span class="label">Tageszeit</span>${chips('times', [['tag', 'Tagsüber'], ['abend', 'Abends'], ['beides', 'Beides']], draft.times, 'seg')}</div>
      <div class="field"><span class="label">Wie weit?</span>${chips('reach', [[0, 'Zuhause'], [1, 'In der Stadt'], [2, 'Ausflug']], draft.reach, 'seg')}</div>
      <div class="field"><span class="label">Stimmung (mehrere möglich)</span><div class="chips" id="i-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="false">${l}</button>`).join('')}</div></div>
      <div class="row gap">
        <div class="field grow"><label class="label" for="i-cost">Kosten für beide (€)</label><input class="input" id="i-cost" type="number" min="0" max="999" inputmode="numeric" value="20"></div>
        <div class="field grow"><label class="label" for="i-start">Startzeit (optional)</label><input class="input" id="i-start" type="time"></div>
      </div>
      <div class="field">
        <label class="label" for="i-steps">Ablauf</label>
        <textarea class="input" id="i-steps" rows="4" placeholder="Eine Station pro Zeile, mit Minuten:&#10;Picknick am See 120&#10;Sonnenuntergang 45"></textarea>
        <small class="muted">Ohne Minutenangabe rechnet die App mit 60 Minuten.</small>
      </div>
      <div class="field"><label class="label" for="i-link">Link oder Ort (optional)</label><input class="input" id="i-link" placeholder="https://… oder Suchbegriff für die Karte"></div>
      ${community.api ? '<label class="switch"><input type="checkbox" id="i-share"><span><strong>Mit der Community teilen</strong><br><small class="muted">Andere Paare sehen deine Idee mit Anzeigenamen und Stadt. Eure Namen und Fotos von euch bleiben privat.</small></span></label>' : ''}
      <button class="btn primary big" type="submit">${icon('check')}Idee speichern</button>
    </form>`;

  bindBack();
  const form = $('#idea-form');
  bindChips(form, 'emoji', (v) => (draft.emoji = v));
  bindChips(form, 'place', (v) => (draft.place = v));
  bindChips(form, 'times', (v) => (draft.times = v));
  bindChips(form, 'reach', (v) => (draft.reach = Number(v)));
  const moods = new Set();
  $('#i-moods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    moods.has(b.dataset.m) ? moods.delete(b.dataset.m) : moods.add(b.dataset.m);
    b.setAttribute('aria-pressed', String(moods.has(b.dataset.m)));
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#i-title').value.trim();
    if (!title) {
      toast('Bitte einen Titel eintragen');
      return $('#i-title').focus();
    }
    const link = $('#i-link').value.trim();
    const isUrl = /^https?:\/\//.test(link);
    let steps = $('#i-steps').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(.*?)[\s,–-]*(\d{1,3})\s*(min\.?|minuten)?$/i);
      return m && m[1] ? { t: m[1].trim(), min: Math.max(10, Number(m[2])) } : { t: l, min: 60 };
    });
    if (!steps.length) steps = [{ t: title, min: 120 }];
    if (link) steps[0] = { ...steps[0], ...(isUrl ? { url: link } : { q: link }) };
    const times = draft.times === 'beides' ? ['tag', 'abend'] : [draft.times];
    const start = $('#i-start').value;
    const idea = {
      id: `eigen-${uid()}`,
      title,
      emoji: draft.emoji,
      teaser: $('#i-teaser').value.trim() || 'Eure eigene Idee',
      place: draft.place,
      cost: Math.max(0, Math.round(Number($('#i-cost').value) || 0)),
      reach: draft.reach,
      times,
      moods: [...moods],
      steps,
      ...(start ? { start: Object.fromEntries(times.map((t) => [t, start])) } : {}),
      custom: true,
      createdBy: myRole(),
      createdAt: Date.now(),
    };
    store.update((s) => s.ideas.push(idea));
    toast('Idee gespeichert');
    discover.tab = 'gemerkt';
    if ($('#i-share')?.checked) return go('teilen', `idea:${idea.id}`, { replace: true });
    go('entdecken');
  });
};

/** Für das Geschmacksprofil: voller Plan, wenn sichtbar, sonst nur Metadaten. */
function fullPlanOrMeta(d) {
  return fullPlan(d) ?? d;
}

/** Dauer kurz für kleine Karten: „2 Std.“, „halber Tag“, „ganzer Tag“. */
const shortDur = (min) => (min >= 420 ? 'ganzer Tag' : min >= 270 ? 'halber Tag' : fmtDuration(min).replace('ca. ', ''));

/** Wetter für heute Abend am Zuhause-Ort – einmal pro Sitzung im Hintergrund laden. */
function homeWeather() {
  if (discover.feedWeather?.known) return discover.feedWeather;
  if (session.homeWx === undefined) {
    session.homeWx = null;
    const c = discoverCenter();
    if (c && !store.inArtifact()) {
      getWeather(c, isoDate(today()), 'abend').then((w) => {
        session.homeWx = w;
        if (w?.known && current.name === 'start') render();
      }).catch(() => {});
    }
  }
  return session.homeWx;
}

function recommendationsHTML() {
  const role = myRole();
  const budget = S().settings.prefs?.[role]?.budget ?? L().lastSearch?.budget ?? null;
  const day = isoDate(today());
  const weather = homeWeather();
  const pool = recommend(S().dates.map(fullPlanOrMeta), 500, { date: day, weather }); // alle, die heute passen
  const all = pool.slice(0, 12);
  // Über dem Budget (mit 15 % Spielraum): nur, wenn sonst zu wenig passt – dann als „Etwas Besonderes“
  const over = (i) => budget != null && budget < 200 && (i.cost ?? 0) > budget * 1.15;
  const ranked = [...all.filter(({ idea }) => !over(idea)), ...all.filter(({ idea }) => over(idea))];
  // Für den ganzen Tag dieselbe Auswahl – neu nur über „Neu mischen“ oder am nächsten Tag
  const keep = L().recos;
  const byId = new Map(pool.map((x) => [x.idea.id, x]));
  let recos = keep?.day === day && keep.ids?.length && keep.ids.every((id) => byId.has(id)) ? keep.ids.map((id) => byId.get(id)) : null;
  if (!recos) {
    const skip = new Set(keep?.day === day ? keep.skip ?? [] : []);
    recos = ranked.filter(({ idea }) => !skip.has(idea.id)).slice(0, 3);
    if (recos.length < 3) recos = ranked.slice(0, 3);
    if (recos.length) {
      L().recos = { day, ids: recos.map((x) => x.idea.id), skip: [...skip] };
      store.saveLocal();
    }
  }
  if (!recos.length) return '';
  return `
    <section class="stack">
      <div class="row between"><h2 class="section-title">Für euch empfohlen</h2>${ranked.length > 3 ? `<button type="button" class="linkish small" id="reco-mix">${icon('dice')}Neu mischen</button>` : ''}</div>
      <div class="reco-row">
        ${recos.map(({ idea, reason, warm }, ri) => `
          <button class="reco ${over(idea) ? 'is-special' : ''}" data-reco="${idea.id}">
            ${ideaImg(idea) ? `<span class="reco-media">${ideaThumb(idea, 'wide reco-img')}${over(idea) ? '<span class="reco-badge">Etwas Besonderes</span>' : ''}</span>
            <strong class="reco-title">${esc(idea.title)}</strong>`
              : FE2 ? `<span class="reco-arch" style="--arch:${['var(--rose)', 'var(--butter)', '#D7E3BA'][ri % 3]}" aria-hidden="true">${glyph(idea.emoji ?? '💡')}</span><strong class="reco-title">${keepHyphenWords(idea.title)}</strong>`
              : `<span class="reco-head"><span class="reco-ico" aria-hidden="true">${glyph(idea.emoji ?? '💡')}</span><strong class="reco-title">${esc(idea.title)}</strong></span>`}
            <small class="reco-meta">${fmtEuro(idea.cost ?? 0)} · ${shortDur(ideaTotalMin(idea))}</small>
            ${over(idea) ? `<span class="mood-tag special">über eurem Budget</span>` : warm ? `<span class="mood-tag warm">${icon('snow')}Warm anziehen</span>` : idea.moods?.[0] ? `<span class="mood-tag">${icon('heart')}${esc(moodLabel((idea.moods ?? []).find((m) => reason.toLowerCase().includes(moodLabel(m).toLowerCase())) ?? idea.moods[0]))}</span>` : ''}
          </button>`).join('')}
      </div>
    </section>`;
}

/* ================================================================ Konto: Anmelden & Registrieren */

const invitePending = () => {
  const c = getConfig();
  return !!(pendingInvite()?.code || (c?.code && !c?.coupleId));
};

/* ================================================================ Intro: „Was machen wir heute?“ */

// Ohne Anmeldung spielt das Intro bei jedem Öffnen der App von vorn.
// Innerhalb einer Sitzung (z. B. Zurück aus der Anmeldung) gibt es direkt den Endzustand.
let introPlayed = false;
const introSeen = () => introPlayed;
const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** Farbe der Statusleiste (Safari, Android): auf Bordeaux hell, auf Creme dunkel. */
function setThemeColor(color) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  document.documentElement.style.setProperty('--page-top', color);
  document.documentElement.style.backgroundColor = color;
  // Statusleiste ist durchsichtig mit weißer Schrift: auf hellen Seiten liegt dahinter ein weinroter Streifen
  const light = ['#F4EEE3', '#FBF7F0', '#DFB4B5', '#F5EFC6', '#EAE1D8'].includes(String(color).toUpperCase());
  document.documentElement.style.setProperty('--sb-color', light ? '#4D0E12' : color);
}
const INTRO_BG = '#3E0911';
/** Hintergrund des hellen App-Looks (im Dunkelmodus dunkel). */
function appBg() {
  return getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#F4EEE3';
}

// [Seite, Text, Beginn des Tippens, Erscheinen] in Millisekunden ab Start – Tippzeit passend zur Länge
const COUPLE_LINES = [['l', 'Was machen wir heute?', 500, 1300], ['r', 'Keine Ahnung. Was willst du?', 2000, 3000], ['l', 'Egal. Du?', 3700, 4300]];
const DW_LINE_1 = 'Wir hätten da eine Idee.';
const DW_LINE_2 = 'Bevor ihr wieder 40 Minuten durch Serien scrollt und dann doch Pizza bestellt.';

const bubble = (side, text, cls = '') => `<div class="ib ib-${side} ${cls}">${esc(text)}</div>`;
const dwBubble = (text, cls = '', withHead = false) => `
  <div class="ib-dw ${cls}">
    ${withHead ? `<span class="dw-name">Datewell</span>` : ''}
    <div class="dw-row"><span class="dw-avatar" aria-hidden="true">${icon('rings')}</span><div class="ib ib-dwb">${text}</div></div>
  </div>`;
const typing = (side) => (side === 'dw'
  ? dwBubble('<span class="dots"><i></i><i></i><i></i></span>', 'is-typing', true)
  : `<div class="ib ib-${side} is-typing"><span class="dots"><i></i><i></i><i></i></span></div>`);

let introRun = 0; // erhöht sich bei Überspringen/Verlassen – laufende Abläufe brechen dann ab

function renderIntro() {
  document.body.classList.add('intro-screen');
  document.body.classList.remove('auth-screen');
  setThemeColor(FE2 ? '#4D0E12' : INTRO_BG);
  const animate = !introSeen() && !reducedMotion();
  root.innerHTML = FE2 ? `
    <section class="intro intro3 ${animate ? 'playing' : 'final'}" aria-label="Willkommen bei Datewell">
      <header class="in3-head v2-wave" style="--wave: var(--wein)">
        <div class="in3-top">${icon('rings', 'in3-rings')}<button type="button" class="intro-skip" ${animate ? '' : 'hidden'}>Überspringen</button></div>
        <h1 class="in3-hello">HALLO<br>IHR ZWEI.</h1>
        <p class="in3-slogan script">for the moments that matter</p>
      </header>
      <div class="intro-chat" aria-live="polite"></div>
      <div class="intro-chips" ${animate ? 'hidden' : ''}>
        <button type="button" class="ichip solid" data-intro="registrieren">Okay, überzeugt!</button>
        <button type="button" class="ichip ghost" data-intro="anmelden">Ich hab schon ein Konto</button>
      </div>
      <nav class="intro-legal"><a href="#impressum" data-legal="impressum">Impressum</a> · <a href="#datenschutz" data-legal="datenschutz">Datenschutz</a> · <a href="#agb" data-legal="agb">AGB</a></nav>
    </section>` : `
    <section class="intro ${animate ? 'playing' : 'final'}" aria-label="Willkommen bei Datewell">
      <button type="button" class="intro-skip" ${animate ? '' : 'hidden'}>Überspringen</button>
      <header class="intro-brand">
        ${icon('rings', 'intro-rings')}
        <h1 class="intro-logo">Date<i>well</i></h1>
        <p class="intro-tagline">For the moments that matter.</p>
      </header>
      <div class="intro-chat" aria-live="polite"></div>
      <div class="intro-chips" ${animate ? 'hidden' : ''}>
        <button type="button" class="ichip solid" data-intro="registrieren">Okay, überzeugt!</button>
        <button type="button" class="ichip ghost" data-intro="anmelden">Ich hab schon ein Konto</button>
      </div>
      <nav class="intro-legal"><a href="#impressum" data-legal="impressum">Impressum</a> · <a href="#datenschutz" data-legal="datenschutz">Datenschutz</a> · <a href="#agb" data-legal="agb">AGB</a></nav>
    </section>`;
  const chat = $('.intro-chat');
  const finalState = () => {
    introRun++;
    const intro = $('.intro');
    if (!intro) return;
    intro.classList.remove('playing');
    intro.classList.add('final');
    chat.innerHTML = dwBubble(esc(DW_LINE_1), 'serif', true) + dwBubble(esc(DW_LINE_2));
    $('.intro-chips').hidden = false;
    $('.intro-skip').hidden = true;
  };
  introPlayed = true;
  if (animate) {
    playIntro(chat, finalState);
  } else {
    finalState();
  }
  $('.intro-skip').addEventListener('click', finalState);
  bindLegalLinks();
  on('[data-intro]', 'click', (_, el) => leaveIntro(el.dataset.intro, el.textContent));
}

async function playIntro(chat, done) {
  const run = ++introRun;
  const t0 = performance.now();
  // Bis zum Zeitpunkt ms (ab Start) warten; false, wenn übersprungen oder verlassen
  const at = async (ms) => {
    const d = ms - (performance.now() - t0);
    if (d > 0) await new Promise((r) => setTimeout(r, d));
    return run === introRun && chat.isConnected;
  };
  const show = (el) => requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
  const add = (html) => {
    chat.insertAdjacentHTML('beforeend', html);
    const el = chat.lastElementChild;
    show(el);
    return el;
  };
  // Tipp-Blase durch die fertige Nachricht ersetzen – sanft eingeblendet
  const swap = (el, html) => {
    const tpl = document.createElement('template');
    tpl.innerHTML = html.trim();
    const n = tpl.content.firstElementChild;
    el.replaceWith(n);
    show(n);
  };
  for (const [side, text, typeAt, sayAt] of COUPLE_LINES) {
    if (!(await at(typeAt))) return;
    const t = add(typing(side));
    if (!(await at(sayAt))) return;
    swap(t, bubble(side, text, 'couple'));
  }
  // Zögern: rechts wird getippt … und wieder gelöscht
  if (!(await at(5000))) return;
  const hesitate = add(typing('r'));
  hesitate.classList.add('couple');
  if (!(await at(6200))) return;
  hesitate.classList.add('out');
  if (!(await at(6400))) return;
  hesitate.remove();
  // Datewell schaltet sich ein (die Pause davor ist der Moment der Spannung)
  let t = add(typing('dw'));
  if (!(await at(7400))) return;
  swap(t, dwBubble(esc(DW_LINE_1), 'serif', true));
  // Satz wirken lassen, dann gleichzeitig: Paar-Blasen gleiten weg, Logo erscheint, Datewell tippt weiter
  if (!(await at(8600))) return;
  chat.querySelectorAll('.couple').forEach((b) => {
    b.style.height = `${b.offsetHeight}px`;
    void b.offsetHeight;
    b.classList.add('gone');
  });
  $('.intro')?.classList.add('show-brand');
  t = add(typing('dw').replace('<span class="dw-name">Datewell</span>', ''));
  if (!(await at(9500))) return;
  chat.querySelectorAll('.couple').forEach((b) => b.remove());
  if (!(await at(9800))) return;
  swap(t, dwBubble(esc(DW_LINE_2), ''));
  if (!(await at(10400))) return;
  done();
}

/** Antwort-Chip: kurz als gesendete Blase zeigen, dann sanft zu Creme überblenden. */
async function leaveIntro(mode, text) {
  introRun++;
  const intro = $('.intro');
  if (!intro || intro.classList.contains('leaving')) return;
  const quick = reducedMotion();
  $('.intro-chips').hidden = true;
  $('.intro-chat').insertAdjacentHTML('beforeend', bubble('r', text, 'sent in'));
  if (!quick) await new Promise((r) => setTimeout(r, 550));
  intro.classList.add('leaving');
  document.body.classList.add('to-cream');
  setThemeColor(appBg());
  if (!quick) await new Promise((r) => setTimeout(r, 420));
  document.body.classList.remove('intro-screen', 'to-cream');
  auth.mode = mode;
  auth.error = '';
  auth.info = '';
  render(true);
}

RENDER.konto = () => {
  const pend = pendingInvite();
  const mode = auth.mode ?? (pend?.code ? 'einladung' : getConfig()?.code && !getConfig()?.coupleId ? 'registrieren' : 'willkommen');
  if (mode === 'willkommen') return renderIntro();
  const pw = (id, label, auto) => `
    <div class="field"><label class="label" for="${id}">${label}</label>
      <div class="pw-row"><input class="input" id="${id}" type="password" autocomplete="${auto}" minlength="8" required>
      <button type="button" class="pw-toggle" data-show="${id}" aria-pressed="false" aria-label="Passwort anzeigen">${icon('eye')}</button></div></div>`;
  const appleBtn = SUPABASE.apple ? `<button type="button" class="btn big apple-btn" id="apple-login"><svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path fill="currentColor" d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.5-1-2.5-3.9ZM14 5.4c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.6 2.8-1.4Z"/></svg>Mit Apple anmelden</button><div class="or-line"><span>oder</span></div>` : '';
  const mail = (value = '') => `<div class="field"><label class="label" for="a-email">${FE2 ? 'E-Mail' : 'E-Mail-Adresse'}</label><input class="input" id="a-email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" required value="${esc(value)}"></div>`;
  const forms = {
    anmelden: `
      <form class="form auth-form" id="auth-form" novalidate>
        ${appleBtn}
        ${mail(lastEmail())}
        ${pw('a-pw', 'Passwort', 'current-password')}
        <button class="btn primary big" type="submit">Anmelden</button>
        <button class="linkish small center" type="button" data-amode="vergessen">Passwort vergessen?</button>
        ${FE2 ? '<p class="au3-new center">Neu hier? <button class="linkish" type="button" data-amode="registrieren">Konto erstellen</button></p>' : '<button class="linkish small center" type="button" data-amode="registrieren">Neu hier? Konto erstellen</button>'}
      </form>`,
    registrieren: `
      <form class="form auth-form" id="auth-form" novalidate>
        ${appleBtn}
        ${mail()}
        ${pw('a-pw', 'Passwort', 'new-password')}
        <small class="muted pw-hint" id="pw-hint">Mindestens 8 Zeichen</small>
        <label class="switch"><input type="checkbox" id="a-age"><span>Ich bin mindestens 16 Jahre alt.</span></label>
        <button class="btn primary big" type="submit" id="a-create" disabled>Konto erstellen</button>
        <p class="muted small center consent">Mit der Registrierung akzeptierst du die <a href="#agb" data-legal="agb">AGB</a> und die <a href="#datenschutz" data-legal="datenschutz">Datenschutzerklärung</a>.</p>
        <button class="linkish small center" type="button" data-amode="anmelden">Ich habe schon ein Konto</button>
      </form>`,
    einladung: pend?.status && pend.status !== 'ok' ? `
      <section class="panel stack center">
        <h2>Diese Einladung ist nicht mehr gültig.</h2>
        <p>Bitte ${esc(pend.inviter || 'die Person, die dich eingeladen hat')} um eine neue.</p>
        <button class="btn primary" type="button" data-amode="willkommen" data-drop-invite>Trotzdem loslegen</button>
      </section>` : `
      <section class="welcome invite-welcome">
        <h2 class="ob-title">${esc(pend?.inviter || 'Dein Lieblingsmensch')} hat dich zu Datewell eingeladen 💌</h2>
        <p class="ob-sub">Plant gemeinsam Dates, passend zu Wetter und Budget.</p>
        <button class="btn primary big" type="button" data-amode="registrieren">Einladung annehmen</button>
        <button class="linkish center" type="button" data-amode="anmelden">Ich habe schon ein Konto</button>
      </section>`,
    vergessen: `
      <form class="form auth-form" id="auth-form" novalidate>
        <p>Gib deine E-Mail-Adresse ein. Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst.</p>
        ${mail(lastEmail())}
        <button class="btn primary big" type="submit">Link senden</button>
        <button class="linkish small center" type="button" data-amode="anmelden">Zurück zur Anmeldung</button>
      </form>`,
    'neues-passwort': `
      <form class="form auth-form" id="auth-form" novalidate>
        <p>Lege dein neues Passwort fest.</p>
        ${pw('a-pw', 'Neues Passwort (mindestens 8 Zeichen)', 'new-password')}
        <button class="btn primary big" type="submit">Passwort speichern</button>
      </form>`,
    bestaetigen: `
      <section class="panel stack center">
        <div class="gift-mark small">${icon('check')}</div>
        <h2>Fast geschafft</h2>
        <p>Wir haben eine E-Mail an <strong>${esc(auth.info)}</strong> geschickt. Tippe auf den Link darin – danach bist du angemeldet.</p>
        <p class="muted small">Nichts angekommen? Schau im Spam-Ordner nach.</p>
        <button class="btn" type="button" data-amode="anmelden">Ich habe bestätigt – anmelden</button>
      </section>`,
  };

  const backTo = { anmelden: pend?.code ? 'einladung' : 'willkommen', registrieren: pend?.code ? 'einladung' : 'willkommen', vergessen: 'anmelden', bestaetigen: 'anmelden' }[mode];
  const titles = { anmelden: 'Willkommen zurück', registrieren: 'Konto erstellen', vergessen: 'Passwort vergessen', 'neues-passwort': 'Neues Passwort' };
  const AUTH_LINE = { anmelden: 'schön, dass ihr wieder da seid', registrieren: 'schön, dass ihr da seid', vergessen: 'kein Problem, das kriegen wir hin', 'neues-passwort': 'gleich geht es weiter' };
  if (FE2) setThemeColor('#4D0E12');
  root.innerHTML = `
    <section class="auth ${FE2 ? 'auth3' : ''}">
      ${FE2 ? `<header class="au3-head v2-wave" style="--wave: var(--wein)">
        ${backTo ? `<button type="button" class="auth-back au3-back" data-amode="${backTo}" aria-label="Zurück">${icon('left')}</button>` : ''}
        ${icon('rings', 'au3-rings')}
        <p class="au3-logo logo">Date<i>well</i></p>
        ${AUTH_LINE[mode] ? `<p class="au3-line script">${AUTH_LINE[mode]}</p>` : ''}
      </header>` : `<header class="auth-top">
        ${backTo ? `<button type="button" class="auth-back" data-amode="${backTo}" aria-label="Zurück">${icon('left')}</button>` : '<span></span>'}
        <span class="auth-mini">${icon('rings', 'brand-mark')}<span class="logo">Date<i>well</i></span></span>
        <span></span>
      </header>`}
      ${titles[mode] ? `<h1 class="auth-title">${titles[mode]}</h1>` : ''}
      ${invitePending() && ['anmelden', 'registrieren'].includes(mode) ? `<div class="banner neutral-row">${icon('users')}<span><strong>${pend?.inviter ? `Einladung von ${esc(pend.inviter)}` : 'Deine Einladung'}${pend?.code || getConfig()?.code ? ` · Code ${esc(pend?.code || getConfig()?.code)}` : ''}</strong><br>${mode === 'anmelden' ? 'Melde dich an' : 'Erstelle dein Konto'} – danach seid ihr automatisch verbunden. Den Code musst du nicht eintippen.</span></div>` : ''}
      ${auth.error ? `<p class="warn-text" role="alert">${esc(auth.error)}</p>` : ''}
      ${auth.info && mode !== 'bestaetigen' ? `<p class="hint" role="status">${esc(auth.info)}</p>` : ''}
      ${forms[mode] ?? forms.anmelden}
      ${mode === 'registrieren' ? '<p class="muted small center">Datewell speichert eure gemeinsamen Dates, Listen und Fotos sicher – privat für euch zwei.</p>' : ''}
      ${legalLinks()}
    </section>`;

  on('[data-amode]', 'click', (_, el) => {
    if (el.hasAttribute('data-drop-invite')) setPendingInvite(null);
    auth.mode = el.dataset.amode;
    auth.error = '';
    auth.info = '';
    render();
  });
  on('[data-show]', 'click', (_, el) => {
    const input = $(`#${el.dataset.show}`);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.innerHTML = icon(show ? 'eyeOff' : 'eye');
    el.setAttribute('aria-pressed', String(show));
    el.setAttribute('aria-label', show ? 'Passwort verbergen' : 'Passwort anzeigen');
  });
  $('#apple-login')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      try {
        await signInWithApple(auth.cfg);
      } catch (err) {
        auth.error = err.message;
        render();
      }
    });
  });
  $('#auth-form')?.addEventListener('input', () => $('.auth .warn-text')?.remove());
  // Registrierung: Knopf erst aktiv, wenn alles gültig ist; Hinweis direkt unter dem Passwort
  if (mode === 'registrieren') {
    const check = () => {
      const okMail = /^\S+@\S+\.\S+$/.test($('#a-email').value.trim());
      const pwLen = $('#a-pw').value.length;
      $('#pw-hint').classList.toggle('bad', pwLen > 0 && pwLen < 8);
      $('#pw-hint').textContent = pwLen > 0 && pwLen < 8 ? `Noch ${8 - pwLen} Zeichen – mindestens 8` : 'Mindestens 8 Zeichen';
      $('#a-create').disabled = !(okMail && pwLen >= 8 && $('#a-age').checked);
    };
    ['input', 'change'].forEach((ev) => $('#auth-form').addEventListener(ev, check));
    check();
  }
  $('#auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter ?? $('#auth-form button[type=submit]');
    const email = $('#a-email')?.value.trim();
    const password = $('#a-pw')?.value ?? '';
    auth.error = '';
    await withBusy(btn, async () => {
      try {
        if (mode === 'anmelden') {
          if (!email || !password) throw new Error('Bitte E-Mail und Passwort eingeben.');
          setRemember(true);
          await signIn(auth.cfg, { email, password });
          auth.mode = null;
          await connectRemote(auth.cfg, true);
        } else if (mode === 'registrieren') {
          if (password.length < 8) throw new Error('Das Passwort braucht mindestens 8 Zeichen.');
          if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Bitte eine gültige E-Mail-Adresse eingeben.');
          setRemember(true);
          const { session } = await signUp(auth.cfg, { email, password, invite: pendingInvite()?.code ?? getConfig()?.code ?? null });
          if (session) {
            auth.mode = null;
            await connectRemote(auth.cfg, true);
          } else {
            auth.mode = 'bestaetigen';
            auth.info = email;
            render();
          }
        } else if (mode === 'vergessen') {
          if (!email) throw new Error('Bitte deine E-Mail-Adresse eingeben.');
          await resetPassword(auth.cfg, email);
          auth.mode = 'anmelden';
          auth.info = 'Wenn es ein Konto mit dieser Adresse gibt, ist der Link jetzt unterwegs.';
          render();
        } else if (mode === 'neues-passwort') {
          if (password.length < 8) throw new Error('Das Passwort braucht mindestens 8 Zeichen.');
          await updatePassword(auth.cfg, password);
          auth.mode = null;
          toast('Neues Passwort gespeichert');
          await connectRemote(auth.cfg);
        }
      } catch (err) {
        auth.error = err.message;
        render();
      }
    });
  });
  bindLegalLinks();
};

/** Supabase ist eingerichtet: angemeldet → verbinden, sonst Anmeldung zeigen. */
async function startAccount(cfg) {
  auth.cfg = cfg;
  try {
    await onAuthChange(cfg, (event) => {
      if (event === 'PASSWORD_RECOVERY') {
        auth.needed = true;
        auth.mode = 'neues-passwort';
        current = { name: 'konto', param: null };
        render();
      } else if (event === 'SIGNED_IN' && auth.needed && auth.mode !== 'neues-passwort') {
        // z. B. nach Klick auf den Bestätigungslink
        auth.mode = null;
        connectRemote(cfg, true);
      }
    });
    const session = await currentSession(cfg);
    if (session && !/type=recovery/.test(location.hash)) return connectRemote(cfg);
    auth.needed = true;
    if (/type=recovery/.test(location.hash)) auth.mode = 'neues-passwort';
    current = { name: 'konto', param: null };
    render(true);
  } catch (e) {
    remoteError = e.message;
    render();
  }
}

/* ================================================================ Einstieg: Namen, besondere Tage, Vorlieben */

const PREF_DIET = [['alles', 'Alles'], ['vegetarisch', 'Vegetarisch'], ['vegan', 'Vegan']];
const REL_OPTS = [['zusammen', 'Zusammen'], ['verlobt', 'Verlobt'], ['verheiratet', 'Verheiratet']];
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/* --- Partner-Zustand: allein · Einladung offen · verbunden --------------------- */

const partnerState = { api: null, invite: undefined, loading: false };
const partnerJoined = () => {
  const role = myRole();
  return !!(role && (S().settings.members ?? {})[other(role)]);
};
const canInvite = () => store.syncInfo().backend === 'supabase' && !!partnerState.api;
const coupleState = () => (partnerJoined() ? 'verbunden' : partnerState.invite ? 'offen' : 'allein');
const myNameKey = (role) => (role === 'a' ? 'nameA' : 'nameB');
const myName = () => (S().settings[myNameKey(myRole())] ?? '').trim();
const partnerName = () => (S().settings[myNameKey(other(myRole()))] ?? '').trim() || partnerState.invite?.partner_name || '';

async function loadInvite() {
  if (!partnerState.api || partnerState.loading) return;
  partnerState.loading = true;
  try {
    partnerState.invite = partnerJoined() ? null : await partnerState.api.mine();
  } catch {
    partnerState.invite = partnerState.invite ?? null;
  }
  partnerState.loading = false;
  if (['start', 'mehr', 'einladen'].includes(current.name) || onboardingStep()) render();
}

const inviteMessage = (inv) => {
  const p = (inv?.partner_name || partnerName() || '').trim();
  return [`Hey${p ? ` ${p}` : ''} 💌`, 'Schluss mit „Was machen wir heute?“ – it\'s date o\'clock!', inviteLinkFor(inv.code), '', `Code: ${inv.code}`].join('\n');
};
async function shareInvite(inv) {
  const text = inviteMessage(inv);
  if (navigator.share) {
    try {
      return await navigator.share({ title: 'Datewell', text });
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Einladung kopiert – füge sie in WhatsApp oder eine Nachricht ein');
  } catch {
    prompt('Einladung', text);
  }
}
async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    toast('Code kopiert');
  } catch {
    prompt('Einladungscode', code);
  }
}
const fmtExpiry = (iso) => new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });

/* --- Einladung, die noch vor der Anmeldung geöffnet wurde (Weg B) --------------- */

const PENDING_KEY = 'date-ideen.invite';
function pendingInvite() {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY)) ?? null;
  } catch {
    return null;
  }
}
function setPendingInvite(v) {
  try {
    if (v) localStorage.setItem(PENDING_KEY, JSON.stringify(v));
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* egal */
  }
}
const JOIN_KEY = 'date-ideen.joined';
function joinInfo() {
  try {
    return JSON.parse(localStorage.getItem(JOIN_KEY)) ?? null;
  } catch {
    return null;
  }
}
function setJoinInfo(v) {
  try {
    if (v) localStorage.setItem(JOIN_KEY, JSON.stringify(v));
    else localStorage.removeItem(JOIN_KEY);
  } catch {
    /* egal */
  }
}

/* --- Schritte ------------------------------------------------------------------ */

// Weg A: Name → Partner (Einladen / Code / allein) → Besondere Tage → Vorlieben → Berechtigungen → Abschluss
// Weg B (eingeladen): Bist du …? → Stimmt das so? → Vorlieben → Berechtigungen → Ihr seid verbunden
const A_ALL = ['name', 'partner', 'tage', 'vorlieben', 'rechte', 'fertig'];
const B_STEPS = ['bname', 'check', 'vorlieben', 'rechte', 'verbunden'];
// Ohne Konto (nur dieses Gerät) gibt es nichts einzuladen
const aSteps = () => (canInvite() ? A_ALL : A_ALL.filter((x) => x !== 'partner'));
const COUNTED = { get a() { return aSteps().slice(0, aSteps().indexOf('rechte')); }, b: ['bname', 'check', 'vorlieben'] };
const SUBSTEP = { einladen: 'partner', code: 'partner' };

/** Weg B, wenn ich eingeladen wurde (der Server merkt sich, wer beigetreten ist). */
function obFlow() {
  const st = S().settings;
  const r = myRole();
  return st.invitee === r && st.members?.[other(r)] ? 'b' : 'a';
}

function onboardingStep() {
  const st = S().settings;
  const role = myRole();
  if (!role) return null;
  // Erst fragen, wenn die Daten aus eurem Konto da sind – sonst fragt Datewell unnötig erneut
  const sync = store.syncInfo();
  if (sync.mode === 'shared' && !sync.ready) return null;
  if (session.obForce) return session.obForce;
  if (st.onboarded?.[role]) return null;
  const flow = obFlow();
  const saved = st.obStep?.[role];
  if (flow === 'b') {
    if (saved === 'code' || saved === 'partner') return 'check'; // per Code verbunden: weiter ab „Stimmt das so?“
    if (B_STEPS.includes(saved)) return saved;
    return 'bname';
  }
  if (!myName()) return 'name';
  // Schon verbunden (z. B. gleichzeitig eingeladen worden): Partner-Schritt überspringen
  if (partnerJoined() && (!saved || saved === 'name' || saved === 'partner' || SUBSTEP[saved])) return 'tage';
  if (aSteps().includes(saved) || SUBSTEP[saved]) return saved === 'name' ? aSteps()[1] : saved;
  return aSteps()[1];
}

function setObStep(step) {
  const role = myRole();
  store.update((st) => (st.settings.obStep = { ...(st.settings.obStep ?? {}), [role]: step }));
}

const specialOf = (kind, who) => S().settings.specialDays.find((d) => d.kind === kind && (!who || d.who === who));
const relationOf = (st) => st.relationship ?? (specialOf('standesamt') || specialOf('hochzeit') ? 'verheiratet' : specialOf('hochzeit-geplant') ? 'verlobt' : 'zusammen');

/** Geburtstag: Tag und Monat, Jahr freiwillig. */
function bdayField(id, iso) {
  const [y, m, d] = String(iso || '').split('-');
  return `
    <div class="bday" role="group" aria-labelledby="${id}-l">
      <select class="input" id="${id}-d" aria-label="Tag"><option value="">Tag</option>${Array.from({ length: 31 }, (_, i) => { const v = String(i + 1).padStart(2, '0'); return `<option value="${v}" ${v === d ? 'selected' : ''}>${i + 1}.</option>`; }).join('')}</select>
      <select class="input" id="${id}-m" aria-label="Monat"><option value="">Monat</option>${MONTH_NAMES.map((n, i) => { const v = String(i + 1).padStart(2, '0'); return `<option value="${v}" ${v === m ? 'selected' : ''}>${n}</option>`; }).join('')}</select>
      <input class="input" id="${id}-y" inputmode="numeric" maxlength="4" placeholder="Jahr" aria-label="Jahr (freiwillig)" value="${y && y !== '0000' ? esc(y) : ''}">
    </div>`;
}
function readBday(id) {
  const d = $(`#${id}-d`)?.value;
  const m = $(`#${id}-m`)?.value;
  const y = $(`#${id}-y`)?.value.trim();
  if (!d || !m) return '';
  return `${/^(19|20)\d\d$/.test(y) ? y : '0000'}-${m}-${d}`;
}
const todayIsoStr = () => isoDate(today());
const fmtDay = (iso) => (iso ? fmtDate(iso, { day: 'numeric', month: 'long', year: 'numeric' }) : '–');

/* --- Bildschirme ----------------------------------------------------------------- */

function obHead(step, title, sub = '') {
  const flow = session.obForce ? null : obFlow();
  const counted = flow ? COUNTED[flow] : [];
  const base = SUBSTEP[step] ?? step;
  const idx = counted.indexOf(base);
  const steps = flow === 'b' ? B_STEPS : aSteps();
  const canBack = !session.obForce && steps.indexOf(base) > (flow === 'b' ? 0 : 0) && base !== 'fertig' && base !== 'verbunden' && !(flow === 'a' && base === 'name');
  return `
    <div class="ob-top">
      ${canBack || SUBSTEP[step] ? `<button type="button" class="icon-btn ob-back" data-ob-back aria-label="Zurück">${icon('left')}</button>` : '<span></span>'}
      ${idx >= 0 ? `<div class="ob-progress"><span class="kicker">Schritt ${idx + 1} von ${counted.length}</span><span class="ob-bar"><i style="width:${Math.round(((idx + 1) / counted.length) * 100)}%"></i></span></div>` : '<span></span>'}
    </div>
    <h1 class="ob-title">${title}</h1>
    ${sub ? `<p class="ob-sub">${sub}</p>` : ''}`;
}

function onboardingScreen(step) {
  const st = S().settings;
  const role = myRole();
  const pName = partnerName();
  const skip = (label = 'Überspringen') => (session.obForce ? '<button class="btn ghost" type="button" data-ob-cancel>Abbrechen</button>' : `<button class="linkish center" type="button" data-ob-skip>${label}</button>`);
  let body = '';

  if (step === 'name' || step === 'bname') {
    const pre = st[myNameKey(role)] ?? '';
    body = step === 'bname'
      ? `${obHead(step, pre ? `Bist du ${esc(pre)}?` : 'Wie heißt du?', pre ? 'So hat dich dein Lieblingsmensch eingetragen. Du kannst den Namen ändern.' : 'So begrüßt dich Datewell.')}
        <div class="field"><label class="label" for="ob-name">Dein Vorname</label><input class="input" id="ob-name" maxlength="30" value="${esc(pre)}" autocomplete="given-name" autocapitalize="words"></div>
        <div class="ob-actions"><button class="btn primary big" type="submit" id="ob-go" ${pre ? '' : 'disabled'}>${pre ? 'Ja, das bin ich' : 'Weiter'}</button></div>`
      : `${obHead(step, 'Wie heißt du?', 'So begrüßt dich Datewell.')}
        <div class="field"><label class="label" for="ob-name">Dein Vorname</label><input class="input" id="ob-name" maxlength="30" value="${esc(pre)}" placeholder="z. B. Julia" autocomplete="given-name" autocapitalize="words"></div>
        <div class="ob-actions"><button class="btn primary big" type="submit" id="ob-go" ${pre ? '' : 'disabled'}>Weiter</button></div>`;
  } else if (step === 'partner') {
    body = `
      ${obHead(step, 'Nutzt du Datewell mit jemandem?', 'Datewell ist für zwei gemacht. Ihr habt jeder ein eigenes Konto und plant gemeinsam.')}
      <div class="ob-choices">
        <button type="button" class="ob-choice main" data-ob-to="einladen">${icon('heart')}<span><strong>Partner einladen</strong><small>Code oder Link per Nachricht schicken</small></span>${icon('right')}</button>
        <button type="button" class="ob-choice" data-ob-to="code">${icon('users')}<span><strong>Mein Partner hat mich eingeladen</strong><small>Code eingeben</small></span>${icon('right')}</button>
      </div>
      <div class="ob-actions"><button type="button" class="linkish center" data-ob-alone>Erstmal allein umschauen</button></div>`;
  } else if (step === 'einladen') {
    const inv = partnerState.invite;
    body = `
      ${obHead(step, 'Wie heißt dein Lieblingsmensch?')}
      <div class="field"><label class="label" for="ob-pname">Vorname</label>
        <div class="row gap"><input class="input grow" id="ob-pname" maxlength="30" value="${esc(inv?.partner_name ?? pName)}" placeholder="z. B. Maxi" autocapitalize="words">
        ${inv ? '' : `<button type="button" class="btn" id="ob-mkinvite" ${pName ? '' : 'disabled'}>Einladen</button>`}</div></div>
      ${inv ? `
      <div class="invite-box">
        <span class="kicker">Dein Einladungscode</span>
        <strong class="invite-code">${esc(inv.code)}</strong>
        <small class="muted">Gültig bis ${esc(fmtExpiry(inv.expires_at))} · nur einmal verwendbar</small>
        <button type="button" class="btn primary" id="ob-share">${icon('share')}Einladung teilen</button>
        <button type="button" class="btn ghost" id="ob-copy">Code kopieren</button>
      </div>` : ''}
      <div class="ob-actions">
        ${inv ? '<button class="btn big" type="submit">Weiter</button>' : ''}
        <button type="button" class="linkish center" data-ob-later>Später einladen</button>
      </div>`;
  } else if (step === 'code') {
    body = `
      ${obHead(step, 'Gib den Code ein, den du bekommen hast')}
      <div class="field"><label class="label" for="ob-code">Einladungscode</label>
        <input class="input code-input" id="ob-code" value="DW-" autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" maxlength="12"></div>
      <button type="button" class="linkish small" id="ob-paste">Aus der Zwischenablage einfügen</button>
      <p class="warn-text" id="ob-code-err" role="alert" hidden></p>
      <div class="ob-actions"><button class="btn primary big" type="submit">Verbinden</button></div>`;
  } else if (step === 'tage' || step === 'check') {
    const paired = step === 'check' || partnerJoined() || !!partnerState.invite;
    const rel = session.obRel ?? relationOf(st);
    const wed = rel === 'verheiratet' ? specialOf('hochzeit')?.date ?? specialOf('standesamt')?.date ?? '' : '';
    const planned = specialOf('hochzeit-geplant')?.date ?? '';
    const me = specialOf('geburtstag', role)?.date ?? '';
    const ji = step === 'check' ? joinInfo() : null;
    const conflicts = step === 'check' ? joinConflicts(ji) : [];
    const hasPair = !!(st.anniversary || st.relationship || wed || planned);
    if (step === 'check' && hasPair && !session.obEditPair) {
      const rows = [
        ['Ihr seid', REL_OPTS.find(([v]) => v === rel)?.[1] ?? 'Zusammen'],
        ['Zusammen seit', fmtDay(st.anniversary)],
        ...(rel === 'verheiratet' ? [['Euer Hochzeitstag', fmtDay(wed)]] : rel === 'verlobt' ? [['Wann heiratet ihr?', planned ? fmtDay(planned) : 'noch offen']] : []),
      ];
      body = `
        ${obHead(step, conflicts.length ? 'Kurz abstimmen' : 'Stimmt das so?', conflicts.length ? '' : `${esc(pName || 'Dein Lieblingsmensch')} hat schon eingetragen:`)}
        ${conflicts.length ? conflicts.map((c, k) => `
          <div class="field conflict"><span class="label">${esc(c.label)}</span>
            <p class="small">${esc(pName || 'Dein Partner')} hat ${esc(c.theirsText)} eingetragen, du ${esc(c.mineText)}. Welcher stimmt?</p>
            ${chips(`ob-cf-${k}`, [['theirs', c.theirsText], ['mine', c.mineText]], 'theirs', 'seg')}</div>`).join('') : `
        <ul class="ob-pairdata">${rows.map(([l, v]) => `<li><button type="button" data-ob-editpair><span class="muted small">${esc(l)}</span><strong>${esc(v)}</strong>${icon('right')}</button></li>`).join('')}</ul>`}
        <div class="field"><span class="label" id="ob-bday-l">Dein Geburtstag</span>${bdayField('ob-bday', me)}</div>
        <div class="ob-actions"><button class="btn primary big" type="submit">Passt so</button></div>`;
    } else {
      const maxToday = todayIsoStr();
      body = paired ? `
        ${obHead(step, 'Eure besonderen Tage', 'Datewell erinnert euch rechtzeitig und schlägt dann besondere Dates vor. Alles ist freiwillig.')}
        <div class="field"><span class="label">Ihr seid</span>${chips('ob-rel', REL_OPTS, rel, 'seg')}</div>
        <div class="field"><label class="label" for="ob-anniv">Zusammen seit</label><input class="input" type="date" id="ob-anniv" max="${maxToday}" value="${esc(st.anniversary ?? '')}"></div>
        <div class="field" data-rel="verlobt" ${rel === 'verlobt' ? '' : 'hidden'}><label class="label" for="ob-geplant">Wann heiratet ihr? <small class="muted">(freiwillig)</small></label><input class="input" type="date" id="ob-geplant" min="${maxToday}" value="${esc(planned)}"></div>
        <div class="field" data-rel="verheiratet" ${rel === 'verheiratet' ? '' : 'hidden'}><label class="label" for="ob-hochzeit">Euer Hochzeitstag</label><input class="input" type="date" id="ob-hochzeit" max="${maxToday}" value="${esc(wed)}"></div>
        <div class="field"><span class="label" id="ob-bday-l">Dein Geburtstag</span>${bdayField('ob-bday', me)}</div>
        <div class="ob-actions"><button class="btn primary big" type="submit">Weiter</button>${step === 'check' ? '' : skip()}</div>`
        : `
        ${obHead(step, 'Wann hast du Geburtstag?', 'Datewell denkt rechtzeitig daran. Das Jahr ist freiwillig.')}
        <div class="field"><span class="label" id="ob-bday-l">Dein Geburtstag</span>${bdayField('ob-bday', me)}</div>
        <div class="ob-actions"><button class="btn primary big" type="submit">Weiter</button>${skip()}</div>`;
    }
  } else if (step === 'vorlieben') {
    const p = st.prefs?.[role] ?? {};
    const paired = partnerJoined() || !!partnerState.invite;
    body = `
      ${obHead(step, 'Was gefällt dir bei Dates?', `Deine Antworten helfen Datewell, passende Ideen für euch zu finden.${paired && pName ? ` ${esc(pName)} beantwortet das auf dem eigenen Handy.` : ''}`)}
      <div class="field"><span class="label">Worauf hast du am meisten Lust? <small class="muted">(bis zu 4)</small></span>
        <div class="chips" id="ob-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${(p.moods ?? []).includes(v)}">${l}</button>`).join('')}</div>
        <small class="muted" id="ob-moods-hint" hidden>Du kannst bis zu 4 auswählen.</small></div>
      <div class="field"><span class="label">Lieber drinnen oder draußen?</span>${chips('ob-place', [['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun'], ['egal', 'Beides']], p.place ?? 'egal', 'seg')}</div>
      <div class="field"><span class="label">Wie isst du?</span>${chips('ob-diet', PREF_DIET, p.diet ?? 'alles', 'seg')}</div>
      <div class="field">
        <div class="label-row"><span class="label">Typisches Budget für ein Date (zu zweit)</span><output id="ob-budget-out" class="budget-out">${budgetLabel(p.budget ?? 50)}</output></div>
        <input type="range" id="ob-budget" min="0" max="200" step="10" value="${p.budget ?? 50}" aria-label="Budget in Euro">
        <div class="scale"><span>0 €</span><span>50</span><span>100</span><span>150</span><span>200 €+</span></div>
      </div>
      <div class="ob-actions"><button class="btn primary big" type="submit">${session.obForce ? 'Speichern' : 'Weiter'}</button>${skip()}</div>`;
  } else if (step === 'rechte') {
    const pushOn = !!L().push?.on;
    const pushState = session.permPush ?? (pushOn ? 'ok' : '');
    const geoState = session.permGeo ?? (L().geo ? 'ok' : '');
    const status = (s) => (s === 'ok' ? `<span class="perm-ok">${icon('check')}Erlaubt</span>` : s ? `<span class="muted small">${esc(s)}</span>` : '');
    body = `
      ${obHead(step, 'Fast geschafft')}
      <article class="perm-card">
        <span class="perm-ico" aria-hidden="true">🔔</span>
        <div class="grow"><strong>Mitteilungen</strong><p class="small">Wir sagen euch Bescheid, wenn es Zeit für euer nächstes Date ist – und denken an euren Jahrestag.</p>
          ${pushState ? status(pushState) : '<button type="button" class="btn sm primary" id="ob-push">Mitteilungen erlauben</button>'}</div>
      </article>
      <article class="perm-card">
        <span class="perm-ico" aria-hidden="true">📍</span>
        <div class="grow"><strong>Standort</strong><p class="small">So finden wir die schönsten Ideen ganz in eurer Nähe – nur, während du Datewell nutzt.</p>
          ${geoState ? status(geoState) : '<button type="button" class="btn sm primary" id="ob-geo">Standort erlauben</button>'}</div>
      </article>
      <div class="ob-actions"><button class="btn primary big" type="submit">Fertig</button><button class="linkish center" type="button" data-ob-skip>Später</button></div>`;
  } else if (step === 'fertig') {
    body = tonightHTML();
  } else if (step === 'verbunden') {
    body = `
      <div class="ob-moment">
        <span class="rings-anim" aria-hidden="true"><i></i><i></i></span>
        <h1 class="ob-title">Ihr seid verbunden.</h1>
        <p class="oclock"><b>It’s date</b> <i>o’clock.</i></p>
        <button class="btn primary big" type="submit">Los geht’s</button>
      </div>`;
  }
  return `
    <section class="ob-screen">
      <form class="form ob-form" id="ob-form" data-step="${step}" novalidate>${body}</form>
    </section>`;
}

/** Abweichende Paar-Daten zwischen dem eigenen Allein-Konto und dem des Partners. */
function joinConflicts(ji) {
  const old = ji?.oldSettings;
  if (!old) return [];
  const st = S().settings;
  const out = [];
  const oldDay = (kind) => (old.specialDays ?? []).find((d) => d.kind === kind)?.date ?? '';
  const add = (key, label, mine, theirs, fmt) => {
    if (mine && theirs && mine !== theirs) out.push({ key, label, mine, theirs, mineText: fmt(mine), theirsText: fmt(theirs) });
  };
  add('anniversary', 'Zusammen seit', old.anniversary, st.anniversary, (v) => `den ${fmtDate(v, { day: '2-digit', month: '2-digit', year: 'numeric' })}`);
  add('relationship', 'Ihr seid', old.relationship, st.relationship, (v) => `„${REL_OPTS.find(([x]) => x === v)?.[1] ?? v}“`);
  add('hochzeit', 'Hochzeitstag', oldDay('hochzeit'), specialOf('hochzeit')?.date ?? '', (v) => `den ${fmtDate(v, { day: '2-digit', month: '2-digit', year: 'numeric' })}`);
  add('hochzeit-geplant', 'Hochzeitsdatum', oldDay('hochzeit-geplant'), specialOf('hochzeit-geplant')?.date ?? '', (v) => `den ${fmtDate(v, { day: '2-digit', month: '2-digit', year: 'numeric' })}`);
  return out;
}

/* --- Abschluss des Onboardings: drei Ideen für heute Abend -------------------- */

/** Drei Ideen für heute Abend: spontan machbar, passend zu Wetter, Sonnenuntergang, Budget und Vorlieben. */
async function loadTonight() {
  const t = session.tonight;
  const center = discoverCenter();
  const day = isoDate(today());
  const weather = center && !store.inArtifact() ? await getWeather(center, day, 'abend').catch(() => ({ known: false })) : { known: false };
  const sunset = center ? sunsetMinutes(center.lat, center.lon, today()) : null;
  const p = S().settings.prefs?.[myRole()] ?? {};
  const ctx = { date: day, daytime: 'abend', budget: p.budget ?? 50, reach: 1, moods: p.moods ?? [], placePref: p.place && p.place !== 'egal' ? p.place : null };
  // Nur, was heute ohne Vorplanung geht (keine Kurse, Führungen, Tickets)
  const ok = (i) => !i.booking && eveningFit(i, { date: day, weather, sunset });
  let ideas = (await suggest(ctx, weather, { count: 40 })).ideas.filter(ok);
  if (ideas.length < 3) {
    // Vorlieben lockern, Wetter-Regeln bleiben
    const more = (await suggest({ ...ctx, moods: [], placePref: null, budget: Math.max(ctx.budget, 60) }, weather, { count: 60 })).ideas;
    ideas = [...ideas, ...more.filter((i) => ok(i) && !ideas.some((x) => x.id === i.id))];
  }
  // Abwechslung: höchstens zwei Ideen draußen bzw. zwei drinnen, wenn es Alternativen gibt
  const pick = [];
  for (const i of ideas) if (pick.length < 3 && pick.filter((x) => x.place === i.place).length < 2) pick.push(i);
  for (const i of ideas) if (pick.length < 3 && !pick.includes(i)) pick.push(i);
  ideas = pick;
  // Echte Veranstaltung heute Abend (mit Uhrzeit, bezahlbar) bekommt einen Platz
  if (center && eventsAvailable() && !store.inArtifact()) {
    try {
      const now = new Date();
      const later = (ev) => ev.time && Number(ev.time.slice(0, 2)) * 60 + Number(ev.time.slice(3, 5)) >= now.getHours() * 60 + now.getMinutes() + 60;
      const evs = (await fetchEvents({ center, radiusKm: 20, from: day, to: day })).filter((ev) => ev.date === day && later(ev));
      const ev = evs.map((e) => ({ ...ideaFromEvent(e), eventWhenText: `Heute ${e.time} Uhr` })).find((i) => i.cost <= ctx.budget * 1.15);
      if (ev) {
        tempIdeas.set(ev.id, ev);
        ideas.splice(1, ideas.length >= 3 ? 1 : 0, ev);
      }
    } catch {
      /* ohne Veranstaltungen */
    }
  }
  t.ideas = ideas;
  t.weather = weather;
  t.place = center?.name ?? '';
  t.loading = false;
}

function tonightCard(i, k) {
  favRegistry.set(i.id, i);
  return `
    <article class="tn-card" data-k="${k}" style="--k:${k}">
      ${ideaThumb(i, 'tn-img')}
      <div class="tn-body">
        ${i.eventWhenText ? `<span class="tn-when">${esc(i.eventWhenText)}</span>` : ''}
        <h3>${esc(i.title)}</h3>
        <p>${esc(i.teaser)}</p>
        <p class="tn-facts">${fmtEuro(i.cost ?? 0)} · ${fmtDuration(ideaTotalMin(i))} · ${i.place === 'drinnen' ? 'Drinnen' : 'Draußen'}</p>
      </div>
      <span class="tn-stamp yes" aria-hidden="true">Gemerkt</span>
      <span class="tn-stamp no" aria-hidden="true">Nächste</span>
    </article>`;
}

function tonightHTML() {
  const t = (session.tonight ??= { idx: 0, saved: 0, loading: true, asked: false });
  if (!discoverCenter() && !t.asked) {
    return `
      <div class="tonight">
        <h1 class="ob-title">Wo seid ihr heute Abend?</h1>
        <p class="ob-sub">Dann suchen wir Ideen, die zum Wetter bei euch passen.</p>
        ${locField('tn-loc', null)}
        <div class="ob-actions"><button class="btn primary big" type="button" id="tn-loc-go" disabled>Weiter</button><button class="linkish center" type="button" id="tn-loc-skip">Ohne Ort weiter</button></div>
      </div>`;
  }
  const w = t.weather;
  const wx = [t.place, w?.known ? `${String(w.temp).replace('-', '−')} °C, ${w.label.toLowerCase()}` : ''].filter(Boolean).join(' · ');
  const left = (t.ideas ?? []).slice(t.idx);
  return `
    <div class="tonight">
      <h1 class="ob-title tn-title">Hier sind drei für heute Abend.</h1>
      <p class="tn-wx" ${t.loading || !wx ? 'hidden' : ''}>☾ ${esc(wx)}</p>
      <div class="tn-stack" id="tn-stack" aria-live="polite">
        ${t.loading ? '<div class="tn-card skel-card"><span class="skel-img"></span><span class="skel-lines"><i></i><i></i></span></div>'
          : left.length ? left.slice(0, 3).map((i, k) => tonightCard(i, k)).reverse().join('')
          : `<div class="tn-done"><p class="ob-title small">${t.saved ? 'Gut gewählt.' : 'Alles angeschaut.'}</p><p class="muted small">${t.saved ? 'Eure Ideen liegen in Entdecken → Gemerkt.' : 'In Entdecken warten noch viele mehr.'}</p></div>`}
      </div>
      ${!t.loading && left.length ? `<div class="tn-buttons">
        <button type="button" class="tn-btn no" data-tn="no" aria-label="Nächste Idee">${icon('x')}</button>
        <button type="button" class="tn-btn yes" data-tn="yes" aria-label="Idee merken">${icon('heart')}</button>
      </div>
      <p class="muted small center tn-help">Wischt nach rechts, was euch gefällt.</p>` : ''}
      <p class="tn-hint" ${t.hint ? '' : 'hidden'}>${icon('users')}<span>Sobald ${esc(partnerName() || 'dein Lieblingsmensch')} dabei ist, wischt ihr gemeinsam, und bei einem Match plant ihr euren Abend.</span></p>
      <div class="ob-actions"><button class="${left.length ? 'linkish center' : 'btn primary big'}" type="button" id="tn-home">Zur Startseite</button></div>
    </div>`;
}

function bindTonight(form, finish) {
  const t = session.tonight;
  $('#tn-home', form)?.addEventListener('click', finish);
  // Ort fehlt: erst fragen
  if ($('#tn-loc')) {
    let picked = null;
    bindLocField('tn-loc', (g) => {
      picked = g;
      $('#tn-loc-go').disabled = false;
    });
    $('#tn-loc-go').addEventListener('click', () => {
      if (picked) setHome(picked);
      t.asked = true;
      render();
    });
    $('#tn-loc-skip').addEventListener('click', () => {
      t.asked = true;
      render();
    });
    return;
  }
  if (t.loading) {
    if (!t.started) {
      t.started = true;
      loadTonight().catch(() => {
        t.ideas = [];
        t.loading = false;
      }).then(() => {
        if (session.tonight === t && onboardingStep() === 'fertig') render();
      });
    }
    return;
  }
  const decide = (yes) => {
    const card = $('.tn-card[data-k="0"]');
    if (!card || card.classList.contains('out')) return;
    const idea = t.ideas[t.idx];
    card.classList.add('out', yes ? 'right' : 'left');
    card.style.transform = '';
    if (yes) {
      t.saved++;
      if (!isFav(idea.id)) toggleFav(idea.id, { quiet: true });
      if (t.saved === 1 && partnerState.invite && !partnerJoined()) t.hint = true;
    }
    setTimeout(() => {
      t.idx++;
      if (t.idx >= t.ideas.length && !t.hint) return finish();
      render();
    }, reducedMotion() ? 0 : 260);
  };
  on('[data-tn]', 'click', (_, el) => decide(el.dataset.tn === 'yes'));
  const card = $('.tn-card[data-k="0"]');
  if (!card) return;
  let x0 = null;
  let dx = 0;
  card.addEventListener('pointerdown', (e) => {
    x0 = e.clientX;
    dx = 0;
    card.setPointerCapture(e.pointerId);
    card.classList.add('drag');
  });
  card.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    card.style.setProperty('--yes', String(Math.max(0, Math.min(1, dx / 90))));
    card.style.setProperty('--no', String(Math.max(0, Math.min(1, -dx / 90))));
  });
  const end = () => {
    if (x0 == null) return;
    x0 = null;
    card.classList.remove('drag');
    if (Math.abs(dx) > 90) return decide(dx > 0);
    card.style.transform = '';
    card.style.setProperty('--yes', '0');
    card.style.setProperty('--no', '0');
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}

RENDER.onboarding = () => {
  const step = onboardingStep();
  root.innerHTML = onboardingScreen(step);
  bindOnboarding();
};

function bindOnboarding() {
  const form = $('#ob-form');
  if (!form) return;
  const step = form.dataset.step;
  const role = myRole();
  const flow = obFlow();
  const steps = flow === 'b' ? B_STEPS : aSteps();
  const finish = () => {
    store.update((st) => {
      st.settings.onboarded = { ...(st.settings.onboarded ?? {}), [role]: true };
      if (st.settings.obStep) delete st.settings.obStep[role];
    });
    setJoinInfo(null);
    session.tonight = null;
    session.obRel = null;
    session.obEditPair = false;
    go('start', null, { replace: true });
    render(true);
  };
  const goStep = (s) => {
    if (session.obForce) {
      session.obForce = null;
      toast('Gespeichert');
      return go('mehr', session.obReturn ?? null, { replace: true });
    }
    if (s === 'done') return finish();
    setObStep(s);
    render(true);
  };
  const next = () => {
    const base = SUBSTEP[step] ?? step;
    const i = steps.indexOf(base);
    goStep(i < 0 || i >= steps.length - 1 ? 'done' : steps[i + 1]);
  };
  $$('[data-ob-skip]', form).forEach((b) => b.addEventListener('click', next));
  $('[data-ob-cancel]', form)?.addEventListener('click', () => {
    session.obForce = null;
    go('mehr', session.obReturn ?? null, { replace: true });
  });
  $('[data-ob-back]', form)?.addEventListener('click', () => {
    if (SUBSTEP[step]) return goStep(SUBSTEP[step]);
    const i = steps.indexOf(step);
    let prev = steps[Math.max(0, i - 1)];
    if (flow === 'a' && prev === 'name') prev = 'name';
    goStep(prev);
  });

  // Name
  if (step === 'name' || step === 'bname') {
    const inp = $('#ob-name');
    inp.addEventListener('input', () => ($('#ob-go').disabled = !inp.value.trim()));
    if (!inp.value) inp.focus();
  }
  // Partner-Auswahl
  on('[data-ob-to]', 'click', (_, el) => goStep(el.dataset.obTo));
  $('[data-ob-alone]', form)?.addEventListener('click', () => goStep('tage'));
  // Einladen
  if (step === 'einladen') {
    const inp = $('#ob-pname');
    const savePName = () => {
      const v = inp.value.trim();
      if (v) store.update((st) => (st.settings[myNameKey(other(role))] = v));
    };
    inp.addEventListener('input', () => $('#ob-mkinvite') && ($('#ob-mkinvite').disabled = !inp.value.trim()));
    $('#ob-mkinvite')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      const v = inp.value.trim();
      if (!v) return toast('Wie heißt dein Lieblingsmensch?');
      savePName();
      try {
        partnerState.invite = await partnerState.api.create(v);
        render();
      } catch (err) {
        toast(err.message);
      }
    }));
    $('#ob-share')?.addEventListener('click', () => shareInvite(partnerState.invite));
    $('#ob-copy')?.addEventListener('click', () => copyCode(partnerState.invite.code));
    $('[data-ob-later]', form).addEventListener('click', () => {
      savePName();
      goStep('tage');
    });
  }
  // Code eingeben
  if (step === 'code') {
    const inp = $('#ob-code');
    inp.addEventListener('input', () => {
      const pos = inp.value;
      inp.value = normCode(pos).slice(0, 12);
      $('#ob-code-err').hidden = true;
    });
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    $('#ob-paste').addEventListener('click', async () => {
      try {
        const t = await navigator.clipboard.readText();
        const m = t.match(/DW-?[A-Z0-9]{4,8}/i);
        inp.value = normCode(m ? m[0] : t).slice(0, 12);
      } catch {
        toast('Einfügen ist hier nicht erlaubt – bitte von Hand eintippen');
      }
    });
  }
  // Besondere Tage
  if (step === 'tage' || step === 'check') {
    bindChips(form, 'ob-rel', (v) => {
      session.obRel = v;
      $$('[data-rel]', form).forEach((el) => (el.hidden = el.dataset.rel !== v));
    });
    on('[data-ob-editpair]', 'click', () => {
      session.obEditPair = true;
      render();
    });
  }
  // Vorlieben
  const moods = new Set(S().settings.prefs?.[role]?.moods ?? []);
  const prefs = { place: S().settings.prefs?.[role]?.place ?? 'egal', diet: S().settings.prefs?.[role]?.diet ?? 'alles', budget: S().settings.prefs?.[role]?.budget ?? 50 };
  if (step === 'vorlieben') {
    $('#ob-moods').addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const v = b.dataset.m;
      if (moods.has(v)) moods.delete(v);
      else if (moods.size < 4) moods.add(v);
      else $('#ob-moods-hint').hidden = false;
      b.setAttribute('aria-pressed', String(moods.has(v)));
    });
    bindChips(form, 'ob-place', (v) => (prefs.place = v));
    bindChips(form, 'ob-diet', (v) => (prefs.diet = v));
    $('#ob-budget').addEventListener('input', (e) => {
      prefs.budget = Number(e.target.value);
      $('#ob-budget-out').textContent = budgetLabel(prefs.budget);
    });
  }
  // Berechtigungen – die Systemabfrage kommt erst nach unserer Erklärung und dem Tippen
  if (step === 'rechte') {
    $('#ob-push')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      try {
        await enablePush();
        session.permPush = 'ok';
      } catch (err) {
        session.permPush = /nicht erlaubt/.test(err.message) ? 'Nicht erlaubt – änderbar in den Einstellungen' : err.message;
      }
      render();
    }));
    $('#ob-geo')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      try {
        await useGps();
        session.permGeo = 'ok';
      } catch {
        session.permGeo = 'Nicht erlaubt – änderbar in den Einstellungen';
      }
      render();
    }));
  }
  // Abschluss: drei Ideen für heute Abend
  if (step === 'fertig') bindTonight(form, finish);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (step === 'name' || step === 'bname') {
      const n = $('#ob-name').value.trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
      if (!n) return $('#ob-name').focus();
      store.update((st) => (st.settings[myNameKey(role)] = n));
      return next();
    }
    if (step === 'einladen') return goStep('tage');
    if (step === 'code') {
      const code = normCode($('#ob-code').value);
      const err = $('#ob-code-err');
      const btn = e.submitter ?? $('#ob-form button[type=submit]');
      return withBusy(btn, async () => {
        try {
          const res = await partnerState.api.accept(code);
          if (res.error) {
            err.textContent = res.error;
            err.hidden = false;
            return;
          }
          if (res.old_settings) setJoinInfo({ oldSettings: res.old_settings, oldRole: res.old_role, inviter: res.inviter });
          // Neu verbinden: ab jetzt das gemeinsame Konto
          const c = getConfig();
          saveConfig({ url: c.url, key: c.key, coupleId: res.couple_id });
          location.replace(location.pathname); // neu laden, zur Startseite
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
        }
      });
    }
    if (step === 'tage' || step === 'check') {
      const rel = session.obRel ?? relationOf(S().settings);
      const v = (id) => $(`#${id}`)?.value ?? '';
      const bday = readBday('ob-bday');
      const conflicts = step === 'check' && !session.obEditPair ? joinConflicts(joinInfo()) : [];
      const before = JSON.stringify([S().settings.anniversary, S().settings.relationship, specialOf('hochzeit')?.date, specialOf('hochzeit-geplant')?.date]);
      store.update((st) => {
        const setDay = (kind, who, date) => {
          const id = `sp-${kind}${who ? `-${who}` : ''}`;
          st.settings.specialDays = st.settings.specialDays.filter((d) => d.id !== id && !(d.kind === kind && (!who || d.who === who)));
          if (date) st.settings.specialDays.push({ id, kind, who: who ?? null, name: '', date });
        };
        if ($('#ob-anniv') || $('[data-group="ob-rel"]')) {
          st.settings.relationship = rel;
          st.settings.anniversary = v('ob-anniv') || (step === 'check' ? st.settings.anniversary : '') || '';
          setDay('hochzeit-geplant', null, rel === 'verlobt' ? v('ob-geplant') : '');
          if (rel === 'verheiratet') {
            setDay('hochzeit', null, v('ob-hochzeit'));
          } else {
            setDay('hochzeit', null, '');
            setDay('standesamt', null, '');
          }
        }
        conflicts.forEach((c, k) => {
          const pick = $(`[data-group="ob-cf-${k}"] [aria-pressed="true"]`)?.dataset.value ?? 'theirs';
          if (pick !== 'mine') return;
          if (c.key === 'anniversary' || c.key === 'relationship') st.settings[c.key] = c.mine;
          else setDay(c.key, null, c.mine);
        });
        if (bday) setDay('geburtstag', role, bday);
      });
      // Ändert die eingeladene Person Paar-Daten, bekommt die andere einen dezenten Hinweis in der App
      const after = JSON.stringify([S().settings.anniversary, S().settings.relationship, specialOf('hochzeit')?.date, specialOf('hochzeit-geplant')?.date]);
      if (step === 'check' && before !== after && partnerJoined()) {
        store.update((st) => (st.settings.pairNotice = { by: role, at: Date.now(), text: `${myName() || 'Dein Partner'} hat eure besonderen Tage aktualisiert.` }));
      }
      session.obRel = null;
      session.obEditPair = false;
      setJoinInfo(null);
      return next();
    }
    if (step === 'vorlieben') {
      store.update((st) => {
        st.settings.prefs = { ...(st.settings.prefs ?? {}), [role]: { moods: [...moods], ...prefs } };
        if (prefs.diet === 'vegan') st.settings.vegan = true;
      });
      L().lastSearch.budget = prefs.budget;
      store.saveLocal();
      return next();
    }
    if (step === 'rechte') return next();
    if (step === 'verbunden') return finish();
  });
}

/* --- Einladen, Code eingeben, Trennen (außerhalb des Einstiegs) ---------------- */

RENDER.einladen = () => {
  const inv = partnerState.invite;
  const p = partnerName();
  if (partnerJoined()) return go('mehr', null, { replace: true });
  root.innerHTML = `
    ${topbar({ title: inv ? `${esc(inv.partner_name || p || 'Dein Lieblingsmensch')} einladen` : 'Lieblingsmensch einladen', back: ['mehr', 'du', 'Zurück'] })}
    <section class="panel form">
      <div class="field"><label class="label" for="iv-name">Wie heißt dein Lieblingsmensch?</label>
        <input class="input" id="iv-name" maxlength="30" value="${esc(inv?.partner_name ?? p)}" placeholder="z. B. Maxi" autocapitalize="words"></div>
      ${inv ? `
      <div class="invite-box">
        <span class="kicker">Einladungscode</span>
        <strong class="invite-code">${esc(inv.code)}</strong>
        <small class="muted">Gültig bis ${esc(fmtExpiry(inv.expires_at))} · nur einmal verwendbar</small>
        <button type="button" class="btn primary" id="iv-share">${icon('share')}Einladung teilen</button>
        <button type="button" class="btn ghost" id="iv-copy">Code kopieren</button>
      </div>
      <button type="button" class="btn ghost" id="iv-rename">Name ändern (neuer Code)</button>
      <button type="button" class="btn ghost danger" id="iv-revoke">Einladung zurückziehen</button>` : `
      <button type="button" class="btn primary big" id="iv-create">${icon('heart')}Einladung erstellen</button>`}
    </section>`;
  bindBack();
  const nameVal = () => $('#iv-name').value.trim();
  const create = (btn) => withBusy(btn, async () => {
    if (!nameVal()) return toast('Wie heißt dein Lieblingsmensch?');
    store.update((st) => (st.settings[myNameKey(other(myRole()))] = nameVal()));
    try {
      partnerState.invite = await partnerState.api.create(nameVal());
      render();
      shareInvite(partnerState.invite);
    } catch (err) {
      toast(err.message);
    }
  });
  $('#iv-create')?.addEventListener('click', (e) => create(e.currentTarget));
  $('#iv-rename')?.addEventListener('click', (e) => create(e.currentTarget));
  $('#iv-share')?.addEventListener('click', () => shareInvite(inv));
  $('#iv-copy')?.addEventListener('click', () => copyCode(inv.code));
  $('#iv-revoke') && armed($('#iv-revoke'), async () => {
    try {
      await partnerState.api.revoke();
      partnerState.invite = null;
      toast('Einladung zurückgezogen');
      go('mehr', null, { replace: true });
    } catch (err) {
      toast(err.message);
    }
  }, 'Nochmal tippen: Einladung zurückziehen');
};

RENDER.code = () => {
  root.innerHTML = `
    ${topbar({ title: 'Ich habe einen Code', back: ['mehr', 'du', 'Zurück'] })}
    <form class="panel form" id="cd-form" novalidate>
      <div class="field"><label class="label" for="cd-code">Gib den Code ein, den du bekommen hast</label>
        <input class="input code-input" id="cd-code" value="DW-" autocapitalize="characters" spellcheck="false" maxlength="12"></div>
      <p class="warn-text" id="cd-err" role="alert" hidden></p>
      <button class="btn primary big" type="submit">Verbinden</button>
      <small class="muted">Deine eigenen Ideen, Merkliste und Dates nimmst du mit.</small>
    </form>`;
  bindBack();
  const inp = $('#cd-code');
  inp.addEventListener('input', () => {
    inp.value = normCode(inp.value).slice(0, 12);
    $('#cd-err').hidden = true;
  });
  $('#cd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    withBusy(e.submitter, async () => {
      try {
        const res = await partnerState.api.accept(inp.value);
        if (res.error) {
          $('#cd-err').textContent = res.error;
          $('#cd-err').hidden = false;
          return;
        }
        if (res.old_settings) setJoinInfo({ oldSettings: res.old_settings, oldRole: res.old_role, inviter: res.inviter });
        const c = getConfig();
        saveConfig({ url: c.url, key: c.key, coupleId: res.couple_id });
        session.justJoined = true;
        location.replace(location.pathname); // neu laden, zur Startseite
      } catch (err) {
        $('#cd-err').textContent = err.message;
        $('#cd-err').hidden = false;
      }
    });
  });
};

RENDER.trennen = () => {
  const p = partnerName() || 'deinem Partner';
  if (!partnerJoined()) return go('mehr', null, { replace: true });
  root.innerHTML = `
    ${topbar({ title: 'Verbindung trennen', back: ['mehr', 'du', 'Zurück'] })}
    <section class="panel form">
      <p>Wenn du die Verbindung mit ${esc(p)} trennst, könnt ihr nicht mehr gemeinsam planen. Das passiert mit euren Daten:</p>
      <ul class="trenn-list">
        <li><strong>Vergangene Dates, Erinnerungen, Fotos:</strong> Ihr behaltet beide eine Kopie (Archiv, nur lesbar).</li>
        <li><strong>Geplante Dates:</strong> bleiben bei der Person, die sie geplant hat.</li>
        <li><strong>Eigene Ideen und Merkliste:</strong> bleiben bei der Person, die sie erstellt hat.</li>
        <li><strong>Versteckte Dates und Ausgaben:</strong> bleiben bei dir bzw. ${esc(p)}.</li>
        <li><strong>Kostenausgleich:</strong> wird mit dem aktuellen Stand abgeschlossen und bleibt lesbar.</li>
        <li><strong>Jahrestag und Beziehungsstatus:</strong> werden in beiden Konten gelöscht.</li>
        <li><strong>Geteilte Community-Dates unter eurem Paarnamen:</strong> erscheinen wieder unter dem Vornamen.</li>
      </ul>
      <p class="muted small">${esc(p)} bekommt keinen Push, sieht aber beim nächsten Öffnen einen neutralen Hinweis. Ihr könnt euch später wieder verbinden.</p>
      <div class="field"><label class="label" for="tr-word">Zum Bestätigen „TRENNEN“ eintippen</label><input class="input" id="tr-word" autocapitalize="characters" autocomplete="off"></div>
      ${(S().strips ?? []).length ? `<div class="banner warn">${icon('alert')}<span><strong>Eure ${(S().strips ?? []).length === 1 ? 'Fotostreifen' : `${(S().strips ?? []).length} Fotostreifen`} werden beim Trennen für euch beide gelöscht.</strong> Sichert sie vorher als Bilder auf dem Handy.</span></div>
      <button type="button" class="btn big" id="tr-save-strips">${icon('download')}Streifen als Bilder speichern</button>` : ''}
      <button type="button" class="btn danger big" id="tr-go" disabled>Endgültig trennen</button>
    </section>`;
  bindBack();
  $('#tr-save-strips')?.addEventListener('click', (e) => withBusy(e.currentTarget, () => shareStrips(stripsSorted())));
  const w = $('#tr-word');
  w.addEventListener('input', () => ($('#tr-go').disabled = w.value.trim().toUpperCase() !== 'TRENNEN'));
  $('#tr-go').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    try {
      await deleteAllStrips().catch(() => {});
      const n = await partnerState.api.disconnect();
      const c = getConfig();
      saveConfig({ url: c.url, key: c.key, coupleId: n });
      store.clearDeviceData();
      location.replace(location.pathname); // neu laden, zur Startseite
    } catch (err) {
      toast(err.message);
    }
  }));
};

/* ================================================================ 1. Start */

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Schöne Nacht' : h < 11 ? 'Guten Morgen' : h < 17 ? 'Hallo' : h < 22 ? 'Guten Abend' : 'Schöne Nacht';
}

/* --- Rundum-Service: Vorbereitung und Begleiter am Date-Tag ---------------- */

/** Was vor dem Date zu tun ist – automatisch aus dem Plan abgeleitet. */
function prepTasks(plan, { secret = false } = {}) {
  const out = [];
  const add = (text, href = '', label = '') => out.some((x) => x.text === text) || out.push({ text, href, label });
  const firstTravel = plan.steps.find((x) => /^anfahrt/i.test(x.title ?? ''));
  const firstPlace = plan.steps.find((x) => x.place?.lat != null)?.place;
  if (firstTravel && firstPlace) add(`Um ${firstTravel.time} Uhr losfahren`, directionsLink(firstPlace, /zu fuß/i.test(firstTravel.note ?? '') ? 'walking' : 'driving'), 'Route');
  for (const st of plan.steps) {
    const p = st.place;
    if (!p) continue;
    const food = st.links?.some((l) => l.label === 'Reservieren') || ['restaurant', 'finedining', 'tapas', 'burger', 'brunch'].includes(p.category);
    if (food) {
      const res = p.reservationUrl || p.website || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name} ${p.street ?? ''} reservieren`)}`;
      add(`Tisch für ${st.time} Uhr reservieren: ${p.name}`, res, p.reservationUrl ? 'Reservieren' : p.website ? 'Webseite' : 'Suchen');
    }
    if (['escape', 'cooking', 'pottery', 'theatre', 'bowling', 'spa', 'arcade', 'blacklight'].includes(p.category)) {
      add(`${['spa'].includes(p.category) ? 'Eintritt & Öffnungszeiten prüfen' : 'Termin buchen'}: ${p.name}`, p.website || mapLink(p), p.website ? 'Webseite' : 'Karte');
    }
  }
  for (const t of plan.todos ?? []) add(t);
  // Kleidung & Wetter gehören bei Überraschungen in den Hinweis für beide, nicht in die geheime Vorbereitung
  if (!secret) for (const x of wearHint(plan.weather).split(' · ').filter(Boolean)) add(x);
  const ingr = recipeIngredients(planRecipes(plan));
  for (const x of (ingr.length ? ingr : plan.shop ?? []).filter((y) => !isBasic(y))) add(`Besorgen: ${x}`);
  for (const x of plan.ready ?? []) add(/^am vortag/i.test(x) ? x : `Bereitlegen: ${x}`);
  return out;
}

function prepPanel(plan, checks, attr, title) {
  const tasks = prepTasks(plan, { secret: attr === 'data-check' });
  if (!tasks.length) return '';
  const done = tasks.filter((t) => checks?.[t.text]).length;
  return `
    <section class="panel prep">
      <div class="panel-head">${icon('check')}<h2>${title}</h2><span class="prep-count">${done} / ${tasks.length}</span></div>
      <ul class="items">
        ${tasks.map((t) => `
          <li class="item ${checks?.[t.text] ? 'done' : ''}">
            <label class="check"><input type="checkbox" ${attr}="${esc(t.text)}" ${checks?.[t.text] ? 'checked' : ''}><span class="grow">${esc(t.text)}</span></label>
            ${t.href ? `<a class="link sm" href="${esc(t.href)}" target="_blank" rel="noopener">${esc(t.label || 'Öffnen')}${icon('external')}</a>` : ''}
          </li>`).join('')}
      </ul>
    </section>`;
}

/** Karte auf der Startseite: heute oder morgen ist Date-Tag. */
function dateDayCard() {
  const t = isoDate(today());
  const tm = isoDate(addDays(today(), 1));
  const limit = isoDate(addDays(today(), 14));
  const d = S().dates.filter((x) => x.date >= t && x.date <= limit && !x.failed && !dateIsOver(x)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
  if (!d) return '';
  const n = daysBetween(today(), parseISO(d.date));
  const soon = d.date === t || d.date === tm;
  const when = d.date === t ? 'Heute' : d.date === tm ? 'Morgen' : fmtDate(d.date, { weekday: 'long' });
  const left = soon ? '' : ` · noch ${n} Tage`;
  if (isHiddenFromMe(d)) {
    return `
      <article class="dateday">
        <p class="eyebrow">${when}, ${esc(d.start)} Uhr${left}</p>
        <h2>Überraschung von ${esc(nameOf(d.plannedBy))}</h2>
        ${d.hint ? `<p class="muted">Hinweis: „${esc(d.hint)}“</p>` : '<p class="muted">Lass dich überraschen.</p>'}
        ${d.wear ? `<p class="muted">${icon('snow')}${esc(d.wear)}</p>` : ''}
      </article>`;
  }
  const plan = fullPlan(d);
  if (!plan) return '';
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const next = d.date === t ? plan.steps.find((x, i) => (plan.steps[i + 1]?.time ?? plan.end) > hhmm && !/^(weg|anfahrt)/i.test(x.title)) : null;
  const tasks = prepTasks(plan, { secret: !!d.surprise });
  const checks = d.surprise ? S().secrets[d.id]?.checks : d.checks;
  // Nur eine Station: „Als Nächstes“ würde die Überschrift doppeln
  const stations = plan.steps.filter((x) => !/^(weg|anfahrt|heimweg|rückfahrt)/i.test(x.title ?? ''));
  const open = tasks.filter((x) => !checks?.[x.text]).length;
  const target = (next ?? plan.steps.find((x) => x.place))?.place;
  const dayBefore = d.date === tm ? (plan.ready ?? []).filter((x) => /^am vortag/i.test(x)) : [];
  return `
    <article class="dateday">
      <p class="eyebrow">${when}, ${soon ? `${esc(plan.start)}–${esc(plan.end)}` : esc(plan.start)} Uhr${left}</p>
      <h2>${esc(plan.title)}</h2>
      ${FE2 && d.date === t ? oclockHTML(d) : ''}
      ${next && stations.length > 1 && next.title !== plan.title ? `<p class="dd-next">${icon('clock')}<span>Als Nächstes · <strong>${esc(next.time)}</strong> ${esc(next.title)}</span></p>` : ''}
      ${dayBefore.map((x) => `<p class="dd-next">${icon('bell')}<span><strong>Heute dran denken:</strong> ${esc(x.replace(/^am vortag:?\s*/i, '').replace(/^den /, 'Den ').replace(/^\w/, (c) => c.toUpperCase()))}</span></p>`).join('')}
      ${open ? `<p class="muted small">${open} ${open === 1 ? 'Sache' : 'Sachen'} noch vorzubereiten</p>` : tasks.length ? `<p class="muted small">${icon('check', 'inline')} Alles vorbereitet</p>` : ''}
      <div class="row gap">
        <button class="btn primary sm" data-open-date="${d.id}">${d.date === t ? 'Zum Date' : 'Vorbereiten'}</button>
        ${FE2 && d.date === t ? `<button class="btn sm" data-talk-date="${d.id}">${icon('chat')}Gesprächskarten</button>` : ''}
        ${soon && target?.lat != null ? `<a class="btn sm" href="${esc(directionsLink(target, 'driving'))}" target="_blank" rel="noopener">${icon('route')}Route</a>` : ''}
      </div>
    </article>`;
}

/**
 * Neuer Termin für ein Date, das nicht geklappt hat: am liebsten derselbe Wochentag nächste Woche.
 * Geprüft wird, ob die Idee dann noch geht (Saison, Wochentag, Orte geöffnet, Weihnachtsmarkt noch da).
 * Sonst der nächste passende Tag – oder eine ähnliche Idee. Ergebnis: { iso, idea, kind: 'week'|'later'|'similar' } oder null.
 */
function replanSuggestion(d) {
  const plan = fullPlan(d);
  const idea = (plan?.ideaId && (ideaById(plan.ideaId) ?? tempIdeas.get(plan.ideaId))) || null;
  const first = (() => {
    let nx = addDays(parseISO(d.date), 7);
    while (nx <= today()) nx = addDays(nx, 7);
    return nx;
  })();
  const fitsOn = (x, iso) => {
    if (!x) return false;
    if (weatherFit(x, { date: iso, weather: { known: false } }) === false && x.place !== 'draußen') return false;
    if (x.place === 'draußen' && (x.season || x.seasonKey) && !ideaInSeason(x, iso)) return false;
    // Orte aus dem gespeicherten Plan: an dem Tag zur gleichen Uhrzeit geöffnet? Weihnachtsmarkt noch im Zeitraum?
    for (const st of plan?.steps ?? []) {
      if (!st.place) continue;
      const pl = placeIndex.get(st.place.id) ?? st.place;
      if (stationOpen(pl, iso, st.time, st.min) === false) return false;
    }
    if ((plan?.steps ?? []).some((st) => /weihnachtsmarkt|christkindl/i.test(st.title ?? '')) && iso.slice(5) > '12-23') return false;
    return true;
  };
  if (idea && fitsOn(idea, isoDate(first))) return { iso: isoDate(first), idea, kind: 'week' };
  if (idea) {
    // Sonst der nächste passende Tag ab morgen (z. B. Weihnachtsmarkt noch vor dem 24.12.)
    for (let k = 1; k <= 28; k++) {
      const iso = isoDate(addDays(today(), k));
      if (iso !== isoDate(first) && fitsOn(idea, iso)) return { iso, idea, kind: 'later' };
    }
  }
  // Ähnliche Idee: gleiche Familie oder gleiche Stimmung, passt am Wunschtag
  const moods = plan?.moods ?? idea?.moods ?? [];
  const sim = allIdeas()
    .filter((x) => x.id !== idea?.id && !x.generated && !x.event && ideaInSeason(x, isoDate(first)) && weatherFit(x, { date: isoDate(first), weather: { known: false } }) !== false)
    .map((x) => ({ x, sc: (idea?.family && x.family === idea.family ? 3 : 0) + (x.moods ?? []).filter((m) => moods.includes(m)).length + (x.place === (plan?.place ?? idea?.place) ? 1 : 0) }))
    .filter((y) => y.sc >= 2)
    .sort((a, b) => b.sc - a.sc)[0]?.x;
  return sim ? { iso: isoDate(first), idea: sim, kind: 'similar' } : null;
}
const FAIL_REASONS = [['wetter', 'Wetter'], ['zeit', 'Keine Zeit'], ['krank', 'Krank'], ['ort-zu', 'Ort war zu']];
/** „Hat leider nicht geklappt“: zählt nicht – und Datewell schlägt einen neuen Termin vor. */
function markDateFailed(id) {
  store.update((s) => {
    const x = s.dates.find((y) => y.id === id);
    if (x) x.failed = true;
  });
  toast('Schade! Datewell schlägt euch einen neuen Termin vor.');
  render();
}
async function replanFailed(id, el) {
  const d = S().dates.find((x) => x.id === id);
  if (!d) return;
  store.update((s) => {
    const x = s.dates.find((y) => y.id === id);
    if (x) x.replanDone = true;
  });
  const sug = replanSuggestion(d);
  if (!sug || !myRole()) return go('neu');
  const { iso, idea } = sug;
  tempIdeas.set(idea.id, idea);
  await withBusy(el, async () => {
    await prepareSession({ date: iso, daytime: d.daytime ?? (d.start >= '17:00' ? 'abend' : 'tag'), budget: Math.max(L().lastSearch.budget, idea.cost ?? 0), reach: 2, radiusKm: L().lastSearch?.radiusKm || 15 }, null);
    drafts[idea.id] = { start: (sug.kind !== 'similar' && d.start) || defaultStart(idea, session.ctx.daytime), surprise: !!d.surprise, hint: d.hint ?? '', picks: {}, near: null, openAlt: null, duration: null, variant: 0 };
    session.backTo = ['start', '', 'Start'];
    go('plan', idea.id);
  });
}

/** „Wie war euer …?“ – direkt bewerten mit 5 Herzen (1 Tipp speichert). */
function rateCards() {
  const role = myRole();
  if (!role) return '';
  return S().dates.filter((x) => dateState(x) === 'open' && !isHiddenFromMe(x) && !x.ratings?.[role]).slice(0, 2).map((d) => `
    <article class="rate-card">
      <p class="rc-title">Wie war euer ${esc(dateTitle(d))}?</p>
      <p class="muted small">${esc(relDay(d.date) ?? fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
      <div class="rc-hearts" role="group" aria-label="Bewertung">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="rc-heart" data-quick-rate="${d.id}|${n}" aria-label="${n} von 5">${icon('heart')}</button>`).join('')}
      </div>
      <button type="button" class="linkish small" data-date-failed="${d.id}">Hat leider nicht geklappt</button>
    </article>`).join('');
}

function inboxItems() {
  const s = S();
  const role = myRole();
  const t = isoDate(today());
  const items = [];
  const rs = rhythmStatus(s.dates, s.settings.datesPerMonth);
  const turn = nextPlanner();
  const openReq = s.requests.some((x) => x.status === 'open');
  for (const r of s.requests.filter((x) => x.status === 'open')) {
    if (r.to === role && FE2) {
      const wishTitle = r.idea?.title || ideaById(r.ideaId)?.title || r.note || 'Ein Date mit dir';
      items.push(`
        <button type="button" class="fd-half fd-note" data-plan-request="${r.id}" style="--tilt:${(hashStr(r.id) % 5) - 3}deg">
          <span class="fd-tape" aria-hidden="true"></span>
          <small class="fd-k">${esc(nameOf(r.from).toUpperCase())} WÜNSCHT SICH</small>
          <strong>${keepHyphenWords(wishTitle)}</strong>
          <span class="fd-meta">${esc(relDay(r.ctx.date) ?? fmtShort(r.ctx.date))}</span>
          <span class="fd-go">Planen ›</span>
        </button>`);
    } else if (r.to === role) {
      items.push(`
        <article class="inbox-item accent">
          <div class="inbox-ico">${icon('gift')}</div>
          <div class="grow">
            <strong>${esc(nameOf(r.from))} wünscht sich ein Date von dir</strong>
            <p>${ctxLine(r.ctx)}${r.note ? ` · „${esc(r.note)}“` : ''}</p>
          </div>
          <button class="btn primary sm" data-plan-request="${r.id}">Planen</button>
        </article>`);
    } else if (r.from === role) {
      items.push(`
        <article class="inbox-item">
          <div class="inbox-ico">${icon('clock')}</div>
          <div class="grow">
            <strong>${esc(nameOf(r.to))} plant euer Date</strong>
            <p>${ctxLine(r.ctx)} · Lass dich überraschen</p>
          </div>
          <button class="btn ghost sm" data-cancel-request="${r.id}">Zurückziehen</button>
        </article>`);
    }
  }

  // Pro Art nur die neueste offene Umfrage zeigen
  const latestSurvey = {};
  for (const p of s.polls.filter((x) => x.status === 'open' && x.stage === 'survey')) {
    const k = p.kind ?? 'full';
    if (!latestSurvey[k] || p.createdAt > latestSurvey[k].createdAt) latestSurvey[k] = p;
  }
  delete latestSurvey.day; // „Welcher Tag passt?“ gibt es nur im Kalender
  if (!partnerJoined()) for (const k of Object.keys(latestSurvey)) delete latestSurvey[k]; // gemeinsame Umfragen erst zu zweit
  for (const p of Object.values(latestSurvey)) {
    const mine = !!p.survey?.[role];
    const theirs = !!p.survey?.[other(role)];
    const label = mine && theirs ? 'Beide fertig – Ergebnis ansehen' : mine ? `Warte auf ${esc(nameOf(other(role)))}` : `${p.createdBy === role ? 'Deine' : `${esc(nameOf(p.createdBy))} wartet auf deine`} Antworten (1 Minute)`;
    items.push(`
      <article class="inbox-item ${!mine || theirs ? 'accent' : ''}">
        <div class="inbox-ico">${icon(p.kind === 'day' ? 'calendar' : 'vote')}</div>
        <div class="grow"><strong>${p.kind === 'day' ? 'Welcher Tag passt euch?' : 'Worauf habt ihr Lust?'}</strong><p>${label}</p></div>
        <button class="btn ${!mine || theirs ? 'primary' : ''} sm" data-open-poll="${p.id}">${!mine ? 'Antworten' : 'Öffnen'}</button>
      </article>`);
  }

  for (const p of s.polls.filter((x) => partnerJoined() && x.status === 'open' && x.kind === 'swipe')) {
    const m = matchState(p);
    const label = m.matches.length ? `${m.matches.length} ${m.matches.length === 1 ? 'Match' : 'Matches'} – jetzt planen` : !m.mineDone ? `${p.createdBy === role ? 'Wisch weiter' : `${esc(nameOf(p.createdBy))} hat gestartet – wisch mit`} (${m.mine}/${p.deck.length})` : `Warte auf ${esc(nameOf(other(role)))} (${m.theirs}/${p.deck.length})`;
    const dayShort = (() => {
      const dd = parseISO(p.ctx.date);
      return `${WD_SHORT[dd.getDay()]}, ${dd.getDate()}. ${MONTHS[dd.getMonth()].slice(0, 3)}`;
    })();
    if (FE2) {
      items.push(`
      <button type="button" class="fd-half fd-match" data-open-poll="${p.id}" style="--tilt:${(hashStr(p.id) % 5) - 1}deg">
        <small class="fd-k">THE PERFECT MATCH</small>
        <strong>${esc(dayShort)}</strong>
        <span class="fd-meta">${m.matches.length ? `${m.matches.length} gemeinsame${m.matches.length === 1 ? 'r' : ''} Treffer` : label}</span>
        <span class="fd-go">${!m.mineDone ? 'Wischen' : 'Öffnen'} ›</span>
      </button>`);
      continue;
    }
    items.push(`
      <article class="inbox-item ${!m.mineDone || m.matches.length ? 'accent' : ''}">
        <div class="inbox-ico">${icon('heart')}</div>
        <div class="grow"><strong>Date-Match für ${relDay(p.ctx.date) ?? fmtShort(p.ctx.date)}</strong><p>${label}</p></div>
        <button class="btn ${!m.mineDone || m.matches.length ? 'primary' : ''} sm" data-open-poll="${p.id}">${!m.mineDone ? 'Wischen' : 'Öffnen'}</button>
      </article>`);
  }

  for (const p of s.polls.filter((x) => x.status === 'open' && x.stage !== 'survey' && x.kind !== 'swipe')) {
    const st = pollState(p);
    const label = st.bothDone
      ? st.matches.length ? `Match: ${esc(ideaById(st.matches[0])?.title ?? '')}` : 'Kein Match – neue Runde?'
      : st.mineDone ? `Warte auf ${esc(nameOf(other(role)))}` : 'Deine Stimme fehlt noch';
    items.push(`
      <article class="inbox-item ${!st.mineDone || st.bothDone ? 'accent' : ''}">
        <div class="inbox-ico">${icon('vote')}</div>
        <div class="grow"><strong>Abstimmung für ${relDay(p.ctx.date) ?? fmtShort(p.ctx.date)}</strong><p>${label}</p></div>
        <button class="btn ${!st.mineDone || st.bothDone ? 'primary' : ''} sm" data-open-poll="${p.id}">${!st.mineDone ? 'Abstimmen' : 'Öffnen'}</button>
      </article>`);
  }

  for (const d of s.dates.filter((x) => x.failed && !x.replanDone && daysBetween(parseISO(x.date), today()) <= 14).slice(0, 1)) {
    const sug = replanSuggestion(d);
    const day = sug ? fmtDate(sug.iso, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
    const line = !sug ? 'Sollen wir etwas Neues für euch suchen?'
      : sug.kind === 'week' ? `Lieber nächste Woche – ${day}?`
        : sug.kind === 'later' ? `Nächster passender Termin: ${day}.`
          : `Lieber etwas Ähnliches: ${sug.idea.title} am ${day}?`;
    items.push(`
      <article class="inbox-item">
        <div class="inbox-ico">${icon('calendar')}</div>
        <div class="grow"><strong>${esc(dateTitle(d))} hat leider nicht geklappt</strong><p>${esc(line)}</p>
          ${!d.failReason ? `<div class="fail-reasons"><span class="muted small">Woran lag’s?</span>${FAIL_REASONS.map(([k, l]) => `<button type="button" class="chip small" data-fail-reason="${d.id}|${k}">${l}</button>`).join('')}</div>` : ''}
          <button type="button" class="linkish small" data-replan-no="${d.id}">Nein, danke</button></div>
        <button class="btn primary sm" data-replan="${d.id}">Neu planen</button>
      </article>`);
  }

  const lpAll = s.dates.filter((x) => lpShows(x) && x.date >= t).sort((x, y) => (x.date + (x.start ?? '')).localeCompare(y.date + (y.start ?? '')));
  // Startseite: nur die nächste Überraschung als Brief, weitere als Hinweis darunter
  for (const d of FE2 ? lpAll.slice(0, 1) : lpAll) {
    const n = daysBetween(today(), parseISO(d.date));
    const more = lpAll.length - 1;
    items.push(FE2 ? `
      <div class="lp-preview inbox-lp">
        ${loveEnvHTML(d)}
        <p class="lp-under"><span><b>Überraschung von ${esc(nameOf(d.plannedBy))}</b> · ${n === 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`}</span><button type="button" class="linkish" data-open-date="${d.id}">Ansehen ›</button></p>
        ${more > 0 ? `<button type="button" class="lp-more linkish" data-go-dates-plan>+ ${more} weitere ${more === 1 ? 'Überraschung' : 'Überraschungen'}</button>` : ''}
      </div>` : `
      <article class="inbox-item gift">
        <div class="inbox-ico">${icon('gift')}</div>
        <div class="grow">
          <strong>Überraschung von ${esc(nameOf(d.plannedBy))}</strong>
          <p>${n === 0 ? 'Heute' : n === 1 ? 'Morgen' : `In ${n} Tagen`}, ${d.start} Uhr${d.hint ? ` · Hinweis: ${esc(d.hint)}` : ''}${d.wear ? ` · ${esc(d.wear)}` : ''}</p>
        </div>
        <button class="btn sm" data-open-date="${d.id}">Ansehen</button>
      </article>`);
  }

  for (const sp of upcomingSpecials(s.settings, 21).slice(0, 2)) {
    const when = sp.days === 0 ? 'heute' : sp.days === 1 ? 'morgen' : `in ${sp.days} Tagen`;
    items.push(`
      <article class="inbox-item special">
        <div class="inbox-ico special">${icon(sp.kind === 'geburtstag' ? 'gift' : sp.kind === 'sonstiges' ? 'star' : 'heart')}</div>
        <div class="grow"><strong>${esc(sp.label)} ${when}</strong><p>${fmtDate(sp.iso)}</p></div>
        <button class="btn sm" data-special="${sp.iso}">Date planen</button>
      </article>`);
  }
  for (const u of session.reportUpdates ?? []) {
    items.push(`
      <article class="inbox-item">
        <div class="inbox-ico">${icon('check')}</div>
        <div class="grow"><strong>Danke für deine Meldung</strong><p>${u.outcome === 'keep' ? `Wir haben „${esc(u.title ?? 'das Date')}“ geprüft und keinen Verstoß gefunden.` : `Wir haben „${esc(u.title ?? 'das Date')}“ geprüft und entfernt.`}</p></div>
        <button class="btn sm ghost" data-report-seen="${u.id}">OK</button>
      </article>`);
  }
  if (session.modOpen > 0) {
    items.push(`
      <article class="inbox-item">
        <div class="inbox-ico">${icon('check')}</div>
        <div class="grow"><strong>${session.modOpen} offene Meldung${session.modOpen === 1 ? '' : 'en'}</strong><p>In der Community wurde etwas gemeldet. Bitte zeitnah prüfen.</p></div>
        <button class="btn sm" data-go="moderation">Prüfen</button>
      </article>`);
  }
  for (const c of consents().filter((x) => x.status === 'open' && x.by !== role && partnerJoined())) {
    items.push(`
      <article class="inbox-item accent">
        <div class="inbox-ico">${icon(c.kind === 'share' ? 'share' : 'camera')}</div>
        <div class="grow">
          <strong>${c.kind === 'share' ? 'Mit der Community teilen?' : (c.phIds?.length ?? 0) > 1 ? 'Fotos öffentlich machen?' : 'Foto öffentlich machen?'}</strong>
          <p>${esc(nameOf(c.by))} möchte ${c.kind === 'share' ? `„${esc(c.title ?? 'euer Date')}“ mit der Community teilen${c.phIds?.length ? ` (mit ${c.phIds.length} ${c.phIds.length === 1 ? 'Foto' : 'Fotos'})` : ''}` : `${(c.phIds?.length ?? 0) > 1 ? `${c.phIds.length} Fotos` : 'ein Foto'} von „${esc(c.title ?? 'eurem Date')}“ öffentlich machen`} – einverstanden?</p>
          <div class="row gap wrap">${c.dateId ? `<button class="btn ghost sm" data-open-date="${c.dateId}">Ansehen</button>` : ''}<button class="btn primary sm" data-consent-yes="${c.id}">Einverstanden</button><button class="btn ghost sm" data-consent-no="${c.id}">Lieber nicht</button></div>
        </div>
      </article>`);
  }
  for (const c of consents().filter((x) => x.status === 'no' && x.by === role && !x.seen)) {
    items.push(`
      <article class="inbox-item">
        <div class="inbox-ico">${icon('lock')}</div>
        <div class="grow"><strong>Bleibt privat</strong><p>${esc(nameOf(other(role)))} möchte „${esc(c.title ?? 'euer Date')}“ lieber nicht ${c.kind === 'share' ? 'teilen' : 'öffentlich zeigen'}.</p></div>
        <button class="btn ghost sm" data-consent-seen="${c.id}">Okay</button>
      </article>`);
  }
  if (pairConsentPending()) {
    const pp = pairName();
    items.push(`
      <article class="inbox-item accent">
        <div class="inbox-ico">${icon('users')}</div>
        <div class="grow">
          <strong>Paarname für die Community?</strong>
          <p>${esc(nameOf(pp.proposedBy))} möchte geteilte Dates als „${esc(pp.name)}“ zeigen. Das geht nur, wenn du einverstanden bist.</p>
          <div class="row gap"><button class="btn primary sm" data-pair-consent="1">Einverstanden</button><button class="btn ghost sm" data-pair-consent="0">Lieber nicht</button></div>
        </div>
      </article>`);
  }
  return items;
}

function nextPlanner() {
  const t = S().settings.nextTurn;
  if (t === 'a' || t === 'b') return t;
  const last = [...S().dates]
    .filter((d) => d.plannedBy === 'a' || d.plannedBy === 'b')
    .sort((x, y) => (y.date + y.start).localeCompare(x.date + x.start))[0];
  return last ? other(last.plannedBy) : 'a';
}

RENDER.neu = () => RENDER.start();



/* ================================================================ Etappe 3: Spielgefühl
   Grundregel: Spaß ohne Druck. Keine Punkte zum Vergleichen, nichts geht verloren.
   Alles liegt pro Paar in settings.game und ist auf beiden Handys gleich. */
const gameState = () => S().settings.game ?? {};
function gameUpdate(fn) {
  store.update((st) => {
    const g = JSON.parse(JSON.stringify(st.settings.game ?? {}));
    fn(g);
    st.settings.game = g;
  });
}
/** Zufall mit festem Startwert – beide Handys ziehen dieselben Karten */
function seededRandom(str) {
  let h = 2166136261;
  for (const ch of String(str)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function dateTextOf(d) {
  const p = fullPlan(d) ?? d;
  const idea = ideaById(p.ideaId ?? d.ideaId);
  return [p.title, d.title, idea?.title, ...(p.steps ?? []).map((x) => `${x.title ?? ''} ${x.place?.name ?? ''} ${x.place?.category ?? ''}`)].filter(Boolean).join(' ').toLowerCase();
}
const dateAtHome = (d) => {
  const p = fullPlan(d) ?? d;
  const idea = ideaById(p.ideaId ?? d.ideaId);
  return idea?.reach === 0 || (!(p.steps ?? []).some((x) => x.place?.lat != null) && /zuhause|zu hause|daheim|wohnzimmer|küche|backen|kochen/.test(dateTextOf(d)));
};

/* --- Stickerheft: Sticker (früher Date-Pass/Stempel) ------------------------------------------------------ */
/** Mondalter in Tagen (0 = Neumond, ~14,77 = Vollmond) – genügt für ±1 Tag */
function moonAge(iso, hour = 21) {
  const t = new Date(`${iso}T${String(hour).padStart(2, '0')}:00:00`).getTime();
  const ref = Date.UTC(2000, 0, 6, 18, 14);
  const syn = 29.530588853;
  return ((((t - ref) / 864e5) % syn) + syn) % syn;
}
const dateWeather = (d) => (fullPlan(d) ?? d).weather ?? null;
const STAMPS = [
  { key: 'cafe', label: 'Café', ico: 'cup', test: (t, g) => g === 'cup' || /café|cafe|kaffee|frühstück|brunch/.test(t) },
  { key: 'fondue', label: 'Fondue', ico: 'utensils', test: (t) => /fondue|raclette/.test(t) },
  { key: 'kino', label: 'Kino', ico: 'film', test: (t, g) => g === 'film' || /kino|film/.test(t) },
  { key: 'picknick', label: 'Picknick', ico: 'leaf', test: (t) => /picknick/.test(t) },
  { key: 'konzert', label: 'Konzert', ico: 'music', test: (t, g) => g === 'music' || /konzert|jazz|oper\b|live-musik|livemusik/.test(t) },
  { key: 'markt', label: 'Markt', ico: 'tree', test: (t) => /markt|christkindl/.test(t) },
  { key: 'sterne', label: 'Sterne', ico: 'star', test: (t) => /sterne|sternen|planetarium|sternwarte/.test(t) },
  { key: 'sauna', label: 'Sauna', ico: 'leaf', test: (t) => /sauna|therme|wellness|\bspa\b/.test(t) },
  { key: 'kochen', label: 'Kochen', ico: 'utensils', test: (t) => /kochkurs|kochen|kochabend|pasta selbst|risotto|menü zu zweit/.test(t) },
  { key: 'ausflug', label: 'Ausflug', ico: 'car', test: (t, g, d) => ideaById(d.ideaId)?.reach === 2 || /ausflug|tagestrip|bergtour/.test(t) },
  { key: 'museum', label: 'Museum', ico: 'frame', test: (t, g) => g === 'frame' || /museum|ausstellung|galerie/.test(t) },
  { key: 'ueberraschung', label: 'Überraschung', ico: 'gift', test: (t, g, d) => !!d.surprise },
  { key: 'backen', label: 'Backen', ico: 'home', test: (t) => /backen|plätzchen|kuchen|lebkuchen|kekse|torte|waffeln/.test(t) },
  { key: 'spiele', label: 'Spieleabend', ico: 'game', test: (t, g) => (g === 'game' && !/bowling|minigolf|billard|dart/.test(t)) || /spieleabend|brettspiel|kartenspiel|rätsel|escape|quiz|puzzle/.test(t) },
  { key: 'bowling', label: 'Bowling & Co.', ico: 'dice', test: (t) => /bowling|minigolf|billard|darts?\b|kegeln/.test(t) },
  { key: 'buehne', label: 'Bühne', ico: 'mask', test: (t, g) => g === 'mask' || /theater|kabarett|musical|lesung|comedy|improv/.test(t) },
  { key: 'tanzen', label: 'Tanzen', ico: 'music', test: (t) => /tanz|club|salsa|disco/.test(t) },
  { key: 'wandern', label: 'Wandern', ico: 'mountain', test: (t, g) => g === 'mountain' || /wander|spaziergang durch|naturspaziergang|waldspaziergang|im wald/.test(t) },
  { key: 'schnee', label: 'Erster Schnee', ico: 'snow', rare: true, riddle: 'Wenn die Welt weiß wird …', hint: 'Macht ein Date an einem Tag mit Schnee.', test: (t, g, d) => {
    const w = dateWeather(d);
    return !!(w?.snow || /schnee/i.test(w?.label ?? ''));
  } },
  { key: 'jahrestag', label: 'Jahrestag', ico: 'heart', rare: true, riddle: 'Ein ganz besonderer Tag', hint: 'Macht ein Date an eurem Jahrestag.', test: (t, g, d) => !!S().settings.anniversary && String(S().settings.anniversary).slice(5, 10) === d.date.slice(5, 10) },
  { key: 'sonnenaufgang', label: 'Sonnenaufgang', ico: 'sun', rare: true, riddle: 'Für Frühaufsteher', hint: 'Ein Date, das vor 8 Uhr beginnt.', test: (t, g, d) => !!d.start && d.start < '08:00' },
  { key: 'vollmond', label: 'Vollmond', ico: 'moon', rare: true, riddle: 'Wenn der Mond ganz rund ist', hint: 'Ein Date-Abend in einer Vollmondnacht.', test: (t, g, d) => (d.start ?? '') >= '17:00' && Math.abs(moonAge(d.date) - 14.765) <= 1.2 },
  { key: 'regentanz', label: 'Regentanz', ico: 'rain', rare: true, riddle: 'Nass werden lohnt sich', hint: 'Ein Date draußen, während es regnet.', test: (t, g, d) => {
    const w = dateWeather(d);
    return !dateAtHome(d) && !!(w?.rain || /regen|schauer|niesel/i.test(w?.label ?? ''));
  } },
  { key: 'spontan', label: 'Spontan', ico: 'sparkle', rare: true, riddle: 'Heute gedacht, heute gemacht', hint: 'Ein Date, das am selben Tag geplant und erlebt wurde.', test: (t, g, d) => !!d.createdAt && isoDate(new Date(d.createdAt)) === d.date },
];
/** Belohnungen: nur Optik, nichts Wichtiges wird gesperrt */
const PASS_REWARDS = [
  { n: 3, key: 'seal-oliv', label: 'Siegelfarbe Oliv' },
  { n: 6, key: 'back-kirschen', label: 'Kartenrückseite Kirschen' },
  { n: 10, key: 'frame-briefmarke', label: 'Polaroid-Rahmen Briefmarke' },
  { n: 15, key: 'seal-monogramm', label: 'Siegel mit eurem Monogramm' },
  { n: 20, key: 'back-goldkaro', label: 'Kartenrückseite Goldkaro' },
  { n: 24, key: 'urkunde', label: 'Urkunde „Unser volles Stickerheft“' },
];
const stampCount = () => passStamps().filter((x) => x.got).length;
const rewardOpen = (key) => stampCount() >= (PASS_REWARDS.find((r) => r.key === key)?.n ?? 99);
/** Gewähltes Aussehen (gilt für euch beide); Standard bleibt wie bisher */
function look() {
  const l = S().settings.look ?? {};
  return {
    seal: l.seal === 'oliv' && rewardOpen('seal-oliv') ? 'oliv' : 'standard',
    mono: !!l.mono && rewardOpen('seal-monogramm'),
    back: l.back === 'kirschen' && rewardOpen('back-kirschen') ? 'kirschen' : l.back === 'goldkaro' && rewardOpen('back-goldkaro') ? 'goldkaro' : 'standard',
    frame: l.frame === 'briefmarke' && rewardOpen('frame-briefmarke') ? 'briefmarke' : 'standard',
  };
}
/** Gesammelte Sticker: aus den erlebten Dates berechnet, bleiben für immer */
function passStamps() {
  const got = new Map();
  for (const d of doneDates()) {
    const t = dateTextOf(d);
    const g = glyphName(dateEmoji(d));
    for (const st of STAMPS) if (!got.has(st.key) && st.test(t, g, d)) got.set(st.key, d);
  }
  return STAMPS.map((st) => ({ ...st, got: got.get(st.key) ?? null }));
}


/* --- Stickerheft: Sticker als SVG ----------------------------------------------
   Logik wie beim früheren Date-Pass (Kategorien, seltene, Belohnungen) – nur die Darstellung ist neu.
   Jeder Sticker: weißer Rand, weicher Schatten, Glanzlinie, fest gespeicherte leichte Drehung. */
const STICKER_FILLS = [
  { bg: '#4D0E12', ink: '#F4EEE3' }, // Weinrot
  { bg: '#DFB4B5', ink: '#4D0E12' }, // Rosé
  { bg: '#71774B', ink: '#F5EFC6' }, // Oliv
  { bg: '#F5EFC6', ink: '#4D0E12' }, // Butter
  { bg: '#383C23', ink: '#F5EFC6' }, // Seetang
  { bg: '#E08286', ink: '#4D0E12' }, // Pale Red
  { bg: '#D7E3BA', ink: '#383C23' }, // Pastellgrün
];
const STICKER_SHAPES = ['round', 'scallop', 'ticket', 'heart', 'oval'];
const hashStr = (s) => {
  let h = 7;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
};
/** Feste Drehung je Sticker (−10° … +10°), damit nichts springt */
const stickerTilt = (key) => (hashStr(`tilt-${key}`) % 21) - 10;
function scallopCirclePath(cx, cy, R, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  const chord = 2 * R * Math.sin(Math.PI / n);
  const r = (chord * 0.56).toFixed(2);
  return `M${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}${pts.map((_, i) => {
    const q = pts[(i + 1) % n];
    return ` A${r} ${r} 0 0 1 ${q[0].toFixed(2)} ${q[1].toFixed(2)}`;
  }).join('')}Z`;
}
const STICKER_PATH = {
  round: 'M50 6 A44 44 0 1 1 49.99 6 Z',
  scallop: scallopCirclePath(50, 50, 39, 14),
  ticket: 'M8 24 H92 V41 A9 9 0 0 0 92 59 V76 H8 V59 A9 9 0 0 0 8 41 Z',
  heart: 'M50 88 C20 67 6 51 6 33 C6 18 17 9 30 9 C39 9 46 14 50 21 C54 14 61 9 70 9 C83 9 94 18 94 33 C94 51 80 67 50 88 Z',
  oval: 'M5 50 A45 33 0 1 0 95 50 A45 33 0 1 0 5 50 Z',
};
const STICKER_GLOSS = {
  round: 'M22 30 Q30 16 46 12', scallop: 'M24 30 Q32 18 46 15', ticket: 'M16 31 Q30 28 46 29',
  heart: 'M16 26 Q20 15 31 15', oval: 'M14 42 Q22 25 42 20',
};
let stickerSeq = 0;
/** Aussehen eines Stickers (Form, Farbe, Muster) – fest je Kategorie */
function stickerStyle(st) {
  const i = Math.max(0, STAMPS.findIndex((x) => x.key === st.key));
  if (st.rare) return { shape: 'scallop', fill: { bg: '#F5EFC6', ink: '#4D0E12' }, pattern: 'none', font: 'display', rare: true };
  const shape = STICKER_SHAPES[i % STICKER_SHAPES.length];
  return {
    shape,
    fill: STICKER_FILLS[(i * 3) % STICKER_FILLS.length],
    // runde Sticker tragen Umlaufschrift – dort bleibt die Mitte ruhig, damit das Etikett lesbar ist
    pattern: shape === 'round' ? 'none' : i % 4 === 1 ? 'stripes' : i % 4 === 3 ? 'karo' : 'none',
    font: i % 2 ? 'script' : 'display',
  };
}
const svgEsc = (t) => esc(String(t ?? ''));
/** Sticker als SVG. d = das Date, das ihn eingebracht hat (für Datum/Umlaufschrift) */
function stickerSVG(st, d = null, { cls = '' } = {}) {
  const sty = stickerStyle(st);
  const id = `sk${++stickerSeq}`;
  const P = STICKER_PATH[sty.shape];
  const dt = d?.date ? `${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.${d.date.slice(0, 4)}` : '';
  const dtShort = d?.date ? `${d.date.slice(8, 10)} · ${d.date.slice(5, 7)} · ${d.date.slice(2, 4)}` : '';
  const label = st.label.replace(' & Co.', '');
  const ink = sty.fill.ink;
  const labelBox = sty.pattern !== 'none';
  const fontFam = sty.font === 'script' ? "'Pinyon Script', cursive" : "Gloock, Georgia, serif";
  const maxW = sty.shape === 'ticket' || sty.shape === 'oval' ? 70 : 58;
  const fs = Math.min(sty.font === 'script' ? 25 : 19, maxW / (label.length * (sty.font === 'script' ? 0.42 : 0.56)));
  const defs = [];
  if (sty.pattern === 'stripes') defs.push(`<pattern id="${id}p" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(90)"><rect width="10" height="10" fill="${sty.fill.bg}"/><rect width="5" height="10" fill="#FBF7F0" opacity=".55"/></pattern>`);
  if (sty.pattern === 'karo') defs.push(`<pattern id="${id}p" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="${sty.fill.bg}"/><rect width="5" height="5" fill="#FBF7F0" opacity=".45"/><rect x="5" y="5" width="5" height="5" fill="#FBF7F0" opacity=".45"/></pattern>`);
  if (sty.rare) defs.push(`<linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#E9C46A" stop-opacity="0"/><stop offset=".45" stop-color="#E9C46A" stop-opacity=".55"/><stop offset=".55" stop-color="#FFF6D8" stop-opacity=".7"/><stop offset="1" stop-color="#C9A54C" stop-opacity=".25"/></linearGradient>`);
  let mid = '';
  if (sty.shape === 'round') {
    const title = (d ? dateTitle(d) : st.label).toUpperCase();
    const ring = `${title.length > 22 ? `${title.slice(0, 21)}…` : title}${dt ? ` · ${dt}` : ''} ·`;
    defs.push(`<path id="${id}r" d="M50 50 m-34 0 a34 34 0 1 1 68 0 a34 34 0 1 1 -68 0"/>`);
    mid = `<text font-family="DM Sans, sans-serif" font-size="6.6" letter-spacing="1.3" fill="${ink}"><textPath href="#${id}r" textLength="206" lengthAdjust="spacing">${svgEsc(ring)}</textPath></text>
      <text x="50" y="${sty.font === 'script' ? 57 : 56}" text-anchor="middle" font-family="${fontFam}" font-size="${Math.min(fs, 21).toFixed(1)}" fill="${ink}">${svgEsc(label)}</text>`;
  } else {
    const cy = sty.shape === 'heart' ? 46 : 50;
    const box = labelBox ? `<rect x="${50 - (maxW + 8) / 2}" y="${cy - 14}" width="${maxW + 8}" height="${dtShort ? 30 : 24}" rx="2" fill="#F4EEE3" transform="rotate(-4 50 ${cy})"/>` : '';
    const tInk = labelBox ? '#4D0E12' : ink;
    mid = `${box}<g transform="rotate(${labelBox ? -4 : 0} 50 ${cy})"><text x="50" y="${cy + (dtShort ? 2 : 5)}" text-anchor="middle" font-family="${fontFam}" font-size="${fs.toFixed(1)}" fill="${tInk}">${svgEsc(label)}</text>
      ${dtShort ? `<text x="50" y="${cy + 11}" text-anchor="middle" font-family="DM Sans, sans-serif" font-size="5.6" letter-spacing="1.2" fill="${tInk}" opacity=".85">${dtShort}</text>` : ''}</g>`;
  }
  return `<svg class="sk ${cls}" viewBox="0 0 100 100" aria-hidden="true">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}
    <path d="${P}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="10" stroke-linejoin="round"/>
    <path d="${P}" fill="${sty.pattern === 'none' ? sty.fill.bg : `url(#${id}p)`}"/>
    ${sty.rare ? `<path d="${P}" fill="url(#${id}g)"/><text x="50" y="27" text-anchor="middle" font-size="9" fill="#B08A2E">✦</text>` : ''}
    ${mid}
    <path d="${STICKER_GLOSS[sty.shape]}" fill="none" stroke="#FFFFFF" stroke-opacity=".6" stroke-width="2.6" stroke-linecap="round"/>
  </svg>`;
}
/** Sticker eines erlebten Dates (erste passende Kategorie) */
function stickerOfDate(d) {
  if (!d || d.failed) return null;
  const t = dateTextOf(d);
  const g = glyphName(dateEmoji(d));
  return STAMPS.find((st) => !st.rare && st.test(t, g, d)) ?? STAMPS.find((st) => st.rare && st.test(t, g, d)) ?? null;
}
/** Kleiner Sticker für Listen (ca. 54 px) – sonst das bisherige Symbol */
function dateStickerHTML(d, fallback) {
  const st = stickerOfDate(d);
  return st ? `<span class="sk-mini" style="--tilt:${stickerTilt(st.key)}deg">${stickerSVG(st, d)}</span>` : fallback;
}

RENDER.pass = () => {
  const list = passStamps();
  const n = list.filter((x) => x.got).length;
  const rare = list.find((x) => x.rare && !x.got);
  const q = questNow();
  const nx = PASS_REWARDS.find((r) => r.n > n);
  const nextLine = nx ? (nx.n - n === 1 ? `nächster Sticker schaltet „${nx.label.replace(/^Kartenrückseite |^Siegelfarbe |^Polaroid-Rahmen /, '')}“ frei` : `noch ${nx.n - n} Sticker bis „${nx.label.replace(/^Kartenrückseite |^Siegelfarbe |^Polaroid-Rahmen /, '')}“`) : 'alle Belohnungen freigeschaltet';
  const pages = [];
  for (let i = 0; i < list.length; i += 9) pages.push(list.slice(i, i + 9));
  setThemeColor('#4D0E12');
  const cell = (st) => {
    if (st.got) return `<button type="button" class="sk-cell got ${st.rare ? 'rare' : ''}" data-sk="${st.key}" data-open-date="${st.got.id}" style="--tilt:${stickerTilt(st.key)}deg" aria-label="${st.rare ? 'Seltener Sticker' : 'Sticker'} ${esc(st.label)} – ${esc(dateTitle(st.got))}">${stickerSVG(st, st.got)}</button>`;
    return `<span class="sk-cell miss ${st.rare ? 'rare' : ''}" data-sk="${st.key}" aria-label="${st.rare ? `Seltener Sticker, noch offen: ${esc(st.riddle)}` : `${esc(st.label)}, noch frei`}"><span class="sk-dash">${st.rare ? `<b aria-hidden="true">✦</b><small>${esc(st.riddle)}</small>` : `<span>${esc(st.label)}</span><small>noch frei</small>`}</span></span>`;
  };
  root.innerHTML = `
    ${topbar({ title: '', back: ['dates', '', 'Unsere Dates'] })}
    <header class="sk-head v2-wave" style="--wave: var(--wein)">
      <p class="v2-kicker sk-pageno" id="sk-pageno" aria-live="polite">SEITE 1 VON ${pages.length}</p>
      <p class="script sk-unser">unser</p>
      <h1>Stickerheft</h1>
      <p class="sk-sub">${n} von ${list.length} gesammelt · ${esc(nextLine)}</p>
    </header>
    <div class="sk-pages" id="sk-pages">${pages.map((pg, i) => `<section class="sk-page" aria-label="Seite ${i + 1} von ${pages.length}">${pg.map(cell).join('')}</section>`).join('')}</div>
    <div class="sk-dots" aria-hidden="true">${pages.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>
    ${rare ? `<article class="v2-rare"><span class="v2-rare-ico">${icon(rare.ico)}</span><div><p class="v2-kicker">Seltener Sticker</p><h2>${esc(rare.label)}</h2><p>${esc(rare.hint)}</p></div></article>` : ''}
    <p class="v2-passfoot">${nx ? `Noch ${nx.n - n} Sticker bis: <span class="hl">${esc(nx.label)}</span>` : 'Alle Belohnungen freigeschaltet ♥'}</p>
    ${q && q.joined && !q.rewardOpen ? `<p class="v2-passfoot small">Die ${esc(q.def.title)} schaltet die Kartenbox „Winter“ frei.</p>` : ''}
    ${PASS_REWARDS.some((r) => r.n <= n) ? '<button type="button" class="linkish center v2-lookln" data-section-look>Belohnungen unter „Aussehen“ auswählen</button>' : ''}`;
  bindBack();
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
  on('[data-section-look]', 'click', () => go('mehr', 'aussehen'));
  const box = $('#sk-pages');
  const sync = () => {
    const i = Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
    $('#sk-pageno').textContent = `SEITE ${i + 1} VON ${pages.length}`;
    $$('.sk-dots i').forEach((x, k) => x.classList.toggle('on', k === i));
  };
  box.addEventListener('scroll', sync, { passive: true });
  // „Einkleben“: der neue Sticker fliegt an seinen Platz
  const key = session.stickIn;
  if (key) {
    session.stickIn = null;
    const el = root.querySelector(`.sk-cell[data-sk="${key}"]`);
    const from = session.stickFrom;
    session.stickFrom = null;
    if (el) {
      const page = el.closest('.sk-page');
      box.scrollLeft = page.offsetLeft - box.offsetLeft;
      sync();
      el.scrollIntoView({ block: 'center' });
      if (from && !calmMotion()) {
        const to = el.getBoundingClientRect();
        const fly = el.cloneNode(true);
        fly.classList.add('sk-fly');
        Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
        document.body.append(fly);
        el.style.visibility = 'hidden';
        const s = from.width / to.width;
        const dx = from.left + from.width / 2 - (to.left + to.width / 2);
        const dy = from.top + from.height / 2 - (to.top + to.height / 2);
        fly.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(-6deg)` },
          { transform: `translate(${dx * 0.4}px, ${dy * 0.4}px) scale(${1 + (s - 1) * 0.3}) rotate(8deg)`, offset: 0.6 },
          { transform: 'scale(1.08)', offset: 0.88 },
          { transform: 'none' },
        ], { duration: 760, easing: 'cubic-bezier(.3,.7,.3,1)' }).finished.then(() => {
          el.style.visibility = '';
          el.classList.add('sk-landed');
          fly.remove();
        });
      } else el.classList.add('sk-landed');
    }
  }
};

/** Neuer Sticker: einmal pro Gerät zeigen – „Einkleben“ fliegt ihn ins Heft */
function maybeStamp() {
  const l = L();
  const got = passStamps().filter((x) => x.got);
  if (!Array.isArray(l.stampsSeen)) {
    l.stampsSeen = got.map((x) => x.key);
    store.saveLocal();
    return false;
  }
  const fresh = got.find((x) => !l.stampsSeen.includes(x.key));
  if (!fresh) return false;
  l.stampsSeen = [...l.stampsSeen, fresh.key];
  store.saveLocal();
  const plan = fullPlan(fresh.got);
  const line = plan?.tagline || plan?.teaser || dateTitle(fresh.got);
  const reward = PASS_REWARDS.find((x) => x.n === stampCount());
  const { el, close } = showMoment(`
    <div class="sk-new" data-mo-keep>
      <p class="v2-kicker">${fresh.rare ? 'SELTEN · NEU IN EUREM HEFT' : 'NEU IN EUREM HEFT'}</p>
      <h2>Ein Sticker<br>für euch</h2>
      <div class="sk-big" id="sk-big" style="--tilt:${stickerTilt(fresh.key)}deg">${stickerSVG(fresh, fresh.got)}<i class="sk-curl" aria-hidden="true"></i></div>
      <p class="script sk-line">${esc(line)}</p>
      <p class="sk-help">Zieh ihn ins Heft oder tippe auf „Einkleben“.</p>
      ${reward ? `<p class="v2-newreward">Neu freigeschaltet: <b>${esc(reward.label)}</b></p>` : ''}
      <button type="button" class="btn sk-stick" id="sk-stick">Einkleben</button>
      <button type="button" class="linkish sk-later" id="sk-later">Später</button>
    </div>`, { cls: 'mo-sticker', keep: true });
  if (fresh.rare) confetti();
  const big = el.querySelector('#sk-big');
  const stick = () => {
    session.stickIn = fresh.key;
    const r = big.getBoundingClientRect();
    session.stickFrom = { left: r.left, top: r.top, width: r.width, height: r.height };
    close();
    go('pass');
  };
  el.querySelector('#sk-stick').addEventListener('click', stick);
  el.querySelector('#sk-later').addEventListener('click', close);
  // Ziehen: nach oben/unten wischen klebt ihn ein
  let y0 = null;
  big.addEventListener('pointerdown', (e) => {
    y0 = e.clientY;
    big.setPointerCapture(e.pointerId);
  });
  big.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    big.style.transform = `translateY(${e.clientY - y0}px) rotate(${stickerTilt(fresh.key)}deg)`;
  });
  big.addEventListener('pointerup', (e) => {
    if (y0 == null) return;
    const dy = Math.abs(e.clientY - y0);
    y0 = null;
    if (dy > 70) stick();
    else big.style.transform = '';
  });
  return true;
}

/* --- Quests ------------------------------------------------------------------ */
let questDefs = null;
function loadQuests() {
  if (questDefs) return Promise.resolve(questDefs);
  return fetch('data/quests.json').then((r) => r.json()).then((j) => (questDefs = j.quests ?? [])).catch(() => (questDefs = []));
}
loadQuests().then(() => {
  if (document.body.dataset.page === 'start') render();
});
function stationMatches(stn, d) {
  const t = dateTextOf(d);
  const p = fullPlan(d) ?? d;
  if (stn.ideas?.includes(p.ideaId ?? d.ideaId)) return true;
  if (stn.words && new RegExp(stn.words, 'i').test(t)) return true;
  const home = dateAtHome(d);
  if (stn.homeWords && home && new RegExp(stn.homeWords, 'i').test(t)) return true;
  if (stn.darkWalk && (glyphName(dateEmoji(d)) === 'walk' || /spazier/.test(t)) && (d.start ?? '') >= '16:00' && !home) return true;
  if (stn.homeFood && home && (glyphName(dateEmoji(d)) === 'utensils' || /essen|kochen|dinner|abendessen|pasta|pizza|menü/.test(t))) return true;
  return false;
}
/** Aktuelle Quest (Zeitraum über den Jahreswechsel) mit erledigten Stationen */
function questNow() {
  if (!questDefs?.length) return null;
  const t = today();
  const iso = isoDate(t);
  for (const def of questDefs) {
    const crosses = def.to < def.from;
    const y = crosses && iso.slice(5) <= def.to ? t.getFullYear() - 1 : t.getFullYear();
    const from = `${y}-${def.from}`;
    const to = `${crosses ? y + 1 : y}-${def.to}`;
    const grace = isoDate(addDays(parseISO(to), 14));
    if (iso < from || iso > grace) continue;
    const inst = `${def.key}-${y}`;
    const st = gameState().quests?.[inst] ?? {};
    const filled = [];
    for (const d of doneDates().filter((x) => x.date >= from && x.date <= to)) {
      const stn = def.stations.find((x) => !filled.some((f) => f.stn.key === x.key) && stationMatches(x, d));
      if (stn) filled.push({ stn, d });
    }
    const open = def.stations.filter((x) => !filled.some((f) => f.stn.key === x.key));
    const complete = !open.length;
    const expired = iso > to;
    const rewardOpen = !!gameState().rewards?.[def.reward.deck] || complete || (expired && filled.length >= (def.reward.minPartial ?? 2));
    return { def, inst, from, to, joined: !!st.joined || filled.length > 0, declinedAt: st.declinedAt ?? null, filled, open, complete, expired, rewardOpen };
  }
  return null;
}
/** Belohnung dauerhaft merken, sobald sie erreicht ist */
function syncRewards() {
  const q = questNow();
  if (q?.rewardOpen && !gameState().rewards?.[q.def.reward.deck]) gameUpdate((g) => (g.rewards = { ...(g.rewards ?? {}), [q.def.reward.deck]: isoDate(today()) }));
}
/** Wörter mit Bindestrich nicht am Bindestrich umbrechen (Umbruch nur an Leerzeichen) */
const keepHyphenWords = (t) => esc(t).replace(/(\S+-\S+)/g, '<span class="nobr">$1</span>');
function questCardHTML() {
  const q = questNow();
  if (!q || !myRole()) return '';
  const later = q.declinedAt && daysBetween(parseISO(q.declinedAt), today()) < 3;
  if (!q.joined) {
    if (later || q.expired) return '';
    return `
      <article class="v2-questcard invite">
        <p class="v2-kicker">${esc(q.def.kicker)}</p>
        <h2>${esc(q.def.title)}</h2>
        <p>${esc(q.def.invite)}</p>
        <div class="row gap"><button type="button" class="btn primary" data-quest-join>${esc(q.def.inviteYes)}</button><button type="button" class="linkish" data-quest-later>${esc(q.def.inviteLater)}</button></div>
      </article>`;
  }
  const nx = q.open[0];
  return `
    <button type="button" class="v2-questcard" data-go-quest>
      <span class="grow"><p class="v2-kicker">${esc(q.def.title)} · ${q.filled.length} von ${q.def.stations.length}</p>
      ${!q.complete && !q.expired ? `<small class="v2-qk">${esc(q.def.texts.next.replace(':', '').toUpperCase())}</small>` : ''}<strong class="v2-qname">${q.complete ? esc(q.def.texts.doneTitle) : q.expired ? 'Diesmal nicht ganz' : keepHyphenWords(nx.title)}</strong></span>
      <span class="v2-qdots" aria-hidden="true">${q.def.stations.map((_, i) => `<i class="${i < q.filled.length ? 'on' : ''}"></i>`).join('')}</span>
    </button>`;
}
function bindQuestCard() {
  on('[data-quest-join]', 'click', () => {
    const q = questNow();
    if (!q) return;
    gameUpdate((g) => (g.quests = { ...(g.quests ?? {}), [q.inst]: { ...(g.quests?.[q.inst] ?? {}), joined: true, joinedAt: isoDate(today()) } }));
    L().questSeen = { ...(L().questSeen ?? {}), [q.inst]: q.filled.length };
    store.saveLocal();
    go('quest');
  });
  on('[data-quest-later]', 'click', () => {
    const q = questNow();
    if (q) gameUpdate((g) => (g.quests = { ...(g.quests ?? {}), [q.inst]: { ...(g.quests?.[q.inst] ?? {}), declinedAt: isoDate(today()) } }));
  });
  on('[data-go-quest]', 'click', () => go('quest'));
}
/** Station geschafft: einmal pro Gerät feiern */
function maybeQuestStep() {
  const q = questNow();
  if (!q?.joined) return false;
  const l = L();
  const seen = l.questSeen?.[q.inst];
  if (seen == null) {
    l.questSeen = { ...(l.questSeen ?? {}), [q.inst]: q.filled.length };
    store.saveLocal();
    return false;
  }
  if (q.filled.length <= seen) return false;
  const f = q.filled[seen];
  l.questSeen = { ...l.questSeen, [q.inst]: seen + 1 };
  store.saveLocal();
  const all = q.complete && seen + 1 === q.filled.length;
  const { close } = showMoment(`
    <div class="v2-questmo" data-mo-keep>
      <p class="v2-kicker">${esc(q.def.title)}</p>
      <h2>${all ? esc(q.def.texts.doneTitle) : esc(q.def.texts.stationDone)}</h2>
      <p class="script">${all ? esc(q.def.texts.doneScript) : esc(f.stn.title)}</p>
      <div class="row gap"><button type="button" class="btn primary" id="qm-go">${all ? esc(q.def.texts.doneButton) : 'Zur Quest'}</button><button type="button" class="btn" id="qm-ok">Schön</button></div>
    </div>`, { cls: 'mo-quest', keep: true });
  if (all) confetti();
  $('#qm-go')?.addEventListener('click', () => {
    close();
    if (all) {
      session.talkDeck = q.def.reward.deck;
      go('karten');
      openTalk(null);
    } else go('quest');
  });
  $('#qm-ok')?.addEventListener('click', close);
  return true;
}

RENDER.quest = () => {
  const q = questNow();
  if (!q) return go('start', null, { replace: true });
  if (session.questShown?.[q.inst] == null) {
    const seen = L().questSeenPath?.[q.inst] ?? q.filled.length;
    session.questShown = { ...(session.questShown ?? {}), [q.inst]: seen };
    L().questSeenPath = { ...(L().questSeenPath ?? {}), [q.inst]: q.filled.length };
    store.saveLocal();
  }
  syncRewards();
  setThemeColor('#71774B');
  document.body.classList.add('pg-quest');
  const P = [[70, 44], [250, 150], [100, 268], [262, 382]];
  const path = 'M70 44 C 150 30, 260 70, 250 150 S 80 200, 100 268 S 240 330, 262 382';
  const slots = [...q.filled.map((f) => ({ ...f, done: true })), ...q.open.map((stn) => ({ stn, done: false }))];
  const cur = q.complete || q.expired ? -1 : q.filled.length;
  const nodes = slots.map((x, i) => {
    const [cx, cy] = P[i] ?? [170, 60 + i * 100];
    const cls = `${x.done ? 'done' : i === cur ? 'cur' : 'lock'}${x.done && i >= (session.questShown?.[q.inst] ?? q.filled.length) ? ' fresh' : ''}`;
    return `<g class="v2-qn ${cls}" transform="translate(${cx} ${cy})">${i === cur ? '<circle class="halo" r="36"/>' : ''}<circle r="28"/><text y="${x.done ? 8 : 9}" text-anchor="middle">${x.done ? '✓' : i + 1}</text></g>`;
  }).join('');
  const labels = slots.map((x, i) => {
    const [cx, cy] = P[i] ?? [170, 60 + i * 100];
    return `<div class="v2-ql" style="left:${(cx / 340) * 100}%;top:${cy + 34}px"><strong>${esc(x.stn.title)}</strong><small>${x.done ? `erlebt am ${esc(fmtDate(x.d.date, { day: 'numeric', month: 'short' }))}` : i === cur ? esc(q.def.texts.next.replace(':', '')) : 'wird freigeschaltet'}</small></div>`;
  }).join('');
  const next = q.open[0];
  root.innerHTML = `
    ${topbar({ title: '', back: ['start', '', 'Start'] })}
    <header class="v2-qhead">
      <p class="v2-kicker">${q.complete ? 'Alle Stationen erlebt' : esc(q.def.kicker)}</p>
      <h1>${q.complete ? esc(q.def.texts.doneTitle) : esc(q.def.title)}</h1>
      <p class="script">${q.complete ? esc(q.def.texts.doneScript) : q.expired ? '' : `Station ${Math.min(q.filled.length + 1, q.def.stations.length)} von ${q.def.stations.length}`}</p>
    </header>
    ${q.complete ? `<p class="v2-qtext">${esc(q.def.texts.doneText)}</p><button type="button" class="btn v2-qbtn" data-open-winter>${esc(q.def.texts.doneButton)}</button>` : ''}
    ${q.expired && !q.complete ? `<p class="v2-qtext">${esc(q.def.texts.partial)}${q.rewardOpen ? ' Die Kartenbox „Winter“ gehört euch trotzdem.' : ''}</p>` : ''}
    <div class="v2-qmap"><svg viewBox="0 0 340 430" aria-hidden="true"><path class="v2-qpath" d="${path}"/>${nodes}</svg>${labels}</div>
    ${next && !q.expired && !q.complete ? `<article class="v2-qnext"><p class="v2-kicker">${esc(q.def.texts.next.replace(':', ''))} · ${esc(next.label)}</p><h2>${esc(next.title)}</h2><p>${esc(next.text)}</p></article>` : ''}
    ${!q.joined && !q.expired ? `<div class="row gap"><button type="button" class="btn v2-qbtn" data-quest-join>${esc(q.def.inviteYes)}</button></div>` : ''}
    <article class="v2-reward ${q.rewardOpen ? 'open' : ''}" ${q.rewardOpen ? 'data-open-winter role="button" tabindex="0"' : ''}>
      <span class="v2-reward-art v2-stripes" aria-hidden="true"></span>
      <div><p class="v2-kicker">${esc(q.def.reward.kicker)}</p><h2>${esc(q.def.reward.title)}</h2><p>${esc(q.def.reward.text)}</p></div>
    </article>
    <div class="v2-stripes v2-qstripes" aria-hidden="true"></div>`;
  session.questShown = { ...(session.questShown ?? {}), [q.inst]: q.filled.length };
  bindBack();
  bindQuestCard();
  on('[data-open-winter]', 'click', () => {
    session.talkDeck = q.def.reward.deck;
    go('karten');
    openTalk(null);
  });
  if (q.complete && !L().questConfetti?.[q.inst]) {
    L().questConfetti = { ...(L().questConfetti ?? {}), [q.inst]: true };
    store.saveLocal();
    confetti();
  }
};

/* --- Karte ziehen -------------------------------------------------------------- */
const DRAW_FILTERS = [['heute', 'Heute'], ['30', 'Unter 30 €'], ['ueberrascht', 'Überrascht uns']];
const BACKS = ['v2-back-a', 'v2-back-b', 'v2-back-c'];
async function drawPool(filter) {
  const center = discoverCenter();
  const day = isoDate(today());
  const evening = new Date().getHours() >= 15;
  const weather = center && !store.inArtifact() ? await getWeather(center, day, evening ? 'abend' : 'tag').catch(() => ({ known: false })) : { known: false };
  const p = S().settings.prefs?.[myRole()] ?? {};
  const ctx = { date: day, daytime: evening ? 'abend' : 'tag', budget: filter === '30' ? 30 : filter === 'ueberrascht' ? Math.max(p.budget ?? 50, 80) : p.budget ?? 50, reach: 1, moods: filter === 'ueberrascht' ? [] : p.moods ?? [], placePref: null };
  let ideas = (await suggest(ctx, weather, { count: 60 })).ideas;
  const catalog = new Set(allIdeas().map((i) => i.id));
  ideas = ideas.filter((i) => catalog.has(i.id) && !i.booking && (filter !== '30' || (i.cost ?? 0) <= 30));
  if (filter === 'heute' && evening) {
    const sunset = center ? sunsetMinutes(center.lat, center.lon, today()) : null;
    const fit = ideas.filter((i) => eveningFit(i, { date: day, weather, sunset }));
    if (fit.length >= 3) ideas = fit;
  }
  return { ideas, weather };
}
function pickThree(pool, seed) {
  const rnd = seededRandom(seed);
  const arr = [...pool].sort((a, b) => a.id.localeCompare(b.id));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, 3).map((i) => i.id);
}
RENDER.ziehen = () => {
  const day = isoDate(today());
  const g = gameState();
  let dr = g.draw?.day === day ? g.draw : { day, filter: 'heute', rerolls: 0, ids: {}, flipped: null };
  const filter = session.drawFilter ?? dr.filter ?? 'heute';
  const ids = dr.ids?.[filter];
  const left = Math.max(0, 2 - (dr.rerolls ?? 0));
  setThemeColor('#4D0E12');
  document.body.classList.add('pg-wein');
  const w = session.drawWeather;
  const kick = `${fmtDate(day, { weekday: 'long' }).toUpperCase()} ${new Date().getHours() >= 15 ? 'ABEND' : ''}${w?.known && w.temp != null ? ` · ${w.temp}°` : ''}`;
  const cards = (ids ?? []).map((id) => ideaById(id)).filter(Boolean);
  root.innerHTML = `
    ${topbar({ title: '', back: ['start', '', 'Start'] })}
    <header class="v2-drawhead">
      <p class="v2-kicker">${esc(kick)}</p>
      <h1>Zieht eure<br>Karte</h1>
      <p class="script">eine davon wird euer Date</p>
    </header>
    <div class="chips v2-drawchips">${DRAW_FILTERS.map(([k, l]) => `<button type="button" class="chip" data-draw-filter="${k}" aria-pressed="${filter === k}">${l}</button>`).join('')}</div>
    <div class="v2-fan" id="fan">${cards.length ? cards.map((i, k) => {
    const up = dr.flipped === `${filter}:${i.id}`;
    return `<button type="button" class="v2-dcard ${up ? 'up' : ''}" style="--r:${[-8, 0, 8][k]}deg;--y:${[14, 0, 14][k]}px" data-draw-card="${esc(i.id)}" aria-label="${up ? esc(i.title) : 'Verdeckte Karte umdrehen'}">
        <span class="v2-dc-in">
          <span class="v2-dc-back ${look().back === 'standard' ? BACKS[k] : `v2-back-${look().back}`}"><span class="v2-dc-seal">?</span></span>
          <span class="v2-dc-front"><span class="v2-illu">${glyph(i.emoji ?? '💡')}</span><strong>${esc(i.title)}</strong><small>${esc([fmtEuro(i.cost ?? 0), fmtDuration(ideaTotalMin(i))].join(' · '))}</small><em>Ansehen</em></span>
        </span></button>`;
  }).join('') : '<p class="v2-drawload"><span class="spinner"></span> Karten werden gemischt …</p>'}</div>
    <p class="v2-drawhint">${dr.flipped?.startsWith(`${filter}:`) ? 'Antippen, um euer Date anzusehen' : 'Antippen, um die Karte umzudrehen'}</p>
    <button type="button" class="btn v2-mix" id="draw-mix" ${left ? '' : 'disabled'}>${icon('repeat')}${left ? `Neu mischen · ${left} übrig` : 'Morgen wieder'}</button>
    <div class="v2-checker v2-drawstrip" aria-hidden="true"></div>`;
  bindBack();
  if (!ids) {
    drawPool(filter).then(({ ideas, weather }) => {
      session.drawWeather = weather;
      const pick = pickThree(ideas, `${S().settings.members?.a ?? 'p'}|${day}|${filter}|${dr.rerolls ?? 0}`);
      gameUpdate((gg) => {
        const cur = gg.draw?.day === day ? gg.draw : { day, filter, rerolls: 0, ids: {}, flipped: null };
        cur.ids = { ...(cur.ids ?? {}), [filter]: pick };
        cur.filter = filter;
        gg.draw = cur;
      });
      if (current.name === 'ziehen') render();
    }).catch(() => toast('Gerade lassen sich keine Karten mischen.'));
  }
  on('[data-draw-filter]', 'click', (_, el) => {
    session.drawFilter = el.dataset.drawFilter;
    render();
  });
  on('[data-draw-card]', 'click', (_, el) => {
    const key = `${filter}:${el.dataset.drawCard}`;
    if (dr.flipped === key) {
      const idea = ideaById(el.dataset.drawCard);
      if (idea) planIdeaNow(idea, el);
      return;
    }
    el.classList.add('up');
    try {
      if (typeof navigator.vibrate === 'function' && !calmMotion()) navigator.vibrate(12);
    } catch { /* iPhone: keine Vibration in Web-Apps */ }
    sparkle(el);
    gameUpdate((gg) => {
      if (gg.draw?.day === day) gg.draw.flipped = key;
    });
    dr = { ...dr, flipped: key };
    setTimeout(() => current.name === 'ziehen' && render(), calmMotion() ? 50 : 700);
  });
  $('#draw-mix')?.addEventListener('click', () => {
    if (!left) return;
    gameUpdate((gg) => {
      const cur = gg.draw?.day === day ? gg.draw : { day, filter, rerolls: 0, ids: {}, flipped: null };
      cur.rerolls = (cur.rerolls ?? 0) + 1;
      cur.ids = {};
      cur.flipped = null;
      gg.draw = cur;
    });
    render();
  });
};

/* --- Kleine Effekte (ruhig bei „Bewegung reduzieren“) --------------------------- */
function confetti() {
  if (calmMotion()) return;
  const box = document.createElement('div');
  box.className = 'v2-confetti';
  box.setAttribute('aria-hidden', 'true');
  const cols = ['#4D0E12', '#DFB4B5', '#F5EFC6', '#71774B', '#85383E'];
  box.innerHTML = Array.from({ length: 40 }, (_, i) => `<i style="left:${(Math.random() * 100).toFixed(1)}%;background:${cols[i % cols.length]};--d:${(0.9 + Math.random() * 0.8).toFixed(2)}s;--x:${(Math.random() * 80 - 40).toFixed(0)}px;--r:${(Math.random() * 540).toFixed(0)}deg;animation-delay:${(Math.random() * 0.25).toFixed(2)}s"></i>`).join('');
  document.body.append(box);
  setTimeout(() => box.remove(), 2200);
}
function sparkle(el) {
  if (calmMotion() || !el) return;
  const r = el.getBoundingClientRect();
  const box = document.createElement('div');
  box.className = 'v2-sparks';
  box.setAttribute('aria-hidden', 'true');
  box.style.left = `${r.left + r.width / 2}px`;
  box.style.top = `${r.top + r.height / 3}px`;
  box.innerHTML = Array.from({ length: 12 }, (_, i) => `<i style="--a:${i * 30}deg;--l:${(40 + Math.random() * 40).toFixed(0)}px"></i>`).join('');
  document.body.append(box);
  setTimeout(() => box.remove(), 900);
}


/* ================================================================ Fotostreifen im Fotoautomaten-Stil
   Fotos liegen in Farbe im privaten Paar-Speicher (couple-photos/<Paar>/strips/…).
   Der Fotoautomaten-Look wird per Canvas berechnet (Anzeige und geteiltes Bild gleich) und zwischengespeichert. */
const STRIP_N = 3;
const CELL_W = 540;
const CELL_H = 438; // Seitenverhältnis eines Feldes (180 : 146)
const stripsSorted = () => [...(S().strips ?? [])].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.createdAt ?? 0) - (a.createdAt ?? 0));
const latestStrip = () => stripsSorted().find((x) => x.photos?.length);

/** Beschriftung: eigene Zeile oder „TAG 2.031 ZU ZWEIT“ (bzw. „7 JAHRE ♥“ am Jahrestag), Datum darunter */
function stripCaption(x) {
  const date = x.date ? `${x.date.slice(8, 10)}.${x.date.slice(5, 7)}.${x.date.slice(0, 4)}` : '';
  if (x.label) return { line: x.label.toUpperCase(), date };
  if (x.dateOnly) return { line: '', date };
  const ann = S().settings.anniversary;
  if (ann && x.date && x.date >= ann) {
    if (ann.slice(5) === x.date.slice(5) && x.date > ann) {
      const y = Number(x.date.slice(0, 4)) - Number(ann.slice(0, 4));
      return { line: `${y} ${y === 1 ? 'JAHR' : 'JAHRE'} ♥`, date };
    }
    const n = daysBetween(parseISO(ann), parseISO(x.date)) + 1;
    return { line: `TAG ${n.toLocaleString('de-DE')} ZU ZWEIT`, date };
  }
  return { line: '', date };
}
const captionHTML = (x) => {
  const c = stripCaption(x);
  return `<span class="fs-cap">${c.line ? `<b>${esc(c.line)}</b>` : ''}${c.date ? `<small>${esc(c.date)}</small>` : ''}</span>`;
};

/* --- Fotoautomaten-Filter ------------------------------------------------------ */
const boothCache = new Map();
const boothKey = (p) => `booth:v1:${p.id ?? p.url}:${Math.round(p.cx ?? 50)}:${Math.round(p.cy ?? 50)}:${(p.z ?? 1).toFixed(2)}`;
async function sourceBitmap(p) {
  const url = p.url ?? (await photos.photoUrl(p));
  if (!url) throw new Error('Foto nicht verfügbar');
  const blob = await (await fetch(url)).blob();
  return createImageBitmap(blob);
}
/** Ausschnitt wie gewählt (cover, cx/cy, Zoom) und Fotoautomaten-Look berechnen. Gibt ein Canvas zurück. */
async function boothCanvas(p, w = CELL_W, h = CELL_H) {
  const bmp = await sourceBitmap(p);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  const sc = Math.max(w / bmp.width, h / bmp.height) * (p.z ?? 1);
  const sw = w / sc;
  const sh = h / sc;
  g.drawImage(bmp, ((p.cx ?? 50) / 100) * (bmp.width - sw), ((p.cy ?? 50) / 100) * (bmp.height - sh), sw, sh, 0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  const n = w * h;
  // a) Luminanz
  const L = new Float32Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) L[j] = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
  // e) Weichheit (~0,5 px) und danach leicht nachschärfen
  const box = (src) => {
    const out = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let k = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            s += src[yy * w + xx];
            k++;
          }
        }
        out[y * w + x] = s / k;
      }
    }
    return out;
  };
  const b1 = box(L);
  const soft = new Float32Array(n);
  for (let j = 0; j < n; j++) soft[j] = L[j] * 0.65 + b1[j] * 0.35;
  const b2 = box(soft);
  const rnd = seededRandom(boothKey(p));
  const leak = rnd() < 0.02 ? Math.floor(rnd() * 4) : -1; // h) seltener Lichteinfall an einer Kante
  const sh0 = [35, 24, 21];
  const hi0 = [244, 238, 227];
  for (let y = 0, j = 0; y < h; y++) {
    for (let x = 0; x < w; x++, j++) {
      let v = soft[j] + 0.35 * (soft[j] - b2[j]);
      // b) S-Kurve: Schwarzpunkt ~8 %, Kontrast +35 %, Lichter angehoben
      v = Math.min(1, Math.max(0, (v - 0.08) / 0.9));
      v = Math.min(1, Math.max(0, 0.5 + (v - 0.5) * 1.35));
      v = 0.6 * v + 0.4 * v * v * (3 - 2 * v);
      v = Math.min(1, v + 0.06 * v * v);
      // d) Vignette: Ränder ca. 22 % dunkler
      const dx = x / w - 0.5;
      const dy = y / h - 0.5;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) / 0.7071);
      const t = Math.min(1, Math.max(0, (r - 0.35) / 0.65));
      v *= 1 - 0.22 * t * t * (3 - 2 * t);
      // h) Lichteinfall
      if (leak >= 0) {
        const e = [x / w, 1 - x / w, y / h, 1 - y / h][leak];
        v = Math.min(1, v + 0.18 * Math.max(0, 1 - e / 0.12));
      }
      // f) Filmkorn: unregelmäßig, in dunklen Bereichen etwas stärker
      v += (rnd() + rnd() - 1) * 0.1 * (0.8 + 0.6 * (1 - v));
      v = Math.min(1, Math.max(0, v));
      // c) leichter warmer Ton (Schatten Schoko, Lichter Creme), ca. 9 %
      const i = j * 4;
      for (let ch = 0; ch < 3; ch++) {
        const base = v * 255;
        const tone = sh0[ch] + (hi0[ch] - sh0[ch]) * v;
        d[i + ch] = base * 0.91 + tone * 0.09;
      }
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // g) hauchdünner dunkler Rand innen
  g.strokeStyle = 'rgba(20, 12, 10, 0.45)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, w - 2, h - 2);
  return c;
}
/** Bild-URL mit Fotoautomaten-Look, zwischengespeichert (Speicher und Gerät) */
async function boothUrl(p) {
  const key = boothKey(p);
  if (boothCache.has(key)) return boothCache.get(key);
  const job = (async () => {
    let blob = p.url ? null : await photos.localGet(key).catch(() => null);
    if (!blob) {
      const c = await boothCanvas(p);
      blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      if (!p.url) photos.localPut(key, blob).catch(() => {});
    }
    return URL.createObjectURL(blob);
  })();
  boothCache.set(key, job);
  return job;
}
/** Alle Felder in einem Bereich mit dem berechneten Bild füllen */
function hydrateBooth(scope) {
  scope.querySelectorAll('img[data-booth]').forEach((img) => {
    const p = JSON.parse(img.dataset.booth);
    img.removeAttribute('data-booth');
    boothUrl(p).then((u) => {
      img.src = u;
      img.closest('.fs-cell')?.classList.add('ready');
    }).catch(() => img.closest('.fs-cell')?.classList.add('missing'));
  });
}
/** Ein Feld des Streifens */
function stripCell(p, cls = '') {
  if (!p) return `<span class="fs-cell empty ${cls}"></span>`;
  const data = { id: p.id, bucket: p.bucket, path: p.path, local: p.local, url: p.url, cx: p.cx ?? 50, cy: p.cy ?? 50, z: p.z ?? 1 };
  return `<span class="fs-cell ${cls}"><img data-booth="${esc(JSON.stringify(data))}" alt=""></span>`;
}

/** Streifen auf der Startseite (ohne Fotos: gestrichelte Felder) */
function heroStripHTML() {
  const x = latestStrip();
  if (!x) return `<button type="button" class="v2-strip fs-strip empty" data-new-strip aria-label="Fotos für euren Streifen hinzufügen"><i class="tape"></i>${'<span class="fs-cell add"></span>'.repeat(STRIP_N)}<span class="fs-cap"><b class="fs-add">+ Fotos</b></span></button>`;
  return `<button type="button" class="v2-strip fs-strip" data-open-strip="${esc(x.id)}" aria-label="Fotostreifen groß ansehen"><i class="tape"></i>${[0, 1, 2].map((i) => stripCell(x.photos[i])).join('')}${captionHTML(x)}</button>`;
}
function bindHeroStrip() {
  on('[data-open-strip]', 'click', (_, el) => go('streifen', el.dataset.openStrip));
  on('[data-new-strip]', 'click', () => newStrip());
}
/** Neuer Streifen – mit Date nur, wenn er direkt aus einem Date heraus entsteht */
function newStrip(dateId = null) {
  const d = dateId ? S().dates.find((x) => x.id === dateId) : null;
  const slots = [null, null, null];
  if (d) photoList(d).slice(0, STRIP_N).forEach((p, i) => (slots[i] = { id: p.id, bucket: p.bucket, path: p.path, local: p.local, ref: true, cx: 50, cy: 50, z: 1 }));
  session.stripDraft = { id: uid(), dateId: d?.id ?? null, slots, extra: [], label: '', dateOnly: false, isNew: true };
  go('streifen-neu');
}

/* --- Große Ansicht ------------------------------------------------------------ */
RENDER.streifen = (id) => {
  const x = (S().strips ?? []).find((y) => y.id === id);
  if (!x) return go('start', null, { replace: true });
  setThemeColor('#4D0E12');
  document.body.classList.add('pg-fs');
  root.innerHTML = `
    <div class="fs-bigpage">
      <div class="fs-bigtop">
        <button type="button" class="fs-x" id="fs-close" aria-label="Schließen">${icon('x')}</button>
        <button type="button" class="fs-x" id="fs-more" aria-label="Weitere Aktionen"><span class="dots3" aria-hidden="true">•••</span></button>
      </div>
      <div class="fs-bigwrap"><div class="fs-big ${calmMotion() ? 'calm' : ''}">
        ${[0, 1, 2].map((i) => stripCell(x.photos[i])).join('')}
        ${captionHTML(x)}
      </div></div>
      <div class="fs-actions">
        <button type="button" class="btn" id="fs-edit">Fotos tauschen</button>
        <button type="button" class="btn" id="fs-share">${icon('share')}Teilen</button>
      </div>
    </div>`;
  hydrateBooth(root);
  $('#fs-close').addEventListener('click', () => (history.length > 1 ? history.back() : go('start')));
  $('#fs-edit').addEventListener('click', () => {
    session.stripDraft = { id: x.id, dateId: x.dateId, slots: [0, 1, 2].map((i) => (x.photos[i] ? { ...x.photos[i] } : null)), extra: (x.photos ?? []).slice(STRIP_N).map((p) => ({ ...p })), label: x.label ?? '', dateOnly: !!x.dateOnly, isNew: false };
    go('streifen-neu');
  });
  $('#fs-share').addEventListener('click', (e) => withBusy(e.currentTarget, () => shareStrips([x])));
  $('#fs-more').addEventListener('click', () => {
    openSheet('Streifen', `
      <button type="button" class="btn big" id="fs-relabel">${icon('sliders')}Beschriftung ändern</button>
      <button type="button" class="btn big danger" id="fs-del">${icon('trash')}Streifen löschen</button>`, (sh) => {
      sh.querySelector('#fs-relabel').addEventListener('click', () => {
        closeSheet();
        labelSheet(x.label ?? '', (label, dateOnly) => {
          store.update((st) => {
            const y = (st.strips ?? []).find((z) => z.id === x.id);
            if (y) Object.assign(y, { label, dateOnly });
          });
          render();
        });
      });
      sh.querySelector('#fs-del').addEventListener('click', async () => {
        if (!confirm('Streifen wirklich löschen? Das gilt für euch beide.')) return;
        closeSheet();
        await deleteStripFiles(x);
        store.update((st) => (st.strips = (st.strips ?? []).filter((y) => y.id !== x.id)));
        toast('Streifen gelöscht');
        go('start', null, { replace: true });
      });
    });
  });
};
async function deleteStripFiles(x, keep = []) {
  for (const p of x.photos ?? []) if (!p.ref && !keep.includes(p.id)) await photos.deletePhoto(p).catch(() => {});
}
/** Beim Löschen des Kontos oder Trennen: alle Streifen-Dateien entfernen */
async function deleteAllStrips() {
  for (const x of S().strips ?? []) await deleteStripFiles(x);
}

/** Streifen als Bild mit Rahmen – derselbe Look wie in der App */
async function stripImageBlob(x) {
  await document.fonts?.ready;
  const pad = 36;
  const gap = 16;
  const W = CELL_W + pad * 2;
  const H = pad + STRIP_N * (CELL_H + gap) - gap + 150;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#FBF7F0';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < STRIP_N; i++) {
    const y = pad + i * (CELL_H + gap);
    const p = x.photos[i];
    g.save();
    g.beginPath();
    g.roundRect ? g.roundRect(pad, y, CELL_W, CELL_H, 8) : g.rect(pad, y, CELL_W, CELL_H);
    g.clip();
    g.fillStyle = '#CFC5B8';
    g.fillRect(pad, y, CELL_W, CELL_H);
    if (p) {
      try {
        g.drawImage(await boothCanvas(p), pad, y);
      } catch { /* Foto nicht ladbar: Feld bleibt leer */ }
    }
    g.restore();
  }
  const cap = stripCaption(x);
  g.textAlign = 'center';
  g.fillStyle = '#4D0E12';
  g.font = '500 26px "DM Sans", sans-serif';
  if (cap.line) g.fillText(cap.line.split('').join(String.fromCharCode(8202)), W / 2, H - 92);
  g.fillStyle = '#6B5A50';
  g.font = '400 20px "DM Sans", sans-serif';
  if (cap.date) g.fillText(cap.date, W / 2, H - 56);
  g.font = '400 16px Gloock, Georgia, serif';
  g.fillText('Datewell', W / 2, H - 22);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}
/** Einen oder mehrere Streifen teilen bzw. aufs Handy sichern */
async function shareStrips(list) {
  const files = [];
  for (const [i, x] of list.entries()) files.push(new File([await stripImageBlob(x)], `datewell-fotostreifen${list.length > 1 ? `-${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }));
  if (navigator.canShare?.({ files })) return navigator.share({ files, title: list.length > 1 ? 'Unsere Fotostreifen' : 'Unser Fotostreifen' }).catch(() => {});
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
}

/** Beschriftung wählen: eigene Zeile, Vorschläge oder „Nur Datum“ */
function labelSheet(current, done) {
  const t = isoDate(today());
  const y = isoDate(addDays(today(), -1));
  const near = S().dates.filter((d) => (d.date === t || d.date === y) && !d.failed && !isHiddenFromMe(d)).map((d) => dateTitle(d));
  const sugg = [...(S().settings.anniversary ? ['Unser Jahrestag'] : []), ...near].slice(0, 3);
  openSheet('Beschriftung', `
    <div class="field"><label class="label" for="lb-text">Beschriftung (optional)</label><input class="input" id="lb-text" maxlength="40" placeholder="z. B. Sonntagmorgen" value="${esc(current)}"></div>
    <div class="chips">${sugg.map((x) => `<button type="button" class="chip" data-lb="${esc(x)}">${esc(x)}</button>`).join('')}<button type="button" class="chip" data-lb-dateonly>Nur Datum</button></div>
    <p class="muted small">Ohne Beschriftung steht ${S().settings.anniversary ? '„Tag … zu zweit“' : 'nur das Datum'} darunter.</p>
    <button type="button" class="btn primary big" id="lb-ok">Fertig</button>`, (sh) => {
    let dateOnly = false;
    sh.querySelectorAll('[data-lb]').forEach((b) => b.addEventListener('click', () => {
      sh.querySelector('#lb-text').value = b.dataset.lb;
      dateOnly = false;
    }));
    sh.querySelector('[data-lb-dateonly]').addEventListener('click', () => {
      sh.querySelector('#lb-text').value = '';
      dateOnly = true;
      sh.querySelector('[data-lb-dateonly]').setAttribute('aria-pressed', 'true');
    });
    sh.querySelector('#lb-ok').addEventListener('click', () => {
      const v = sh.querySelector('#lb-text').value.trim();
      closeSheet();
      done(v, !v && dateOnly);
    });
  });
}
/** Einmal fragen, seit wann ihr zusammen seid (für „Tag … zu zweit“) */
function askAnniversary(then) {
  if (S().settings.anniversary || L().askedAnniv) return then();
  L().askedAnniv = true;
  store.saveLocal();
  openSheet('Seit wann seid ihr zusammen?', `
    <p class="muted">Dann steht unter euren Streifen zum Beispiel „Tag 2.031 zu zweit“.</p>
    <div class="field"><label class="label" for="an-date">Zusammen seit</label><input class="input" type="date" id="an-date" max="${isoDate(today())}"></div>
    <button type="button" class="btn primary big" id="an-ok">Speichern</button>
    <button type="button" class="linkish center" id="an-skip">Überspringen</button>`, (sh) => {
    sh.querySelector('#an-ok').addEventListener('click', () => {
      const v = sh.querySelector('#an-date').value;
      if (v) store.update((st) => (st.settings.anniversary = v));
      closeSheet();
      then();
    });
    sh.querySelector('#an-skip').addEventListener('click', () => {
      closeSheet();
      then();
    });
  });
}

/* --- Streifen bearbeiten: Mediathek, Fotoautomat, Fotos vom Date --------------- */
/** Datei aus der Mediathek: verkleinern (max. 1200 px), JPEG ~80 % – dabei fallen alle Metadaten (EXIF, GPS) weg */
async function stripBlobFromFile(file) {
  const { blob, width, height } = await photos.resizeImage(file, 1200, 0.8, 'image/jpeg');
  return { blob, width, height, url: URL.createObjectURL(blob), cx: 50, cy: 50, z: 1 };
}
RENDER['streifen-neu'] = () => {
  const dr = session.stripDraft;
  if (!dr) return go('start', null, { replace: true });
  dr.extra ??= [];
  const d = dr.dateId ? S().dates.find((x) => x.id === dr.dateId) : null;
  const withPics = doneDates().filter((x) => photoList(x).length).slice(-20).reverse();
  const filled = dr.slots.filter(Boolean).length;
  root.innerHTML = `
    <header class="fs-edhead">
      <button type="button" class="v2-wiz-x" id="fs-ed-x" aria-label="Schließen">${icon('x')}</button>
      <p class="v2-kicker">Euer Fotostreifen</p>
      <h1>Drei Fotos,<br>ein Moment</h1>
    </header>
    ${d ? `<p class="fs-link">${icon('heart')}Gehört zu „${esc(dateTitle(d))}“ <button type="button" class="linkish small" id="fs-unlink">lösen</button></p>` : ''}
    <div class="fs-edit">
      <ol class="fs-slots" id="fs-slots">${dr.slots.map((p, i) => `
        <li class="fs-slot ${p ? 'on' : ''}" data-slot="${i}">
          ${p ? `${stripCell(p)}<button type="button" class="fs-crop" data-crop="${i}" aria-label="Ausschnitt anpassen">${icon('sliders')}</button><button type="button" class="fs-rm" data-rm="${i}" aria-label="Foto entfernen">${icon('x')}</button><span class="fs-grip" data-grip="${i}" aria-label="Verschieben" role="button" tabindex="0"><i class="grip"></i></span>`
    : '<label class="fs-cell add" for="fs-file">+</label>'}
        </li>`).join('')}</ol>
      <div class="fs-tools">
        <label class="btn" for="fs-file">${icon('album')}Aus Mediathek wählen</label>
        <input type="file" id="fs-file" accept="image/*" multiple hidden>
        <button type="button" class="btn" id="fs-booth">${icon('camera')}Fotoautomat</button>
        ${withPics.length ? `<button type="button" class="btn" id="fs-album">${icon('book')}Fotos vom Date übernehmen</button>` : ''}
        <p class="muted small">Bis zu ${STRIP_N} Fotos. ${icon('sliders')} passt den Ausschnitt an, am Griff ändert ihr die Reihenfolge.</p>
      </div>
    </div>
    ${dr.extra.length ? `<section class="fs-extra"><p class="v2-kicker">Übrig</p><p class="muted small">Dieser Streifen hatte ${dr.extra.length + STRIP_N} Fotos – angezeigt werden jetzt immer drei.</p>
      ${dr.extra.map((p, k) => `<div class="fs-extrarow">${stripCell(p)}<div class="fs-extrabtns">${[0, 1, 2].map((i) => `<button type="button" class="chip" data-swap="${k}|${i}">Statt Foto ${i + 1}</button>`).join('')}<button type="button" class="chip" data-drop="${k}">Löschen</button></div></div>`).join('')}</section>` : ''}
    <div class="own2-save">
      <button class="btn primary big" id="fs-save" ${filled ? '' : 'disabled'}>Streifen speichern</button>
    </div>`;
  hydrateBooth(root);
  const close = () => {
    session.stripDraft = null;
    if (history.length > 1) history.back();
    else go('start', null, { replace: true });
  };
  $('#fs-ed-x').addEventListener('click', close);
  $('#fs-unlink')?.addEventListener('click', () => {
    dr.dateId = null;
    render();
  });
  $('#fs-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    const free = dr.slots.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
    if (!free.length) return toast('Der Streifen ist voll – entfernt zuerst ein Foto.');
    if (files.length > free.length) toast(`Nur ${free.length} ${free.length === 1 ? 'Foto passt' : 'Fotos passen'} noch hinein.`);
    for (const [k, f] of files.slice(0, free.length).entries()) {
      try {
        dr.slots[free[k]] = await stripBlobFromFile(f);
      } catch (err) {
        toast(err.message || 'Dieses Foto lässt sich nicht öffnen.');
      }
    }
    render();
  });
  $('#fs-album')?.addEventListener('click', () => {
    openSheet('Fotos vom Date', `<div class="fs-datepick">${withPics.map((x) => `<button type="button" class="alt" data-pick-date="${x.id}"><span class="grow"><strong>${esc(dateTitle(x))}</strong><small class="muted">${esc(fmtShort(x.date))} · ${photoList(x).length} Fotos</small></span>${icon('right')}</button>`).join('')}</div>`, (sh) => {
      sh.querySelectorAll('[data-pick-date]').forEach((b) => b.addEventListener('click', () => {
        const x = S().dates.find((y) => y.id === b.dataset.pickDate);
        closeSheet();
        if (!x) return;
        dr.dateId = x.id; // nur hier wird der Streifen mit einem Date verknüpft
        for (const p of photoList(x)) {
          if (dr.slots.some((sl) => sl?.id === p.id)) continue;
          const i = dr.slots.findIndex((sl) => !sl);
          if (i < 0) break;
          dr.slots[i] = { id: p.id, bucket: p.bucket, path: p.path, local: p.local, ref: true, cx: 50, cy: 50, z: 1 };
        }
        render();
      }));
    });
  });
  on('[data-rm]', 'click', (_, el) => {
    dr.slots[Number(el.dataset.rm)] = null;
    dr.slots = [...dr.slots.filter(Boolean), ...dr.slots.filter((x) => !x)];
    render();
  });
  on('[data-swap]', 'click', (_, el) => {
    const [k, i] = el.dataset.swap.split('|').map(Number);
    const out = dr.slots[i];
    dr.slots[i] = dr.extra[k];
    dr.extra.splice(k, 1, ...(out ? [out] : []));
    render();
  });
  on('[data-drop]', 'click', (_, el) => {
    dr.drop = [...(dr.drop ?? []), dr.extra[Number(el.dataset.drop)]];
    dr.extra.splice(Number(el.dataset.drop), 1);
    render();
  });
  on('[data-crop]', 'click', (_, el) => cropSheet(dr, Number(el.dataset.crop)));
  // Reihenfolge per Ziehen
  $$('[data-grip]').forEach((h) => h.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const li = h.closest('.fs-slot');
    const items = $$('.fs-slot');
    const from = Number(h.dataset.grip);
    const y0 = e.clientY;
    li.classList.add('dragging');
    h.setPointerCapture(e.pointerId);
    const move = (ev) => (li.style.transform = `translateY(${ev.clientY - y0}px)`);
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', (ev) => {
      h.removeEventListener('pointermove', move);
      li.classList.remove('dragging');
      li.style.transform = '';
      const rows = items.map((x) => x.getBoundingClientRect());
      let to = rows.findIndex((r) => ev.clientY < r.top + r.height / 2);
      if (to < 0) to = items.length - 1;
      else if (to > from) to -= 1;
      to = Math.min(to, dr.slots.filter(Boolean).length - 1);
      if (to !== from && to >= 0) {
        const [it] = dr.slots.splice(from, 1);
        dr.slots.splice(to, 0, it);
        render();
      }
    }, { once: true });
  }));
  $('#fs-booth').addEventListener('click', () => openBooth(dr));
  const save = async (btn) => withBusy(btn, async () => {
    const d2 = dr.dateId ? S().dates.find((x) => x.id === dr.dateId) : null;
    const old = (S().strips ?? []).find((x) => x.id === dr.id);
    const out = [];
    try {
      for (const p of [...dr.slots.filter(Boolean), ...dr.extra]) {
        if (p.blob) {
          const saved = await photos.saveBlob(p.blob, `strips/${dr.id}`, { width: p.width, height: p.height });
          out.push({ ...saved, cx: p.cx, cy: p.cy, z: p.z });
        } else out.push({ id: p.id, bucket: p.bucket, path: p.path, local: p.local, ref: p.ref, width: p.width, height: p.height, cx: p.cx ?? 50, cy: p.cy ?? 50, z: p.z ?? 1 });
      }
    } catch (err) {
      return toast(err.message || 'Die Fotos konnten nicht gespeichert werden.');
    }
    if (old) await deleteStripFiles(old, out.map((p) => p.id));
    const doc = { id: dr.id, dateId: d2?.id ?? null, label: dr.label ?? '', dateOnly: !!dr.dateOnly, date: d2?.date ?? old?.date ?? isoDate(today()), photos: out, by: myRole(), createdAt: old?.createdAt ?? Date.now() };
    store.update((st) => {
      st.strips = [...(st.strips ?? []).filter((x) => x.id !== dr.id), doc];
    });
    session.stripDraft = null;
    toast('Streifen gespeichert');
    go('streifen', doc.id, { replace: true });
  });
  $('#fs-save').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (!dr.isNew) return save(btn);
    // Beim ersten Speichern: Beschriftung wählen (optional), dann ggf. einmal nach dem Jahrestag fragen
    labelSheet(dr.label ?? '', (label, dateOnly) => {
      dr.label = label;
      dr.dateOnly = dateOnly;
      if (label || dateOnly) return save(btn);
      askAnniversary(() => save(btn));
    });
  });
};

/** Ausschnitt anpassen: ziehen verschiebt, Regler zoomt (Vorschau in Farbe, danach im Automaten-Look) */
function cropSheet(dr, i) {
  const p = dr.slots[i];
  if (!p) return;
  let { cx = 50, cy = 50, z = 1 } = p;
  openSheet('Ausschnitt', `
    <div class="fs-cropbox" id="cropbox"><span class="fs-cell big"><img alt=""></span></div>
    <div class="field"><label class="label" for="crop-z">Zoom</label><input type="range" id="crop-z" min="1" max="3" step="0.05" value="${z}"></div>
    <button type="button" class="btn primary big" id="crop-ok">Fertig</button>`, (sh) => {
    const img = sh.querySelector('#cropbox img');
    (p.url ? Promise.resolve(p.url) : photos.photoUrl(p)).then((u) => u && (img.src = u));
    const apply = () => Object.assign(img.style, { objectPosition: `${cx}% ${cy}%`, transformOrigin: `${cx}% ${cy}%`, transform: `scale(${z})` });
    apply();
    const box = sh.querySelector('#cropbox');
    let start = null;
    box.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, y: e.clientY, cx, cy };
      box.setPointerCapture(e.pointerId);
    });
    box.addEventListener('pointermove', (e) => {
      if (!start) return;
      const r = box.getBoundingClientRect();
      cx = Math.max(0, Math.min(100, start.cx - (((e.clientX - start.x) / r.width) * 100) / z));
      cy = Math.max(0, Math.min(100, start.cy - (((e.clientY - start.y) / r.height) * 100) / z));
      apply();
    });
    box.addEventListener('pointerup', () => (start = null));
    sh.querySelector('#crop-z').addEventListener('input', (e) => {
      z = Number(e.target.value);
      apply();
    });
    sh.querySelector('#crop-ok').addEventListener('click', () => {
      Object.assign(p, { cx, cy, z });
      closeSheet();
      render();
    });
  });
}

/** Fotoautomat: 3 Fotos nacheinander (bzw. so viele Felder frei sind), Countdown 3-2-1, Blitz */
async function openBooth(dr) {
  let free = dr.slots.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  if (!free.length) free = [0, 1, 2];
  if (!navigator.mediaDevices?.getUserMedia) return toast('Die Kamera ist hier nicht verfügbar – wählt die Fotos aus der Mediathek.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
  } catch {
    return toast('Ohne Kamerazugriff geht der Fotoautomat nicht. Ihr könnt ihn in den iPhone-Einstellungen für Datewell erlauben.');
  }
  const el = document.createElement('div');
  el.className = 'fs-booth';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Fotoautomat');
  document.body.append(el);
  const shots = [];
  let stop = false;
  const draw = (state = {}) => {
    el.innerHTML = `
      <button type="button" class="fs-x" data-booth-x aria-label="Schließen">${icon('x')}</button>
      <p class="v2-kicker">Fotoautomat · Foto ${Math.min(shots.length + 1, free.length)} von ${free.length}</p>
      <h2>${state.done ? 'Fertig!' : 'Bitte lächeln'}</h2>
      <div class="fs-cam"><video playsinline muted autoplay></video><span class="fs-count" id="fs-count"></span><span class="fs-flash" id="fs-flash"></span></div>
      <div class="fs-thumbs">${free.map((_, k) => `<span class="${shots[k] ? 'on' : k === shots.length ? 'next' : ''}">${shots[k] ? `<img src="${shots[k].url}" alt="">` : ''}</span>`).join('')}</div>
      ${state.done ? '<div class="fs-actions"><button type="button" class="btn" data-booth-again>Nochmal</button><button type="button" class="btn primary" data-booth-keep>Behalten</button></div>' : '<p class="fs-boothhint">Alle 3 Sekunden ein Foto.</p>'}`;
    const v = el.querySelector('video');
    v.srcObject = stream;
    v.play().catch(() => {});
  };
  const end = () => {
    stop = true;
    stream.getTracks().forEach((t) => t.stop());
    el.remove();
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const snap = async () => {
    const v = el.querySelector('video');
    const w = v.videoWidth || 1280;
    const h = v.videoHeight || 960;
    const sc = Math.min(1, 1200 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * sc);
    c.height = Math.round(h * sc);
    const g = c.getContext('2d');
    g.translate(c.width, 0);
    g.scale(-1, 1); // wie im Spiegel – so, wie man sich gerade sieht
    g.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    return { blob, width: c.width, height: c.height, url: URL.createObjectURL(blob), cx: 50, cy: 50, z: 1 };
  };
  const run = async () => {
    shots.length = 0;
    draw();
    await sleep(700);
    for (let k = 0; k < free.length && !stop; k++) {
      for (const n of [3, 2, 1]) {
        if (stop) return;
        const cd = el.querySelector('#fs-count');
        if (cd) {
          cd.textContent = n;
          cd.classList.remove('pop');
          void cd.offsetWidth;
          cd.classList.add('pop');
        }
        await sleep(1000);
      }
      el.querySelector('#fs-flash')?.classList.add('go');
      shots.push(await snap());
      await sleep(calmMotion() ? 150 : 350);
      draw(k === free.length - 1 ? { done: true } : {});
      await sleep(250);
    }
  };
  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.matches('[data-booth-x]')) end();
    else if (t.matches('[data-booth-again]')) run();
    else if (t.matches('[data-booth-keep]')) {
      free.forEach((i, k) => shots[k] && (dr.slots[i] = shots[k]));
      end();
      render();
    }
  });
  run();
}

/* ================================================================ Version 2: Startseite */
/** Wellen-Rahmen (Briefmarke) als SVG-Pfad, wie in den Entwürfen */
function scallopPath(w, h, r) {
  const nx = Math.max(1, Math.round(w / (2 * r)));
  const ny = Math.max(1, Math.round(h / (2 * r)));
  const sx = w / nx;
  const sy = h / ny;
  let d = 'M0 0';
  for (let i = 0; i < nx; i++) d += ` a${sx / 2} ${r} 0 0 1 ${sx} 0`;
  for (let i = 0; i < ny; i++) d += ` a${r} ${sy / 2} 0 0 1 0 ${sy}`;
  for (let i = 0; i < nx; i++) d += ` a${sx / 2} ${r} 0 0 1 ${-sx} 0`;
  for (let i = 0; i < ny; i++) d += ` a${r} ${sy / 2} 0 0 1 0 ${-sy}`;
  return { d: `${d} Z`, vb: `${-r} ${-r} ${w + 2 * r} ${h + 2 * r}` };
}
const scallopSVG = (w, h, r, fill, stroke = 'none') => {
  const p = scallopPath(w, h, r);
  return `<svg class="v2-scallop" viewBox="${p.vb}" preserveAspectRatio="none" aria-hidden="true"><path d="${p.d}" fill="${fill}" stroke="${stroke}" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
};
function monogram() {
  const a = S().settings.nameA?.trim();
  const b = S().settings.nameB?.trim();
  return a && b ? `${esc(a[0].toUpperCase())}<span class="amp">&amp;</span>${esc(b[0].toUpperCase())}` : 'Datewell';
}
function v2HeroHTML(role) {
  const name = role && S().settings[myNameKey(role)]?.trim() ? nameOf(role) : '';
  const words = name ? [...greeting().split(' ').map((w, i, a) => (i === a.length - 1 ? `${w},` : w)), name] : ['Willkommen', 'bei', 'Datewell'];
  const longest = Math.max(...words.map((w) => w.length));
  const size = Math.max(26, Math.min(50, Math.floor(250 / (longest * 0.72))));
  return `
    <header class="v2-hero v2-wave" style="--wave: var(--wein)">
      <div class="v2-hero-top">
        <span class="v2-mono script">${monogram()}</span>
        <div class="row gap">${syncChip()}${settingsButton()}</div>
      </div>
      <div class="v2-hero-row">
        <div class="grow">
          <h1 class="v2-greet" style="font-size:${size}px">${words.map(esc).join('<br>')}</h1>
          <p class="v2-slogan script">for the moments<br>that matter</p>
        </div>
        ${heroStripHTML()}
      </div>
    </header>`;
}
/** „Eure Woche“: drei Tage dieser Woche – Tage mit Date oder Anlass zuerst, sonst das Wochenende */
function v2WeekHTML() {
  const t = today();
  const dow = (t.getDay() + 6) % 7; // Mo = 0
  const mon = addDays(t, -dow);
  const sun = addDays(mon, 6);
  const days = [];
  for (let x = new Date(t); x <= sun; x = addDays(x, 1)) days.push(new Date(x));
  if (days.length < 3) for (let i = 1; days.length < 3; i++) days.push(addDays(sun, i));
  const info = (d) => {
    const iso = isoDate(d);
    const dd = S().dates.filter((x) => x.date === iso && !x.failed).sort((a, b) => a.start.localeCompare(b.start))[0];
    const sp = specialsOn(S().settings, d)[0];
    return { d, iso, dd, sp, score: (dd ? 3 : 0) + (sp ? 2 : 0) + ([5, 6, 0].includes(d.getDay()) ? 1 : 0) };
  };
  const pick = days.map(info).sort((a, b) => b.score - a.score || a.d - b.d).slice(0, 3).sort((a, b) => a.d - b.d);
  const MON = ['JAN', 'FEB', 'MÄRZ', 'APRIL', 'MAI', 'JUNI', 'JULI', 'AUG', 'SEPT', 'OKT', 'NOV', 'DEZ'];
  const range = mon.getMonth() === sun.getMonth() ? `${mon.getDate()}. – ${sun.getDate()}. ${MONTHS[sun.getMonth()].toUpperCase()}` : `${mon.getDate()}. ${MON[mon.getMonth()]} – ${sun.getDate()}. ${MON[sun.getMonth()]}`;
  const card = (x) => {
    const hidden = x.dd && isHiddenFromMe(x.dd);
    const what = x.dd ? (hidden ? 'Überraschung' : dateTitle(x.dd)) : x.sp ? x.sp.label : 'noch frei';
    const sub = x.dd ? `${x.dd.start.replace(/^0/, '').replace(/:00$/, '')} UHR` : x.sp ? 'BESONDERER TAG' : 'IDEE?';
    const fill = x.dd ? 'var(--rose)' : x.sp ? 'var(--butter)' : 'var(--karte)';
    return `<button type="button" class="v2-day" data-week-day="${x.iso}" aria-label="${esc(fmtDate(x.iso, { weekday: 'long', day: 'numeric', month: 'long' }))}: ${esc(what)} – im Kalender öffnen">
      ${scallopSVG(96, 124, 8, fill, 'var(--linie)')}
      <span class="v2-day-in"><b>${WD_SHORT[x.d.getDay()].toUpperCase()}</b><span class="v2-day-what ${x.dd || x.sp ? '' : 'script'} ${what.length > 16 || what.split(/\s+/).some((w) => w.length > 9) ? 'small' : ''}">${esc(what)}</span><small>${esc(sub)}</small></span>
    </button>`;
  };
  return `
    <section class="v2-week">
      <div class="v2-week-head"><h2 class="script">Eure Woche</h2><p class="v2-kicker">${range}</p></div>
      <div class="v2-days">${pick.map(card).join('')}</div>
    </section>`;
}

RENDER.start = () => {
  const planMode = current.name === 'neu';
  kickArea();
  const s = S();
  const f = { ...L().lastSearch };
  const role = myRole();
  const partner = other(role);
  const r = rhythmStatus(s.dates, s.settings.datesPerMonth);
  const pct = Math.min(100, Math.round((r.thisMonth / r.goal) * 100));
  // Für Moderator:innen: offene Meldungen einmal pro Sitzung prüfen
  if (community.api && session.reportUpdates === undefined) {
    session.reportUpdates = [];
    community.api.reportUpdates().then((l) => {
      session.reportUpdates = l;
      if (l.length && current.name === 'start') render();
    }).catch(() => {});
  }
  if (community.api && session.modChecked === undefined) {
    session.modChecked = false;
    community.api.isModerator().then(async (yes) => {
      if (!yes) return;
      session.modOpen = (await community.api.queue().catch(() => [])).length;
      if (session.modOpen && current.name === 'start') render();
    });
  }
  const inbox = inboxItems();
  const hasNames = s.settings.nameA || s.settings.nameB;
  const np = nextPlanner();
  // „Wer plant?“ folgt der Reihe, bis jemand selbst etwas anderes wählt.
  if (!session.plannerTouched && role) f.planner = np === role ? 'me' : 'partner';
  if (pairLocked()) f.planner = 'me';

  const turnMine = np === role;
  const homeHTML = `${FE2 ? `${v2HeroHTML(role)}${v2WeekHTML()}` : `
    <header class="home-head">
      <div class="brand">${icon('rings', 'brand-mark')}${FE2 ? '<span class="brand-text"><span class="logo">Date<i>well</i></span><span class="head-slogan" aria-hidden="true">For the moments that matter.</span></span>' : '<span class="logo">Date<i>well</i></span>'}</div>
      <div class="row gap">${syncChip()}${settingsButton()}</div>
    </header>
    <section class="hello">
      ${FE2 ? '<p class="slogan">For the moments that matter.</p>' : `<p class="eyebrow">${(store.syncInfo().backend === 'supabase' ? partnerJoined() : hasNames) ? `${esc(nameOf('a'))} & ${esc(nameOf('b'))}` : 'Zeit zu zweit'}</p>`}
      <h1>${role && S().settings[myNameKey(role)]?.trim() ? `${greeting()}, ${esc(nameOf(role))}.` : 'Willkommen bei Datewell.'}</h1>
    </section>`}

    ${whoAmICard()}
    ${milestoneCard()}
    ${dateDayCard()}
    ${rateCards()}
    ${role && FE2 ? `
    <section class="main-card v2-cal ${r.due ? 'due' : ''} ${r.done ? 'done' : ''}">
      <div class="v2-cal-strip" aria-hidden="true"><i></i><i></i></div>
      <div class="v2-cal-body">
        <div class="v2-cal-l"><small>${MONTHS[today().getMonth()].toUpperCase()}</small><b>${r.thisMonth}</b><span>erlebt</span></div>
        <div class="v2-cal-r">
          <p class="script">${r.done ? 'Ein schöner Monat voller Dates.' : pairLocked() ? 'Euer Monat' : turnMine ? 'Du bist dran!' : `${esc(nameOf(np))} ist dran`}</p>
          ${r.done ? '' : pairLocked() ? '' : `<p class="v2-cal-t">${turnMine ? `Überrasch ${esc(nameOf(partner))} diesen Monat noch mit einem Date.` : 'Lass dich überraschen.'} <button type="button" class="linkish small" id="swap-turn">Tauschen</button></p>`}
          ${r.awaiting.length ? `<button type="button" class="tag" data-open-date="${r.awaiting[0].id}">${icon('heart')}Wie war’s?</button>` : r.due && !r.planned.length && !r.done ? '<span class="tag warn">Date fällig</span>' : ''}
        </div>
      </div>
      ${r.done
        ? `<button type="button" class="oclock-cta soft" data-go-neu><span class="cta-text"><span class="cta-big"><b>It’s date</b> <i>o’clock</i></span><small>Lust auf mehr?</small></span>${icon('right')}</button>`
        : `<button type="button" class="oclock-cta" data-go-neu><span class="cta-text"><span class="cta-big"><b>It’s date</b> <i>o’clock</i></span><small>Neues Date planen</small></span>${icon('right')}</button>`}
      <button type="button" class="linkish own-link" data-go-own>${icon('plus')}Schon etwas vor? Eintragen</button>
    </section>` : role ? `
    <section class="main-card ${r.due ? 'due' : ''} ${r.done ? 'done' : ''}">
      <div class="mc-status">
        <span class="kicker">${MONTHS[today().getMonth()]}${r.done && r.goal <= 4 ? ''
          : r.thisMonth ? ` · ${s.settings.rhythmSet && r.thisMonth < r.goal ? `${r.thisMonth} von ${r.goal} Dates erlebt` : `${plural(r.thisMonth, 'Date', 'Dates')} erlebt`}`
            : r.planned.length ? ` · ${plural(r.planned.length, 'Date', 'Dates')} geplant`
              : s.settings.rhythmSet ? ` · 0 von ${plural(r.goal, 'Date', 'Dates')}` : ''}</span>
        ${r.goal <= 4 && r.done ? `<span class="mc-dots" role="img" aria-label="${Math.min(r.thisMonth, r.goal)} von ${r.goal} Dates">${Array.from({ length: r.goal }, (_, k) => `<i class="${k < r.thisMonth ? 'on' : ''}"></i>`).join('')}</span>` : ''}
        ${r.done ? `<span class="tag ok">${icon('heart')}Geschafft</span>`
          : r.awaiting.length ? `<button type="button" class="tag" data-open-date="${r.awaiting[0].id}">${icon('heart')}Wie war’s?</button>`
            : r.planned.length ? ''
              : r.due ? '<span class="tag warn">Date fällig</span>' : r.thisMonth ? '<span class="mc-open">Noch offen</span>' : ''}
      </div>
      ${!r.done && !r.planned.length && !r.awaiting.length && !r.thisMonth ? `<p class="mc-done">Noch kein Date im ${MONTHS[today().getMonth()]}.</p>` : ''}
      ${r.done ? `<p class="mc-done">${partnerJoined() || store.syncInfo().backend !== 'supabase' ? 'Ein schöner Monat für euch zwei.' : 'Ein schöner Monat voller Dates.'}</p>` : pairLocked() ? '' : `<p class="mc-turn">${turnMine ? `Du bist dran – überrasch ${esc(nameOf(partner))}!` : `${esc(nameOf(np))} ist dran – lass dich überraschen.`} <button type="button" class="linkish small" id="swap-turn">Tauschen</button></p>`}
      ${r.done
        ? `<button type="button" class="oclock-cta soft" data-go-neu><span class="cta-text"><span class="cta-big"><b>It’s date</b> <i>o’clock</i></span><small>Lust auf mehr?</small></span>${icon('right')}</button>`
        : `<button type="button" class="oclock-cta" data-go-neu><span class="cta-text"><span class="cta-big"><b>It’s date</b> <i>o’clock</i></span><small>Neues Date planen</small></span>${icon('right')}</button>`}
      <button type="button" class="linkish own-link" data-go-own>${icon('plus')}Schon etwas vor? Eintragen</button>
    </section>` : ''}
    ${FE2 && role ? `${questCardHTML()}
    <button type="button" class="v2-drawteaser" data-go-draw><span class="v2-dt-cards" aria-hidden="true"><i class="v2-back-a"></i><i class="v2-back-c"></i></span><span class="grow"><strong>Zieht eure Karte</strong><small>Drei verdeckte Karten – eine davon wird euer Date</small></span>${icon('right')}</button>` : ''}

    ${inviteCard()}
    ${role && partnerJoined() && !pairLocked() && !S().polls.some((x) => x.kind === 'swipe' && x.status === 'open') ? `
    <button class="match-teaser" id="start-match">
      <span class="mt-ico">${icon('heart')}</span>
      <span class="grow"><strong>Date-Match</strong><br><small>Gemeinsam wischen – ihr wischt beide auf eurem eigenen Handy.</small></span>
      ${icon('right')}
    </button>` : ''}

    ${inbox.length ? `<section class="stack ${FE2 ? 'fd-sec' : ''}"><h2 class="section-title">Für dich</h2>${FE2 ? `<div class="fd-grid">${(() => {
    const halves = inbox.filter((x) => x.includes('fd-half')).length;
    let seen = 0;
    return inbox.map((x) => (x.includes('fd-half') && ++seen === halves && halves % 2 ? x.replace('fd-half', 'fd-half fd-wide') : x)).join('');
  })()}</div>` : inbox.join('')}</section>` : ''}

    ${recommendationsHTML()}
    ${(today().getMonth() === 11 && today().getDate() >= 20) || (today().getMonth() === 0 && today().getDate() <= 20) ? `<button class="book-teaser" data-go-book>${icon('book')}<span class="grow"><strong>Euer Jahresrückblick ist da</strong><br><small class="muted">Alle Dates ${today().getMonth() === 0 ? today().getFullYear() - 1 : today().getFullYear()} als Fotobuch</small></span>${icon('right')}</button>` : ''}
    ${role && !L().tipCommunity && S().settings.onboarded?.[role] && !inbox.length && !inviteCard() ? `<div class="banner neutral-row tip">${icon('sparkle')}<span class="grow">Tipp: Unter <strong>Entdecken → Community</strong> findet ihr Ideen von anderen Paaren.</span><button type="button" class="icon-btn small" id="tip-close" aria-label="Ausblenden">${icon('x')}</button></div>` : ''}
    ${FE2 ? '<div class="v2-checker v2-bleed v2-check-strip" aria-hidden="true"></div>' : ''}`;

  const formHTML = `
    ${topbar({ title: '', back: ['start', '', 'Start'] })}
    <form class="panel form" id="start-form" novalidate>
      <div class="oclock"><h2><span>It’s date</span> <i>o’clock.</i></h2><p class="muted">Was habt ihr vor?</p></div>
      <div class="field"${lockAttr()} data-pair-lock-text="Abwechselnd planen, überraschen oder zusammen abstimmen – das geht, sobald ihr verbunden seid.">
        <span class="label">Wer plant?</span>
        ${chips('planner', [
          ['me', role ? 'Ich' : 'Ich', 'user'],
          ['partner', partner ? esc(nameOf(partner)) : 'Andere Person', 'gift'],
          ['both', 'Zusammen', 'users'],
        ], f.planner, 'seg')}
        <p class="hint" id="planner-hint"></p>
      </div>
      <div class="field only-solo">
        <span class="label">Wann?</span>
        ${chips('when', [['tonight', 'Heute Abend'], ['weekend', 'Wochenende'], ['date', 'Datum wählen']], f.when)}
        <input type="date" id="f-date" class="input" value="${esc(f.date && f.date >= isoDate(today()) ? f.date : isoDate(addDays(today(), 1)))}" min="${isoDate(today())}" ${f.when === 'date' ? '' : 'hidden'}>
        <div id="conflicts"></div>
      </div>
      <div class="field" id="daytime-field" ${f.when === 'tonight' ? 'hidden' : ''}>
        <span class="label">Tageszeit</span>
        ${chips('daytime', [['tag', 'Tagsüber', 'sun'], ['abend', 'Abends', 'moon']], f.daytime)}
      </div>
      <div class="field only-solo">
        <div class="label-row"><span class="label">Budget für euch beide</span><output id="budget-out" class="budget-out">${budgetLabel(f.budget)}</output></div>
        <input type="range" id="f-budget" min="0" max="200" step="5" value="${f.budget}" aria-label="Budget in Euro">
        <div class="scale"><span>0 €</span><span>50</span><span>100</span><span>150</span><span>200 €+</span></div>
      </div>
      <div class="field only-solo">
        <span class="label">Wie weit darf es sein?</span>
        ${radiusChips('reach', f.radiusKm ?? reachToKm(f.reach), { home: true })}
      </div>
      <div class="field only-solo">
        <span class="label">Stimmung</span>
        ${chips('fmood', [['', 'Überrascht uns'], ...MOODS.map(([v, l]) => [v, l])], f.mood ?? '')}
      </div>
      <div class="field" id="city-field">
        <label class="label" for="f-city">Wo?</label>
        ${locField('f-city', currentPlaceName() ? { name: currentPlaceName(), sub: L().geo && L().geo.name === currentPlaceName() ? 'Aktueller Standort' : S().settings.geo?.sub ?? '' } : null)}
      </div>
      <div class="field" id="note-field" hidden>
        <label class="label" for="f-note">Wunsch oder Hinweis (optional)</label>
        <input id="f-note" class="input" placeholder="z. B. Gern etwas Ruhiges" maxlength="120">
      </div>
      <button class="btn primary big" id="f-submit" type="submit"></button>
    </form>`;

  root.innerHTML = planMode ? formHTML : homeHTML;
  if (FE2 && !planMode) {
    bindQuestCard();
    bindHeroStrip();
    syncRewards();
    on('[data-go-draw]', 'click', () => go('ziehen'));
    setThemeColor('#4D0E12');
    const strip = $('.fs-strip');
    if (strip) hydrateBooth(strip);
  }
  on('[data-week-day]', 'click', (_, el) => {
    const d = parseISO(el.dataset.weekDay);
    cal.month = new Date(d.getFullYear(), d.getMonth(), 1);
    cal.sel = el.dataset.weekDay;
    go('kalender');
  });
  bindBack();
  on('[data-go-neu]', 'click', () => go('neu'));
  on('[data-go-own]', 'click', () => go('eigen'));
  on('[data-report-seen]', 'click', (_, el) => {
    community.api.reportSeen(el.dataset.reportSeen).catch(() => {});
    session.reportUpdates = (session.reportUpdates ?? []).filter((u) => u.id !== el.dataset.reportSeen);
    render();
  });
  $('#reco-mix')?.addEventListener('click', () => {
    const k = L().recos ?? {};
    L().recos = { day: k.day, ids: null, skip: [...(k.skip ?? []), ...(k.ids ?? [])].slice(-24) };
    store.saveLocal();
    render();
  });
  bindMilestone();
  if (FE2) setTimeout(tickOclock, 50);
  on('[data-talk-date]', 'click', (_, el) => openTalk(S().dates.find((x) => x.id === el.dataset.talkDate)));
  maybeSnow();
  $('#tip-close')?.addEventListener('click', () => {
    L().tipCommunity = true;
    store.saveLocal();
    render();
  });
  on('[data-consent-yes]', 'click', (_, el) => withBusy(el, async () => {
    try {
      await answerConsent(el.dataset.consentYes, true);
      toast('Danke – jetzt ist es öffentlich');
    } catch (err) {
      toast(err.message);
    }
    render();
  }));
  on('[data-consent-no]', 'click', (_, el) => withBusy(el, async () => {
    await answerConsent(el.dataset.consentNo, false).catch(() => {});
    toast('Okay – bleibt privat');
    render();
  }));
  on('[data-consent-seen]', 'click', (_, el) => {
    store.update((st) => {
      const x = (st.settings.shareConsents ?? []).find((y) => y.id === el.dataset.consentSeen);
      if (x) x.seen = true;
    });
    render();
  });
  on('[data-pair-consent]', 'click', (_, el) => {
    const yes = el.dataset.pairConsent === '1';
    store.update((st) => (st.settings.communityPair = { ...st.settings.communityPair, consent: { ...(st.settings.communityPair?.consent ?? {}), [myRole()]: yes } }));
    toast(yes ? 'Danke – euer Paarname erscheint jetzt' : `Okay – ${nameOf(other(myRole()))} erscheint weiter mit Vornamen`);
    render();
  });
  const form = $('#start-form');
  if (form) {
  const updatePlanner = () => {
    const p = f.planner;
    const pn = partner ? nameOf(partner) : 'die andere Person';
    $('#planner-hint').textContent =
      p === 'me' ? `Du suchst die Idee aus und kannst sie als Überraschung vor ${pn} geheim halten.`
        : p === 'partner' ? `${pn} bekommt eine Anfrage und plant eine Überraschung für dich.`
          : 'Ihr beantwortet beide kurz, wann ihr Zeit habt und worauf ihr Lust habt. Daraus macht die App Vorschläge, über die ihr abstimmt.';
    $('#f-submit').innerHTML = p === 'me' ? `${icon('sparkle')}Ideen finden` : p === 'partner' ? `${icon('gift')}Anfrage an ${esc(pn)} senden` : `${icon('vote')}Umfrage starten`;
    $('#note-field').hidden = p !== 'partner';
    $$('.only-solo', form).forEach((el) => (el.hidden = p === 'both'));
    $('#daytime-field').hidden = p === 'both' || f.when === 'tonight';
  };
  updatePlanner();
  const showConflicts = () => {
    const iso = resolveDate({ ...f, date: $('#f-date').value });
    $('#conflicts').innerHTML = conflictsHTML(iso);
  };
  showConflicts();
  $('#f-date').addEventListener('change', showConflicts);
  bindLocField('f-city', (g) => setHome(g));

  $('#f-budget').addEventListener('input', (e) => {
    f.budget = Number(e.target.value);
    $('#budget-out').textContent = budgetLabel(f.budget);
  });
  bindChips(form, 'planner', (v) => {
    session.plannerTouched = true;
    f.planner = v;
    updatePlanner();
  });
  bindChips(form, 'when', (v) => {
    f.when = v;
    setTimeout(showConflicts);
    $('#f-date').hidden = v !== 'date';
    $('#daytime-field').hidden = v === 'tonight' || f.planner === 'both';
  });
  bindChips(form, 'daytime', (v) => (f.daytime = v));
  bindRadius(form, 'reach', (km) => {
    f.radiusKm = km;
    f.reach = kmToReach(km);
  });
  bindChips(form, 'fmood', (v) => (f.mood = v));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!myRole()) {
      toast(noRoleMsg());
      $('.who')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    f.date = $('#f-date').value;
    if (f.when === 'tonight') f.daytime = 'abend';
    L().lastSearch = { ...f };
    store.saveLocal();
    const radiusKm = f.radiusKm ?? reachToKm(f.reach);
    const ctx = { date: resolveDate(f), daytime: f.daytime, budget: budgetVal(f.budget), reach: kmToReach(radiusKm), radiusKm, mood: f.mood || '' };
    const city = $('#f-city').value.trim();

    if (f.planner === 'partner') {
      const note = $('#f-note').value.trim();
      store.update((st) => st.requests.push({ id: uid(), from: myRole(), to: other(myRole()), ctx, note, status: 'open', createdAt: Date.now() }));
      nudgePush();
      if (city) ensureGeo(city);
      toast(`Anfrage an ${nameOf(other(myRole()))} gesendet`);
      go('start', null, { replace: true });
      return;
    }
    if (f.planner === 'both') {
      if (city) ensureGeo(city);
      return go('poll', createSurvey('full'));
    }
    const btn = $('#f-submit');
    await withBusy(btn, async () => {
      await prepareSession(ctx, city);
      go('suggest');
    });
  });
  }

  bindWhoAmI();
  bindInviteCard();
  $('#swap-turn')?.addEventListener('click', () => {
    store.update((st) => (st.settings.nextTurn = other(np)));
    session.plannerTouched = false;
    toast(`Diesmal plant ${other(np) === role ? 'du' : nameOf(other(np))}`);
    render();
  });
  on('[data-go]', 'click', (_, el) => go(el.dataset.go));
  on('[data-go-book]', 'click', () => go('rueckblick', String(today().getMonth() === 0 ? today().getFullYear() - 1 : today().getFullYear())));
  on('[data-reco]', 'click', (_, el) => {
    const idea = ideaById(el.dataset.reco);
    if (idea) planIdeaNow(idea, el);
  });
  on('[data-plan-request]', 'click', async (_, el) => {
    const req = S().requests.find((x) => x.id === el.dataset.planRequest);
    if (!req) return;
    await withBusy(el, async () => {
      await prepareSession({ ...req.ctx }, null);
      session.requestId = req.id;
      go('suggest');
    });
  });
  on('[data-cancel-request]', 'click', (_, el) => {
    store.update((st) => (st.requests = st.requests.filter((x) => x.id !== el.dataset.cancelRequest)));
    render();
  });
  on('[data-open-poll]', 'click', (_, el) => go('poll', el.dataset.openPoll));
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
  on('[data-go-dates-plan]', 'click', () => ((session.datesView = 'geplant'), go('dates')));
  on('[data-date-failed]', 'click', (_, el) => markDateFailed(el.dataset.dateFailed));
  on('[data-quick-rate]', 'click', (_, el) => {
    const [id, n] = el.dataset.quickRate.split('|');
    const role = myRole();
    store.update((st) => {
      const x = st.dates.find((y) => y.id === id);
      if (!x) return;
      x.ratings = { ...(x.ratings ?? {}), [role]: Number(n) };
      delete x.failed;
    });
    toast(Number(n) >= 4 ? 'Schön! Datewell merkt sich, was euch gefällt.' : 'Danke – das hilft bei den nächsten Vorschlägen.');
    render();
  });
  on('[data-replan]', 'click', (_, el) => replanFailed(el.dataset.replan, el));
  on('[data-fail-reason]', 'click', (_, el) => {
    const [id, reason] = el.dataset.failReason.split('|');
    store.update((st) => {
      const x = st.dates.find((y) => y.id === id);
      if (!x) return;
      x.failReason = reason;
      // „Ort war zu“: erste Stufe der „Hatte geöffnet?“-Rückmeldung – pro Ort gespeichert
      if (reason === 'ort-zu') {
        const plan = fullPlan(x);
        const places = (plan?.steps ?? []).filter((y) => y.place).map((y) => ({ name: y.place.name, lat: y.place.lat, lon: y.place.lon, date: x.date, time: y.time }));
        st.settings.placeReports = [...(st.settings.placeReports ?? []), ...places.map((pl) => ({ ...pl, open: false, at: Date.now() }))].slice(-200);
      }
    });
    toast(reason === 'ort-zu' ? 'Danke – Datewell merkt sich das für diesen Ort.' : 'Danke!');
    render();
  });
  on('[data-replan-no]', 'click', (_, el) => {
    store.update((st) => {
      const x = st.dates.find((y) => y.id === el.dataset.replanNo);
      if (x) x.replanDone = true;
    });
    render();
  });
  $('#start-match')?.addEventListener('click', (e) => startMatch(e.currentTarget));
  on('[data-scroll-form]', 'click', () => go('neu'));
  on('[data-special]', 'click', async (_, el) => {
    if (!myRole()) return toast(noRoleMsg());
    await withBusy(el, async () => {
      await prepareSession({ date: el.dataset.special, daytime: 'abend', budget: Math.max(150, f.budget), reach: 2, special: true }, null);
      go('suggest');
    });
  });
};

async function withBusy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>';
  try {
    await fn();
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }
}

/* --- Standort genau wählen: Vorschlagsliste mit Landkreis bzw. Adresse ------- */

/** Eingabefeld mit Vorschlägen. Nach der Auswahl steht darunter, welcher Ort genau gilt. */
function locField(id, geo, placeholder = 'Ort oder Adresse') {
  return `
    <div class="loc-field">
      <div class="row gap"><div class="input-ico grow">${icon('pin')}<input class="input" id="${id}" value="${esc(geo?.name ?? '')}" placeholder="${esc(placeholder)}" autocomplete="off"></div>
      <button type="button" class="btn square" data-loc-gps="${id}" aria-label="Meinen Standort verwenden">${icon('locate')}</button></div>
      <div class="loc-suggest" id="${id}-list" hidden></div>
      <p class="loc-confirm small" id="${id}-ok">${geo?.name ? `${icon('check', 'inline')} ${esc(geo.name)}${geo.sub ? ` <span class="muted">· ${esc(geo.sub)}</span>` : ''}` : '<span class="muted">Tippe und wähle den richtigen Ort aus der Liste.</span>'}</p>
    </div>`;
}

function bindLocField(id, onPick) {
  const input = document.getElementById(id);
  const list = document.getElementById(`${id}-list`);
  const ok = document.getElementById(`${id}-ok`);
  if (!input) return;
  let timer = null;
  let seq = 0;
  const pick = (g) => {
    list.hidden = true;
    input.value = g.name;
    ok.innerHTML = `${icon('check', 'inline')} ${esc(g.name)}${g.sub ? ` <span class="muted">· ${esc(g.sub)}</span>` : ''}`;
    onPick(g);
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      list.hidden = true;
      return;
    }
    timer = setTimeout(async () => {
      const my = ++seq;
      list.hidden = false;
      list.innerHTML = '<p class="muted small"><span class="spinner tiny"></span> Suche …</p>';
      const res = await geocodeList(q, discoverCenter()).catch(() => []);
      if (my !== seq) return;
      list.innerHTML = res.length
        ? res.map((g, k) => `<button type="button" class="loc-opt" data-k="${k}">${icon(g.kind === 'adresse' ? 'home' : 'pin')}<span><strong>${esc(g.name)}</strong><small class="muted">${esc(g.sub)}</small></span></button>`).join('')
        : '<p class="muted small">Nichts gefunden – versuch es mit Ort und Straße.</p>';
      list.querySelectorAll('.loc-opt').forEach((b) => b.addEventListener('click', () => pick(res[Number(b.dataset.k)])));
    }, 350);
  });
  document.querySelector(`[data-loc-gps="${id}"]`)?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      try {
        const g = await useGps();
        pick({ name: g.name, sub: 'Aktueller Standort', lat: g.lat, lon: g.lon, gps: true });
      } catch (err) {
        toast(store.inArtifact() ? 'Den Standort gibt es in der Webseiten-Version.' : err.message);
      }
    });
  });
}

/** Gewählten Ort für beide übernehmen (GPS-Standort wird dann nicht mehr bevorzugt). */
function setHome(g) {
  if (!g.gps) {
    L().geo = null;
    store.saveLocal();
  }
  store.update((st) => {
    st.settings.city = g.town || g.name;
    st.settings.geo = { name: g.kind === 'adresse' && g.town ? `${g.name}, ${g.town}` : g.name, sub: g.sub ?? '', lat: g.lat, lon: g.lon };
  });
  discover.feed = null;
  discover.gen = null;
  discover.near = null;
  discover.results = null;
}

async function ensureGeo(cityInput) {
  const s = S();
  const city = cityInput || s.settings.city;
  if (!city) return null;
  if (s.settings.geo && s.settings.city.toLowerCase() === city.toLowerCase()) return s.settings.geo;
  try {
    const geo = await geocode(city);
    if (geo) {
      store.update((st) => {
        st.settings.city = geo.name;
        st.settings.geo = geo;
      });
      return geo;
    }
  } catch {
    /* kein Netz oder gesperrt: Stadt trotzdem merken */
  }
  if (city !== s.settings.city) store.update((st) => (st.settings.city = city));
  return null;
}

async function prepareSession(ctx, city) {
  const special = ctx.special ?? !!nearSpecial(S().settings, parseISO(ctx.date));
  const gps = L().geo;
  let geo;
  if (gps && (!city || city === gps.name)) geo = gps;
  else if (!city && !S().settings.city) geo = await useGps().catch(() => null);
  else geo = await ensureGeo(city);
  session.ctx = { ...ctx, special };
  session.weather = await getWeather(geo, ctx.date, ctx.daytime);
  session.shown = new Set();
  session.requestId = null;
  session.pollId = null;
  session.backTo = null;
  await reroll();
}

async function reroll(count = 3) {
  const recentIds = S().dates.slice(-8).map((d) => d.ideaId).filter(Boolean);
  const res = await suggest(session.ctx, session.weather, { exclude: session.shown, recentIds, count, dates: S().dates.map(fullPlanOrMeta) });
  session.moodRelaxed = res.moodRelaxed;
  if (res.exhausted) session.shown = new Set();
  res.ideas.forEach((i) => session.shown.add(i.id));
  session.current = res.ideas;
  session.exhausted = res.exhausted;
  return res.ideas;
}

/* ================================================================ 2. Vorschläge */

function weatherBanner(w) {
  if (!w.known) {
    return `
      <div class="banner neutral">
        <div class="grow"><strong>Wetter unbekannt.</strong> ${esc(w.reason ?? '')}. Wie wird es?</div>
        ${chips('wx', [['sun', 'Schön', 'sun'], ['cold', 'Kalt', 'cloud'], ['rain', 'Regen', 'rain']], '')}
      </div>`;
  }
  const t = w.temp != null ? `, ${w.temp}°` : '';
  if (w.wet) return `<div class="banner rain">${icon('rain')}<span><strong>${esc(w.label)}${t}</strong> – nur Ideen für drinnen.</span></div>`;
  if (w.cold) return `<div class="banner cold">${icon('cloud')}<span><strong>${esc(w.label)}${t}</strong> – drinnen wird bevorzugt.</span></div>`;
  return `<div class="banner sun">${icon('sun')}<span><strong>${esc(w.label)}${t}</strong> – gut für draußen.</span></div>`;
}

function bindWeatherChips(after) {
  bindChips(root, 'wx', async (v) => {
    session.weather = manualWeather(v);
    session.shown = new Set();
    await after();
  });
}

function ideaCard(i, extra = '') {
  return `
    <article class="idea" data-idea="${i.id}">
      <div class="idea-top">
        ${ideaThumb(i, 'ideaico')}
        <div class="grow">
          <h3>${esc(i.title)}</h3>
          <p class="teaser">${esc(i.teaser)}</p>
        </div>
        ${favBtn(i)}
      </div>
      <dl class="facts">
        <div><dt>${icon(i.place === 'drinnen' ? 'home' : 'sun')}</dt><dd>${i.place === 'drinnen' ? 'Drinnen' : 'Draußen'}</dd></div>
        <div><dt>${icon('euro')}</dt><dd>${fmtEuro(i.cost) || 'Preis offen'}</dd></div>
        <div><dt>${icon('clock')}</dt><dd>${fmtDuration(ideaTotalMin(i))}</dd></div>
        ${i.special ? `<div class="special"><dt>${icon('star')}</dt><dd>Besonders</dd></div>` : ''}
      </dl>
      <p class="flow">${i.steps.map((s) => esc(s.t)).join('<span aria-hidden="true"> → </span>')}</p>
      ${extra}
    </article>`;
}

RENDER.suggest = () => {
  const { ctx, weather, current: ideas } = session;
  if (!ctx) return go('start');
  const req = session.requestId ? S().requests.find((r) => r.id === session.requestId) : null;
  const sp = ctx.special ? nearSpecial(S().settings, parseISO(ctx.date)) : null;

  root.innerHTML = `
    ${topbar({ title: 'Eure Vorschläge', sub: `${ctxLine(ctx)} · ${REACH[ctx.reach]}`, back: ['start', '', 'Ändern'], eyebrow: req ? `Wunsch von ${esc(nameOf(req.from))}${req.note ? ` · „${esc(req.note)}“` : ''}` : '' })}
    ${weatherBanner(weather)}
    ${sp ? `<div class="banner special">${icon('star')}<span><strong>${esc(sp.label)}</strong> – besondere Ideen zuerst.</span></div>` : ''}
    <div class="ideas">
      ${ideas.length ? ideas.map((i) => ideaCard(i, `<button class="btn primary" data-pick="${i.id}">Diesen Plan ansehen ${icon('right')}</button>`)).join('') : `
        <div class="empty">
          <p><strong>Nichts gefunden, das passt.</strong><br>Erhöht das Budget oder die Entfernung.</p>
          <button class="btn" data-back="start">Eingaben ändern</button>
        </div>`}
    </div>
    ${ideas.length ? `<button class="btn soft big" id="reroll">${icon('dice')}Andere Ideen</button>` : ''}
    ${session.moodRelaxed && ideas.length ? `<p class="hint">Keine Idee passt zu „${esc(moodLabel(ctx.mood))}“ und den übrigen Wünschen – hier die besten anderen.</p>` : ''}
    ${session.exhausted ? '<p class="hint center">Das waren alle passenden Ideen. Es geht von vorne los.</p>' : ''}`;

  bindBack();
  bindWeatherChips(async () => {
    await reroll();
    render();
  });
  on('[data-pick]', 'click', (_, el) => go('plan', el.dataset.pick));
  $('#reroll')?.addEventListener('click', async () => {
    await reroll();
    render(true);
  });
};

/* ================================================================ 3. Plan */

/** Quellenangabe für Ortsdaten (OpenStreetMap, ODbL) – überall dort, wo Orte aus dem Katalog erscheinen. */
const OSM_COPY = 'https://www.openstreetmap.org/copyright';
const osmCredit = (pre = 'Ortsdaten') => `<p class="osm-credit">${pre}: <a href="${OSM_COPY}" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a></p>`;
const MAP_ATTR = `<a href="${OSM_COPY}" target="_blank" rel="noopener">© OpenStreetMap-Mitwirkende</a>`;

/** Links einer Station: mit Ort nur Route und Reservieren direkt, Webseite, Karte und Bewertungen unter „Mehr“. */
function stepLinksHTML(s) {
  if (!s.links?.length) return '';
  const a = (l) => `<a class="link" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}${icon('external')}</a>`;
  if (!s.place) return `<div class="links">${s.links.map(a).join('')}</div>`;
  const main = s.links.filter((l) => /^(Route|Reservieren)$/.test(l.label));
  const more = s.links.filter((l) => !main.includes(l));
  return `<div class="links">${main.map(a).join('')}${more.length ? `<details class="more-links"><summary>Mehr</summary><div class="links">${more.map(a).join('')}</div></details>` : ''}</div>`;
}

function timeline(plan, extra = () => '') {
  return `
    <ol class="timeline">
      ${plan.steps.map((s, i) => `
        <li>
          <time>${s.time}</time>
          <div class="tl-body">
            ${s.note && !s.place && s.note.length > 50 ? `<details class="tl-more"><summary><strong>${esc(s.title)}</strong></summary><p class="note-text">${esc(s.note)}</p></details>`
              : `<strong>${esc(s.title)}</strong>${s.note ? `<p class="note-text">${esc(s.note)}</p>` : ''}`}
            ${s.place ? placeLine(s.place, plan.date, s.time) : ''}
            ${stepLinksHTML(s)}
            ${extra(i)}
          </div>
        </li>`).join('')}
      <li class="end"><time>${plan.end}</time><div class="tl-body"><span class="muted">${plan.steps.at(-1)?.title === 'Heimweg' ? 'Zuhause' : 'Ende'}</span></div></li>
    </ol>
    ${plan.steps.some((s) => s.place) ? osmCredit() : ''}`;
}


/** Version 2: Kopf der Idee – olivgrün, Bild im Bogenrahmen, darunter Titel und Infochips */
function planHead2(plan, idea) {
  const stops = plan.steps.filter((x) => x.place?.lat != null);
  const img = plan.image || stops[0]?.place?.image || (idea ? ideaImg(idea) : '');
  const where = idea?.reach === 0 ? 'ZUHAUSE' : idea?.place === 'draußen' ? 'DRAUSSEN' : 'DRINNEN';
  const season = ['WINTER', 'WINTER', 'FRÜHLING', 'FRÜHLING', 'FRÜHLING', 'SOMMER', 'SOMMER', 'SOMMER', 'HERBST', 'HERBST', 'HERBST', 'WINTER'][parseISO(plan.date).getMonth()];
  const tag = plan.teaser && plan.teaser.trim().split(/\s+/).length <= 8 ? plan.teaser.trim() : '';
  const ptext = [plan.title, idea?.title, ...(plan.steps ?? []).map((x) => x.title ?? '')].join(' ').toLowerCase();
  const stamp = STAMPS.find((x) => !x.rare && x.key !== 'ueberraschung' && x.test(ptext, glyphName(plan.emoji ?? ''), { ideaId: plan.ideaId, date: plan.date }))?.label ?? '';
  return `
    <header class="v2-ideahead v2-bleed v2-wave" style="--wave: var(--oliv)">
      <div class="v2-archframe">${img && allowedImage(img) ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="v2-illu">${glyph(plan.emoji ?? '💡')}</span>`}</div>
    </header>
    <section class="v2-ideasheet">
      <p class="v2-kicker">${where} · ${season} · ZU ZWEIT</p>
      <h1 class="v2-ideatitle">${esc(plan.title)}</h1>
      ${tag ? `<p class="v2-tag script">${esc(tag)}</p>` : ''}
      ${plan.teaser && !tag ? `<p class="v2-teaser">${esc(plan.teaser)}</p>` : idea?.teaser && idea.teaser !== tag ? `<p class="v2-teaser">${esc(idea.teaser)}</p>` : ''}
      ${plan.subtitle ? `<p class="plan-places">${esc(plan.subtitle)}</p>` : ''}
      <div class="v2-infochips">
        <span>${esc(fmtEuro(plan.cost) || 'Preis offen')}</span>${fmtDuration(plan.duration) ? `<span>${esc(fmtDuration(plan.duration))}</span>` : ''}
        ${stamp ? `<span class="stamp">Sticker: ${esc(stamp)}</span>` : ''}
      </div>
    </section>
    ${(() => {
    const w = plan.weather;
    if (!w?.known) return '';
    const outdoor = idea?.place === 'draußen' || /draußen|spazier|wander|sonnenuntergang|picknick|markt/i.test(plan.title);
    const bad = /regen|schauer|nebel|schnee|gewitter|sturm/i.test(w.label ?? '');
    return `<div class="v2-wx" role="note">${icon(bad ? 'rain' : 'sun')}<div><b>${esc(relDay(plan.date) ?? fmtDate(plan.date, { weekday: 'long' }))} ${esc((w.label ?? '').toLowerCase())}${w.temp != null ? `, ${w.temp}°` : ''}.</b>${outdoor && bad ? ' Draußen wird es heute ungemütlich.' : ''}${outdoor && bad ? '<br><button type="button" class="linkish" data-goto-planb>Lieber Plan B ansehen</button>' : ''}</div></div>`;
  })()}
    ${(() => {
    if (!/sonnenuntergang|sunset/i.test([plan.title, ...(plan.steps ?? []).map((x) => x.title)].join(' '))) return '';
    const c = discoverCenter();
    const m = c ? sunsetMinutes(c.lat, c.lon, parseISO(plan.date)) : null;
    if (m == null) return '';
    const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    return `<div class="v2-ticket v2-sunset"><span class="v2-ticket-main"><small class="v2-kicker">Sonnenuntergang ${esc(relDay(plan.date) ? relDay(plan.date).toUpperCase() : `AM ${fmtShort(plan.date).toUpperCase()}`)}</small><strong>${t} Uhr</strong><span class="muted small">Startet um ${esc(plan.start)}, dann seid ihr pünktlich.</span></span><span class="v2-ticket-stub">${icon('sun')}</span></div>`;
  })()}`;
}

/* Farbiger Kopf für Detailseiten: über die ganze Breite inkl. Statusleiste, Wellenkante.
   Ohne Foto: Creme-Kreis mit Kategorie-Symbol; mit Foto: Foto im Bogenrahmen. */
const MOOD_COLOR = { romantisch: '#85383E', kulinarisch: '#71774B', aktiv: '#383C23', abenteuerlich: '#383C23', kultur: '#4D0E12', kreativ: '#4D0E12', gemütlich: '#4A2E27', entspannt: '#4A2E27', lustig: '#85383E' };
const moodColor = (moods) => MOOD_COLOR[(moods ?? []).find((m) => MOOD_COLOR[m])] ?? '#4D0E12';
function detailHeadHTML({ color = '#4D0E12', img = '', photo = '', sym = '', ref = '' }) {
  setThemeColor(color);
  const media = photo || (img ? `<img src="${esc(img)}" alt="" loading="lazy"${ref ? ` referrerpolicy="${ref}"` : ''} onerror="this.closest('.dh-head').classList.add('dh-noimg');this.remove()">` : '');
  return `
    <header class="v2-ideahead v2-bleed v2-wave dh-head ${media ? '' : 'dh-noimg'}" style="--wave: ${color}; background: ${color}">
      ${media ? `<div class="v2-archframe">${media}</div>` : ''}
      <span class="dh-circle" aria-hidden="true">${sym}</span>
    </header>`;
}

function planHead(plan, eyebrow = '', d = null) {
  const day = relDay(plan.date);
  const stops = plan.steps.filter((x) => x.place?.lat != null);
  const main = stops[0]?.place;
  const t = topicFor(plan) ?? (plan.ideaId ? topicFor({ id: plan.ideaId }) : null);
  const job = main ? { place: main, topic: t } : t ? { topic: t } : null;
  const img = plan.image || main?.image;
  const cover = d ? photoList(d).find((x) => x.id === d.coverPhoto) ?? photoList(d)[0] : null;
  return `
    ${FE2 && d ? detailHeadHTML({ color: moodColor(d.moods ?? plan.moods), img: allowedImage(img) ? img : '', photo: cover ? photoImg(cover) : '', sym: glyph(plan.emoji ?? dateEmoji(d)) }) : ''}
    <header class="plan-head ${FE2 && d ? 'dh-sheet' : ''}">
      ${FE2 && d ? '' : img || job ? thumb(img, plan.emoji, 'hero', job, null) : `<span class="plan-emoji" aria-hidden="true">${glyph(plan.emoji)}</span>`}
      ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
      <h1>${esc(plan.title)}</h1>
      ${plan.subtitle ? `<p class="plan-places">${esc(plan.subtitle)}</p>` : plan.teaser && plan.tagline ? `<p class="plan-tagline">${esc(plan.teaser)}</p>` : ''}
      <p class="sub">${day ? day + ', ' : ''}${fmtDate(plan.date)} · ${plan.start}–${plan.end} Uhr</p>
      <div class="pills">
        ${weatherPill(plan.weather, plan.daytime)}
        ${fmtEuro(plan.cost) ? `<span class="pill">${icon('euro')}${fmtEuro(plan.cost)}</span>` : `<span class="pill">${icon('euro')}Preis offen</span>`}
        <span class="pill">${icon('clock')}${fmtDuration(plan.duration)}</span>
      </div>
    </header>
    ${stops.length ? `<div class="plan-map" id="plan-map" aria-label="Karte mit den Stationen"></div>` : ''}`;
}

/* --- Karte im Plan (Leaflet + OpenStreetMap) ------------------------------- */

let leafletLoading = null;
function loadLeaflet() {
  if (window.L?.map) return Promise.resolve(window.L);
  leafletLoading ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'js/vendor/leaflet/leaflet.css';
    document.head.append(css);
    const js = document.createElement('script');
    js.src = 'js/vendor/leaflet/leaflet.js';
    js.onload = () => resolve(window.L);
    js.onerror = () => reject(new Error('Karte konnte nicht geladen werden'));
    document.head.append(js);
  });
  return leafletLoading;
}

let planMap = null;
let lastPlan = null; // zuletzt gezeigter Plan (für die Karte)
/** Stationen nummeriert auf der Karte zeigen, mit Linie in der Reihenfolge des Dates. */
function drawPlanMap(plan) {
  const el = document.getElementById('plan-map');
  if (!el) return;
  const stops = plan.steps.filter((x) => x.place?.lat != null).map((x) => x.place);
  const seen = new Set();
  const uniq = stops.filter((p) => !seen.has(`${p.lat},${p.lon}`) && seen.add(`${p.lat},${p.lon}`));
  loadLeaflet().then((Lf) => {
    if (!document.body.contains(el)) return;
    planMap?.remove();
    planMap = Lf.map(el, { zoomControl: false, attributionControl: true, scrollWheelZoom: false, dragging: !Lf.Browser.mobile, tap: false });
    Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: MAP_ATTR }).addTo(planMap);
    const pts = uniq.map((p) => [p.lat, p.lon]);
    uniq.forEach((p, i) => {
      Lf.marker([p.lat, p.lon], { icon: Lf.divIcon({ className: 'map-pin', html: `<span>${i + 1}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }), title: p.name }).addTo(planMap);
    });
    if (pts.length > 1) Lf.polyline(pts, { color: '#4D0E12', weight: 3, opacity: 0.8, dashArray: '6 6' }).addTo(planMap);
    if (pts.length === 1) planMap.setView(pts[0], 15);
    else planMap.fitBounds(pts, { padding: [28, 28], maxZoom: 16 });
  }).catch(() => el.remove());
}


/* --- Plan zusammensetzen: Idee, Dauer, Wege ----------------------------------- */

const round5 = (m) => Math.max(5, Math.round(m / 5) * 5);
const round15 = (m) => Math.max(15, Math.round(m / 15) * 15);

/** Mögliche weitere Stationen, wenn das Date länger dauern soll. */
function extensionsFor(lastCat, endTime) {
  const evening = endTime >= '17:00' || endTime < '04:00';
  const dinner = { t: 'Abendessen', q: 'Restaurant', min: 105, food: true, cost: 60 };
  const lunch = { t: 'Essen', q: 'Restaurant', min: 90, food: true, cost: 40 };
  const coffee = { t: 'Kaffee & Kuchen', q: 'Café', min: 60, food: true, cost: 20 };
  const drink = { t: 'Drink zum Ausklang', q: 'Bar', min: 60, cost: 30 };
  const walk = { t: 'Spaziergang', q: 'Park', min: 60 };
  const dessert = { t: 'Eis oder Dessert', q: 'Eisdiele', min: 30, food: true, cost: 12 };
  const late = endTime >= '20:30' || endTime < '04:00';
  if (late) return [drink, dessert];
  if (['restaurant', 'wine', 'xmas', 'beergarden'].includes(lastCat)) return evening ? [drink, dessert] : [walk, coffee];
  if (lastCat === 'bar') return [dinner, dessert];
  if (['cafe', 'icecream'].includes(lastCat)) return evening ? [dinner, drink] : [walk, lunch];
  return evening ? [dinner, drink] : [coffee, lunch, walk];
}

/** Stationen der Idee inkl. gewählter Variante und – bei gewünschter Dauer – weiteren Stationen. */
function effectiveSteps(idea, draft, ctx) {
  const steps = idea.steps.map((x) => ({ ...x }));
  const v = idea.variants?.[draft.variant ?? 0];
  if (v) {
    const k = steps.findIndex((x) => x.t === v.step);
    if (k >= 0) steps[k] = { ...steps[k], note: `${v.name} – ${v.text}` };
  }
  if (draft.duration && idea.reach !== 0) {
    const cats = steps.map((x) => x.cat ?? catForStep(x, ctx.date));
    let sum = steps.reduce((a, x) => a + x.min, 0);
    for (let n = 0; n < 2 && draft.duration - sum >= 75 && cats.some(Boolean); n++) {
      const lastCat = [...cats].reverse().find(Boolean);
      const ext = extensionsFor(lastCat, addMinutes(draft.start, sum)).find((e) => !cats.includes(catForStep(e, ctx.date)));
      if (!ext) break;
      steps.push({ ...ext, ext: true });
      cats.push(catForStep(ext, ctx.date));
      sum += ext.min;
    }
  }
  return steps;
}

/** Minuten für den Weg von a nach b (wie im Ablauf: kurze Strecken zählen nicht). */
function wayMin(a, b, fromHome = false) {
  if (a?.lat == null || b?.lat == null) return 0;
  const km = distanceKm(a, b);
  if (km <= (fromHome ? 0.3 : 0.15)) return 0;
  const opts = travelEstimates(km);
  return round5((opts.find((o) => o.mode === (km < 1.5 ? 'walking' : 'driving')) ?? opts[0]).min);
}

/**
 * Hat ein Ort für diese Station sicher geöffnet – von Beginn bis 30 Min. nach dem Ende?
 * true / false / null (unbekannt). Weihnachtsmärkte zusätzlich nur innerhalb ihres Zeitraums.
 */
function stationOpen(p, iso, time, min) {
  if (!p || !time) return null;
  if (offSeason(p, iso)) return false;
  const when = new Date(`${iso}T${time}:00`);
  const h = openFor(p.hours, when, min);
  if (p.category !== 'xmas' && !p.season) return h;
  const season = xmasOpenOn(p, iso);
  if (season === false || h === false) return false;
  return season === true ? h : null;
}

/** Früheste Startzeit für heute (mindestens 45 Min. ab jetzt, auf 15 Min. gerundet) – sonst null. */
function earliestStart(iso) {
  if (iso !== isoDate(today())) return null;
  const n = new Date(Date.now() + 45 * 60000);
  if (isoDate(n) !== iso) return '24:00'; // heute geht nichts mehr
  const m = Math.ceil((n.getHours() * 60 + n.getMinutes()) / 15) * 15;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Dauer einer Idee wie im späteren Ablauf: gewünschte Dauer bzw. Stationen plus Wege (bei Ideen mit festen Orten).
 * Karte, Detailseite und Ablauf zeigen damit dieselbe Zahl.
 */
function ideaTotalMin(i) {
  if (!i?.steps) return 0;
  if (feedFilter.duration && i.reach !== 0) return feedFilter.duration;
  const c = discoverCenter();
  if (c && i.reach !== 0 && i.steps.some((x) => x.place?.lat != null)) {
    return timedSteps(i.steps.map((x) => ({ ...x })), {}, c, false).steps.reduce((a, x) => a + x.min, 0);
  }
  return ideaDuration(i);
}

/** Wege zwischen den Orten einfügen und die Zeit auf die gewünschte Dauer verteilen. */
function timedSteps(steps, draft, from, home = false) {
  const out = [];
  const map = [];
  let prev = from;
  let travel = 0;
  const hasPlaces = steps.some((x) => x.place?.lat != null);
  steps.forEach((x, i) => {
    const p = x.place;
    if (hasPlaces && from && !p && /^anfahrt\b/i.test(x.t ?? '')) return; // wird unten als echte Anfahrt berechnet
    if (p?.lat != null && prev?.lat != null) {
      const km = distanceKm(prev, p);
      if (km > (prev === from ? 0.3 : 0.15)) {
        const opts = travelEstimates(km);
        const t = opts.find((o) => o.mode === (km < 1.5 ? 'walking' : 'driving')) ?? opts[0];
        const min = round5(t.min);
        out.push({ t: prev === from ? `Anfahrt zu ${p.name}` : `Weg zu ${p.name}`, min, travel: true, note: `${fmtKm(km)} · ca. ${fmtMin(t.min)} ${t.mode === 'walking' ? 'zu Fuß' : 'mit dem Auto'}`, from: { lat: prev.lat, lon: prev.lon }, to: { lat: p.lat, lon: p.lon }, mode: t.mode });
        map.push(-1);
        travel += min;
      }
    }
    // Zuhause-Date: nach der Besorgung wieder heim
    if (home && from && !p && prev && prev !== from && prev.lat != null) {
      const km = distanceKm(prev, from);
      const opts = travelEstimates(km);
      const t = opts.find((o) => o.mode === (km < 1.5 ? 'walking' : 'driving')) ?? opts[0];
      out.push({ t: 'Zurück nach Hause', min: round5(t.min), travel: true, note: `${fmtKm(km)} · ca. ${fmtMin(t.min)}`, from: { lat: prev.lat, lon: prev.lon }, to: { lat: from.lat, lon: from.lon }, mode: t.mode });
      map.push(-1);
      travel += round5(t.min);
      prev = from;
    }
    out.push({ ...x });
    map.push(i);
    if (p?.lat != null) prev = p;
  });
  // Letzte Station: der Heimweg – das Ende im Ablauf ist dann die Ankunft zuhause
  if (!home && from?.lat != null && prev?.lat != null && prev !== from) {
    const km = distanceKm(prev, from);
    if (km > 0.3) {
      const opts = travelEstimates(km);
      const t = opts.find((o) => o.mode === (km < 1.5 ? 'walking' : 'driving')) ?? opts[0];
      const min = round5(t.min);
      out.push({ t: 'Heimweg', min, travel: true, homeway: true, note: `${fmtKm(km)} · ca. ${fmtMin(t.min)} ${t.mode === 'walking' ? 'zu Fuß' : 'mit dem Auto'}`, from: { lat: prev.lat, lon: prev.lon }, to: { lat: from.lat, lon: from.lon }, mode: t.mode });
      map.push(-1);
      travel += min;
    }
  }
  if (draft.duration) {
    const base = out.filter((x) => !x.travel).reduce((a, x) => a + x.min, 0);
    const factor = Math.min(3, Math.max(0.5, (draft.duration - travel) / Math.max(base, 1)));
    out.forEach((x) => {
      if (!x.travel) x.min = round15(x.min * factor);
    });
  }
  return { steps: out, map };
}

RENDER.plan = (ideaId) => {
  // Nach dem Neuladen: Plan-Sitzung wiederherstellen
  if (!session.ctx || !ideaById(ideaId)) {
    const saved = ssGet('dately.plan');
    if (saved?.ideaId === ideaId) {
      session.ctx ??= saved.ctx;
      session.weather ??= saved.weather;
      if (saved.idea && !ideaById(ideaId)) tempIdeas.set(ideaId, saved.idea);
      if (saved.draft && !drafts[ideaId]) drafts[ideaId] = { ...saved.draft, near: null, nearLoading: false };
    }
  }
  const idea = ideaById(ideaId);
  const ctx = session.ctx;
  if (!idea || !ctx) return go('start', null, { replace: true });
  ssSet('dately.plan', { ideaId, ctx, weather: session.weather, idea: tempIdeas.get(ideaId) ?? null, draft: drafts[ideaId] ? { ...drafts[ideaId], near: null } : null });
  const role = myRole();
  const partner = other(role);
  const fromPoll = !!session.pollId;
  const draft = (drafts[ideaId] ??= { start: defaultStart(idea, ctx.daytime), surprise: !fromPoll, hint: '', picks: {}, near: null, openAlt: null, duration: idea.reach === 0 ? null : feedFilter.duration, variant: 0 });
  // „Heute“ nur mit Startzeiten mindestens 45 Min. in der Zukunft – sonst später oder am nächsten Tag
  const minStart = earliestStart(ctx.date);
  if (minStart && draft.start < minStart) {
    const latest = ctx.daytime === 'tag' ? '16:30' : '21:30';
    if (minStart <= latest) {
      draft.start = minStart;
      draft.timeNote = `Heute geht es frühestens um ${minStart} los – die Startzeit ist angepasst.`;
    } else {
      ctx.date = isoDate(addDays(today(), 1));
      draft.start = defaultStart(idea, ctx.daytime);
      draft.near = null;
      draft.timeNote = 'Für heute ist es schon zu spät – wir planen für morgen.';
    }
  }
  const baseSteps = effectiveSteps(idea, draft, ctx);
  // Dates zuhause: nur kurze Besorgungen in der Nähe (z. B. Bäcker), keine Ausflüge
  const stepCats = baseSteps.map((s) => (s.cat === 'walk' || (idea.reach === 0 && !s.near) ? null : s.cat ?? catForStep(s, ctx.date)));
  const center = discoverCenter();
  const wantsPlaces = stepCats.some(Boolean) && ctx.reach !== 0 && !store.inArtifact();
  const nearKey = `${stepCats.join('|')}|${ctx.date}|${draft.start}`;
  if (draft.nearKey !== nearKey) {
    draft.near = null;
    draft.nearKey = nearKey;
  }
  if (wantsPlaces && center && !draft.near && !draft.nearLoading) loadStepPlaces(baseSteps, draft, stepCats, center, ctx);
  // Gewählte Orte in die Stationen einsetzen
  const picked = baseSteps.map((s, i) => {
    const p = draft.picks[i] && placeIndex.get(draft.picks[i]);
    return p ? { ...s, note: s.place?.id && s.place.id !== p.id ? '' : s.note, t: `${s.label ?? s.t}: ${p.name}`, place: { id: p.id, name: p.name, street: p.street, city: p.city, lat: p.lat, lon: p.lon, website: p.website, hours: p.hours, price: p.price, image: p.image, category: p.category, wikipedia: p.wikipedia } } : s;
  });
  const timed = timedSteps(picked, draft, ctx.reach !== 0 ? center : null, idea.reach === 0);
  const travelMin = timed.steps.filter((x) => x.travel).reduce((a, x) => a + x.min, 0);
  const actMin = timed.steps.filter((x) => !x.travel).reduce((a, x) => a + x.min, 0);
  const variant = idea.variants?.[draft.variant ?? 0];
  const recipes = variant?.recipes ?? idea.recipes ?? [];
  const plan = buildPlan({ ...idea, steps: timed.steps, recipes, ...(variant?.materials?.length ? { shop: variant.materials, keepShop: true } : {}) }, { ...ctx, start: draft.start }, S().settings, session.weather);
  lastPlan = plan;
  if (variant) plan.title = `${idea.title}: ${variant.name}`;
  if (idea.generated && !idea.event) {
    const names = picked.map((x) => x.place?.name).filter(Boolean);
    if (names.length) plan.subtitle = names.join(' · '); // kurzer Titel bleibt, Orte stehen darunter
  }
  plan.cost = (idea.cost ?? 0) + baseSteps.filter((x) => x.ext).reduce((a, x) => a + (x.cost ?? 0), 0);
  // Pflicht-Prüfung: Jede Station ist zur geplanten Zeit geöffnet (bis 30 Min. nach dem Ende)
  const status = plan.steps.map((st) => (st.place && !timed.steps[plan.steps.indexOf(st)]?.travel ? stationOpen(placeIndex.get(timed.steps[plan.steps.indexOf(st)].place?.id) ?? st.place, plan.date, st.time, st.min) : undefined));
  const closedAt = plan.steps.map((st, k) => (status[k] === false ? st : null)).filter(Boolean);
  // Plan B: draußen → eine Idee für drinnen mit ähnlicher Stimmung; Ort geschlossen → der nächste passende Ort
  let planB = '';
  const homeB = getLocality() === 'land';
  if (idea.place === 'draußen' && !homeB && draft.planBPlace === undefined && !store.inArtifact()) {
    draft.planBPlace = null; // lädt
    const near = plan.steps.find((x) => x.place?.lat != null)?.place ?? center;
    if (near) {
      catalogSearch(['museum', 'cafe', 'cinema'], { lat: near.lat, lon: near.lon }, 2500, { limit: 4 }).then((g) => {
        const all = Object.values(g ?? {}).flat().filter((x) => stationOpen(x, plan.date, plan.start, 90) !== false);
        all.sort((a, b) => (stationOpen(b, plan.date, plan.start, 90) === true) - (stationOpen(a, plan.date, plan.start, 90) === true) || a.km - b.km);
        draft.planBPlace = all[0] ?? false;
        if (draft.planBPlace && current.name === 'plan') render();
      }).catch(() => { draft.planBPlace = false; });
    } else draft.planBPlace = false;
  }
  const bp = draft.planBPlace;
  if (idea.place === 'draußen' && !homeB && bp) {
    planB = `Falls das Wetter nicht mitspielt: <strong>${esc(bp.name)}</strong> (${esc(categoryById(bp.category)?.label ?? '')}, ${esc(fmtKm(bp.km))}) – drinnen und gleich in der Nähe. <a class="link inline" href="${esc(directionsLink(bp, bp.km < 1.5 ? 'walking' : 'driving'))}" target="_blank" rel="noopener">Route${icon('external')}</a>`;
  } else if (idea.place === 'draußen') {
    // Ähnliche Idee für drinnen: gleiche Hauptstimmung, passende Tageszeit, nicht teurer, ohne Vorbereitung
    const fit = (x) => (x.moods?.[0] === idea.moods?.[0] ? 3 : 0) + ((x.moods ?? []).some((m) => (idea.moods ?? []).includes(m)) ? 1 : 0) + (x.times.includes(ctx.daytime) ? 2 : -5) + ((x.cost ?? 0) <= (idea.cost ?? 0) + 10 ? 1 : -2);
    const indoor = allIdeas().filter((x) => x.place === 'drinnen' && x.reach === 0 && x.always && !x.audience && !x.space && !x.prep && fit(x) >= 4)
      .sort((x, y) => fit(y) - fit(x));
    const top = indoor.slice(0, 5);
    const pick = top[Math.abs([...idea.id].reduce((a, c) => a + c.charCodeAt(0), 0)) % Math.max(top.length, 1)];
    if (pick) planB = `Falls das Wetter nicht mitspielt: <button type="button" class="linkish" data-planb="${esc(pick.id)}">${esc(pick.title)}</button> – ${esc(pick.teaser)}`;
  } else {
    const k = timed.steps.findIndex((x) => !x.travel && x.place?.id && (draft.near?.[timed.map[timed.steps.indexOf(x)]] ?? []).length > 1);
    if (k >= 0) {
      const i = timed.map[k];
      const alt = draft.near[i].find((p) => p.id !== draft.picks[i] && p.open !== false);
      if (alt) planB = `Falls ${esc(timed.steps[k].place.name)} unerwartet zu hat: <strong>${esc(alt.name)}</strong> (${esc(fmtKm(alt.distFromPrev ?? alt.km))}).`;
    }
  }
  // Kino: Uhrzeit nach dem echten Programm – das Paar wählt den Film selbst
  const cineK = timed.steps.findIndex((x, k) => !x.travel && (stepCats[timed.map[k]] === 'cinema' || x.place?.category === 'cinema' || x.cat === 'cinema'));
  const cinePlace = cineK >= 0 ? placeIndex.get(timed.steps[cineK].place?.id) ?? timed.steps[cineK].place : null;
  const programUrl = cinePlace ? cinePlace.website || `https://www.google.com/search?q=${encodeURIComponent(`Kinoprogramm ${cinePlace.name} ${cinePlace.city ?? ''}`.trim())}` : null;
  // Station ohne geöffneten Ort (z. B. Eisstadion montags nur nachmittags, kein Weihnachtsmarkt bekannt)
  const firstCatIdx = stepCats.indexOf(mainCatOf(stepCats));
  const missing = draft.near && !draft.nearLoading ? timed.steps.map((x, k) => {
    const i = timed.map[k];
    if (x.travel || i < 0 || !stepCats[i] || x.place) return null;
    const closed = draft.closedNear?.[i];
    const xmas = stepCats[i] === 'xmas' && /weihnachtsmarkt|christkindl/i.test(x.t ?? '');
    if (!closed && i !== firstCatIdx && !xmas) return null; // Nebenstation: Link zu Google Maps genügt
    return { k, i, closed, xmas };
  }).filter(Boolean) : [];
  // Nächste passende Zeit: an diesem Tag zur Öffnung, sonst am nächsten Tag mit Öffnungszeiten
  const shiftFor = (m) => {
    if (!m.closed) return null;
    const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const fmt = (x) => `${String(Math.floor((((x % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((x % 60) + 60) % 60).padStart(2, '0')}`;
    // Zeit bis zu dieser Station plus Weg dorthin (der Ort fehlt im Ablauf ja noch)
    const from = timed.steps.slice(0, m.k).reverse().find((x) => x.place?.lat != null)?.place ?? (ctx.reach !== 0 ? center : null);
    const km = from ? distanceKm(from, m.closed) : 0;
    const way = km > 0.3 ? round5((travelEstimates(km).find((o) => o.mode === (km < 1.5 ? 'walking' : 'driving')) ?? travelEstimates(km)[0]).min) : 0;
    const offset = toMin(plan.steps[m.k].time) - toMin(plan.start) + way;
    const len = plan.steps[m.k].min;
    // Nur Zeiten, die zum Format passen: abends Beginn 17–21 Uhr, tagsüber 9:30–16 Uhr
    const [lo, hi] = ctx.daytime === 'abend' ? [17 * 60, 21 * 60] : [9 * 60 + 30, 16 * 60];
    const others = plan.steps.map((x, k) => ({ x, k })).filter(({ x, k }) => k !== m.k && x.place && !timed.steps[k]?.travel);
    for (let d = 0; d < 14; d++) {
      const day = addDays(parseISO(plan.date), d);
      const iso = isoDate(day);
      const txt = hoursOn(m.closed.hours, day);
      if (!txt || txt === 'geschlossen') continue;
      const ranges = txt === 'rund um die Uhr' ? [[0, 1440]] : [...txt.matchAll(/(\d{2}):(\d{2})–(\d{2}):(\d{2})/g)].map((r) => {
        const a = Number(r[1]) * 60 + Number(r[2]);
        let b = Number(r[3]) * 60 + Number(r[4]);
        if (b <= a) b += 1440;
        return [a, b];
      });
      const minOk = earliestStart(iso);
      for (const [a, b] of ranges) {
        for (let v = a; v + len <= b; v += 15) {
          const start = v - offset;
          if (start < lo || start > hi) continue; // passt nicht zur Tageszeit
          if (minOk && fmt(start) < minOk) continue;
          if (stationOpen(m.closed, iso, fmt(v), len) === false) continue;
          // Die anderen Stationen müssen zur neuen Zeit auch offen haben
          const delta = start - toMin(plan.start);
          if (others.some(({ x }) => stationOpen(placeIndex.get(x.place.id) ?? x.place, iso, fmt(toMin(x.time) + delta), x.min) === false)) continue;
          return { iso, start: fmt(start), hours: txt, day };
        }
      }
    }
    return null;
  };
  const holiday = holidayOn(plan.date, stateFromText(`${S().settings.geo?.sub ?? ''}`));
  const blockers = [
    ...closedAt.map((st) => `${st.place.name} hat ab ${st.time} Uhr nicht durchgehend geöffnet.`),
    ...(cineK >= 0 && !draft.filmTime ? ['Wählt zuerst euren Film und die Uhrzeit aus dem Kinoprogramm.'] : []),
    ...missing.map((m) => (m.closed && xmasOpenOn(m.closed, plan.date) === false ? `${m.closed.name} hat am ${fmtDate(plan.date, { day: 'numeric', month: 'numeric' })} nicht mehr geöffnet (${fmtDate(m.closed.season.from, { day: 'numeric', month: 'numeric' })}–${fmtDate(m.closed.season.to, { day: 'numeric', month: 'numeric' })}).`
      : m.closed ? `${m.closed.name} hat ${fmtDate(plan.date, { weekday: 'long' }).toLowerCase()}s um ${plan.steps[m.k].time} Uhr geschlossen${hoursOn(m.closed.hours, parseISO(plan.date)) && hoursOn(m.closed.hours, parseISO(plan.date)) !== 'geschlossen' ? ` (geöffnet ${hoursOn(m.closed.hours, parseISO(plan.date))})` : ''}.`
      : m.xmas ? 'Hier ist kein Weihnachtsmarkt bekannt, der an diesem Tag sicher geöffnet hat.' : 'Für diese Station haben wir keinen passenden Ort gefunden.')),
  ];
  const stepExtra = (k) => {
    const flag = status[k] === false ? `<p class="warn-text small">${icon('alert')}Zu dieser Zeit nicht durchgehend geöffnet${(draft.near?.[timed.map[k]] ?? []).length > 1 ? ' – tauscht den Ort oder ändert die Uhrzeit.' : ' – ändert die Uhrzeit.'}</p>`
      : status[k] === null && timed.steps[k].place ? `<p class="muted small">${icon('clock')}${timed.steps[k].place.category === 'xmas' && xmasOpenOn(timed.steps[k].place, plan.date) == null ? 'Zeitraum bitte vorher prüfen.' : 'Öffnungszeiten bitte vorher prüfen.'}</p>` : '';
    const miss = missing.find((m) => m.k === k);
    if (miss?.closed && xmasOpenOn(miss.closed, plan.date) === false) {
      return `<p class="warn-text small">${icon('alert')}${esc(miss.closed.name)} ist vorbei (${fmtDate(miss.closed.season.from, { day: 'numeric', month: 'numeric' })}–${fmtDate(miss.closed.season.to, { day: 'numeric', month: 'numeric' })}).</p>`;
    }
    if (miss?.closed) {
      const sh = shiftFor(miss);
      return `<p class="warn-text small">${icon('alert')}${esc(miss.closed.name)}: ${esc(fmtDate(plan.date, { weekday: 'long' }))} ${hoursOn(miss.closed.hours, parseISO(plan.date)) === 'geschlossen' || !hoursOn(miss.closed.hours, parseISO(plan.date)) ? 'geschlossen' : `nur ${esc(hoursOn(miss.closed.hours, parseISO(plan.date)))}`}.</p>
        ${!sh ? `<p class="muted small">${ctx.daytime === 'abend' ? 'Abends' : 'Tagsüber'} hat ${esc(miss.closed.name)} in den nächsten zwei Wochen nicht geöffnet – plant es lieber ${ctx.daytime === 'abend' ? 'tagsüber' : 'abends'} oder tauscht den Ort.</p>` : ''}
        ${sh ? `<button type="button" class="btn sm soft" data-shift="${sh.iso}|${sh.start}">${icon('clock')}${sh.iso === plan.date ? `Lieber um ${sh.start} Uhr?` : `Lieber ${esc(relDay(sh.iso) || fmtDate(sh.iso, { weekday: 'long' }))} um ${sh.start} Uhr?`}</button>` : ''}`;
    }
    return flag + stepExtraInner(k);
  };
  const stepExtraInner = (k) => {
    const i = timed.map[k];
    if (i === -1) {
      const t = timed.steps[k];
      return `<div class="links"><a class="link" href="https://www.google.com/maps/dir/?api=1&origin=${t.from.lat},${t.from.lon}&destination=${t.to.lat},${t.to.lon}&travelmode=${t.mode}" target="_blank" rel="noopener">Route${icon('external')}</a></div>`;
    }
    if (!stepCats[i] || !wantsPlaces) return '';
    if (!center) return `<p class="muted small">Erlaube den Standort oder trag eine Stadt ein, dann schlägt Datewell hier konkrete Orte vor.</p>`;
    if (draft.nearLoading && !draft.near) return `<p class="muted small"><span class="spinner tiny"></span> Suche passende Orte in der Nähe …</p>`;
    const list = draft.near?.[i] ?? [];
    if (!list.length && draft.nearError) return `<p class="muted small">Die Kartendaten sind gerade nicht erreichbar.</p><button type="button" class="btn sm soft" data-near-retry>${icon('repeat')}Nochmal suchen</button>`;
    if (!list.length) {
      if (!draft.near) return '';
      const cat = categoryById(stepCats[i]);
      const place = center.name && center.name !== 'Mein Standort' ? center.name : S().settings.city;
      const term = `${cat.id === 'xmas' ? 'Christkindlmarkt Weihnachtsmarkt' : cat.label} ${place}`.trim();
      return `<p class="muted small">In den Kartendaten ist hier noch nichts eingetragen.</p>
        <div class="links"><a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(term)}" target="_blank" rel="noopener">${esc(cat.label)} auf Google Maps${icon('external')}</a></div>`;
    }
    const pick = draft.picks[i];
    const pp = placeIndex.get(pick);
    return `
      ${pp ? gRating(pp) : ''}
      <div class="alt-row">
        <button type="button" class="linkish small" data-open-place="${esc(pick)}" data-from-plan>Details & Fotos</button>
        ${list.length > 1 ? `<button type="button" class="btn sm soft swap-btn" data-alt="${i}">${icon('repeat')}${draft.openAlt === i ? 'Schließen' : 'Tauschen'}</button>` : ''}
      </div>
      ${draft.openAlt === i ? `<div class="alt-list"><p class="muted small">Andere passende Orte in der Nähe:</p>${list.map((p) => {
        const when = new Date(`${plan.date}T${plan.steps[k].time}:00`);
        const h = hoursOn(p.hours, when);
        return `<button type="button" class="alt ${p.id === pick ? 'on' : ''}" data-pick-step="${i}" data-pick-place="${esc(p.id)}">
          <span class="grow"><strong>${esc(p.name)}</strong><small class="muted">${fmtKm(p.distFromPrev ?? p.km)}${h ? ` · ${esc(h)}` : ''}${p.cuisine ? ` · ${esc(p.cuisine)}` : ''}</small></span>
          ${p.id === pick ? icon('check') : ''}
        </button>`;
      }).join('')}</div>` : ''}`;
  };

  root.innerHTML = `
    ${topbar({ title: '', back: fromPoll ? ['poll', session.pollId, 'Abstimmung'] : session.backTo ?? ['suggest', '', 'Vorschläge'], actions: `${idea.generated || idea.event ? '' : favBtn(idea)}<button type="button" class="share-btn" data-share-page aria-label="Teilen">${icon('share')}</button>` })}
    ${FE2 ? (setThemeColor('#71774B'), planHead2(plan, idea)) : planHead(plan)}
    ${conflictsHTML(plan.date)}
    ${draft.timeNote ? `<div class="banner neutral-row">${icon('clock')}<span>${esc(draft.timeNote)}</span></div>` : ''}
    ${holiday ? `<div class="banner neutral-row">${icon('calendar')}<span>${esc(holiday)}: Öffnungszeiten können abweichen.</span></div>` : ''}
    ${FE2 ? `<h2 class="v2-sec">Wann geht’s los?</h2>` : ''}
    ${cineK >= 0 ? `
    <section class="panel stack cine-box">
      <div class="panel-head">${icon('film')}<h2>Euer Film</h2></div>
      <p class="muted small">Datewell kennt das Kinoprogramm noch nicht. Sucht euch einen Film aus – der Ablauf richtet sich dann nach der Uhrzeit.</p>
      <a class="btn" href="${esc(programUrl ?? 'https://www.google.com/search?q=Kinoprogramm')}" target="_blank" rel="noopener">Programm ansehen${icon('external')}</a>
      <div class="row between"><label for="p-film" class="label">Film beginnt um</label><input type="time" id="p-film" class="input narrow" value="${esc(draft.filmTime ?? '')}"></div>
    </section>` : `
    <div class="panel row between slim ${FE2 ? 'v2-whencard' : ''}">
      <label for="p-start" class="label">${FE2 ? esc(`${relDay(plan.date) ? `${relDay(plan.date)}, ` : ''}${fmtShort(plan.date)}`) : 'Startzeit'}</label>
      <input type="time" id="p-start" class="input narrow" value="${plan.start}"${minStart && minStart !== '24:00' ? ` min="${minStart}"` : ''}>
    </div>`}
    ${idea.reach !== 0 ? `
    <div class="panel slim field ${FE2 ? 'v2-whendur' : ''}">
      <span class="label">${FE2 ? 'Dauer' : 'Wie lange soll das Date dauern?'}</span>
      ${chips('p-dur', DUR_OPTS, String(draft.duration ?? ''))}
      ${draft.duration ? `<small class="muted">Zeit verteilt auf ${timed.steps.filter((x) => !x.travel).length} Stationen${timed.steps.some((x) => x.travel) ? ', Wege eingerechnet' : ''}.</small>` : ''}
    </div>` : ''}
    ${variant ? `
    <section class="panel idea-variant">
      <div class="panel-head">${icon('sparkle')}<h2>Eure Idee</h2></div>
      <p><strong>${esc(variant.name)}</strong></p>
      <p class="muted">${esc(variant.text)}</p>
      ${idea.variants.length > 1 ? `<button type="button" class="btn sm soft" id="p-variant">${icon('dice')}Andere Idee (${(draft.variant ?? 0) + 1}/${idea.variants.length})</button>` : ''}
    </section>` : ''}
    ${travelMin >= 30 && travelMin > actMin * 0.4 ? `<div class="banner warn">${icon('car')}<span><strong>Viel Fahrzeit:</strong> ca. ${fmtMin(travelMin)} unterwegs bei ${fmtMin(actMin)} Date. Tauscht einen Ort gegen etwas Näheres – oder genießt den Ausflug.</span></div>` : ''}
    ${cineK >= 0 && !draft.filmTime ? '<p class="muted small center">Die Uhrzeiten stehen fest, sobald ihr euren Film gewählt habt.</p>' : ''}
    ${(() => {
    const prep = ideaPrepHTML(idea, plan.date, planRecipes(plan), plan.shop);
    return FE2 && prep ? `<h2 class="v2-sec">Das braucht ihr</h2><div class="v2-prep">${prep}</div>` : prep;
  })()}
    ${linksSectionHTML(plan.links)}${ownRecipeHTML(plan.ownRecipe)}
    ${FE2 ? `<h2 class="v2-sec">So läuft der Abend</h2>${plan.steps.some((x) => x.place?.lat != null) ? '<div class="plan-map" id="plan-map" aria-label="Karte mit den Stationen"></div>' : ''}` : ''}
    <div class="${cineK >= 0 && !draft.filmTime ? 'tl-pending' : ''} ${FE2 ? 'v2-roman' : ''}">${timeline(plan, stepExtra)}</div>
    ${FE2 ? `<button type="button" class="linkish own2-adapt" id="p-adapt">${icon('sliders')}Ablauf selbst anpassen</button>` : ''}
    ${FE2 ? `${idea.twist ? `<section class="v2-twist"><p class="v2-kicker">Der Twist</p><p>${esc(idea.twist)}</p></section>` : ''}
    ${planB ? `<section class="v2-planb" id="plan-b"><p class="v2-kicker">Plan B · wenn das Wetter nicht mitspielt</p><p>${planB}</p></section>` : ''}
    ${idea.tip ? `<p class="v2-next"><span class="script">Fürs nächste Mal:</span> ${esc(idea.tip)}</p>` : ''}
    ${idea.noalc ? `<p class="hint">${icon('cup')} Ohne Alkohol: ${esc(idea.noalc)}</p>` : ''}` : `${ideaExtrasHTML(idea)}
    ${planB ? `<section class="panel plan-b"><div class="panel-head">${icon('repeat')}<h2>Plan B</h2></div><p>${planB}</p></section>` : ''}`}
    ${idea.prep ? `<p class="hint">${icon('cart')} Vorbereitung: ${esc(idea.prep === true ? 'Material vorher besorgen.' : idea.prep)}</p>` : ''}
    ${plan.todos.length ? `<p class="hint">${icon('bell')} Vorher erledigen: ${plan.todos.map(esc).join(', ')}</p>` : ''}

    ${fromPoll ? '' : `
    <section class="panel form" ${FE2 ? 'hidden' : ''}>
      <label class="toggle-row"${lockAttr()} data-pair-lock-text="Überraschungen plant ihr füreinander – das geht, sobald ihr verbunden seid.">
        <span class="grow"><span>Als Überraschung</span><small>${esc(nameOf(partner))} sieht nur Datum, Uhrzeit und deinen Hinweis.</small></span>
        <input type="checkbox" role="switch" class="ios-switch" id="p-surprise" ${draft.surprise && !pairLocked() ? 'checked' : ''}>
      </label>
      <div class="field" id="hint-field" ${draft.surprise ? '' : 'hidden'}>
        <label class="label" for="p-hint">Hinweis für ${esc(nameOf(partner))}</label>
        <input id="p-hint" class="input" maxlength="100" placeholder="z. B. Bequeme Schuhe, Jacke mitnehmen" value="${esc(draft.hint)}">
        ${FE2 ? `<span class="label" style="margin-top:10px">Umschlag öffnet sich</span>${chips('p-open', OPEN_WHEN, draft.openWhen ?? '2h')}` : ''}
      </div>
    </section>`}

    <div class="sticky-actions${blockers.length ? ' static' : ''}">
      ${blockers.length ? `<p class="plan-block small">${icon('alert')}${esc(blockers[0])}</p>` : ''}
      ${FE2 && !fromPoll ? `<div class="v2-two"><button class="btn primary big" id="p-save" ${blockers.length ? 'disabled' : ''}>Date planen</button><button type="button" class="btn big v2-env-btn" id="p-as-env" ${pairLocked() || blockers.length ? 'disabled' : ''}>Als Umschlag</button></div>`
        : `<button class="btn primary big" id="p-save" ${blockers.length ? 'disabled' : ''}>${icon('calendar')}Date eintragen</button>`}
    </div>`;

  bindBack();
  $('#p-start')?.addEventListener('change', (e) => {
    if (!e.target.value) return;
    draft.start = e.target.value;
    draft.timeNote = '';
    render();
  });
  on('[data-planb]', 'click', (_, el) => {
    const alt = ideaById(el.dataset.planb);
    if (alt) planIdeaNow(alt, el);
  });
  // Verschieben statt streichen: anderer Zeitpunkt, zu dem der Ort geöffnet hat
  on('[data-shift]', 'click', (_, el) => {
    const [iso, st] = el.dataset.shift.split('|');
    ctx.date = iso;
    draft.start = st;
    draft.timeNote = '';
    render();
  });
  // Kino: Ablauf so legen, dass ihr pünktlich zum Film da seid
  $('#p-film')?.addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    const toMin = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
    const offset = (toMin(plan.steps[cineK].time) - toMin(plan.start) + 1440) % 1440;
    const m = (toMin(v) - offset + 1440) % 1440;
    draft.filmTime = v;
    draft.start = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    draft.timeNote = '';
    render();
  });
  on('[data-near-retry]', 'click', () => {
    draft.near = null;
    draft.nearError = false;
    render();
  });
  bindChips(root, 'p-dur', (v) => {
    draft.duration = v ? Number(v) : null;
    render();
  });
  $('#p-variant')?.addEventListener('click', () => {
    draft.variant = ((draft.variant ?? 0) + 1) % idea.variants.length;
    render();
  });
  on('[data-alt]', 'click', (_, el) => {
    const i = Number(el.dataset.alt);
    draft.openAlt = draft.openAlt === i ? null : i;
    render();
  });
  on('[data-pick-step]', 'click', (_, el) => {
    draft.picks[Number(el.dataset.pickStep)] = el.dataset.pickPlace;
    (draft.userPick ??= {})[Number(el.dataset.pickStep)] = true; // selbst gewählt: bleibt auch bei neuer Uhrzeit
    draft.openAlt = null;
    render();
  });
  on('[data-from-plan]', 'click', (_, el) => {
    session.ortBack = ['plan', ideaId, 'Plan'];
    go('ort', el.dataset.openPlace);
  });
  $('#p-surprise')?.addEventListener('change', (e) => {
    draft.surprise = e.target.checked;
    $('#hint-field').hidden = !draft.surprise;
  });
  $('#p-hint')?.addEventListener('input', (e) => (draft.hint = e.target.value));
  // „Als Umschlag“: eigener Schritt mit Hinweis und Öffnungszeit
  $('#p-as-env')?.addEventListener('click', () => {
    let when = draft.openWhen ?? '2h';
    openSheet('Als Umschlag', `
      <p class="muted">${esc(nameOf(partner))} sieht nur Datum, Uhrzeit und deinen Hinweis – der Rest bleibt im versiegelten Umschlag.</p>
      <div class="field"><label class="label" for="env-hint">Hinweis für ${esc(nameOf(partner))}</label><input id="env-hint" class="input" maxlength="100" placeholder="z. B. Bequeme Schuhe, Jacke mitnehmen" value="${esc(draft.hint)}"></div>
      <div class="field"><span class="label">Umschlag öffnet sich</span>${chips('env-open', OPEN_WHEN, when)}</div>
      <button type="button" class="btn primary big" id="env-save">${icon('gift')}Umschlag speichern</button>`, (sh) => {
      bindChips(sh, 'env-open', (v) => (when = v));
      sh.querySelector('#env-save').addEventListener('click', () => {
        draft.hint = sh.querySelector('#env-hint').value;
        draft.openWhen = when;
        draft.surprise = true;
        session.planAsEnv = true;
        closeSheet();
        $('#p-save')?.click();
      });
    });
  });
  on('[data-goto-planb]', 'click', () => $('#plan-b')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  $('#p-adapt')?.addEventListener('click', () => {
    session.eigenFrom = { ...plan };
    own2.key = null;
    go('eigen', 'vorlage');
  });
  bindChips(root, 'p-open', (v) => (draft.openWhen = v));
  $('#p-save').addEventListener('click', () => {
    const id = uid();
    const surprise = !fromPoll && (FE2 ? !!session.planAsEnv : draft.surprise);
    session.planAsEnv = false;
    const meta = { id, date: plan.date, start: plan.start, end: plan.end, daytime: plan.daytime, plannedBy: fromPoll ? 'both' : role, createdAt: Date.now(), ratings: {} };
    store.update((s) => {
      if (surprise) {
        s.dates.push({ ...meta, surprise: true, hint: draft.hint.trim(), wear: wearHint(plan.weather, plan.place), ...(FE2 ? { openWhen: draft.openWhen ?? '2h', openAt: openAtFor(plan.date, plan.start, draft.openWhen ?? '2h') } : {}) });
        s.secrets[id] = { ...plan, checks: {} };
      } else {
        s.dates.push({ ...plan, ...meta, surprise: false });
      }
      if (meta.plannedBy === 'a' || meta.plannedBy === 'b') s.settings.nextTurn = other(meta.plannedBy);
      const req = s.requests.find((r) => r.id === session.requestId);
      if (req) Object.assign(req, { status: 'planned', dateId: id });
      const poll = s.polls.find((p) => p.id === session.pollId);
      if (poll) Object.assign(poll, { status: 'planned', dateId: id });
    });
    delete drafts[ideaId];
    session.requestId = null;
    session.pollId = null;
    nudgePush();
    const when = `${new Date(`${plan.date}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long' })}, ${plan.start}`;
    toast(surprise ? `Euer Date steht. It’s date o’clock am ${when} – ${nameOf(partner)} sieht nur Tag und Uhrzeit.` : `Euer Date steht. It’s date o’clock am ${when}.`);
    if (gcal.isConnected()) {
      gcal.createEvent(calendarEvent(surprise ? { ...plan, title: `Überraschung für ${nameOf(partner)}: ${plan.title}` } : plan))
        .then(() => toast('Auch in Google Kalender eingetragen'))
        .catch((e) => toast(e.message));
    }
    go('date', id);
  });
};

/** Für jede Station Orte in der Nähe suchen und automatisch den besten wählen:
 *  zur geplanten Zeit geöffnet, möglichst nah – ab der zweiten Station nah an der vorherigen. */
// Essen & Trinken sind Nebenstationen: sie richten sich nach dem eigentlichen Erlebnis (Planetarium, Theater …)
const SIDE_CATS = new Set(['restaurant', 'finedining', 'cafe', 'bar', 'wine', 'cocktail', 'icecream', 'burger', 'tapas', 'brunch', 'dessert', 'beergarden', 'brewery', 'asiatisch', 'italienisch', 'indisch', 'vegan', 'vegetarisch', 'griechisch', 'tuerkisch', 'orientalisch', 'mexikanisch', 'spanisch', 'franzoesisch', 'deutsch', 'steak', 'fisch']);
const mainCatOf = (cats) => cats.find((c) => c && !SIDE_CATS.has(c)) ?? cats.find(Boolean);

async function loadStepPlaces(steps, draft, stepCats, center, ctx) {
  draft.nearLoading = true;
  // Spätestens nach 45 s aufhören zu suchen (kein Dauer-Ladekreisel)
  const guard = setTimeout(() => {
    if (!draft.nearLoading) return;
    draft.nearLoading = false;
    draft.near ??= {};
    draft.nearError = true;
    if (current.name === 'plan') render();
  }, 45000);
  const ids = [...new Set(stepCats.filter(Boolean))];
  try {
    const radius = (ctx.radiusKm || reachToKm(ctx.reach) || 15) * 1000;
    const area = currentArea();
    const known = area ? ids.filter((id) => area.cats[id]?.length) : [];
    const unknown = ids.filter((id) => !known.includes(id));
    const groups = { ...Object.fromEntries(known.map((id) => [id, area.cats[id]])), ...(unknown.length ? await searchMixed(unknown, center, radius, 2) : {}) };
    // Hauptorte, die im Umkreis fehlen (z. B. Lasertag, Kochkurs), etwas weiter weg suchen
    // Wenig Auswahl beim Hauptort (z. B. nur 2 Museen)? Zum Tauschen auch Orte etwas weiter weg anbieten
    const firstCat = mainCatOf(stepCats);
    if (firstCat && radius < 80000) {
      const more = { [firstCat]: await searchNotable(firstCat, center, Math.min(radius * 2, 80000)).catch(() => []) };
      const have = new Set((groups[firstCat] ?? []).map((p) => p.name));
      groups[firstCat] = [...(groups[firstCat] ?? []), ...(more[firstCat] ?? []).filter((p) => !have.has(p.name))];
    }
    const far = ids.filter((id) => !groups[id]?.length && !categoryById(id)?.fallback && !['xmas', 'karaoke', 'bookshop', 'chocolate', 'boat', 'supermarket'].includes(id));
    // Anfahrt höchstens etwa ein Viertel der Date-Dauer (2,5 Std. Date → ca. 25 km)
    const durMin = steps.reduce((a, x) => a + (x.min ?? 0), 0);
    const reasonable = Math.max(12000, durMin * 0.25 * 700);
    const wideR = Math.min(radius * 3, Math.max(radius, reasonable), 60000);
    if (far.length && wideR > radius) {
      const wider = await searchMixed(far, center, wideR, 2).catch(() => ({}));
      for (const id of far) if (wider[id]?.length) groups[id] = wider[id];
    }
    // Weicher Wunsch ohne Treffer (z. B. Burger, Tapas): ähnlichen Ort nehmen (Restaurant, Bar …)
    const soft = ids.filter((id) => !groups[id]?.length && categoryById(id)?.fallback);
    if (soft.length) {
      const fb = await searchMixed([...new Set(soft.map((id) => categoryById(id).fallback))], center, radius, 2).catch(() => ({}));
      for (const id of soft) groups[id] = fb[categoryById(id).fallback] ?? [];
    }
    // Nichts gefunden (z. B. Weihnachtsmarkt nicht in den Kartendaten)? Für Nebenstationen eine passende Alternative
    const realCat = {};
    const ALT = { xmas: ctx.daytime === 'abend' ? 'bar' : 'cafe', chocolate: 'cafe', boat: 'icecream' };
    // Alternativen nur für Nebenstationen eines Dates, dessen Hauptort gefunden wurde (z. B. Punsch nach dem Eislaufen)
    const anyFound = ids.some((id) => groups[id]?.length);
    const altIds = [...new Set(steps.map((s, i) => (anyFound && !(groups[stepCats[i]] ?? []).length && ALT[stepCats[i]] && !/weihnachtsmarkt|christkindl/i.test(s.t) ? ALT[stepCats[i]] : null)).filter(Boolean))];
    if (altIds.length) {
      const extra = await searchMixed(altIds, center, radius, 2).catch(() => ({}));
      steps.forEach((s, i) => {
        const alt = ALT[stepCats[i]];
        if (!(groups[stepCats[i]] ?? []).length && alt && extra[alt]?.length && !/weihnachtsmarkt|christkindl/i.test(s.t)) {
          groups[`alt${i}`] = extra[alt];
          realCat[i] = alt;
          stepCats[i] = `alt${i}`;
        }
      });
    }
    draft.near = {};
    // Neue Zeit oder neuer Tag: automatisch gewählte Orte neu wählen (selbst gewählte bleiben)
    for (const i of Object.keys(draft.picks)) if (!draft.userPick?.[i] && !steps[i]?.place?.id) delete draft.picks[i];
    const used = new Set();
    let prev = center;
    let t = draft.start;
    // Essen VOR dem Hauptort (z. B. „Essen vorher“, dann Planetarium): erst den Hauptort wählen,
    // dann das Restaurant in seiner Nähe suchen – statt am Wohnort und danach weit fahren
    const anchorIdx = stepCats.findIndex((c) => c && !SIDE_CATS.has(c));
    let lead = null;
    let chrono = center;
    if (anchorIdx > 0 && stepCats.slice(0, anchorIdx).some((c) => c && SIDE_CATS.has(c))) {
      const at = addMinutes(draft.start, steps.slice(0, anchorIdx).reduce((a, x) => a + (x.min ?? 0), 0) + 20);
      const userAnchor = draft.userPick?.[anchorIdx] ? placeIndex.get(draft.picks[anchorIdx]) : null;
      const cands = (groups[stepCats[anchorIdx]] ?? []).filter((p) => stationOpen(p, ctx.date, at, steps[anchorIdx].min) !== false);
      const inR = cands.filter((p) => p.km * 1000 <= radius);
      lead = userAnchor ?? [...(inR.length ? inR : cands)].sort((a, b) => (stationOpen(b, ctx.date, at, steps[anchorIdx].min) === true) - (stationOpen(a, ctx.date, at, steps[anchorIdx].min) === true) || a.km - b.km)[0] ?? null;
      if (lead) {
        placeIndex.set(lead.id, { ...(placeIndex.get(lead.id) ?? {}), ...lead });
        if (!draft.userPick?.[anchorIdx] && lead.km > 3) draft.picks[anchorIdx] = lead.id;
        else lead = null; // Hauptort liegt ohnehin um die Ecke
      }
    }
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const cat = stepCats[i];
      if (lead && i < anchorIdx && cat && SIDE_CATS.has(realCat[i] ?? cat)) prev = lead; // rund um den Hauptort suchen
      if (cat) {
        // Folgestation: direkt rund um den vorherigen Ort suchen (z. B. Essen in Dorfen nach dem Escape Room in Dorfen)
        if (prev !== center && !s.place?.id) {
          const near = (groups[cat] ?? []).filter((p) => distanceKm(prev, p) <= 2);
          if (near.length < 2) {
            const rc = realCat[i] ?? cat;
            const fbc = categoryById(rc)?.fallback;
            const local = await searchMixed([rc, fbc].filter(Boolean), prev, 5000, 2).catch(() => ({}));
            // Genauer Wunsch (z. B. Burger) bekommt 1,5 km Vorsprung, sonst gewinnt der nähere ähnliche Ort
            const score = (p, bonus) => distanceKm(prev, p) - bonus;
            const add = [...(local[rc] ?? []).map((p) => [p, score(p, 1.5)]), ...(local[fbc] ?? []).map((p) => [p, score(p, 0)])]
              .sort((a, b) => a[1] - b[1]).map(([p]) => ({ ...p, km: distanceKm(center, p) }));
            const have = new Set((groups[cat] ?? []).map((p) => p.name));
            groups[cat] = [...add.filter((p) => !have.has(p.name)), ...(groups[cat] ?? [])];
          }
        }
        // Von Datewell bereits gewählter Ort bleibt vorausgewählt
        const fixed = s.place?.id ? { ...s.place, km: distanceKm(center, s.place) } : null;
        if (fixed) {
          placeIndex.set(fixed.id, { ...(placeIndex.get(fixed.id) ?? {}), ...fixed });
          draft.picks[i] ??= fixed.id;
        }
        const pool = [...(fixed && !(groups[cat] ?? []).some((p) => p.id === fixed.id) ? [placeIndex.get(fixed.id)] : []), ...(groups[cat] ?? [])];
        const maxKm = s.near ?? (['supermarket', 'chocolate'].includes(realCat[i] ?? cat) ? 8 : null);
        const wishes = [[/sushi|japan/, /sushi|japan/i], [/ital|pasta|pizza/, /ital|pizza|trattoria|osteria/i], [/fondue|raclette|schweiz/, /fondue|schweiz|swiss|käse/i], [/burger/, /burger/i], [/steak/, /steak|grill/i], [/indisch|curry/, /indisch|india/i], [/griech/, /griech|greek/i], [/bayer|bräu|wirtshaus/, /bayer|regional|deutsch|bräu|wirt/i]];
        const wish = wishes.find(([re]) => re.test(`${s.t} ${s.q ?? ''}`.toLowerCase()))?.[1] ?? null;
        // Nach einem schicken Ort (Weinbar, Cocktailbar, Theater …) kein Imbiss oder Asia-Wok
        const prevChic = ['wine', 'cocktail', 'finedining', 'theatre', 'rooftop', 'livemusic', 'spa'].includes(prev?.category);
        const styleOk = (p) => !prevChic || !['restaurant', 'finedining', 'burger'].includes(realCat[i] ?? cat) || !isCasualFood(p);
        const scored = pool
          .filter((p) => !used.has(p.id) && (maxKm == null || p.km <= maxKm) && styleOk(p))
          .map((p) => ({ ...p, distFromPrev: distanceKm(prev, p), open: stationOpen(p, ctx.date, addMinutes(t, wayMin(prev, p, prev === center)), s.min) }));
        // Nächster Ort, der nur zu dieser Zeit zu hat – für den Hinweis „Lieber zu einer anderen Zeit?“
        (draft.closedNear ??= {})[i] = scored.filter((p) => p.open === false).sort((a, b) => a.distFromPrev - b.distFromPrev)[0] ?? null;
        if (draft.closedNear[i]) placeIndex.set(draft.closedNear[i].id, draft.closedNear[i]);
        const list = scored
          .filter((p) => p.open !== false || p.id === draft.picks[i])
          // Hauptort: zuerst im gewählten Umkreis; bekannte Orte weiter weg kommen unten dazu
          .filter((p) => cat !== firstCat || !pool.some((q) => q.km * 1000 <= radius) || p.km * 1000 <= radius || p.id === draft.picks[i])
          // Nähe zählt am meisten; bestätigt geöffnete Orte bekommen 1,5 km Vorsprung
          // Wunschküche (z. B. „Sushi“, „Italienisch“, „Fondue“) bekommt 2 km Vorsprung
          .sort((a, b) => (b.id === draft.picks[i]) - (a.id === draft.picks[i]) || (a.distFromPrev - (a.open === true ? 1.5 : 0) - (wish && wish.test(`${a.cuisine ?? ''} ${a.name}`) ? 2 : 0)) - (b.distFromPrev - (b.open === true ? 1.5 : 0) - (wish && wish.test(`${b.cuisine ?? ''} ${b.name}`) ? 2 : 0)))
          .slice(0, 7);
        // Beim Hauptort zusätzlich bekannte Orte etwas weiter weg anbieten (z. B. Deutsches Museum)
        if (cat === firstCat) {
          const fame = (p) => (p.importance ?? 0) + (p.wikipedia ? 0.05 : 0);
          const inList = new Set(list.map((p) => p.id));
          const notable = pool.filter((p) => !inList.has(p.id) && !used.has(p.id) && fame(p) > 0.25)
            .sort((a, b) => fame(b) - fame(a)).slice(0, 5)
            .map((p) => ({ ...p, distFromPrev: distanceKm(prev, p), open: stationOpen(p, ctx.date, addMinutes(t, wayMin(prev, p, prev === center)), s.min), notable: true }));
          list.push(...notable.filter((p) => p.open !== false).sort((a, b) => a.distFromPrev - b.distFromPrev));
        }
        // Gleiche Ortsart wie die Station davor (z. B. Lasertag & Arcade): denselben Ort nehmen
        if (i > 0 && stepCats[i - 1] === cat && draft.picks[i - 1] && !draft.picks[i]) draft.picks[i] = draft.picks[i - 1];
        list.forEach((p) => placeIndex.set(p.id, p));
        draft.near[i] = list;
        if (list[0]) {
          draft.picks[i] ??= list[0].id;
          used.add(draft.picks[i]);
          const picked = placeIndex.get(draft.picks[i]);
          t = addMinutes(t, wayMin(chrono, picked, chrono === center)); // tatsächlicher Weg (z. B. von zuhause)
          prev = picked ?? prev;
          chrono = picked ?? chrono;
        }
      }
      t = addMinutes(t, s.min);
    }
    draft.nearError = false;
  } catch {
    draft.near = {};
    draft.nearError = true;
  }
  clearTimeout(guard);
  draft.nearLoading = false;
  if (current.name === 'plan') render();
}

/** Ist das Date vorbei (Datum vergangen oder heute nach dem Ende)? */
function dateIsOver(d) {
  const t = isoDate(today());
  if (d.date < t) return true;
  if (d.date > t) return false;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return d.end && d.end > d.start ? hhmm >= d.end : false;
}

/* ================================================================ Gespeichertes Date */

RENDER.date = (id) => {
  const d = S().dates.find((x) => x.id === id);
  if (!d) return go('dates');
  const role = myRole();
  const past = dateIsOver(d);

  if (isHiddenFromMe(d) && FE2) return renderEnvelope(d, false);
  // Gerade geöffnet: noch einmal den Umschlag zeigen, bis man ihn aufmacht
  if (FE2 && d.revealed && d.openAt && d.plannedBy !== role && !L().opened?.[d.id]) return renderEnvelope(d, true);
  if (isHiddenFromMe(d)) {
    const n = daysBetween(today(), parseISO(d.date));
    root.innerHTML = `
      ${topbar({ title: '', back: ['dates', '', 'Unsere Dates'] })}
      <section class="surprise-card">
        <div class="gift-mark">${icon('gift')}</div>
        <p class="eyebrow">Überraschung von ${esc(nameOf(d.plannedBy))}</p>
        <h1>${n <= 0 ? 'Heute ist es so weit' : n === 1 ? 'Morgen' : `Noch ${n} Tage`}</h1>
        <p class="sub">${fmtDate(d.date)} · ${d.start}–${d.end} Uhr</p>
        ${d.hint ? `<div class="hint-box"><span class="kicker">Hinweis</span><p>${esc(d.hint)}</p></div>` : ''}
        ${d.wear ? `<div class="hint-box"><span class="kicker">Zum Anziehen</span><p>${esc(d.wear)}</p></div>` : ''}
        <p class="muted small">Was ihr macht, erfährst du ${past ? 'gleich' : 'nach dem Date'}.</p>
      </section>
      <div class="actions">${calendarButtons()}</div>`;
    bindBack();
    bindCalendarButtons({ ...d, title: `Überraschung von ${nameOf(d.plannedBy)}`, emoji: '🎁', steps: [] });
    lastPlan = null;
    return;
  }

  const plan = fullPlan(d);
  lastPlan = plan;
  if (!plan) {
    root.innerHTML = `${topbar({ title: 'Überraschung', back: ['dates', '', 'Unsere Dates'] })}<p class="muted">Die Details dieser Überraschung liegen auf dem Konto von ${esc(nameOf(d.plannedBy))}.</p>`;
    return bindBack();
  }
  const mySurprise = d.surprise && d.plannedBy === role;
  const secret = mySurprise ? S().secrets[d.id] : null;
  const ratings = d.ratings ?? {};

  root.innerHTML = `
    ${topbar({ title: '', back: ['dates', '', 'Unsere Dates'] })}
    ${planHead(plan, esc(plannerLabel(d)), d)}
    ${FE2 && mySurprise && d.openAt ? `<p class="env-state">${icon('lock')} Umschlag ist noch versiegelt · öffnet sich ${d.openAt <= nowLocal() ? 'gleich' : `in ${untilText(d.openAt)}`}</p>` : ''}
    ${FE2 && d.revealed && d.plannedBy === role && d.openedAt ? `<p class="env-state">${icon('check')} Umschlag geöffnet am ${fmtShort(new Date(d.openedAt).toISOString().slice(0, 10))} um ${new Date(d.openedAt).toTimeString().slice(0, 5)} Uhr</p>` : ''}
    ${mySurprise ? `
      <div class="banner secret">${icon('lock')}<span><strong>Geheim.</strong> ${esc(nameOf(other(role)))} sieht nur ${fmtShort(d.date)}, ${d.start} Uhr${d.hint ? `, „${esc(d.hint)}“` : ''}${d.wear ? ` und „${esc(d.wear)}“` : ''}.</span></div>` : ''}
    ${past ? `
      <section class="panel rate">
        <span class="label">${d.failed ? 'Hat leider nicht geklappt' : 'Wie war’s?'}</span>
        ${['a', 'b'].map((r) => `
          <div class="rate-row">
            <span>${r === role ? 'Du' : esc(nameOf(r))}</span>
            <div class="stars" role="group" aria-label="Bewertung ${esc(nameOf(r))}">
              ${[1, 2, 3, 4, 5].map((n) => `<button class="star ${n <= (ratings[r] ?? 0) ? 'on' : ''}" ${r === role ? `data-rate="${n}"` : 'disabled'} aria-label="${n} von 5">${icon('heart')}</button>`).join('')}
            </div>
          </div>`).join('')}
        ${d.failed ? `<button type="button" class="linkish small" data-date-unfail="${d.id}">Hat doch stattgefunden</button>`
          : dateState(d) === 'open' && !Object.values(ratings).some((v) => v > 0) ? `<button type="button" class="linkish small" data-date-failed="${d.id}">Hat leider nicht geklappt</button>` : ''}
      </section>
      ${plan.communityId && community.api ? communityRateHTML(plan.communityId, d) : ''}` : ''}
    ${FE2 && !past ? `<button type="button" class="btn talk-btn" id="talk-open">${icon('chat')}Gesprächskarten</button>` : ''}
    ${!past ? timeline(plan) + ideaExtrasHTML(plan) + linksSectionHTML(plan.links) + ownRecipeHTML(plan.ownRecipe) : ''}
    ${!past && mySurprise ? prepPanel(plan, secret?.checks, 'data-check', 'Deine geheime Vorbereitung') : ''}
    ${!past && !d.surprise ? prepPanel(plan, d.checks, 'data-dcheck', 'Vorbereitung') : ''}
    ${costSummaryHTML(d)}
    ${past || new Date() >= new Date(`${d.date}T${d.start || '00:00'}:00`) || Object.keys(d.photos ?? {}).length ? photosSectionHTML(d) : ''}
    ${past ? timeline(plan) : ''}
    <div class="actions">
      ${!past ? calendarButtons() : !ratings[role] && !d.failed ? `<button class="btn primary" id="go-rate">${icon('heart')}Bewerten</button>` : !photoList(d).length ? `<label class="btn primary" for="ph-input">${icon('camera')}Fotos hinzufügen</label>` : ''}
      ${FE2 && !past && (!d.surprise || mySurprise) ? `<button class="btn" data-go-edit="${d.id}">${icon('sliders')}Bearbeiten</button>` : ''}
      <button class="btn" data-go-cost="${d.id}">${icon('wallet')}Ausgabe eintragen</button>
      ${mySurprise ? `<button class="btn" id="reveal">${icon('eye')}Überraschung jetzt auflösen</button>` : ''}
      ${community.api && !d.surprise && !plan.communityId ? (d.sharedId ? `<p class="muted small center">${icon(openConsentFor(d.id)?.kind === 'share' ? 'clock' : 'check')} ${openConsentFor(d.id)?.kind === 'share' ? `Geteilt – sichtbar, sobald ${esc(partnerLabel())} zustimmt` : 'Mit der Community geteilt'}</p>` : `<button class="btn" data-share-date="${d.id}">${icon('share')}Mit der Community teilen</button>`) : ''}
      <button class="btn ghost danger" id="del">${icon('trash')}Date löschen</button>
    </div>
    ${!past && (planRecipes(plan).length || plan.shop?.length) && (!d.surprise || mySurprise) ? `
      <section class="panel recipe-box">
        <div class="panel-head">${icon('cart')}<h2>${planRecipes(plan).length ? (planRecipes(plan).length > 1 ? 'Rezepte & Einkauf' : 'Rezept & Einkauf') : 'Einkauf'}</h2></div>
        ${recipesHTML(planRecipes(plan))}
        ${recipeIngredients(planRecipes(plan)).length || plan.shop?.length ? `<button class="btn sm" id="shop">${icon('cart')}Zutaten auf die Einkaufsliste</button>` : ''}
      </section>` : ''}`;

  bindBack();
  { const dh = $('.dh-head'); if (dh) photos.hydratePhotos(dh); }
  $('#go-rate')?.addEventListener('click', () => $('.panel.rate')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  on('[data-go-edit]', 'click', (_, el) => go('eigen', `edit:${el.dataset.goEdit}`));
  $('#talk-open')?.addEventListener('click', () => openTalk(d));
  on('[data-date-failed]', 'click', (_, el) => markDateFailed(el.dataset.dateFailed));
  on('[data-date-unfail]', 'click', () => {
    store.update((s) => {
      const x = s.dates.find((y) => y.id === id);
      if (x) delete x.failed;
    });
    render();
  });
  on('[data-rate]', 'click', (_, el) => {
    const n = Number(el.dataset.rate);
    store.update((s) => {
      const x = s.dates.find((y) => y.id === id);
      x.ratings = { ...(x.ratings ?? {}), [role]: (x.ratings?.[role] ?? 0) === n ? 0 : n };
      delete x.failed; // bewertet = hat stattgefunden
    });
    render();
  });
  on('[data-check]', 'change', (e, el) => {
    store.update((s) => {
      const sec = s.secrets[id];
      sec.checks = { ...(sec.checks ?? {}), [el.dataset.check]: e.target.checked };
    });
    el.closest('.item').classList.toggle('done', e.target.checked);
  });
  on('[data-dcheck]', 'change', (e, el) => {
    store.update((s) => {
      const x = s.dates.find((y) => y.id === id);
      x.checks = { ...(x.checks ?? {}), [el.dataset.dcheck]: e.target.checked };
    });
    el.closest('.item').classList.toggle('done', e.target.checked);
  });
  bindCalendarButtons(mySurprise ? { ...plan, title: `Überraschung für ${nameOf(other(role))}: ${plan.title}` } : plan);
  $('#shop')?.addEventListener('click', () => {
    let added = 0;
    store.update((s) => {
      const have = new Set(s.shopping.filter((x) => !x.done).map((x) => x.text.toLowerCase()));
      const ingr = recipeIngredients(planRecipes(plan));
      for (const text of (ingr.length ? ingr : plan.shop ?? []).filter((x) => !isBasic(x))) {
        if (have.has(text.toLowerCase())) continue;
        s.shopping.push({ id: uid(), text, done: false, createdAt: Date.now() });
        added++;
      }
    });
    toast(added ? `${added} Zutaten auf der Einkaufsliste` : 'Steht schon alles drauf');
  });
  $('#todos')?.addEventListener('click', () => {
    let added = 0;
    const dueDate = addDays(parseISO(plan.date), -2);
    const due = isoDate(dueDate < today() ? today() : dueDate);
    store.update((s) => {
      const have = new Set(s.todos.filter((x) => !x.done).map((x) => x.text));
      for (const t of plan.todos) {
        const text = `${t} (${plan.title})`;
        if (have.has(text)) continue;
        s.todos.push({ id: uid(), text, who: d.plannedBy === 'both' ? 'beide' : d.plannedBy, due, done: false, createdAt: Date.now() });
        added++;
      }
    });
    toast(added ? `${added} To-do${added > 1 ? 's' : ''} hinzugefügt` : 'Schon auf der Liste');
  });
  on('[data-go-cost]', 'click', (_, el) => go('kosten', `neu:${el.dataset.goCost}`));
  on('[data-share-date]', 'click', (_, el) => go('teilen', `date:${el.dataset.shareDate}`));
  bindCommunityRate();
  bindPhotosSection(d);
  $('#reveal')?.addEventListener('click', () => {
    reveal(id);
    render();
  });
  armed($('#del'), () => {
    store.update((s) => {
      s.dates = s.dates.filter((x) => x.id !== id);
      delete s.secrets[id];
      for (const r of s.requests) if (r.dateId === id) r.status = 'cancelled';
    });
    toast('Date gelöscht');
    go('dates');
  });
};

/* ================================================================ Abstimmung */

function pollRound(p) {
  return p.rounds?.[`r${p.round}`] ?? { ideas: [], votes: {} };
}

function pollState(p) {
  const role = myRole();
  const rd = pollRound(p);
  const votes = rd.votes ?? {};
  const done = (r) => rd.ideas.every((id) => votes[r]?.[id]);
  const mineDone = role ? done(role) : false;
  const bothDone = done('a') && done('b');
  const matches = bothDone ? rd.ideas.filter((id) => votes.a[id] === 1 && votes.b[id] === 1) : [];
  return { rd, votes, mineDone, partnerDone: role ? done(other(role)) : false, bothDone, matches };
}

async function createPoll() {
  const ideas = session.current;
  if (!ideas.length) {
    toast('Keine passenden Ideen – erhöht Budget oder Entfernung');
    return null;
  }
  const id = uid();
  const w = session.weather;
  store.update((s) =>
    s.polls.push({
      id,
      createdBy: myRole(),
      createdAt: Date.now(),
      ctx: session.ctx,
      weather: w.known ? { known: true, icon: w.icon, label: w.label, temp: w.temp ?? null, wet: w.wet, cold: w.cold, clear: w.clear } : { known: false, reason: w.reason ?? '' },
      round: 1,
      rounds: { r1: { ideas: ideas.map((i) => i.id), votes: { a: {}, b: {} } } },
      status: 'open',
    }),
  );
  return id;
}

RENDER.poll = (id) => {
  const p = S().polls.find((x) => x.id === id);
  if (!p) return go('start');
  if (p.kind === 'swipe') return go('match', id);
  const role = myRole();
  if (!role) {
    root.innerHTML = `${topbar({ title: 'Abstimmung', back: ['start', '', 'Start'] })}${whoAmICard()}`;
    bindBack();
    return bindWhoAmI();
  }
  if (p.stage === 'survey') return renderSurvey(p);
  const partner = other(role);
  const st = pollState(p);
  const ideas = st.rd.ideas.map((iid) => ideaById(iid) ?? st.rd.snap?.[iid]).filter(Boolean);
  const showTheirs = st.mineDone; // Stimmen des Partners erst nach der eigenen Abgabe zeigen

  const voteButtons = (i) => {
    const mine = st.votes[role]?.[i.id];
    const theirs = st.votes[partner]?.[i.id];
    return `
      <div class="vote-row">
        <div class="vote-btns" role="group" aria-label="Deine Stimme">
          <button class="vote no ${mine === -1 ? 'on' : ''}" data-vote="${i.id}" data-v="-1" ${p.status !== 'open' ? 'disabled' : ''}>${icon('down')}<span>Eher nicht</span></button>
          <button class="vote yes ${mine === 1 ? 'on' : ''}" data-vote="${i.id}" data-v="1" ${p.status !== 'open' ? 'disabled' : ''}>${icon('up')}<span>Gefällt mir</span></button>
        </div>
        ${showTheirs && theirs ? `<span class="their ${theirs === 1 ? 'yes' : 'no'}">${esc(nameOf(partner))}: ${theirs === 1 ? 'gefällt' : 'eher nicht'}</span>` : ''}
      </div>`;
  };

  let result = '';
  if (p.status === 'planned') {
    result = `<div class="banner sun">${icon('check')}<span><strong>Geplant.</strong> <button class="linkish" data-open-date="${p.dateId}">Zum Date</button></span></div>`;
  } else if (st.bothDone && st.matches.length) {
    result = `
      <section class="match">
        <p class="eyebrow">Ihr habt ein Match</p>
        ${st.matches.map((mid) => `
          <div class="match-row">
            <span class="idea-emoji" aria-hidden="true">${glyph(ideaById(mid)?.emoji ?? '')}</span>
            <strong class="grow">${esc(ideaById(mid)?.title ?? '')}</strong>
            <button class="btn primary sm" data-plan-match="${mid}">Planen</button>
          </div>`).join('')}
      </section>`;
  } else if (st.bothDone) {
    result = `
      <section class="match none">
        <p><strong>Kein gemeinsamer Favorit.</strong> Neue Runde mit drei anderen Ideen?</p>
        <button class="btn primary" id="new-round">${icon('dice')}Neue Runde</button>
      </section>`;
  }

  root.innerHTML = `
    ${topbar({ title: 'Abstimmung', sub: `${ctxLine(p.ctx)} · Runde ${p.round}`, back: ['start', '', 'Start'] })}
    <div class="status-row">
      <span class="status ${st.mineDone ? 'done' : ''}">${icon(st.mineDone ? 'check' : 'clock')}Du</span>
      <span class="status ${st.partnerDone ? 'done' : ''}">${icon(st.partnerDone ? 'check' : 'clock')}${esc(nameOf(partner))}</span>
      ${p.weather?.icon ? weatherPill(p.weather) : ''}
    </div>
    ${p.summary ? `<p class="hint">${icon('sparkle')} Passend zu euren Wünschen: ${p.summary.moodsBoth?.length ? p.summary.moodsBoth.map(moodLabel).join(', ') : (p.summary.moods ?? []).map(moodLabel).join(', ') || 'alles offen'}${p.summary.budget != null ? ` · bis ${p.summary.budget} €` : ''}</p>` : ''}
    ${result}
    ${!st.mineDone && p.status === 'open' ? `<p class="hint">Stimm bei allen drei Ideen ab. ${esc(nameOf(partner))}s Stimmen siehst du danach.</p>` : ''}
    ${st.mineDone && !st.partnerDone ? `<p class="hint">Fertig. Sobald ${esc(nameOf(partner))} abgestimmt hat, seht ihr euer Match.</p>` : ''}
    <div class="ideas">${ideas.map((i) => ideaCard(i, voteButtons(i))).join('')}</div>
    <button class="btn ghost danger" id="del-poll">${icon('trash')}Abstimmung löschen</button>`;

  bindBack();
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
  on('[data-vote]', 'click', (_, el) => {
    const v = Number(el.dataset.v);
    store.update((s) => {
      const poll = s.polls.find((x) => x.id === id);
      const rd = poll.rounds[`r${poll.round}`];
      rd.votes = rd.votes ?? {};
      rd.votes[role] = { ...(rd.votes[role] ?? {}), [el.dataset.vote]: v };
    });
    render();
  });
  on('[data-plan-match]', 'click', (_, el) => {
    session.ctx = { ...p.ctx };
    session.weather = p.weather ?? { known: false };
    session.pollId = p.id;
    session.requestId = null;
    go('plan', el.dataset.planMatch);
  });
  $('#new-round')?.addEventListener('click', async () => {
    session.ctx = { ...p.ctx };
    session.weather = p.weather?.known ? p.weather : { known: false };
    session.shown = new Set(Object.values(p.rounds).flatMap((r) => r.ideas));
    const next = await reroll();
    if (!next.length) return toast('Keine weiteren Ideen – ändert Budget oder Entfernung');
    store.update((s) => {
      const poll = s.polls.find((x) => x.id === id);
      poll.round += 1;
      poll.rounds = { ...poll.rounds, [`r${poll.round}`]: { ideas: next.map((i) => i.id), votes: { a: {}, b: {} }, snap: Object.fromEntries(next.filter((i) => i.custom).map((i) => [i.id, i])) } };
    });
    render(true);
  });
  armed($('#del-poll'), () => {
    store.update((s) => (s.polls = s.polls.filter((x) => x.id !== id)));
    go('start');
  });
};

/* ================================================================ Rechtliches */

const legalLinks = () => `<nav class="legal-links"><a href="#impressum" data-legal="impressum">Impressum</a> · <a href="#datenschutz" data-legal="datenschutz">Datenschutz</a> · <a href="#agb" data-legal="agb">AGB</a></nav>`;
function bindLegalLinks() {
  on('[data-legal]', 'click', (e, el) => {
    e.preventDefault();
    go(el.dataset.legal);
  });
}
const LEGAL_PAGES = { impressum: ['Impressum', impressumHTML], datenschutz: ['Datenschutzerklärung', datenschutzHTML], agb: ['AGB', agbHTML] };
for (const [route, [title, html]] of Object.entries(LEGAL_PAGES)) {
  RENDER[route] = () => {
    root.innerHTML = `
      ${topbar({ title, back: [auth.needed ? 'konto' : 'mehr', '', auth.needed ? 'Anmelden' : 'Einstellungen'] })}
      ${legalComplete() ? '' : '<div class="banner warn">Vorlage: Die Angaben in [eckigen Klammern] müssen vor der Veröffentlichung in js/legal.js ergänzt werden.</div>'}
      <article class="panel legal">${html()}</article>
      ${legalLinks()}`;
    bindBack();
    bindLegalLinks();
  };
}

/** Alle eigenen Daten als Datei (Recht auf Datenübertragbarkeit). */
function exportMyData() {
  const st = S();
  const data = {
    exportiert: new Date().toISOString(),
    app: 'Datewell',
    konto: { email: auth.user?.email ?? null, rolle: myRole() },
    einstellungen: st.settings,
    dates: st.dates,
    meine_geheimen_planungen: st.secrets,
    termine: st.events,
    ausgaben: st.expenses,
    abstimmungen: st.polls,
    wuensche: st.requests,
    eigene_ideen: st.ideas,
    favoriten: st.favorites,
    listen: { todos: st.todos, einkauf: st.shopping },
  };
  saveFile(`datewell-meine-daten-${isoDate(today())}.json`, JSON.stringify(data, null, 2), 'application/json');
}

/* ================================================================ Date-Match (gemeinsam wischen) */

/** Stand eines Date-Matches: wie weit ist wer, welche Karten mögen beide? */
function matchState(p) {
  const role = myRole() ?? 'a';
  const partner = other(role);
  const v = p.votes ?? {};
  const mine = Object.keys(v[role] ?? {}).length;
  const theirs = Object.keys(v[partner] ?? {}).length;
  const matches = p.deck.filter((id) => v.a?.[id] === 1 && v.b?.[id] === 1);
  return { mine, theirs, mineDone: mine >= p.deck.length, theirsDone: theirs >= p.deck.length, matches, next: p.deck.find((id) => v[role]?.[id] == null) };
}

const matchIdea = (p, id) => p.snap?.[id] ?? ideaById(id);

/** Kartenstapel aus Dates in eurer Nähe und passenden Ideen bauen. */
async function buildDeck(ctx, weather, exclude = new Set()) {
  const center = discoverCenter();
  const res = await suggest(ctx, weather, { count: 7, exclude, dates: S().dates.map(fullPlanOrMeta), recentIds: S().dates.slice(-8).map((x) => x.ideaId) });
  let gen = [];
  if (center && !store.inArtifact() && ctx.radiusKm) {
    const area = currentArea();
    gen = await generateLocalDates({ center, radiusKm: ctx.radiusKm, daytime: ctx.daytime, date: ctx.date, moods: ctx.moods ?? [], weather, count: 6, budget: ctx.budget, groups: area?.done ? area.cats : null }).catch(() => []);
  }
  const deck = [];
  const g = gen.filter((i) => !exclude.has(i.id));
  const f = res.ideas.filter((i) => !exclude.has(i.id));
  while ((g.length || f.length) && deck.length < 10) {
    if (g.length) deck.push(g.shift());
    if (f.length && deck.length < 10) deck.push(f.shift());
  }
  return deck;
}

async function startMatch(el) {
  if (!myRole()) return toast(noRoleMsg());
  await withBusy(el, async () => {
    const r = feedRadiusKm();
    const ctx = { date: feedDate(), daytime: feedFilter.daytime, budget: budgetVal(feedFilter.budget ?? L().lastSearch.budget ?? 60), reach: kmToReach(r), radiusKm: r, moods: preferredMoods() };
    const weather = discover.feedWeather ?? (await getWeather(discoverCenter(), ctx.date, ctx.daytime).catch(() => ({ known: false })));
    const deck = await buildDeck(ctx, weather);
    if (!deck.length) return toast('Gerade keine passenden Dates – lockert die Filter unter Entdecken.');
    const builtin = new Set((await loadIdeas()).map((i) => i.id));
    const poll = { id: uid(), kind: 'swipe', stage: 'swipe', status: 'open', createdBy: myRole(), createdAt: Date.now(), ctx, weather: weatherSnap(weather), deck: deck.map((i) => i.id), titles: Object.fromEntries(deck.map((i) => [i.id, i.title])), snap: Object.fromEntries(deck.filter((i) => !builtin.has(i.id)).map((i) => [i.id, i])), votes: { a: {}, b: {} } };
    store.update((st) => {
      // Nur ein offenes Date-Match gleichzeitig
      st.polls = st.polls.filter((x) => !(x.kind === 'swipe' && x.status === 'open'));
      st.polls.push(poll);
    });
    nudgePush();
    go('match', poll.id);
  });
}

let matchFlash = null; // gerade entstandenes Match (für die Einblendung)

RENDER.match = (id) => {
  const p = S().polls.find((x) => x.id === id);
  if (!p || p.kind !== 'swipe') return go('start');
  const role = myRole();
  if (!role) {
    root.innerHTML = `${topbar({ title: 'Date-Match', back: ['start', '', 'Start'] })}${whoAmICard()}`;
    bindBack();
    return bindWhoAmI();
  }
  const partner = other(role);
  const m = matchState(p);
  for (const i of Object.values(p.snap ?? {})) tempIdeas.set(i.id, i);
  const cur = m.next ? matchIdea(p, m.next) : null;
  const flash = matchFlash && matchIdea(p, matchFlash);

  root.innerHTML = `
    ${topbar({ title: 'Date-Match', sub: `${whenLabel(p.ctx.date, p.ctx.daytime)}${p.ctx.budget != null ? ` · bis ${p.ctx.budget} €` : ''}`, back: ['start', '', 'Start'] })}
    <div class="match-progress">
      <span class="status ${m.mineDone ? 'done' : ''}">${icon(m.mineDone ? 'check' : 'heart')}Du ${m.mine}/${p.deck.length}</span>
      <span class="status ${m.theirsDone ? 'done' : ''}">${icon(m.theirsDone ? 'check' : 'clock')}${esc(nameOf(partner))} ${m.theirs}/${p.deck.length}</span>
    </div>
    ${cur ? `
      <p class="muted small center">→ Lust · ← eher nicht. ${esc(nameOf(partner))} sieht nur eure Matches.</p>
      <div class="swipe-stage">
        <article class="swipe-card" id="swipe-card" data-id="${esc(cur.id)}">
          ${thumb(ideaImg(cur), cur.emoji ?? '💡', 'cover', ideaJobFor(cur), cur)}
          <span class="swipe-label yes">Lust!</span><span class="swipe-label no">Eher nicht</span>
          <div class="sc-body">
            <h2>${esc(cur.title)}</h2>
            <p class="muted">${esc(cur.teaser ?? '')}</p>
            <p class="hc-meta">${ideaMeta(cur).map(esc).join(' · ')}</p>
            ${cur.steps?.length > 1 ? `<p class="sc-steps">${cur.steps.map((x) => esc(x.label ?? x.t.split(':')[0])).join(' → ')}</p>` : ''}
          </div>
        </article>
      </div>
      <div class="swipe-btns">
        <button class="swipe-btn no" data-swipe="-1" aria-label="Eher nicht">${icon('x')}</button>
        <button class="swipe-btn yes" data-swipe="1" aria-label="Hab Lust">${icon('heart')}</button>
      </div>` : `
      <section class="panel center">
        <h2>${m.theirsDone ? (m.matches.length ? 'Eure Matches' : 'Diesmal kein Match') : `Fertig gewischt`}</h2>
        <p class="muted">${m.theirsDone ? (m.matches.length ? 'Diese Dates wollt ihr beide. Plant eins davon!' : 'Mischt einen neuen Stapel – vielleicht passt der nächste.') : `Sobald ${esc(nameOf(partner))} fertig ist, seht ihr alle Matches. Neue Matches erscheinen sofort.`}</p>
        ${m.theirsDone && !m.matches.length ? `<button class="btn primary" id="more-cards">${icon('dice')}Neuer Stapel</button>` : ''}
      </section>`}
    ${m.matches.length ? `
      <section class="stack">
        ${secHead(m.matches.length === 1 ? 'Euer Match' : `Eure ${m.matches.length} Matches`)}
        <div class="idea-rows">${m.matches.map((mid) => {
          const i = matchIdea(p, mid);
          return i ? `<article class="idea-row" data-plan-match="${esc(mid)}" role="button" tabindex="0">${thumb(ideaImg(i), i.emoji ?? '💡', 'row', ideaJobFor(i), i)}<div class="grow"><h3>${esc(i.title)}</h3><p class="ir-meta">${ideaMeta(i).map(esc).join(' · ')}</p></div><span class="btn primary sm">Planen</span></article>` : '';
        }).join('')}</div>
      </section>` : ''}
    <button class="btn ghost danger" id="del-match">${icon('trash')}Date-Match beenden</button>
    ${flash ? `
      <div class="match-flash" id="match-flash" role="dialog" aria-label="Match">
        <div class="mf-card">
          <p class="eyebrow">Ihr habt ein Match</p>
          ${icon('heart', 'mf-heart')}
          <h2>${esc(flash.title)}</h2>
          <p class="muted">${esc(nameOf(partner))} hat auch Lust darauf.</p>
          <div class="row gap center"><button class="btn primary" data-plan-match="${esc(flash.id)}">Jetzt planen</button><button class="btn" id="mf-close">Weiter wischen</button></div>
        </div>
      </div>` : ''}`;
  matchFlash = null;

  bindBack();
  const vote = (v) => {
    if (!cur) return;
    const theirs = p.votes?.[partner]?.[cur.id];
    store.update((st) => {
      const x = st.polls.find((y) => y.id === id);
      x.votes ??= { a: {}, b: {} };
      x.votes[role] = { ...(x.votes[role] ?? {}), [cur.id]: v };
    });
    if (v === 1 && theirs === 1) {
      matchFlash = cur.id;
      nudgePush();
    }
    if (v === -1) rememberSkips([cur]);
    render();
  };
  on('[data-swipe]', 'click', (_, el) => vote(Number(el.dataset.swipe)));
  // Wischen mit dem Finger
  const card = $('#swipe-card');
  if (card) {
    let x0 = null;
    let dx = 0;
    card.addEventListener('pointerdown', (e) => {
      x0 = e.clientX;
      dx = 0;
      card.setPointerCapture(e.pointerId);
      card.style.transition = 'none';
    });
    card.addEventListener('pointermove', (e) => {
      if (x0 == null) return;
      dx = e.clientX - x0;
      card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
      card.classList.toggle('to-yes', dx > 40);
      card.classList.toggle('to-no', dx < -40);
    });
    const end = () => {
      if (x0 == null) return;
      x0 = null;
      card.style.transition = '';
      if (Math.abs(dx) > 90) {
        card.style.transform = `translateX(${dx > 0 ? 600 : -600}px) rotate(${dx / 10}deg)`;
        setTimeout(() => vote(dx > 0 ? 1 : -1), 180);
      } else {
        card.style.transform = '';
        card.classList.remove('to-yes', 'to-no');
      }
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
  }
  on('[data-plan-match]', 'click', async (_, el) => {
    const idea = matchIdea(p, el.dataset.planMatch);
    if (!idea) return;
    tempIdeas.set(idea.id, idea);
    await prepareSession({ ...p.ctx, reach: p.ctx.reach ?? 2 }, null);
    session.pollId = p.id;
    session.requestId = null;
    drafts[idea.id] = { start: defaultStart(idea, p.ctx.daytime), surprise: false, hint: '', picks: {}, near: null, openAlt: null, duration: null, variant: 0 };
    go('plan', idea.id);
  });
  $('#mf-close')?.addEventListener('click', () => $('#match-flash')?.remove());
  $('#more-cards')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      const weather = p.weather?.known ? p.weather : { known: false };
      const deck = await buildDeck(p.ctx, weather, new Set(p.deck));
      if (!deck.length) return toast('Keine weiteren Dates – ändert Budget oder Umkreis unter Entdecken.');
      store.update((st) => {
        const x = st.polls.find((y) => y.id === id);
        x.deck = [...x.deck, ...deck.map((i) => i.id)];
        x.titles = { ...(x.titles ?? {}), ...Object.fromEntries(deck.map((i) => [i.id, i.title])) };
        x.snap = { ...(x.snap ?? {}), ...Object.fromEntries(deck.filter((i) => i.generated || i.custom).map((i) => [i.id, i])) };
      });
    });
    render();
  });
  armed($('#del-match'), () => {
    store.update((st) => (st.polls = st.polls.filter((x) => x.id !== id)));
    go('start');
  });
};

/* ================================================================ 4. Kalender */

const cal = { month: null, sel: null };

function entriesFor(date) {
  const s = S();
  const iso = isoDate(date);
  const list = [];
  for (const d of s.dates.filter((x) => x.date === iso)) list.push({ type: 'date', time: d.start, title: dateTitle(d), emoji: dateEmoji(d), date: d.id });
  for (const r of s.requests.filter((x) => x.status === 'open' && x.ctx.date === iso)) list.push({ type: 'pending', time: '', title: `${nameOf(r.to)} plant ein Date` });
  for (const p of s.polls.filter((x) => x.status === 'open' && x.stage !== 'survey' && x.ctx.date === iso)) list.push({ type: 'pending', time: '', title: 'Abstimmung läuft', poll: p.id });
  for (const f of s.settings.fixed.filter((x) => x.weekday === date.getDay())) list.push({ type: 'fixed', time: f.time, title: f.title });
  for (const sp of specialsOn(s.settings, date)) list.push({ type: 'special', time: '', title: sp.label });
  for (const e of s.events.filter((x) => x.date === iso)) list.push({ type: 'event', time: e.time, title: e.title, who: e.who, id: e.id });
  for (const t of s.todos.filter((x) => x.due === iso && !x.done)) list.push({ type: 'todo', time: '', title: t.text });
  for (const e of L().gcal.events.filter((x) => x.date === iso)) list.push({ type: 'gcal', time: e.start, title: e.allDay ? `${e.title} (ganztägig)` : `${e.title}${e.end ? ` bis ${e.end}` : ''}` });
  const partner = other(myRole());
  for (const b of partnerBusy(iso)) list.push({ type: 'busy', time: b.start, title: `${nameOf(partner)}: ${b.allDay ? 'ganztägig belegt' : `belegt bis ${b.end}`}` });
  return list.sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
}

// Vier Farben im Kalender: Date · Geplant · Besonderer Tag · Termin
const DOT_OF = { date: 'date', pending: 'pending', special: 'special', fixed: 'event', event: 'event', todo: 'event', gcal: 'event', busy: 'event' };

/** Version 2: Date-Tag „von Hand eingekreist“ – Farbe je Kategorie */
function calCircle(d) {
  const g = glyphName(isHiddenFromMe(d) ? '🎁' : dateEmoji(d));
  const col = ['utensils', 'glass', 'cup', 'heart', 'gift'].includes(g) ? 'var(--rosenholz)' : ['leaf', 'mountain', 'walk', 'tree', 'snow', 'sun'].includes(g) ? 'var(--oliv)' : 'var(--wein)';
  return `<svg class="v2-circ ${session.calDrawn ? '' : 'draw'}" viewBox="0 0 40 34" style="--cc:${col}" aria-hidden="true"><path d="M8 6c10-6 26-4 28 10s-14 17-24 14S2 18 6 10c2-3 6-5 10-5"/></svg>`;
}
const CAL_SCRIPT = ['ein neues Jahr zu zweit', 'Zeit für Herzklopfen', 'der Frühling kommt', 'endlich wieder draußen', 'lange Abende zu zweit', 'Sommer für euch', 'warme Nächte', 'Spätsommer zu zweit', 'goldene Tage', 'Zeit für Gemütliches', 'Kerzen und Kakao', 'die schönste Zeit für Dates'];
RENDER.kalender = () => {
  const s = S();
  if (!cal.month) {
    const t = today();
    cal.month = new Date(t.getFullYear(), t.getMonth(), 1);
    cal.sel = isoDate(t);
  }
  const m = cal.month;
  const ym = `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
  const inMonth = s.dates.filter((d) => d.date.startsWith(ym));
  const doneN = inMonth.filter((d) => dateState(d) === 'done').length;
  const planN = inMonth.filter((d) => ['planned', 'open'].includes(dateState(d))).length;
  const monthLine = [doneN ? `${plural(doneN, 'Date', 'Dates')} erlebt` : '', planN ? `${plural(planN, 'Date', 'Dates')} geplant` : ''].filter(Boolean).join(' · ') || 'Noch kein Date';
  const offset = (m.getDay() + 6) % 7;
  const daysInMonth = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const todayIso = isoDate(today());

  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<span class="cal-cell empty"></span>');
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(m.getFullYear(), m.getMonth(), d);
    const iso = isoDate(date);
    const list = entriesFor(date);
    const types = [...new Set(list.map((e) => DOT_OF[e.type] ?? 'event'))];
    const dd = list.find((e) => e.type === 'date');
    const dObj = dd ? s.dates.find((x) => x.id === dd.date) : null;
    cells.push(`
      <button class="cal-cell ${iso === todayIso ? 'today' : ''} ${iso === cal.sel ? 'sel' : ''} ${iso < todayIso ? 'past' : ''} ${types.includes('date') ? 'has-date' : ''}" data-day="${iso}" aria-label="${fmtDate(iso)}${dObj ? ` – ${esc(dateTitle(dObj))}` : ''}">
        <span class="num">${d}</span>
        ${dObj && FE2 ? calCircle(dObj) : dObj ? `<span class="cal-ico" aria-hidden="true">${glyph(dateEmoji(dObj))}</span>` : `<span class="dots">${types.filter((t) => t !== 'date').slice(0, 3).map((t) => `<i class="dot ${t}"></i>`).join('')}</span>`}
      </button>`);
  }
  const entries = entriesFor(parseISO(cal.sel));
  // Als Nächstes: das nächste geplante Date
  const nextD = s.dates.filter((d) => d.date >= todayIso && !d.failed && !dateIsOver(d)).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
  const inDays = nextD ? daysBetween(today(), parseISO(nextD.date)) : 0;
  // Besondere Tage in diesem Monat
  const specials = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const date = new Date(m.getFullYear(), m.getMonth(), d);
    for (const sp of specialsOn(s.settings, date)) specials.push({ iso: isoDate(date), label: sp.label });
  }

  const v2Head = `
    <header class="v2-calhead">
      <p class="v2-kicker">${m.getFullYear()} · ${planN ? `${planN} ${planN === 1 ? 'DATE' : 'DATES'} GEPLANT` : doneN ? `${doneN} ${doneN === 1 ? 'DATE' : 'DATES'} ERLEBT` : 'NOCH FREI'}</p>
      <div class="v2-calrow"><h1>${MONTHS[m.getMonth()]}</h1>
        <div class="cal-arrows"><button class="icon-btn" id="prev" aria-label="Vorheriger Monat">${icon('left')}</button><button class="icon-btn" id="next" aria-label="Nächster Monat">${icon('right')}</button></div></div>
      <p class="v2-script" style="color: var(--oliv)">${esc(CAL_SCRIPT[m.getMonth()])}</p>
    </header>`;
  const calKey = `${ym}|${inMonth.length}`;
  session.calDrawn = session.calKey === calKey;
  session.calKey = calKey;
  const monthList = inMonth.filter((d) => !d.failed).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  root.innerHTML = `
    ${FE2 ? v2Head : topbar({ title: 'Kalender', script: CAL_SCRIPT[m.getMonth()] })}
    ${nextD && !FE2 ? `
    <button type="button" class="cal-next" data-open-date="${nextD.id}">
      <span class="cal-next-ico" aria-hidden="true">${glyph(dateEmoji(nextD))}</span>
      <span class="grow"><small>Als Nächstes · ${inDays === 0 ? 'heute' : inDays === 1 ? 'morgen' : `in ${inDays} Tagen`}</small><strong>${esc(dateTitle(nextD))}</strong><small>${fmtDate(nextD.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${esc(nextD.start)} Uhr</small></span>
      ${icon('right')}
    </button>` : ''}
    <section class="panel cal">
      ${FE2 ? '' : `<div class="cal-nav">
        <div class="cal-title"><strong>${MONTHS[m.getMonth()]} ${m.getFullYear()}</strong><small class="muted">${monthLine}</small></div>
        <div class="cal-arrows">
          <button class="icon-btn" id="prev" aria-label="Vorheriger Monat">${icon('left')}</button>
          <button class="icon-btn" id="next" aria-label="Nächster Monat">${icon('right')}</button>
        </div>
      </div>`}
      <div class="cal-grid head">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="cal-grid">${cells.join('')}</div>
      ${FE2 ? `${monthList.length ? `<ul class="v2-mlist">${monthList.map((d) => {
    const hid = isHiddenFromMe(d);
    return `<li><button type="button" data-open-date="${d.id}"><b>${d.date.slice(8)}</b><span class="grow"><strong>${esc(hid ? 'Geheimes Date' : dateTitle(d))}${hid ? ' ✉' : ''}</strong><small>${esc(WD_SHORT[parseISO(d.date).getDay()])} · ${esc(d.start.replace(/:00$/, ''))} Uhr · ${esc(hid ? `Umschlag von ${nameOf(d.plannedBy)}` : plannerLabel(d))}</small></span></button></li>`;
  }).join('')}</ul>` : ''}` : `<div class="legend">
        <span><i class="dot date"></i>Date</span><span><i class="dot pending"></i>Geplant</span>
        <span><i class="dot special"></i>Besonderer Tag</span><span><i class="dot event"></i>Termin</span>
      </div>`}
      ${specials.length ? `<div class="cal-specials">${specials.slice(0, 6).map((x) => `<button type="button" class="cal-sp" data-day="${x.iso}"><b>${Number(x.iso.slice(8))}.</b> ${esc(x.label)}</button>`).join('')}</div>` : ''}
    </section>

    <section class="day" id="day">
      <h2>${relDay(cal.sel) ? relDay(cal.sel) + ', ' : ''}${fmtDate(cal.sel)}</h2>
      ${entries.length ? `<ul class="entries">${entries.map((e) => `
        <li class="entry ${e.type}">
          <span class="time">${e.time || ''}</span>
          ${e.date || e.poll ? `<button class="grow entry-link" ${e.date ? `data-open-date="${e.date}"` : `data-open-poll="${e.poll}"`}>${esc(e.title)}${icon('right')}</button>` : `<span class="grow">${esc(e.title)}${e.who ? ` <small class="muted">· ${esc(e.who)}</small>` : ''}</span>`}
          ${e.type === 'event' ? `<button class="icon-btn small" data-del-event="${e.id}" aria-label="Termin löschen">${icon('x')}</button>` : ''}
        </li>`).join('')}</ul>` : `<p class="muted">${cal.sel >= todayIso ? 'Noch frei.' : 'Nichts eingetragen.'}</p>`}
      <div class="day-actions" ${cal.addOpen ? 'hidden' : ''}>
        <div class="day-btns">
          ${cal.sel >= todayIso ? `<button class="btn primary" id="plan-here">${icon('sparkle')}Date planen</button>` : ''}
          <button type="button" class="btn" id="add-any" aria-expanded="false">${icon('plus')}Eintragen</button>
        </div>
        <div class="add-choice" id="add-choice" hidden>
          <button type="button" class="btn sm" id="ev-toggle">${icon('calendar')}Termin</button>
          ${cal.sel >= todayIso ? `<button type="button" class="btn sm" id="own-here">${icon('heart')}Eigenes Date</button>` : ''}
        </div>
      </div>
      <form class="panel add-row" id="add-event" ${cal.addOpen ? '' : 'hidden'}>
        <input class="input" id="ev-title" name="title" placeholder="Termin, z. B. Yoga" required>
        <div class="row gap">
          <input class="input" id="ev-time" type="time" name="time" value="19:00" aria-label="Uhrzeit">
          <select class="input" id="ev-who" name="who" aria-label="Wer">
            <option value="Beide">Beide</option><option value="${esc(nameOf('a'))}">${esc(nameOf('a'))}</option><option value="${esc(nameOf('b'))}">${esc(nameOf('b'))}</option>
          </select>
          <button class="btn primary square" aria-label="Termin hinzufügen">${icon('plus')}</button>
        </div>
      </form>

      ${(() => {
        const dp = S().polls.filter((p) => p.status === 'open' && p.stage === 'survey' && p.kind === 'day').sort((a, b) => b.createdAt - a.createdAt)[0];
        if (!dp || !myRole()) return '';
        const mine = !!dp.survey?.[myRole()];
        const theirs = !!dp.survey?.[other(myRole())];
        return `<div class="banner neutral-row">${icon('calendar')}<span class="grow"><strong>Welcher Tag passt euch?</strong><br><small class="muted">${mine && theirs ? 'Beide haben geantwortet – Ergebnis ansehen' : mine ? `Warte auf ${esc(nameOf(other(myRole())))}` : 'Deine Antwort fehlt noch'}</small></span><button class="btn sm ${mine && !theirs ? '' : 'primary'}" data-open-poll="${dp.id}">Öffnen</button></div>`;
      })()}
      ${partnerJoined() ? `<button class="linkish add-toggle" id="find-day"${lockAttr()} data-pair-lock-text="Ihr gebt beide an, wann ihr Zeit habt, und Datewell findet den passenden Tag.">${icon('vote')}Gemeinsamen Tag finden</button>` : ''}
    </section>
    <div class="cal-connect">${gcalBar()}</div>`;

  on('.cal-next', 'click', (_, el) => go('date', el.dataset.openDate));
  bindGcalBar();
  $('#prev').addEventListener('click', () => {
    cal.month = new Date(m.getFullYear(), m.getMonth() - 1, 1);
    render();
  });
  $('#next').addEventListener('click', () => {
    cal.month = new Date(m.getFullYear(), m.getMonth() + 1, 1);
    render();
  });
  on('[data-day]', 'click', (_, el) => {
    cal.sel = el.dataset.day;
    render();
    $('#day').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
  on('[data-open-poll]', 'click', (_, el) => go('poll', el.dataset.openPoll));
  on('[data-del-event]', 'click', (_, el) => {
    store.update((st) => (st.events = st.events.filter((e) => e.id !== el.dataset.delEvent)));
    render();
  });
  $('#add-any').addEventListener('click', (e) => {
    const box = $('#add-choice');
    // Vergangene Tage: nur Termine – direkt das Formular
    if (!$('#own-here')) return $('#ev-toggle').click();
    box.hidden = !box.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
  });
  $('#ev-toggle').addEventListener('click', () => {
    cal.addOpen = true;
    $('.day-actions').hidden = true;
    $('#add-event').hidden = false;
    $('#ev-title').focus();
  });
  $('#add-event').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get('title')).trim();
    if (!title) return;
    store.update((st) => st.events.push({ id: uid(), date: cal.sel, time: fd.get('time'), title, who: fd.get('who'), createdAt: Date.now() }));
    cal.addOpen = false;
    render();
  });
  $('#find-day')?.addEventListener('click', () => {
    if (!myRole()) return toast(noRoleMsg());
    go('poll', createSurvey('day'));
  });
  $('#own-here')?.addEventListener('click', () => go('eigen', cal.sel));
  $('#plan-here')?.addEventListener('click', () => {
    Object.assign(L().lastSearch, { when: 'date', date: cal.sel });
    store.saveLocal();
    go('start');
  });
};

/* ================================================================ 5. Listen */

let listTab = 'todo';
RENDER.listen = () => {
  const s = S();
  const isTodo = listTab === 'todo';
  const key = isTodo ? 'todos' : 'shopping';
  const items = s[key];
  const open = items.filter((x) => !x.done);
  const done = items.filter((x) => x.done);
  const role = myRole();
  const whoLabel = (w) => (w === 'a' || w === 'b' ? (w === role ? 'Du' : nameOf(w)) : 'Beide');

  const row = (x) => `
    <li class="item ${x.done ? 'done' : ''}">
      <label class="check">
        <input type="checkbox" data-toggle="${x.id}" ${x.done ? 'checked' : ''}>
        <span class="grow">${esc(x.text)}
          ${isTodo && (x.who || x.due) ? `<small class="meta-line">${x.who ? `<span class="who ${x.who === role ? 'me' : ''}">${esc(whoLabel(x.who))}</span>` : ''}${x.due ? `<span class="${x.due < isoDate(today()) && !x.done ? 'overdue' : ''}">${fmtShort(x.due)}</span>` : ''}</small>` : ''}
        </span>
      </label>
      <button class="icon-btn small" data-del="${x.id}" aria-label="Löschen">${icon('x')}</button>
    </li>`;

  root.innerHTML = `
    ${topbar({ title: 'Listen' })}
    <nav class="seg-tabs" role="tablist">
      <button role="tab" data-tab-list="todo" aria-selected="${isTodo}">${icon('check')}To-do <span class="count">${s.todos.filter((x) => !x.done).length}</span></button>
      <button role="tab" data-tab-list="einkauf" aria-selected="${!isTodo}">${icon('cart')}Einkauf <span class="count">${s.shopping.filter((x) => !x.done).length}</span></button>
    </nav>
    <form class="panel add-row" id="add">
      <div class="row gap">
        <input class="input grow" id="li-text" name="text" placeholder="${isTodo ? 'z. B. Tisch reservieren' : 'z. B. Erdbeeren'}" required autocomplete="off">
        <button class="btn primary square" aria-label="Hinzufügen">${icon('plus')}</button>
      </div>
      ${isTodo ? `
        <div class="row gap">
          <select class="input" id="li-who" name="who" aria-label="Zuständig">
            <option value="beide">Beide</option>
            <option value="a" ${role === 'a' ? 'selected' : ''}>${esc(nameOf('a'))}</option>
            <option value="b" ${role === 'b' ? 'selected' : ''}>${esc(nameOf('b'))}</option>
          </select>
          <input class="input" id="li-due" type="date" name="due" aria-label="Fällig am">
        </div>` : ''}
    </form>
    ${open.length ? `<ul class="items panel">${open.map(row).join('')}</ul>` : `<p class="empty-line">${isTodo ? 'Alles erledigt.' : 'Die Einkaufsliste ist leer.'}</p>`}
    ${done.length ? `
      <details class="done-list">
        <summary>Erledigt (${done.length})</summary>
        <ul class="items panel">${done.map(row).join('')}</ul>
        <button class="btn ghost" id="clear">Erledigte entfernen</button>
      </details>` : ''}`;

  on('[data-tab-list]', 'click', (_, el) => {
    listTab = el.dataset.tabList;
    render();
  });
  $('#add').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const text = String(fd.get('text')).trim();
    if (!text) return;
    const item = { id: uid(), text, done: false, createdAt: Date.now() };
    if (isTodo) Object.assign(item, { who: fd.get('who'), due: fd.get('due') || '' });
    store.update((st) => st[key].push(item));
    render();
    $('#li-text').focus();
  });
  on('[data-toggle]', 'change', (e, el) => {
    store.update((st) => {
      const it = st[key].find((x) => x.id === el.dataset.toggle);
      if (it) it.done = e.target.checked;
    });
    setTimeout(render, 200);
  });
  on('[data-del]', 'click', (_, el) => {
    store.update((st) => (st[key] = st[key].filter((x) => x.id !== el.dataset.del)));
    render();
  });
  $('#clear')?.addEventListener('click', () => {
    store.update((st) => (st[key] = st[key].filter((x) => !x.done)));
    render();
  });
};

/* ================================================================ Community-Bewertung im Date */

function communityRateHTML(cid, d = null) {
  const mine = discover.myRatings[cid];
  const pub = d ? photoList(d).filter((ph) => ph.public && ph.url) : [];
  return `
    <section class="panel stack" id="crate">
      <span class="label">Für andere Paare: Wie war’s?</span>
      <div class="stars big" role="group" aria-label="Community-Bewertung">
        ${[1, 2, 3, 4, 5].map((n) => `<button class="star ${n <= (mine?.stars ?? 0) ? 'on' : ''}" data-cstar="${n}" aria-label="${n} von 5">${icon('star')}</button>`).join('')}
      </div>
      <div class="chips tip-pick" role="group" aria-label="Tipps">${TIP_CHIPS.map(([v, l]) => `<button type="button" class="chip" data-tchip="${v}" aria-pressed="false">${l}</button>`).join('')}</div>
      ${pub.length ? `<p class="small muted">Diese öffentlichen Fotos zeigen wir beim Original-Date:</p><div class="did-row">${pub.map((ph) => `<img src="${esc(ph.url)}" alt="" loading="lazy">`).join('')}</div>` : d && photos.canShare() ? '<p class="small muted">Foto dazu? Ladet unten eins hoch und macht es öffentlich – dann erscheint es beim Original.</p>' : ''}
      <button class="btn" id="c-send" data-cid="${cid}" ${d ? `data-did="${d.id}"` : ''}>${mine ? 'Bewertung ändern' : 'Bewertung senden'}</button>
    </section>`;
}

function bindCommunityRate() {
  const box = $('#crate');
  if (!box) return;
  let stars = discover.myRatings[$('#c-send').dataset.cid]?.stars ?? 0;
  on('[data-cstar]', 'click', (_, el) => {
    stars = Number(el.dataset.cstar);
    $$('[data-cstar]', box).forEach((b) => b.classList.toggle('on', Number(b.dataset.cstar) <= stars));
  });
  const picked = new Set();
  on('[data-tchip]', 'click', (_, el) => {
    const v = el.dataset.tchip;
    picked.has(v) ? picked.delete(v) : picked.add(v);
    // „Hatte geöffnet“ und „War geschlossen“ schließen sich aus
    if (v === 'offen' && picked.has('offen')) picked.delete('geschlossen');
    if (v === 'geschlossen' && picked.has('geschlossen')) picked.delete('offen');
    $$('[data-tchip]', box).forEach((b) => b.setAttribute('aria-pressed', String(picked.has(b.dataset.tchip))));
  });
  $('#c-send').addEventListener('click', async (e) => {
    if (!stars) return toast('Bitte Sterne wählen');
    const cid = e.currentTarget.dataset.cid;
    await withBusy(e.currentTarget, async () => {
      try {
        await community.api.rate(cid, stars, '');
        discover.myRatings[cid] = { stars, comment: '' };
        const dateId = e.currentTarget.dataset.did;
        const dd = dateId ? S().dates.find((x) => x.id === dateId) : null;
        await community.api.did(cid, [...picked], dd ? sharedPhotoUrls(dd) : []).catch(() => {});
        // „Hatte geöffnet“ / „War geschlossen“: wie „Ort war zu“ pro Ort merken
        if (dd && (picked.has('offen') || picked.has('geschlossen'))) {
          const plan = fullPlan(dd);
          const places = (plan?.steps ?? []).filter((y) => y.place).map((y) => ({ name: y.place.name, lat: y.place.lat, lon: y.place.lon, date: dd.date, time: y.time }));
          store.update((st) => (st.settings.placeReports = [...(st.settings.placeReports ?? []), ...places.map((pl) => ({ ...pl, open: picked.has('offen'), at: Date.now() }))].slice(-200)));
        }
        discover.community = null;
        toast('Danke für eure Bewertung!');
      } catch (err) {
        toast(err.message);
      }
    });
  });
  if (community.api && !Object.keys(discover.myRatings).length) {
    community.api.myRatings().then((r) => {
      discover.myRatings = r;
      if (r[$('#c-send')?.dataset.cid]) render();
    }).catch(() => {});
  }
}

/* ================================================================ Kosten */

const euro = (n) => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

/** Alle Ausgaben, die ich sehen darf: gemeinsame + meine geheimen. */
function visibleExpenses() {
  const priv = Object.entries(S().secrets).filter(([, v]) => v?.kind === 'expense').map(([id, v]) => ({ ...v, id, private: true }));
  return [...S().expenses, ...priv].sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

/** Saldo aus gemeinsamen Ausgaben: positiv = die Person bekommt Geld. */
function balances(archived = false) {
  const bal = { a: 0, b: 0 };
  for (const e of S().expenses.filter((x) => !!x.archived === archived)) {
    if (e.kind === 'settle') {
      bal[e.paidBy] += e.amount;
      bal[other(e.paidBy)] -= e.amount;
    } else if (e.split === 'half') {
      bal[e.paidBy] += e.amount / 2;
      bal[other(e.paidBy)] -= e.amount / 2;
    }
  }
  return bal;
}

function costSummaryHTML(d) {
  const list = visibleExpenses().filter((e) => e.dateId === d.id && e.kind !== 'settle');
  if (!list.length) return '';
  const total = list.reduce((a, e) => a + e.amount, 0);
  const secret = list.filter((e) => e.private).reduce((a, e) => a + e.amount, 0);
  return `<div class="banner neutral-row">${icon('wallet')}<span class="grow"><strong>Ausgaben: ${euro(total)}</strong>${secret ? `<br><small class="muted">davon ${euro(secret)} geheim – nur du siehst das</small>` : ''}</span></div>`;
}

const datesTabs = (active) => FE2 ? `
  <nav class="v2-filter" role="tablist" aria-label="Ansicht">${[['geplant', 'Geplant'], ['erlebt', 'Erlebt'], ['album', 'Album'], ['streifen', 'Streifen'], ['karte', 'Karte'], ['kosten', 'Kosten']].map(([k, l]) => `<button role="tab" class="chip" data-dseg="${k === 'kosten' ? 'kosten' : 'dates'}" data-dview="${k}" aria-pressed="${active === k}" aria-selected="${active === k}">${l}</button>`).join('')}</nav>` : `
  <nav class="seg-tabs" role="tablist">
    <button role="tab" data-dseg="dates" aria-selected="${active === 'dates'}">${icon('album')}Dates</button>
    <button role="tab" data-dseg="kosten" aria-selected="${active === 'kosten'}">${icon('wallet')}Kosten</button>
  </nav>`;
function bindDatesTabs() {
  if (FE2) bindDatesHead();
  on('[data-dseg]', 'click', (_, el) => {
    if (el.dataset.dview && el.dataset.dview !== 'kosten') session.datesView = el.dataset.dview;
    go(el.dataset.dseg);
  });
}

RENDER.kosten = (param) => {
  const role = myRole();
  const partner = other(role);
  const forDate = param?.startsWith('neu:') ? S().dates.find((d) => d.id === param.slice(4)) : null;
  const list = visibleExpenses();
  const now = today();
  const ym = isoDate(now).slice(0, 7);
  const month = list.filter((e) => e.date.startsWith(ym) && e.kind !== 'settle');
  const total = month.reduce((a, e) => a + e.amount, 0);
  const paid = (r) => month.filter((e) => e.paidBy === r).reduce((a, e) => a + e.amount, 0);
  const secretMonth = month.filter((e) => e.private).reduce((a, e) => a + e.amount, 0);
  const bal = balances();
  const mine = role ? Math.round(bal[role] * 100) / 100 : 0;
  const upcomingDates = S().dates.filter((d) => !isHiddenFromMe(d)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  const defaultPrivate = !!(forDate?.surprise && forDate.plannedBy === role);
  const draft = { paidBy: role ?? 'a', split: forDate?.surprise ? 'gift' : 'half' };

  const groups = {};
  for (const e of list) (groups[e.date.slice(0, 7)] ??= []).push(e);
  // Kassenbon: ein Monat zur Zeit, per Wischen wechseln
  const months = [...new Set([ym, ...Object.keys(groups)])].sort();
  if (!months.includes(session.costMonth)) session.costMonth = ym;
  const receiptHTML = () => {
    const cm = session.costMonth;
    const items = (groups[cm] ?? []).filter((e) => e.kind !== 'settle');
    const sum = items.reduce((a, e) => a + e.amount, 0);
    const shared = items.filter((e) => e.split === 'half' && !e.private).reduce((a, e) => a + e.amount, 0);
    const mName = `${MONTHS[Number(cm.slice(5)) - 1]} ${cm.slice(0, 4)}`;
    const idx = months.indexOf(cm);
    const lineTitle = (e) => {
      const d = e.dateId ? S().dates.find((x) => x.id === e.dateId) : null;
      if (d && isHiddenFromMe(d)) return '✉ geheim';
      return e.private ? `✉ ${esc(e.title)} <i>geheim</i>` : esc(e.title);
    };
    const debtor = mine > 0 ? partner : role;
    const creditor = other(debtor);
    const bars = Array.from({ length: 38 }, (_, i) => [1, 2, 1, 3, 1, 1, 2][(hashStr(cm) + i * 7) % 7]);
    return `
    <div class="kb-wrap" id="kb" data-month="${cm}">
      <div class="kb-nav"><button type="button" class="kb-arr" data-kb-step="-1" ${idx <= 0 ? 'disabled' : ''} aria-label="Monat davor">‹</button><span>${esc(mName)}</span><button type="button" class="kb-arr" data-kb-step="1" ${idx >= months.length - 1 ? 'disabled' : ''} aria-label="Monat danach">›</button></div>
      <div class="kb-shad"><article class="kb" aria-label="Kassenbon ${esc(mName)}">
        <h2 class="kb-brand">Datewell</h2>
        <p class="kb-k">KASSENBON · ${esc(mName.toUpperCase())}</p>
        <hr class="kb-dash">
        ${items.length ? `<ul class="kb-lines">${items.map((e) => `
          <li><button type="button" class="kb-line" data-kb-item="${e.id}" data-priv="${e.private ? 1 : ''}">
            <span class="kb-t">${lineTitle(e)}</span><span class="kb-dots" aria-hidden="true"></span><span class="kb-a">${euro(e.amount)}</span>
            <small>${fmtShort(e.date)} · ${e.paidBy === role ? 'du' : esc(nameOf(e.paidBy))} · ${e.split === 'half' ? 'halbe-halbe' : 'eingeladen'}</small>
          </button></li>`).join('')}</ul>` : '<p class="kb-empty">Noch nichts in diesem Monat.</p>'}
        <hr class="kb-dash">
        <div class="kb-sum"><span>SUMME</span><strong>${euro(sum)}</strong></div>
        ${shared && !pairLocked() ? `<p class="kb-pp">geteilt: ${euro(shared / 2)} pro Person</p>` : ''}
        ${pairLocked() ? '' : `<div class="kb-bal">${Math.abs(mine) < 0.01 ? '<span>Ausgleich: ihr seid quitt</span>' : `<span>Ausgleich: ${esc(nameOf(debtor))} → ${esc(nameOf(creditor))} <b>${euro(Math.abs(mine))}</b></span><button type="button" class="kb-settle" id="settle">Ausgeglichen</button>`}</div>`}
        <div class="kb-bar" aria-hidden="true">${bars.map((w) => `<i style="width:${w}px"></i>`).join('')}</div>
        <p class="kb-thanks script">danke für die schönen Momente</p>
      </article></div>
      ${months.length > 1 ? `<div class="kb-dots-nav" aria-hidden="true">${months.map((m) => `<i class="${m === cm ? 'on' : ''}"></i>`).join('')}</div>` : ''}
    </div>
    ${(() => {
      if (!S().expenses.some((x) => x.archived)) return '';
      const ab = balances(true);
      const v = Math.round((ab[role] ?? 0) * 100) / 100;
      const who = S().settings.formerName || 'deinem früheren Partner';
      return `<p class="muted small">${icon('lock')} Abgeschlossen (Zeit mit ${esc(who)}): ${Math.abs(v) < 0.01 ? 'ausgeglichen' : v > 0 ? `offen – ${esc(who)} schuldet dir ${euro(v)}` : `offen – du schuldest ${esc(who)} ${euro(-v)}`}</p>`;
    })()}
    <button type="button" class="kb-add" id="exp-open">+ Ausgabe eintragen</button>`;
  };
  const formHTML = () => `
    <form class="form" id="exp-form" novalidate>
      <div class="row gap">
        <div class="field grow"><label class="label" for="e-title">Wofür?</label><input class="input" id="e-title" maxlength="60" placeholder="z. B. Abendessen" value="${esc(forDate ? dateTitle(forDate).replace(/^Überraschung von .*/, 'Überraschung') : '')}"></div>
        <div class="field narrow-field"><label class="label" for="e-amount">Betrag €</label><input class="input" id="e-amount" inputmode="decimal" placeholder="0,00"></div>
      </div>
      <div class="field"><span class="label">Bezahlt von</span>${chips('payer', [['a', role === 'a' ? 'Mir' : esc(nameOf('a'))], ['b', role === 'b' ? 'Mir' : esc(nameOf('b'))]], draft.paidBy, 'seg')}</div>
      <div class="field"><span class="label">Aufteilung</span>${chips('split', [['half', 'Halbe-halbe'], ['gift', 'Eingeladen']], draft.split, 'seg')}</div>
      <div class="field"><label class="label" for="e-date">Zum Date</label>
        <select class="input" id="e-date"><option value="">Ohne Date</option>${upcomingDates.map((d) => `<option value="${d.id}" ${forDate?.id === d.id ? 'selected' : ''}>${esc(fmtShort(d.date))} · ${esc(dateTitle(d))}</option>`).join('')}</select>
      </div>
      <label class="switch"${lockAttr()} data-pair-lock-text="Ausgaben vor deinem Partner verstecken – etwa für Geschenke – geht, sobald ihr verbunden seid."><input type="checkbox" id="e-private" ${defaultPrivate && !pairLocked() ? 'checked' : ''}><span><strong>Vor ${esc(nameOf(partner))} verstecken</strong><br><small class="muted">Für Überraschungen und Geschenke. Nur du siehst diese Ausgabe.</small></span></label>
      <button class="btn primary big" type="submit">${icon('check')}Speichern</button>
    </form>`;

  root.innerHTML = `
    ${FE2 ? datesHeadHTML(true) : topbar({ title: 'Unsere Dates' })}
    ${datesTabs('kosten')}
    ${!role ? whoAmICard() : FE2 ? receiptHTML() : `
    <section class="cost-summary">
      <div>
        <span class="kicker">${MONTHS[now.getMonth()]}</span>
        <strong class="big-num">${euro(total)}</strong>
        <span class="muted small">für Dates ausgegeben</span>
      </div>
      <div class="split-bars" ${pairLocked() ? 'hidden' : ''}>
        ${['a', 'b'].map((r) => `<div class="split-row"><span>${r === role ? 'Du' : esc(nameOf(r))}</span><span class="bar"><span style="width:${total ? Math.round((paid(r) / total) * 100) : 0}%"></span></span><strong>${euro(paid(r))}</strong></div>`).join('')}
      </div>
      ${secretMonth ? `<p class="muted small">${icon('lock')} Davon ${euro(secretMonth)} geheim – ${esc(nameOf(partner))} sieht diese Ausgaben nicht.</p>` : ''}
    </section>
    <section class="panel balance"${lockAttr()} data-pair-lock-text="Der Kostenausgleich rechnet aus, wer wem etwas schuldet – dafür braucht es euch zwei. Eigene Ausgaben kannst du schon eintragen.">
      <div class="grow">
        <span class="kicker">Ausgleich</span>
        <strong>${Math.abs(mine) < 0.01 ? 'Ihr seid quitt' : mine > 0 ? `${esc(nameOf(partner))} schuldet dir ${euro(mine)}` : `Du schuldest ${esc(nameOf(partner))} ${euro(-mine)}`}</strong>
        <small class="muted">Nur geteilte Ausgaben („Halbe-halbe“). Einladungen und Geheimes zählen nicht.</small>
      </div>
      ${Math.abs(mine) >= 0.01 ? `<button class="btn sm" id="settle">Ausgeglichen</button>` : ''}
    </section>
    ${(() => {
      // Nach dem Trennen: abgeschlossener Ausgleich bleibt lesbar
      if (!S().expenses.some((x) => x.archived)) return '';
      const ab = balances(true);
      const v = Math.round((ab[role] ?? 0) * 100) / 100;
      const who = S().settings.formerName || 'deinem früheren Partner';
      return `<p class="muted small">${icon('lock')} Abgeschlossen (Zeit mit ${esc(who)}): ${Math.abs(v) < 0.01 ? 'ausgeglichen' : v > 0 ? `offen – ${esc(who)} schuldet dir ${euro(v)}` : `offen – du schuldest ${esc(who)} ${euro(-v)}`}</p>`;
    })()}

    <button type="button" class="btn primary big exp-add" id="exp-open">${icon('plus')}Ausgabe eintragen</button>

    ${Object.keys(groups).length ? Object.entries(groups).map(([m, items]) => `
      <section class="stack">
        <h2 class="section-title">${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}</h2>
        <div class="list-card">
          ${items.map((e) => `
            <div class="date-item static">
              <span class="exp-ico ${e.private ? 'secret' : ''}">${icon(e.kind === 'settle' ? 'repeat' : e.private ? 'lock' : 'wallet')}</span>
              <span class="grow">
                <strong>${esc(e.kind === 'settle' ? `Ausgleich an ${e.paidBy === role ? esc(nameOf(other(e.paidBy))) : 'dich'}` : e.title)}</strong>
                <small class="muted">${fmtShort(e.date)} · ${e.paidBy === role ? 'du' : esc(nameOf(e.paidBy))} · ${e.kind === 'settle' ? 'Ausgleich' : e.split === 'half' ? 'halbe-halbe' : 'eingeladen'}${e.private ? ' · geheim' : ''}</small>
              </span>
              <strong class="amount">${euro(e.amount)}</strong>
              <button class="icon-btn small" data-del-exp="${e.id}" data-priv="${e.private ? 1 : ''}" aria-label="Löschen">${icon('x')}</button>
            </div>`).join('')}
        </div>
      </section>`).join('') : '<p class="muted center">Noch keine Ausgaben eingetragen.</p>'}`}`;

  bindDatesTabs();
  bindWhoAmI();
  if (!role) return;
  const openForm = () => openSheet('Ausgabe eintragen', formHTML(), (sh) => {
    const form = sh.querySelector('#exp-form');
    bindChips(form, 'payer', (v) => (draft.paidBy = v));
    bindChips(form, 'split', (v) => (draft.split = v));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = Math.round(Number(form.querySelector('#e-amount').value.replace(/\./g, '').replace(',', '.')) * 100) / 100;
      const title = form.querySelector('#e-title').value.trim() || 'Date';
      if (!(amount > 0)) {
        toast('Bitte einen Betrag eintragen');
        return form.querySelector('#e-amount').focus();
      }
      const dateId = form.querySelector('#e-date').value;
      const date = S().dates.find((d) => d.id === dateId)?.date ?? isoDate(today());
      const item = { id: `exp-${uid()}`, kind: 'expense', title, amount, paidBy: draft.paidBy, split: draft.split, date, dateId: dateId || null, createdAt: Date.now() };
      const priv = form.querySelector('#e-private').checked;
      store.update((s) => {
        if (priv) s.secrets[item.id] = item; // nur in deinem privaten Bereich gespeichert – für die andere Person auf dem Server nicht lesbar
        else s.expenses.push(item);
      });
      toast(priv ? 'Geheim gespeichert' : 'Ausgabe gespeichert');
      closeSheet();
      if (forDate) go('kosten', null, { replace: true });
      else render();
    });
  });
  $('#exp-open').addEventListener('click', openForm);
  if (forDate) openForm();
  if (FE2) bindReceipt(months);
  $('#settle')?.addEventListener('click', () => {
    const debtor = mine > 0 ? partner : role;
    store.update((s) => s.expenses.push({ id: `exp-${uid()}`, kind: 'settle', title: 'Ausgleich', amount: Math.abs(mine), paidBy: debtor, split: 'settle', date: isoDate(today()), createdAt: Date.now() }));
    toast('Als ausgeglichen eingetragen');
    render();
  });
  on('[data-del-exp]', 'click', (_, el) => {
    const id = el.dataset.delExp;
    store.update((s) => {
      if (el.dataset.priv) delete s.secrets[id];
      else s.expenses = s.expenses.filter((x) => x.id !== id);
    });
    render();
  });
};

function bindReceipt(months) {
  const kb = $('#kb');
  if (!kb) return;
  const step = (dir) => {
    const i = months.indexOf(session.costMonth) + dir;
    if (i < 0 || i >= months.length) return;
    session.costMonth = months[i];
    render();
    const card = $('#kb .kb-shad');
    if (card && !calmMotion()) card.animate([{ transform: `translateX(${dir * 40}px) rotate(-1deg)`, opacity: 0 }, { transform: 'translateX(0) rotate(-1deg)', opacity: 1 }], { duration: 260, easing: 'ease-out' });
  };
  on('[data-kb-step]', 'click', (_, el) => step(Number(el.dataset.kbStep)));
  let x0 = null, y0 = 0;
  kb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  kb.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  });
  on('[data-kb-item]', 'click', (_, el) => {
    const id = el.dataset.kbItem;
    openSheet('Ausgabe', `<p class="muted">${el.querySelector('.kb-t').innerHTML} · ${esc(el.querySelector('.kb-a').textContent)}</p><button type="button" class="btn danger big" id="kb-del">${icon('x')}Ausgabe löschen</button>`, (sh) => {
      sh.querySelector('#kb-del').addEventListener('click', () => {
        store.update((s) => {
          if (el.dataset.priv) delete s.secrets[id];
          else s.expenses = s.expenses.filter((x) => x.id !== id);
        });
        closeSheet();
        toast('Gelöscht');
        render();
      });
    });
  });
}

/* ================================================================ Fotos & Erinnerung am Date */

const photoList = (d) => Object.values(d.photos ?? {}).sort((a, b) => (b.id === d.coverPhoto) - (a.id === d.coverPhoto) || a.at - b.at);
/** Leichte, aber feste Drehung je Foto (−4° bis +4°) */
const polaRot = (id) => ((([...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7)) % 81) / 10 - 4).toFixed(1);
const photoImg = (ph, cls = '') => `<img class="${cls}" data-photo="${esc(JSON.stringify(ph))}" alt="" loading="lazy">`;
/** Voreinstellung für neue Fotos (pro Gerät) – bestehende Fotos ändert man einzeln. */
const photoDefault = () => (L().photoDefault === 'public' ? 'public' : 'privat');
/* Zustimmung beider Partner: Teilen und Fotos öffentlich machen erst, wenn beide einverstanden sind */
const consents = () => S().settings.shareConsents ?? [];
const openConsentFor = (dateId) => consents().find((c) => c.status === 'open' && c.dateId === dateId);
const waitingPhoto = (dateId, phId) => consents().some((c) => c.status === 'open' && c.dateId === dateId && (c.phIds ?? []).includes(phId));
const partnerLabel = () => (partnerJoined() ? nameOf(other(myRole())) : S().settings[other(myRole()) === 'a' ? 'nameA' : 'nameB']?.trim() || 'dein Partner');
function requestConsent(c) {
  store.update((st) => {
    const list = (st.settings.shareConsents ?? []).filter((x) => !(x.status === 'open' && x.dateId && x.dateId === c.dateId && x.kind === c.kind && c.kind !== 'photo'));
    // Weitere Fotos zum selben Date: an die offene Anfrage anhängen
    const same = c.kind === 'photo' && list.find((x) => x.status === 'open' && x.dateId === c.dateId && x.kind === 'photo' && x.by === myRole());
    if (same) same.phIds = [...new Set([...(same.phIds ?? []), ...(c.phIds ?? [])])];
    else list.push({ id: uid(), by: myRole(), at: Date.now(), status: 'open', ...c });
    st.settings.shareConsents = list.slice(-30);
  });
  nudgePush();
}
async function answerConsent(id, yes) {
  const c = consents().find((x) => x.id === id);
  if (!c) return;
  if (yes) {
    for (const phId of c.phIds ?? []) await changePhotoVisibility(c.dateId, phId, true, { consented: true }).catch((err) => toast(err.message));
    const d = c.dateId ? S().dates.find((x) => x.id === c.dateId) : null;
    if (c.kind === 'share' && c.cid) await community.api.approve(c.cid, d ? sharedPhotoUrls(d) : null);
  } else if (c.kind === 'share' && c.cid) {
    await community.api.withdraw(c.cid).catch(() => {});
    store.update((st) => {
      const d = st.dates.find((x) => x.id === c.dateId);
      if (d?.sharedId === c.cid) delete d.sharedId;
      const i = st.ideas.find((x) => x.communityId === c.cid);
      if (i) delete i.communityId;
    });
  }
  store.update((st) => {
    const x = (st.settings.shareConsents ?? []).find((y) => y.id === id);
    if (x) Object.assign(x, { status: yes ? 'ok' : 'no', answeredAt: Date.now() });
  });
  discover.community = null;
  discover.cMine = null;
}

/** Öffentliche Foto-Adressen eines Dates, Titelbild zuerst. */
const sharedPhotoUrls = (d) => photoList(d).filter((ph) => ph.public && ph.url).map((ph) => ph.url);
function syncSharedPhotos(dateId) {
  const d = S().dates.find((x) => x.id === dateId);
  if (d?.sharedId && community.api) community.api.setPhotos(d.sharedId, sharedPhotoUrls(d)).catch(() => {});
}
async function changePhotoVisibility(dateId, phId, toPublic, _opts = {}) {
  const d = S().dates.find((x) => x.id === dateId);
  const ph = d?.photos?.[phId];
  if (!ph) return;
  const moved = await photos.setPhotoPublic(ph, toPublic, dateId);
  store.update((s) => {
    const x = s.dates.find((y) => y.id === dateId);
    if (x?.photos?.[phId]) x.photos = { ...x.photos, [phId]: moved };
  });
  syncSharedPhotos(dateId);
}
const visBadge = (ph, dateId) => (!ph.public && dateId && waitingPhoto(dateId, ph.id)
  ? `<span class="photo-badge wait">${icon('clock')}Wartet auf ${esc(partnerLabel())}</span>`
  : `<span class="photo-badge">${icon(ph.public ? 'eye' : 'lock')}${ph.public ? 'Öffentlich' : 'Nur ihr'}</span>`);

function photosSectionHTML(d) {
  const list = photoList(d);
  const shareable = photos.canShare();
  return `
    <section class="panel stack" id="photos-sec">
      <div class="panel-head">${icon('camera')}<h2>Fotos & Erinnerung</h2></div>
      ${list.length ? `<div class="photo-grid ${FE2 ? 'pola-grid' : ''}">${list.map((ph) => `
        <button type="button" class="photo ${FE2 ? `pola ${Date.now() - (ph.at ?? 0) < 15000 && !calmMotion() ? 'fall' : ''}` : ''}" ${FE2 ? `style="--rot:${polaRot(ph.id)}deg"` : ''} data-ph-menu="${ph.id}" aria-label="Foto: ${ph.public ? 'öffentlich' : 'nur ihr'} – antippen für Optionen">
          ${photoImg(ph)}${FE2 ? `<span class="pola-date">${fmtShort(d.date)}</span>` : ''}
          ${visBadge(ph, d.id)}
          ${ph.id === d.coverPhoto ? `<span class="photo-cover">${icon('star')}Titelbild</span>` : ''}
        </button>`).join('')}</div>` : '<p class="muted small">Haltet den Moment fest – die Fotos landen auch in eurem Jahresrückblick.</p>'}
      <label class="btn soft" for="ph-input">${icon('camera')}Fotos hinzufügen</label>
      <input type="file" id="ph-input" accept="image/*" multiple hidden>
      ${FE2 && list.length ? `<button type="button" class="linkish" data-strip-from="${d.id}">${icon('album')}Als Fotostreifen</button>` : ''}
      ${shareable ? `<div class="field ph-default"><span class="label">Neue Fotos standardmäßig</span>${chips('phvis', [['privat', 'Nur wir zwei', 'lock'], ['public', 'Öffentlich', 'eye']], photoDefault(), 'seg')}
        <small class="muted">Gilt nur für neue Fotos. Bestehende Fotos antippen, um sie einzeln zu ändern.</small></div>` : '<p class="muted small">Fotos bleiben auf diesem Gerät. Mit Konto seht ihr sie beide.</p>'}
      <div class="field">
        <label class="label" for="memory">Was war besonders?</label>
        <textarea class="input" id="memory" rows="3" maxlength="600" placeholder="Ein Satz für euren Jahresrückblick …">${esc(d.memory ?? '')}</textarea>
        ${d.memoryProposal && !d.memory ? `<p class="small muted">Vorschlag aus den Gesprächskarten: „${esc(d.memoryProposal)}“ <button type="button" class="linkish small" id="memory-take">Übernehmen</button></p>` : ''}
      </div>
      ${(d.questions ?? []).length ? `<div class="field"><span class="label">Gemerkte Fragen</span><ul class="kept-q">${d.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></div>` : ''}
    </section>`;
}

/** Glas-Sheet für ein Foto: Sichtbarkeit, Titelbild, Löschen. */
function openPhotoSheet(dateId, phId) {
  const d = S().dates.find((x) => x.id === dateId);
  const ph = d?.photos?.[phId];
  if (!ph) return;
  const canVis = photos.canShare() && !ph.local;
  const canDel = ph.by === myRole() || !ph.by;
  openSheet('Foto', `
    <div class="ph-sheet-img">${photoImg(ph)}</div>
    ${canVis ? `<div class="field"><span class="label">Wer sieht das Foto?</span>${chips('ph-one', [['privat', 'Nur wir zwei', 'lock'], ['public', 'Öffentlich', 'eye']], ph.public ? 'public' : 'privat', 'seg')}
      <small class="muted" id="ph-one-hint">${ph.public ? 'Andere Paare sehen es in der Community, wenn ihr das Date teilt.' : waitingPhoto(dateId, phId) ? `Wartet auf die Zustimmung von ${esc(partnerLabel())}.` : `Öffentlich wird es erst, wenn ${esc(partnerLabel())} zustimmt. Achtet darauf, dass keine anderen Personen erkennbar sind.`}</small></div>` : '<p class="muted small">Dieses Foto liegt nur auf diesem Gerät und kann nicht geteilt werden.</p>'}
    ${ph.id !== d.coverPhoto ? `<button type="button" class="btn big" data-ph-cover>${icon('star')}Als Titelbild</button>` : `<p class="muted small">${icon('star')} Das ist euer Titelbild.</p>`}
    ${canDel ? `<button type="button" class="btn big ghost danger" data-ph-del>${icon('trash')}Löschen</button>` : ''}`, (sh) => {
    photos.hydratePhotos(sh);
    bindChips(sh, 'ph-one', async (v) => {
      // Öffentlich machen braucht die Zustimmung des Partners
      if (v === 'public') {
        if (!waitingPhoto(dateId, phId)) requestConsent({ kind: 'photo', dateId, phIds: [phId], title: dateTitle(d) });
        toast(`Gefragt – das Foto wird öffentlich, sobald ${partnerLabel()} zustimmt`);
        closeSheet();
        return render();
      }
      const seg = sh.querySelector('[data-group="ph-one"]') ?? sh;
      seg.classList.add('busy');
      try {
        // Offene Anfrage für dieses Foto zurücknehmen
        store.update((st) => {
          for (const c of st.settings.shareConsents ?? []) if (c.status === 'open' && c.dateId === dateId) c.phIds = (c.phIds ?? []).filter((x) => x !== phId);
        });
        await changePhotoVisibility(dateId, phId, v === 'public');
        toast(v === 'public' ? 'Foto ist jetzt öffentlich' : 'Foto ist jetzt nur für euch');
        closeSheet();
        render();
      } catch (err) {
        toast(err.message);
        closeSheet();
        render();
      }
    });
    sh.querySelector('[data-ph-cover]')?.addEventListener('click', () => {
      store.update((s) => {
        const x = s.dates.find((y) => y.id === dateId);
        if (x) x.coverPhoto = phId;
      });
      syncSharedPhotos(dateId);
      closeSheet();
      render();
    });
    sh.querySelector('[data-ph-del]')?.addEventListener('click', async (e) => {
      const el = e.currentTarget;
      if (!el.dataset.armed) {
        el.dataset.armed = '1';
        el.innerHTML = `${icon('trash')}Wirklich löschen?`;
        return;
      }
      await photos.deletePhoto(ph).catch(() => {});
      store.update((s) => {
        const x = s.dates.find((y) => y.id === dateId);
        if (x?.photos) {
          const { [phId]: _gone, ...rest } = x.photos;
          x.photos = rest;
          if (x.coverPhoto === phId) delete x.coverPhoto;
        }
      });
      syncSharedPhotos(dateId);
      closeSheet();
      render();
    });
  });
}

function bindPhotosSection(d) {
  const sec = $('#photos-sec');
  if (!sec) return;
  $('#memory-take')?.addEventListener('click', () => {
    store.update((st) => {
      const x = st.dates.find((y) => y.id === d.id);
      if (x) {
        x.memory = x.memoryProposal;
        delete x.memoryProposal;
      }
    });
    render();
  });
  bindChips(sec, 'phvis', (v) => {
    L().photoDefault = v;
    store.saveLocal();
  });
  on('[data-ph-menu]', 'click', (_, el) => openPhotoSheet(d.id, el.dataset.phMenu));
  on('[data-strip-from]', 'click', (_, el) => newStrip(el.dataset.stripFrom));
  photos.hydratePhotos(sec);
  $('#ph-input').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 12);
    e.target.value = '';
    if (!files.length) return;
    const label = sec.querySelector('label[for="ph-input"]');
    label.classList.add('busy');
    let done = 0;
    for (const file of files) {
      label.innerHTML = `<span class="spinner"></span> ${++done}/${files.length}`;
      try {
        const ph = await photos.savePhoto(file, { dateId: d.id, isPublic: false, by: myRole() });
        store.update((s) => {
          const x = s.dates.find((y) => y.id === d.id);
          if (x) x.photos = { ...(x.photos ?? {}), [ph.id]: ph };
        });
        if (photoDefault() === 'public' && !ph.local) requestConsent({ kind: 'photo', dateId: d.id, phIds: [ph.id], title: dateTitle(d) });
      } catch (err) {
        toast(err.message);
      }
    }
    toast(photoDefault() === 'public' && photos.canShare() ? `${done} Foto${done > 1 ? 's' : ''} gespeichert – öffentlich, sobald ${partnerLabel()} zustimmt` : `${done} Foto${done > 1 ? 's' : ''} gespeichert`);
    render();
  });
  // Löschen, Sichtbarkeit und Titelbild: über das Foto-Sheet
  $('#memory').addEventListener('change', (e) => {
    store.update((s) => {
      const x = s.dates.find((y) => y.id === d.id);
      if (x) x.memory = e.target.value.trim();
    });
    toast('Erinnerung gespeichert');
  });
}

/* ================================================================ Jahresrückblick (Fotobuch) */



/* --- 6. Gesprächskarten ------------------------------------------------------ */

let talkCache = null;
async function talkDecks() {
  if (talkCache) return talkCache;
  const base = await fetch('data/gespraechskarten.json').then((r) => r.json()).catch(() => ({ decks: [] }));
  const extra = (await community.api?.talkDecks?.().catch(() => null)) ?? [];
  const map = new Map(base.decks.map((d) => [d.key, d]));
  for (const d of extra) {
    if (d.active === false) map.delete(d.key);
    else map.set(d.key, { key: d.key, title: d.title, subtitle: d.subtitle ?? '', questions: d.questions });
  }
  talkCache = [...map.values()];
  return talkCache;
}
/** Welcher Stapel passt zum Date? (Das Paar kann jederzeit wechseln.) */
function talkDeckFor(d) {
  const plan = d ? fullPlan(d) : null;
  const idea = plan?.ideaId ? ideaById(plan.ideaId) : null;
  const text = `${plan?.title ?? ''} ${idea?.title ?? ''} ${(plan?.steps ?? []).map((x) => x.title).join(' ')}`.toLowerCase();
  const moods = plan?.moods ?? idea?.moods ?? [];
  const g = glyphName(dateEmoji(d ?? {}));
  const date = d?.date ?? isoDate(today());
  const ann = S().settings.anniversary;
  if (ann && ann.slice(5) === date.slice(5)) return 'erinnerungen';
  if (/duell|wettback|quiz|karaoke|spiel/.test(text) || ['game', 'film'].includes(g)) return 'lustig';
  if (/silvester|neujahr|jahreswechsel/.test(text) || (idea?.reach ?? plan?.reach) === 2 || /ausflug|wander|städtetrip|städtereise|tagestrip/.test(text)) return 'zukunft';
  if (/spazier|lichter|fotoalbum|erinnerung|jahrestag/.test(text) || (date.slice(5, 7) === '12' && date.slice(8) >= '20')) return 'erinnerungen';
  if (/kerze|candle|wellness|therme|sauna|sterne/.test(text) || g === 'leaf') return 'tiefgang';
  // Kochen und Backen zuhause (ohne Duell), Café, Restaurant
  if (/koch|back|pasta|café|cafe|restaurant|brunch|frühstück/.test(text) || ['utensils', 'cup'].includes(g)) return 'kennenlernen';
  if (moods.includes('romantisch')) return 'tiefgang';
  return 'kennenlernen';
}
/** Reihenfolge: gemischt, pro Paar gemerkt; im Dezember steht bei „Erinnerungen“ Frage 12 immer am Ende. */
function talkOrder(deck) {
  if (deck.ordered) return [...deck.questions.keys()];
  const seen = S().settings.talkSeen?.[deck.key] ?? [];
  const n = deck.questions.length;
  const dec = today().getMonth() === 11 && deck.key === 'erinnerungen' && n === 12;
  const pool = [...Array(n).keys()].filter((i) => !(dec && i === 11));
  let rest = pool.filter((i) => !seen.includes(i));
  if (!rest.length) rest = pool; // Stapel durch: von vorn
  const shuffled = rest.sort(() => Math.random() - 0.5);
  return dec ? [...shuffled, 11] : shuffled;
}
function markTalkSeen(key, i) {
  store.update((st) => {
    const all = st.settings.talkSeen ?? {};
    const list = new Set(all[key] ?? []);
    list.add(i);
    const deck = talkCache?.find((x) => x.key === key);
    st.settings.talkSeen = { ...all, [key]: deck && list.size >= deck.questions.length ? [] : [...list] };
  });
}

/* ================================================================ Reiter „Karten“: Gesprächskarten */
const DECK_TONES = [['var(--wein)', 'var(--rosenholz)'], ['var(--oliv)', 'var(--moos)'], ['var(--rose)', 'var(--wein)'], ['var(--seetang)', 'var(--oliv)'], ['var(--schoko)', 'var(--rosenholz)']];
RENDER.karten = () => {
  setThemeColor('#DFB4B5');
  root.innerHTML = `
    <header class="v2-khead v2-wave" style="--wave: var(--rose)">
      <p class="v2-kicker">Für lange Abende</p>
      <h1>Gesprächs&shy;karten</h1>
      <p class="script">eine Frage, zwei Antworten</p>
    </header>
    <p class="muted">Zieht einen Stapel – zuhause, beim Essen oder auf dem Heimweg.</p>
    <div class="v2-decks" id="decks"><p class="muted">Lädt …</p></div>`;
  talkDecks().then((decks) => {
    const box = $('#decks');
    if (!box || current.name !== 'karten') return;
    const open = (d) => !d.locked || !!gameState().rewards?.[d.locked];
    box.innerHTML = decks.length ? decks.map((d, i) => {
      const [c1, c2] = DECK_TONES[i % DECK_TONES.length];
      if (!open(d)) return `<div class="v2-deck locked" aria-disabled="true"><span class="v2-deck-art v2-stripes" style="--c1:var(--linie);--c2:var(--sand)" aria-hidden="true"></span><span class="grow"><strong>${esc(d.title)}</strong><small>${esc(d.subtitle)}</small><small class="v2-deck-n">${d.questions.length} Fragen</small><small class="v2-deck-lock">${icon('lock')}${esc(d.lockedText ?? 'Noch gesperrt')}</small></span></div>`;
      return `<button type="button" class="v2-deck" data-deck="${esc(d.key)}">
        <span class="v2-deck-art ${i % 2 ? 'v2-checker' : 'v2-stripes'}" style="--c1:${c1};--c2:${c2}" aria-hidden="true"></span>
        <span class="grow"><strong>${esc(d.title)}</strong>${d.subtitle ? `<small>${esc(d.subtitle)}</small>` : ''}<small class="v2-deck-n">${d.questions.length} Fragen</small></span>${icon('right')}</button>`;
    }).join('') : '<p class="muted">Die Gesprächskarten sind gerade nicht verfügbar.</p>';
    on('[data-deck]', 'click', (_, el) => {
      session.talkDeck = el.dataset.deck;
      openTalk(null);
    });
  });
};

async function openTalk(d) {
  const decks = (await talkDecks()).filter((x) => !x.locked || !!gameState().rewards?.[x.locked]);
  if (!decks.length) return toast('Die Gesprächskarten sind gerade nicht verfügbar.');
  let deck = decks.find((x) => x.key === (session.talkDeck ?? talkDeckFor(d))) ?? decks[0];
  let order = talkOrder(deck);
  let k = deck.ordered ? Math.min(order.length - 1, (S().settings.talkSeen?.[deck.key] ?? []).length) : 0;
  document.querySelector('.talk')?.remove();
  const el = document.createElement('div');
  el.className = `talk ${calmMotion() ? 'calm' : ''}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Gesprächskarten');
  document.body.append(el);
  document.body.classList.add('story-open');
  if (FE2) el.classList.add('v2');
  const draw = (dir = 0) => {
    const old = FE2 && dir && !calmMotion() ? el.querySelector('.talk-card') : null;
    if (old) {
      const r = old.getBoundingClientRect();
      const fly = old.cloneNode(true);
      fly.classList.add('v2-flyout', dir > 0 ? 'l' : 'r');
      Object.assign(fly.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '120' });
      document.body.append(fly);
      setTimeout(() => fly.remove(), 500);
    }
    const i = order[k];
    const q = deck.questions[i];
    const memoryQ = deck.key === 'erinnerungen' && i === 11;
    if (FE2 && deck.ordered && k >= order.length) {
      el.innerHTML = `
        <div class="talk-top"><button type="button" class="st-close" data-talk-close aria-label="Schließen">${icon('x')}</button></div>
        <header class="v2-talkhead"><p class="v2-kicker">${esc(deck.title.toUpperCase())}</p><h2>Erzähl<br>mal</h2></header>
        <div></div>
        <div class="talk-stage v2-stack"><i class="b1" aria-hidden="true"></i><i class="b2 v2-checker" aria-hidden="true"></i>
          <article class="talk-card"><div class="v2-talkin end"><p class="script">${esc(deck.endText)}</p></div></article></div>
        <div class="talk-nav"><button type="button" class="btn primary" data-talk-restart>${esc(deck.endButton)}</button></div><p></p>`;
      return;
    }
    if (FE2) {
      const chap = deck.chapters ? [...deck.chapters].reverse().find((c) => i >= c.from) : null;
      el.innerHTML = `
        <div class="talk-top"><button type="button" class="st-close" data-talk-close aria-label="Schließen">${icon('x')}</button></div>
        <header class="v2-talkhead"><p class="v2-kicker">${esc(deck.title.toUpperCase())} · ${k + 1} / ${order.length}</p><h2>Erzähl<br>mal</h2><p class="script">eine Frage, zwei Antworten</p></header>
        <div class="chips talk-decks">${decks.map((x) => `<button type="button" class="chip" data-talk-deck="${esc(x.key)}" aria-pressed="${x.key === deck.key}">${esc(x.title)}</button>`).join('')}</div>
        <div class="talk-stage v2-stack"><i class="b1" aria-hidden="true"></i><i class="b2 ${look().back === 'standard' ? 'v2-checker' : `v2-back-${look().back}`}" aria-hidden="true"></i>
          <article class="talk-card ${dir ? 'v2-settle' : ''}"><div class="v2-talkin"><small>${chap ? esc(chap.label.toUpperCase()) : `FRAGE ${k + 1}`}</small><p>${esc(q)}</p><span class="script">${esc(deck.subtitle && deck.subtitle.split(/\s+/).length <= 5 ? deck.subtitle : 'für lange Abende')}</span></div></article></div>
        <div class="talk-nav"><button type="button" class="btn" data-talk-next data-skip>Überspringen</button><button type="button" class="btn primary" data-talk-next>${k === order.length - 1 ? 'Neu mischen' : 'Nächste Karte'}</button></div>
        <p class="v2-talkhint">${d ? `<button type="button" class="linkish" data-talk-keep>♥ ${memoryQ && today().getMonth() === 11 ? 'merken – für den Jahresrückblick' : 'merken'}</button> · ` : ''}nach links wischen zum Überspringen</p>`;
      markTalkSeen(deck.key, i);
      return;
    }
    el.innerHTML = `
      <div class="talk-top">
        <div class="chips talk-decks">${decks.map((x) => `<button type="button" class="chip" data-talk-deck="${esc(x.key)}" aria-pressed="${x.key === deck.key}">${esc(x.title)}</button>`).join('')}</div>
        <button type="button" class="st-close" data-talk-close aria-label="Schließen">${icon('x')}</button>
      </div>
      ${deck.subtitle ? `<p class="talk-sub">${esc(deck.subtitle)}</p>` : ''}
      <div class="talk-stage"><article class="talk-card ${dir > 0 ? 'in-r' : dir < 0 ? 'in-l' : ''}"><p>${esc(q)}</p><small>${k + 1} / ${order.length}</small></article></div>
      <div class="talk-nav">
        <button type="button" class="btn" data-talk-prev ${k === 0 ? 'disabled' : ''}>${icon('left')}Zurück</button>
        <button type="button" class="btn primary" data-talk-next>${k === order.length - 1 ? 'Neu mischen' : 'Weiter'}${icon('right')}</button>
      </div>
      ${d ? `<button type="button" class="linkish talk-keep" data-talk-keep>${icon('bookmark')}${memoryQ && today().getMonth() === 11 ? 'Diese Frage merken – für den Jahresrückblick' : 'Diese Frage merken'}</button>` : ''}`;
    markTalkSeen(deck.key, i);
  };
  const close = () => {
    el.remove();
    document.body.classList.remove('story-open');
  };
  const next = () => {
    if (deck.ordered && k < order.length) {
      k++;
      return draw(1);
    }
    if (k < order.length - 1) {
      k++;
      draw(1);
    } else {
      order = talkOrder(deck);
      k = 0;
      draw(1);
    }
  };
  const prev = () => {
    if (k > 0) {
      k--;
      draw(-1);
    }
  };
  let tx = null;
  el.addEventListener('touchstart', (e) => (tx = e.target.closest('.talk-stage') ? e.touches[0].clientX : null), { passive: true });
  el.addEventListener('touchend', (e) => {
    if (tx == null) return;
    const dx = (e.changedTouches[0]?.clientX ?? tx) - tx;
    tx = null;
    if (dx < -60) next();
    else if (dx > 60) prev();
  });
  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.matches('[data-talk-close]')) return close();
    if (t.matches('[data-talk-next]')) return next();
    if (t.matches('[data-talk-prev]')) return prev();
    if (t.matches('[data-talk-restart]')) {
      k = 0;
      return draw(1);
    }
    if (t.dataset.talkDeck) {
      deck = decks.find((x) => x.key === t.dataset.talkDeck);
      session.talkDeck = deck.key;
      order = talkOrder(deck);
      k = 0;
      return draw();
    }
    if (t.matches('[data-talk-keep]')) {
      const i = order[k];
      const q = deck.questions[i];
      const forBook = deck.key === 'erinnerungen' && i === 11;
      if (forBook) {
        // Antwort als Vorschlag für „Was war besonders?“ im Rückblick
        const box = document.createElement('div');
        box.className = 'talk-note';
        box.innerHTML = `<textarea class="input" rows="3" maxlength="600" placeholder="Eure Antwort – als Vorschlag für den Jahresrückblick"></textarea><button type="button" class="btn primary" data-note-save>Speichern</button>`;
        t.replaceWith(box);
        box.querySelector('textarea').focus();
        box.querySelector('[data-note-save]').addEventListener('click', () => {
          const text = box.querySelector('textarea').value.trim();
          store.update((st) => {
            const x = st.dates.find((y) => y.id === d.id);
            if (!x) return;
            x.questions = [...new Set([...(x.questions ?? []), q])];
            if (text) x.memoryProposal = text;
          });
          box.innerHTML = `<p class="muted small center">${icon('check')} Gemerkt${text ? ' – als Vorschlag für „Was war besonders?“' : ''}</p>`;
        });
        return;
      }
      store.update((st) => {
        const x = st.dates.find((y) => y.id === d.id);
        if (x) x.questions = [...new Set([...(x.questions ?? []), q])];
      });
      t.outerHTML = `<p class="muted small center">${icon('check')} In eurer Date-Erinnerung gemerkt</p>`;
    }
  });
  // Wischen
  let x0 = null;
  el.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = (e.changedTouches[0]?.clientX ?? x0) - x0;
    x0 = null;
    if (dx < -50) next();
    else if (dx > 50) prev();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') next();
    if (e.key === 'ArrowLeft') prev();
  });
  draw();
}

/* --- 9. Wetter-Effekte: feiner Schnee auf der Startseite, wenn es gerade schneit --- */
function maybeSnow() {
  if (!FE2 || L().wxFx === false || calmMotion() || session.snowDone) return;
  const c = discoverCenter();
  if (!c || store.inArtifact()) return;
  session.snowDone = true; // höchstens einmal pro Öffnen
  weatherNow(c).then((w) => {
    if (!w?.snow || current.name !== 'start') return;
    const box = document.createElement('div');
    box.className = 'snow';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = Array.from({ length: 24 }, () => `<i style="left:${(Math.random() * 100).toFixed(1)}%;--s:${(2 + Math.random() * 3).toFixed(1)}px;--d:${(7 + Math.random() * 6).toFixed(1)}s;--w:${(Math.random() * 3).toFixed(1)}s;--x:${(Math.random() * 30 - 15).toFixed(0)}px"></i>`).join('');
    document.body.append(box);
    setTimeout(() => box.classList.add('stop'), 20_000); // nach 20 s still
    setTimeout(() => box.remove(), 22_000);
  }).catch(() => {});
}

/* --- 7. Jahresrückblick als Story ------------------------------------------- */

const CAT_WORDS = { utensils: ['Genießer', 'Essen'], glass: ['Genießer', 'Drinks'], cup: ['Gemütliche', 'Café & Tee'], film: ['Cineasten', 'Kino & Filme'], frame: ['Kulturfans', 'Kultur'], music: ['Musikliebhaber', 'Musik'], mask: ['Kulturfans', 'Theater'], game: ['Spielkinder', 'Spiele'], leaf: ['Naturkinder', 'Natur'], mountain: ['Abenteurer', 'Draußen'], moon: ['Nachteulen', 'Abende'], snow: ['Wintermenschen', 'Winter'], heart: ['Romantiker', 'Romantik'], book: ['Leseratten', 'Bücher'], walk: ['Spaziergänger', 'Spaziergänge'], tree: ['Weihnachtsfans', 'Advent'] };

function storyStats(year) {
  const entries = yearDates(year).filter(({ d }) => !d.failed);
  const g = S().settings.geo;
  let km = 0;
  for (const { plan } of entries) {
    const pts = (plan.steps ?? []).map((x) => x.place).filter((pl) => pl?.lat != null);
    if (!pts.length || g?.lat == null) continue;
    let prev = g;
    for (const pl of pts) {
      km += distanceKm(prev, pl);
      prev = pl;
    }
    km += distanceKm(prev, g);
  }
  const perMonth = Array(12).fill(0);
  entries.forEach(({ d }) => perMonth[Number(d.date.slice(5, 7)) - 1]++);
  const favMonth = perMonth.indexOf(Math.max(...perMonth));
  const best = [...entries].filter(({ d }) => avgRating(d)).sort((a, b) => avgRating(b.d) - avgRating(a.d))[0];
  const cats = {};
  entries.forEach(({ d }) => {
    const k = glyphName(dateEmoji(d));
    if (CAT_WORDS[k]) cats[k] = (cats[k] ?? 0) + 1;
  });
  const topCat = Object.entries(cats).sort((a, b) => b[1] - a[1])[0];
  const spent = S().expenses.filter((e) => e.kind !== 'settle' && String(e.date ?? '').startsWith(String(year))).reduce((a, e) => a + (Number(e.amount) || 0), 0);
  const photosAll = entries.flatMap(({ d }) => photoList(d));
  const memories = entries.map(({ d }) => d.memory).filter(Boolean);
  return { entries, km: Math.round(km), perMonth, favMonth, best, topCat, spent, photosAll, memories };
}
const storyAvailable = (year) => year < today().getFullYear() || today().getMonth() === 11;

function openStory(year) {
  const st = storyStats(year);
  const showMoney = S().settings.storyMoney !== false && st.spent > 0;
  const pages = [
    `<div class="st-page st-cover">${ringsSVG('big')}<h1>${year}.<br><em>Euer Jahr.</em></h1></div>`,
    `<div class="st-page"><p class="st-kicker">Ihr hattet</p><p class="st-num" data-count="${st.entries.length}">0</p><p class="st-sub">${st.entries.length === 1 ? 'Date' : 'Dates'} zu zweit</p></div>`,
    st.km > 0 ? `<div class="st-page"><p class="st-kicker">Gemeinsam unterwegs</p><p class="st-num" data-count="${st.km}">0</p><p class="st-sub">Kilometer</p></div>` : '',
    st.entries.length >= 2 ? `<div class="st-page"><p class="st-kicker">Euer Lieblingsmonat</p><h2>${MONTHS[st.favMonth]}</h2><div class="st-bars">${st.perMonth.map((n, k) => `<span style="--h:${Math.round((n / Math.max(1, ...st.perMonth)) * 100)}%" class="${k === st.favMonth ? 'on' : ''}"><i></i><small>${MONTHS[k].slice(0, 1)}</small></span>`).join('')}</div></div>` : '',
    st.best ? `<div class="st-page"><p class="st-kicker">Euer schönstes Date</p>${photoList(st.best.d)[0] ? `<div class="st-pola">${photoImg(photoList(st.best.d)[0])}<small>${fmtShort(st.best.d.date)}</small></div>` : ''}<h2>${esc(st.best.plan.title ?? '')}</h2><p class="st-sub">${'♥'.repeat(Math.round(avgRating(st.best.d)))}</p></div>` : '',
    st.topCat ? `<div class="st-page"><p class="st-kicker">Ihr seid</p><h2>${CAT_WORDS[st.topCat[0]][0]}</h2><p class="st-sub">${st.topCat[1]}× ${CAT_WORDS[st.topCat[0]][1]}</p></div>` : '',
    showMoney ? `<div class="st-page"><p class="st-kicker">Investiert in euch</p><p class="st-num" data-count="${Math.round(st.spent)}" data-suffix=" €">0</p></div>` : '',
    st.photosAll.length ? `<div class="st-page"><p class="st-kicker">Eure Momente</p><div class="st-wall n${Math.min(9, st.photosAll.length)}">${st.photosAll.slice(0, 9).map((ph, k) => `<figure style="--d:${k * 90}ms">${photoImg(ph)}</figure>`).join('')}</div></div>` : '',
    st.memories.length ? `<div class="st-page st-mem">${st.memories.slice(0, 5).map((m, k) => quoteHTML(m, 'p', '', `style="--d:${k * 900}ms"`)).join('')}</div>` : '',
    (() => {
      const log = L().milestoneLog ?? {};
      const hits = Object.entries(log).filter(([, iso]) => iso.startsWith(String(year))).map(([k]) => (k === 'jahr1' ? 'Ein Jahr Datewell' : `Euer ${k.slice(1)}. Date`));
      return hits.length ? `<div class="st-page"><p class="st-kicker">Eure Meilensteine</p>${hits.map((h) => `<h2>${esc(h)}</h2>`).join('')}</div>` : '';
    })(),
    `<div class="st-page st-end">${ringsSVG('big')}<h1>Auf das nächste Jahr.</h1><div class="st-btns" data-st-keep><button type="button" class="btn" id="st-pdf">Als PDF</button><button type="button" class="btn primary" id="st-img">Bild teilen</button></div></div>`,
  ].filter(Boolean);
  document.querySelector('.story')?.remove();
  const el = document.createElement('div');
  el.className = `story ${calmMotion() ? 'calm' : ''}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', `Euer Jahr ${year}`);
  el.innerHTML = `
    <div class="st-bars-top">${pages.map(() => '<span><i></i></span>').join('')}</div>
    <button type="button" class="st-close" aria-label="Schließen" data-st-keep>${icon('x')}</button>
    <div class="st-stage"></div>`;
  document.body.append(el);
  document.body.classList.add('story-open');
  let k = 0;
  let timer = null;
  const auto = !calmMotion();
  const show = (n) => {
    k = Math.max(0, Math.min(pages.length - 1, n));
    const stage = el.querySelector('.st-stage');
    stage.innerHTML = pages[k];
    photos.hydratePhotos(stage);
    el.querySelectorAll('.st-bars-top span').forEach((b, i) => {
      b.classList.toggle('done', i < k);
      b.classList.toggle('now', i === k);
    });
    // Zahlen zählen hoch
    stage.querySelectorAll('[data-count]').forEach((n2) => {
      const to = Number(n2.dataset.count);
      const suf = n2.dataset.suffix ?? '';
      if (calmMotion()) return (n2.textContent = to.toLocaleString('de-DE') + suf);
      const t0 = performance.now();
      const step = (t) => {
        const p = Math.min(1, (t - t0) / 1100);
        n2.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString('de-DE') + suf;
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    stage.querySelector('#st-pdf')?.addEventListener('click', () => {
      close();
      go('rueckblick', String(year));
      setTimeout(() => $('#print')?.click(), 400);
    });
    stage.querySelector('#st-img')?.addEventListener('click', (e) => withBusy(e.currentTarget, () => shareStoryImage(year, st)));
    clearTimeout(timer);
    if (auto && k < pages.length - 1) timer = setTimeout(() => show(k + 1), 6000);
  };
  const close = () => {
    clearTimeout(timer);
    el.classList.add('out');
    document.body.classList.remove('story-open');
    setTimeout(() => el.remove(), 300);
  };
  el.addEventListener('click', (e) => {
    if (e.target.closest('.st-close')) return close();
    if (e.target.closest('[data-st-keep]')) return;
    const x = e.clientX / window.innerWidth;
    show(x < 0.33 ? k - 1 : k + 1);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') show(k + 1);
    if (e.key === 'ArrowLeft') show(k - 1);
  });
  show(0);
}

/** Bild im Story-Format (9:16) – Zahlen, Logo, „It's date o'clock“, keine privaten Fotos. */
async function shareStoryImage(year, st) {
  await document.fonts?.ready;
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1920;
  const g = c.getContext('2d');
  g.fillStyle = '#4D0E12';
  g.fillRect(0, 0, 1080, 1920);
  g.strokeStyle = '#F4EEE3';
  g.lineWidth = 9;
  for (const x of [490, 590]) {
    g.beginPath();
    g.arc(x, 380, 92, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = '#F4EEE3';
  g.textAlign = 'center';
  g.font = '400 150px Gloock, Georgia, serif';
  g.fillText(String(year), 540, 700);
  g.font = '84px "Pinyon Script", cursive';
  g.fillText('Euer Jahr.', 540, 790);
  const rows = [[st.entries.length, st.entries.length === 1 ? 'Date zu zweit' : 'Dates zu zweit'], st.km > 0 ? [st.km, 'Kilometer gemeinsam'] : null, st.entries.length >= 2 ? [MONTHS[st.favMonth], 'Lieblingsmonat'] : null].filter(Boolean);
  rows.forEach(([v, l], i) => {
    const y = 1000 + i * 230;
    g.font = '400 120px Gloock, Georgia, serif';
    g.fillText(typeof v === 'number' ? v.toLocaleString('de-DE') : v, 540, y);
    g.font = '400 40px "DM Sans", system-ui, sans-serif';
    g.fillText(l, 540, y + 60);
  });
  g.font = '72px "Pinyon Script", cursive';
  g.fillText('It’s date o’clock', 540, 1740);
  g.font = '400 44px Gloock, Georgia, serif';
  g.fillText('Datewell', 540, 1820);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const file = new File([blob], `datewell-${year}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: `Unser Jahr ${year}` }).catch(() => {});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function yearDates(year) {
  const t = isoDate(today());
  return S().dates
    .filter((d) => d.date.startsWith(String(year)) && d.date <= t && !isHiddenFromMe(d))
    .map((d) => ({ d, plan: fullPlan(d) ?? d }))
    .sort((a, b) => a.d.date.localeCompare(b.d.date));
}

function bookYears() {
  const ys = new Set(S().dates.filter((d) => d.date <= isoDate(today())).map((d) => Number(d.date.slice(0, 4))));
  ys.add(today().getFullYear());
  return [...ys].sort((a, b) => b - a);
}

const avgRating = (d) => {
  const v = Object.values(d.ratings ?? {}).filter(Boolean);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
};

function photoLayout(list) {
  if (!list.length) return '';
  const shown = list.slice(0, 4);
  return `<div class="page-photos n${shown.length}">${shown.map((ph) => `<figure class="photo">${photoImg(ph)}</figure>`).join('')}</div>`;
}

RENDER.rueckblick = (param) => {
  const year = Number(param) || bookYears()[0];
  const entries = yearDates(year);
  const names = `${nameOf('a')} & ${nameOf('b')}`;
  const allPhotos = entries.flatMap(({ d }) => photoList(d));
  const cover = [...allPhotos].sort(() => 0.5 - Math.random()).slice(0, 4);
  const hours = Math.round(entries.reduce((a, { plan }) => a + (plan.duration ?? 0), 0) / 60);
  const moodCount = {};
  entries.forEach(({ plan }) => (plan.moods ?? []).forEach((m) => (moodCount[m] = (moodCount[m] ?? 0) + 1)));
  const favMood = Object.entries(moodCount).sort((a, b) => b[1] - a[1])[0]?.[0];
  const best = [...entries].sort((a, b) => avgRating(b.d) - avgRating(a.d))[0];
  const places = new Set(entries.flatMap(({ plan }) => (plan.steps ?? []).filter((s) => s.place).map((s) => s.place.name)));
  const months = new Set(entries.map(({ d }) => d.date.slice(5, 7)));
  const planned = { a: 0, b: 0, both: 0 };
  let surprises = 0;
  for (const { d } of entries) {
    if (d.plannedBy in planned) planned[d.plannedBy]++;
    if (d.surprise || d.revealed) surprises++;
  }
  const maxPlanned = Math.max(1, planned.a, planned.b, planned.both);
  const canPrint = !store.inArtifact();

  const datePage = ({ d, plan }, i) => {
    const list = photoList(d);
    const r = avgRating(d);
    const stops = [...new Set((plan.steps ?? []).map((s) => s.place?.name ?? s.title).filter((x) => x && x !== plan.title))].slice(0, 4);
    return `
      <section class="page date-page ${list.length ? '' : 'nophoto'}">
        <header class="page-head">
          <span class="page-month">${MONTHS[Number(d.date.slice(5, 7)) - 1]}</span>
          <span class="page-no">${String(i + 1).padStart(2, '0')}</span>
        </header>
        ${photoLayout(list)}
        <div class="page-text">
          <h2>${esc(plan.title ?? 'Unser Date')}</h2>
          <p class="page-meta">${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}${stops.length ? ` · ${stops.map(esc).join(' → ')}` : ''}</p>
          ${d.memory ? `<blockquote>${esc(d.memory)}</blockquote>` : ''}
          ${r ? `<p class="page-hearts" aria-label="${r.toFixed(1)} von 5">${'♥'.repeat(Math.round(r))}<span>${'♥'.repeat(5 - Math.round(r))}</span></p>` : ''}
        </div>
      </section>`;
  };

  root.innerHTML = `
    ${topbar({ title: 'Jahresrückblick', sub: 'Euer Fotobuch mit allen Dates des Jahres.', back: ['dates', '', 'Unsere Dates'], actions: entries.length ? `<button type="button" class="share-btn" id="book-share" aria-label="Teilen oder als PDF speichern">${icon('share')}</button>` : '' })}
    ${bookYears().length > 1 ? `<div class="year-pick no-print">${chips('year', bookYears().map((y) => [y, String(y)]), year)}</div>` : ''}
    ${FE2 && entries.length && storyAvailable(year) ? `<button type="button" class="story-entry no-print" id="story-open">${ringsSVG()}<span><strong>Euer Jahr ansehen</strong><small>${year} als Story</small></span>${icon('right')}</button>` : ''}

    ${!entries.length ? `<div class="empty"><p>Für ${year} gibt es noch keine vergangenen Dates. Euer Buch füllt sich mit jedem Date.</p></div>` : `
    <div class="book" id="book">
      <section class="page cover">
        ${!FE2 ? `<div class="cover-collage n${cover.length}">${cover.map((ph) => `<figure class="photo">${photoImg(ph)}</figure>`).join('')}</div>`
    : cover.length ? `<div class="cover-stack">${cover.slice(0, 3).map((ph, i) => `<figure class="photo" style="--r:${[-6, 5, -2][i]}deg;--x:${[-18, 16, 0][i]}%">${photoImg(ph)}</figure>`).join('')}</div>`
      : `<div class="cover-rings" aria-hidden="true">${ringsSVG()}</div>`}
        <div class="cover-text">
          <span class="cover-brand">Datewell</span>
          <h1>${year}</h1>
          <p class="cover-names">${esc(names)}</p>
          <p class="cover-tag">For the moments that matter.</p>
        </div>
      </section>

      <section class="page stats-page">
        <h2>Euer Jahr in Zahlen</h2>
        <div class="stat-grid">
          <div><strong>${entries.length}</strong><span>${entries.length === 1 ? 'Date' : 'Dates'}</span></div>
          <div><strong>${hours}</strong><span>${hours === 1 ? 'Stunde' : 'Stunden'} zu zweit</span></div>
          <div><strong>${months.size}</strong><span>${months.size === 1 ? 'Monat' : 'Monate'} mit Dates</span></div>
          <div><strong>${places.size || allPhotos.length}</strong><span>${places.size ? 'besondere Orte' : 'Fotos'}</span></div>
        </div>
        ${favMood ? `<p class="stat-line">Eure Lieblingsstimmung: <strong>${esc(moodLabel(favMood))}</strong></p>` : ''}
        <div class="who-planned">
          <span class="kicker">Wer hat geplant?</span>
          ${[['a', nameOf('a')], ['b', nameOf('b')], ['both', 'Zusammen']].map(([k, label]) => `
            <div class="wp-row"><span>${esc(label)}</span><span class="wp-bar"><span style="width:${Math.round((planned[k] / maxPlanned) * 100)}%"></span></span><strong>${planned[k]}</strong></div>`).join('')}
          ${surprises ? `<p class="stat-line">${surprises === 1 ? 'Eine Überraschung' : `${surprises} Überraschungen`} gab es dieses Jahr.</p>` : ''}
          ${entries.length >= 3 ? `<p class="stat-line">${planned.a === planned.b ? 'Ihr habt gleich oft geplant.' : `${esc(nameOf(planned.a > planned.b ? 'a' : 'b'))} hat öfter geplant.`}</p>` : ''}
        </div>
        ${best && avgRating(best.d) ? `<p class="stat-line">Euer Highlight: <strong>${esc(best.plan.title)}</strong> im ${MONTHS[Number(best.d.date.slice(5, 7)) - 1]}</p>` : ''}
      </section>

      ${entries.map(datePage).join('')}

      <section class="page end-page">
        <p class="end-big">${entries.length === 1 ? 'Ein Date' : `${entries.length} Dates`}.<br>Unzählige Lieblingsmomente.</p>
        <p class="cover-tag">Datewell · For the moments that matter.</p>
      </section>
    </div>
    ${FE2 && S().expenses.length ? `<label class="switch no-print"><input type="checkbox" id="story-money" ${S().settings.storyMoney !== false ? 'checked' : ''}><span>Ausgaben in der Story zeigen</span></label>` : ''}
    <div class="no-print book-save">
      ${canPrint ? `<button class="btn primary" id="print">${icon('download')}Als PDF speichern</button>
      <details class="howto"><summary>So geht’s</summary><p class="muted small">Im Druckdialog „Als PDF sichern“ wählen. Auf dem iPhone: Teilen → Drucken → mit zwei Fingern auf die Vorschau aufziehen → Teilen.</p></details>` : '<p class="muted small">Als PDF speichern geht in der Webseiten-Version.</p>'}
      ${allPhotos.length ? '' : '<p class="muted small book-tip">Tipp: Ladet Fotos zu euren Dates hoch, dann wird das Buch noch schöner.</p>'}
    </div>`}`;

  bindBack();
  bindChips(root, 'year', (v) => go('rueckblick', v));
  const book = $('#book');
  if (book) photos.hydratePhotos(book);
  // Oben rechts: teilen (Link) – sonst direkt als PDF speichern
  $('#story-open')?.addEventListener('click', () => openStory(year));
  $('#story-money')?.addEventListener('change', (e) => store.update((st) => (st.settings.storyMoney = e.target.checked)));
  $('#book-share')?.addEventListener('click', async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: `Unser Jahr ${year} – Datewell`, url: location.href });
        return;
      } catch {
        return;
      }
    }
    $('#print')?.click();
  });
  $('#print')?.addEventListener('click', async (e) => {
    await withBusy(e.currentTarget, async () => {
      await photos.hydratePhotos(book);
      await Promise.all([...book.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    });
    window.print();
  });
};

/* ================================================================ 6. Unsere Dates */


/* ================================================================ Unsere Dates als Erinnerungsalbum (Vorschau ?ds2) */

/** Orte eines Dates (für Karte und Wege) – nichts verraten, solange es eine Überraschung ist */
function datePlaces(d) {
  if (isHiddenFromMe(d)) return [];
  const plan = fullPlan(d);
  return (plan?.steps ?? []).map((x) => x.place).filter((pl) => pl?.lat != null && pl?.lon != null);
}
/** Gemeinsame Wege in km: von zuhause über alle Orte und zurück (nur, wenn Orte bekannt sind) */
function dateKm(d) {
  const pts = datePlaces(d);
  if (!pts.length) return 0;
  const home = S().settings.geo;
  const route = home?.lat != null ? [home, ...pts, home] : pts;
  let km = 0;
  for (let i = 1; i < route.length; i++) km += distanceKm(route[i - 1], route[i]);
  return km;
}
const alRot = (id) => {
  const h = [...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 17);
  return (h % 2 ? -2 : 1.5) + ((h % 7) - 3) / 10;
};
/** Zitat: bis 8 Wörter als Zierzeile (Pinyon), länger als ruhiger Text (Gloock gerade, ohne Anführungszeichen) */
const quoteHTML = (text, tag = 'p', cls = '', attrs = '') => {
  const t = String(text ?? '').trim();
  const short = t.split(/\s+/).length <= 8;
  return `<${tag} class="${cls} ${short ? 'q-script' : 'q-long'}" ${attrs}>${short ? `„${esc(t)}“` : esc(t)}</${tag}>`;
};
const dateIsPast = (d) => d.date < isoDate(today()) || dateIsOver(d);

async function addPhotosTo(dateId, files) {
  const d = S().dates.find((x) => x.id === dateId);
  if (!d || !files.length) return;
  let done = 0;
  toast('Foto wird gespeichert …');
  for (const file of files.slice(0, 12)) {
    try {
      const ph = await photos.savePhoto(file, { dateId, isPublic: false, by: myRole() });
      store.update((st) => {
        const x = st.dates.find((y) => y.id === dateId);
        if (x) x.photos = { ...(x.photos ?? {}), [ph.id]: ph };
      });
      done++;
      if (photoDefault() === 'public' && !ph.local) requestConsent({ kind: 'photo', dateId, phIds: [ph.id], title: dateTitle(d) });
    } catch (err) {
      toast(err.message);
    }
  }
  if (done) toast(done === 1 ? 'Foto eingeklebt' : `${done} Fotos eingeklebt`);
  render();
}

function albumYearCard(year, { collage = true } = {}) {
  const list = S().dates.filter((d) => d.date.startsWith(String(year)) && dateIsPast(d) && !d.failed);
  const pics = list.flatMap((d) => photoList(d)).slice(0, 4);
  const tiles = collage ? [...pics.map((ph) => `<span class="al-yc-ph">${photoImg(ph)}</span>`), ...Array.from({ length: Math.max(0, 4 - pics.length) }, () => '<span class="al-yc-ph empty"></span>')].join('') : '';
  const story = storyAvailable(year);
  return `
    <button type="button" class="al-year" data-al-year="${year}" data-story="${story ? 1 : 0}">
      ${collage ? `<span class="al-yc">${tiles}</span>` : ''}
      <span class="al-yc-t"><strong>Euer Jahr ${year}</strong><small>${story ? 'Jetzt ansehen · als Story' : 'Euer Fotobuch ansehen'}</small></span>
      ${icon('right')}
    </button>`;
}

function albumNextHTML(upcoming) {
  if (!upcoming.length) {
    const pool = session.fe2Pool?.length ? session.fe2Pool : allIdeas().filter((i) => (i.times ?? []).includes('abend') && !i.booking && ideaAvailable(i));
    const pick = pool.length ? pool[(session.fe2Pick ?? daysBetween(new Date(2026, 0, 1), today())) % pool.length] : null;
    if (!pick) return `<div class="al-none"><p class="muted">Noch nichts geplant.</p><button class="btn primary" data-go-neu>Date planen</button></div>`;
    favRegistry.set(pick.id, pick);
    return `
      <article class="al-reco">
        ${fe2Img(pick, 'al-reco-img')}
        <div class="grow"><small>Heute Abend für euch</small><strong>${esc(pick.title)}</strong><span class="muted small">${esc([fmtEuro(pick.cost ?? 0), fmtDuration(ideaTotalMin(pick))].join(' · '))}</span></div>
        <button class="btn primary sm" data-feed-plan="${esc(pick.id)}">Planen</button>
      </article>`;
  }
  const [d, ...rest] = upcoming;
  const days = daysBetween(today(), parseISO(d.date));
  const chip = days <= 0 ? 'heute' : days === 1 ? 'morgen' : `noch ${days} Tage`;
  const when = `${fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${esc(d.start)} Uhr`;
  const idea = d.ideaId ? ideaById(d.ideaId) : null;
  const main = lpShows(d) ? `
    <div class="lp-preview">
      ${loveEnvHTML(d)}
      <p class="lp-under"><span><b>Überraschung von ${esc(nameOf(d.plannedBy))}</b> · ${chip}</span><button type="button" class="linkish" data-open-date="${d.id}">Ansehen ›</button></p>
    </div>` : `
    <article class="al-next" data-open-date="${d.id}">
      <div class="al-next-media">${idea ? fe2Img(idea, 'wide') : fe2Ph(dateEmoji(d), 'wide')}<span class="fe2-label">${chip}</span></div>
      <div class="al-next-body">
        <h2>${esc(dateTitle(d))}</h2>
        <p class="fe2-meta">${when}</p>
        <button class="btn" data-prep="${d.id}">Vorbereiten</button>
      </div>
    </article>`;
  return `${main}
    ${rest.length ? `<div class="al-after">${rest.slice(0, 3).map((x, i) => `<button type="button" class="al-after-row" data-open-date="${x.id}"><span>${i === 0 ? 'Danach' : 'Später'}: <b>${esc(isHiddenFromMe(x) ? 'Überraschung' : dateTitle(x))}</b></span><small>${esc(fmtShort(x.date))}</small></button>`).join('')}
      ${upcoming.length > 4 ? `<button type="button" class="linkish small" data-al-view="liste">Alle geplanten (${upcoming.length})</button>` : ''}</div>` : ''}`;
}

function urkundeHTML() {
  if (!rewardOpen('urkunde')) return '';
  return `<article class="v2-urkunde"><p class="v2-kicker">Urkunde</p><h2>Unser volles<br>Stickerheft</h2><p class="script">24 von 24 Stickern</p><button type="button" class="btn" data-share-urkunde>${icon('share')}Als Bild teilen</button></article>`;
}
async function shareUrkunde() {
  await document.fonts?.ready;
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1350;
  const g = c.getContext('2d');
  g.fillStyle = '#4D0E12';
  g.fillRect(0, 0, 1080, 1350);
  g.strokeStyle = '#DFB4B5';
  g.lineWidth = 4;
  g.strokeRect(50, 50, 980, 1250);
  g.fillStyle = '#DFB4B5';
  g.textAlign = 'center';
  g.font = '500 34px "DM Sans", sans-serif';
  g.fillText(S().settings.nameA && S().settings.nameB ? `${nameOf('a')} & ${nameOf('b')}`.toUpperCase() : 'DATEWELL', 540, 180);
  g.font = '400 110px Gloock, Georgia, serif';
  g.fillText('UNSER VOLLER', 540, 330);
  g.fillText('DATE-PASS', 540, 450);
  g.fillStyle = '#F4EEE3';
  g.font = '72px "Pinyon Script", cursive';
  g.fillText('24 von 24 Stickern', 540, 560);
  const cols = ['#71774B', '#85383E', '#F5EFC6', '#DFB4B5', '#5C5530', '#F4EEE3'];
  for (let i = 0; i < 24; i++) {
    const x = 200 + (i % 6) * 136;
    const y = 680 + Math.floor(i / 6) * 136;
    g.beginPath();
    g.arc(x, y, 48, 0, Math.PI * 2);
    g.fillStyle = cols[i % cols.length];
    g.fill();
  }
  g.fillStyle = '#F4EEE3';
  g.font = '400 40px Gloock, Georgia, serif';
  g.fillText('Datewell', 540, 1260);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const file = new File([blob], 'datewell-date-pass.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: 'Unser volles Stickerheft' }).catch(() => {});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
/** Leerer Zustand: Bogenfläche mit großem Liniensymbol, Titel, Pinyon-Zeile, kurzer Text, ein klarer Knopf */
function emptyArch({ tone = 'butter', ic = 'heart', art = '', title, line = '', text = '', btn = '' }) {
  return `
    <div class="ea">
      ${art || `<div class="ea-arch ea-${tone}" aria-hidden="true">${icon(ic)}</div>`}
      <h2 class="ea-title">${esc(title)}</h2>
      ${line ? `<p class="ea-line script">${esc(line)}</p>` : ''}
      ${text ? `<p class="ea-text">${text}</p>` : ''}
      ${btn ? `<div class="ea-btns">${btn}</div>` : ''}
    </div>`;
}
const emptyStripArt = () => `<div class="ea-strip" aria-hidden="true"><i class="tape"></i>${'<span>+</span>'.repeat(3)}</div>`;

function albumHTML(past) {
  const list = past.filter((d) => !d.failed);
  if (!list.length && FE2) return emptyArch({ tone: 'rose', ic: 'camera', title: 'Noch keine Erinnerungen', line: 'die schönsten kommen noch', text: 'Nach eurem ersten Date klebt ihr hier das erste Foto ein.', btn: '<button class="btn primary" data-go-neu>Date planen</button>' });
  if (!list.length) {
    return `<div class="al-empty"><div class="al-pola dashed"><p>Hier entsteht euer Album.</p><small>Nach eurem ersten Date klebt ihr hier das erste Foto ein.</small></div><button class="btn primary" data-go-neu>Date planen</button></div>`;
  }
  const months = new Map();
  for (const d of list) {
    const k = d.date.slice(0, 7);
    if (!months.has(k)) months.set(k, []);
    months.get(k).push(d);
  }
  const tile = (d) => {
    const ph = photoList(d)[0];
    const r = avgRating(d);
    return `
      <div class="al-pola ${look().frame === 'briefmarke' ? 'stamp' : ''}" style="--rot:${alRot(d.id).toFixed(1)}deg">
        ${ph ? `<button type="button" class="al-pic" data-open-date="${d.id}" aria-label="${esc(dateTitle(d))} öffnen">${photoImg(ph)}</button>`
          : `<label class="al-pic add">${icon('camera')}<span>Foto hinzufügen</span><input type="file" accept="image/*" multiple hidden data-al-add="${d.id}"></label>`}
        <button type="button" class="al-cap" data-open-date="${d.id}">
          <strong>${esc(dateTitle(d))}</strong>
          <small>${esc(fmtDate(d.date, { day: 'numeric', month: 'short' }))} · ${r ? `<span class="al-heart">♥ ${r.toFixed(1).replace('.', ',')}</span>` : '<span class="al-rate" data-al-rate="1">bewerten</span>'}</small>
        </button>
      </div>`;
  };
  return [...months].map(([k, ds]) => {
    const withMem = ds.filter((d) => d.memory?.trim()).sort((a, b) => avgRating(b) - avgRating(a))[0];
    const quote = withMem ? quoteHTML(withMem.memory, 'blockquote', 'al-quote') : '';
    const tiles = ds.map(tile);
    const at = Math.min(2, tiles.length);
    return `
      <section class="al-month">
        <h2 class="al-mlabel">${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}</h2>
        <div class="al-grid">${tiles.slice(0, at).join('')}${quote}${tiles.slice(at).join('')}</div>
      </section>`;
  }).join('');
}

function albumListHTML(upcoming, past) {
  const item = (d, isPast) => {
    const avg = avgRating(d);
    return `
      <button class="date-item ${d.failed ? 'failed' : ''}" data-open-date="${d.id}">
        ${(() => {
    const sym = `<span class="idea-emoji" aria-hidden="true">${glyph(isHiddenFromMe(d) ? '🎁' : dateEmoji(d))}</span>`;
    return isPast && !isHiddenFromMe(d) ? dateStickerHTML(d, sym) : sym;
  })()}
        <span class="grow">
          <strong>${esc(isHiddenFromMe(d) ? 'Überraschung' : dateTitle(d))}</strong>
          <small class="li-info">${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${esc(d.start.replace(/:00$/, ''))} Uhr</small>
          <small class="li-sub">${d.failed ? 'Hat leider nicht geklappt' : esc(plannerLabel(d))}</small>
        </span>
        ${isPast ? (d.failed ? '' : avg ? `<span class="score">${icon('heart')}${avg.toFixed(1).replace('.', ',')}</span>` : '<span class="rate-pill">Bewerten ♥</span>') : icon('right', 'chev')}
      </button>`;
  };
  return `
    ${upcoming.length ? `<p class="al-label">Geplant</p><div class="list-card">${upcoming.map((d) => item(d, false)).join('')}</div>` : ''}
    ${past.length ? `<p class="al-label">Erlebt</p><div class="list-card">${past.map((d) => item(d, true)).join('')}</div>` : FE2 ? emptyArch({ tone: 'butter', ic: 'calendar', title: 'Noch nichts erlebt', line: 'das Beste kommt noch', text: 'Hier sammeln sich eure vergangenen Dates – mit Stickern und Bewertungen.', btn: '<button class="btn primary" data-go-neu>Date planen</button>' }) : '<p class="muted">Hier sammeln sich eure vergangenen Dates.</p>'}`;
}

function drawDatesMap(all) {
  const slot = $('#al-map');
  if (!slot) return;
  loadLeaflet().then((Lf) => {
    if (!document.body.contains(slot)) return;
    const map = Lf.map(slot, { zoomControl: true, scrollWheelZoom: false });
    Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: MAP_ATTR }).addTo(map);
    const pts = [];
    for (const d of all) {
      const pl = datePlaces(d)[0];
      if (!pl) continue;
      const done = dateIsPast(d);
      const ph = photoList(d)[0];
      const mk = Lf.marker([pl.lat, pl.lon], { icon: Lf.divIcon({ className: `al-pin ${done ? 'done' : 'plan'}`, html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), title: dateTitle(d) }).addTo(map);
      mk.bindPopup(`<div class="al-pop">${ph ? photoImg(ph) : ''}<strong>${esc(dateTitle(d))}</strong><small>${esc(fmtShort(d.date))}</small><a href="#" data-pop-open="${d.id}">Öffnen</a></div>`);
      mk.on('popupopen', (e) => {
        const el = e.popup.getElement();
        if (el) photos.hydratePhotos(el);
        el?.querySelector('[data-pop-open]')?.addEventListener('click', (ev) => {
          ev.preventDefault();
          go('date', d.id);
        });
      });
      pts.push([pl.lat, pl.lon]);
    }
    if (pts.length === 1) map.setView(pts[0], 13);
    else if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 });
    else if (S().settings.geo?.lat != null) map.setView([S().settings.geo.lat, S().settings.geo.lon], 11);
    setTimeout(() => map.invalidateSize(), 300);
  }).catch(() => slot.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Die Karte lädt gerade nicht.' })));
}


/** Version 2: geplantes Date als Ticket mit Countdown */
function v2TicketHTML(d, i) {
  const days = daysBetween(today(), parseISO(d.date));
  if (FE2 && lpShows(d)) {
    const chip = days <= 0 ? 'heute' : days === 1 ? 'morgen' : `in ${days} Tagen`;
    return `<div class="lp-preview v2-tk-lp">${loveEnvHTML(d)}<p class="lp-under"><span><b>Überraschung von ${esc(nameOf(d.plannedBy))}</b> · ${chip}</span><button type="button" class="linkish" data-open-date="${d.id}">Ansehen ›</button></p></div>`;
  }
  const hidden = isHiddenFromMe(d);
  const plan = hidden ? null : fullPlan(d);
  const kick = `${fmtDate(d.date, { weekday: 'long' }).toUpperCase()} · ${fmtDate(d.date, { day: 'numeric', month: 'short' }).toUpperCase().replace('.', '')} · ${d.start.replace(/:00$/, '')} UHR`;
  const sub = hidden ? `Umschlag von ${nameOf(d.plannedBy)}` : d.surprise && d.plannedBy === myRole() ? `Deine Überraschung für ${nameOf(other(myRole()))}` : plan?.subtitle || plannerLabel(d);
  const stub = days <= 0 ? '<b>HEUTE</b>' : days === 1 ? '<b class="w">MOR-<br>GEN</b>' : `<b>${String(days).padStart(2, '0')}</b><small>TAGE</small>`;
  return `<button type="button" class="v2-ticket v2-tk" data-open-date="${d.id}" style="--stub: ${i % 2 ? 'var(--butter)' : 'var(--rose)'}">
    <span class="v2-ticket-main"><small class="v2-tk-kick" style="color:${i % 2 ? 'var(--moos)' : 'var(--rosenholz)'}">${esc(kick)}</small><strong>${esc(hidden ? 'Geheimes Date' : dateTitle(d))}${hidden || d.surprise ? ' <span class="v2-env-ico" aria-hidden="true">✉</span>' : ''}</strong><span class="v2-tk-sub">${esc(sub)}</span></span>
    <span class="v2-ticket-stub" style="color:${i % 2 ? 'var(--moos)' : 'var(--wein)'}">${stub}</span>
  </button>`;
}

/** Version 2: Kopf von „Unsere Dates“ – gleich bei allen Filtern */
function datesHeadHTML(compact = false) {
  const s = S();
  const upcoming = s.dates.filter((d) => !dateIsPast(d) && !d.failed);
  const lived = s.dates.filter((d) => dateIsPast(d) && !d.failed);
  const first = [...lived].sort((a, b) => a.date.localeCompare(b.date))[0];
  const km = Math.round(lived.reduce((a, d) => a + dateKm(d), 0));
  const since = first ? `seit ${MONTHS[Number(first.date.slice(5, 7)) - 1]}${first.date.slice(0, 4) !== String(today().getFullYear()) ? ` ${first.date.slice(0, 4)}` : ''}` : '';
  const stats = lived.length ? `${lived.length} ${lived.length === 1 ? 'Date' : 'Dates'}${since ? ` ${since}` : ''}` : '';
  void km;
  const stamps = passStamps().filter((x) => x.got).length;
  const names = s.settings.nameA && s.settings.nameB ? `${nameOf('a')} & ${nameOf('b')}` : 'Zeit zu zweit';
  setThemeColor('#383C23');
  if (compact) return `
    <header class="v2-dhead v2-dhead-sm v2-wave" style="--wave: var(--seetang)">
      <div class="v2-dhead-top"><h1>Unsere Dates</h1>
        <div class="al-head-btns"><button type="button" class="v2-round" data-go-cal aria-label="Kalender">${icon('calendar')}</button><button type="button" class="v2-round" data-go-own aria-label="Eigenes Date eintragen">${icon('plus')}</button></div></div>
      <div class="v2-dstats">
        <span class="a"><b>${lived.length}</b> erlebt</span><button type="button" class="b" data-go-pass><b>${stamps}</b> Sticker</button><span class="c"><b>${upcoming.length}</b> geplant</span>
      </div>
    </header>`;
  return `
    <header class="v2-dhead v2-wave" style="--wave: var(--seetang)">
      <div class="v2-dhead-top"><p class="v2-kicker">${esc(names.toUpperCase())}</p>
        <div class="al-head-btns"><button type="button" class="v2-round" data-go-cal aria-label="Kalender">${icon('calendar')}</button><button type="button" class="v2-round" data-go-own aria-label="Eigenes Date eintragen">${icon('plus')}</button></div></div>
      <h1>Unsere<br>Dates</h1>
      <div class="v2-dstats">
        <span class="a"><b>${lived.length}</b> erlebt</span><button type="button" class="b" data-go-pass><b>${stamps}</b> Sticker</button><span class="c"><b>${upcoming.length}</b> geplant</span>
      </div>
      ${stats ? `<p class="v2-dkm">${esc(stats)}</p>` : ''}
    </header>`;
}
function bindDatesHead() {
  on('[data-go-cal]', 'click', () => go('kalender'));
  on('[data-go-own]', 'click', () => go('eigen'));
  on('[data-go-pass]', 'click', () => go('pass'));
}

function renderDatesAlbum() {
  const s = S();
  if (session.datesView === 'liste') session.datesView = 'erlebt';
  const view = session.datesView ?? 'geplant';
  const upcoming = s.dates.filter((d) => !dateIsPast(d) && !d.failed).sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
  const past = s.dates.filter((d) => dateIsPast(d) || d.failed).sort((x, y) => (y.date + y.start).localeCompare(x.date + x.start));
  const lived = past.filter((d) => !d.failed);
  // Jahresrückblick: 1. Dezember bis 15. Januar oben, sonst unten
  const t = today();
  const season = t.getMonth() === 11 || (t.getMonth() === 0 && t.getDate() <= 15);
  const seasonYear = t.getMonth() === 0 ? t.getFullYear() - 1 : t.getFullYear();
  const years = [...new Set(lived.map((d) => Number(d.date.slice(0, 4))))].sort((a, b) => b - a);
  const top = season && years.includes(seasonYear) ? albumYearCard(seasonYear) : '';
  const bottomYears = years.filter((y) => !(top && y === seasonYear));
  const mapDates = s.dates.filter((d) => !d.failed && !isHiddenFromMe(d));
  const home = mapDates.filter((d) => !datePlaces(d).length).length;
  const VIEWS = [['geplant', 'Geplant'], ['erlebt', 'Erlebt'], ['album', 'Album'], ['streifen', 'Streifen'], ['karte', 'Karte'], ['kosten', 'Kosten']];
  const recent = lived.slice(0, 3);
  root.innerHTML = `
    ${datesHeadHTML(view !== 'geplant')}
    <nav class="v2-filter" role="tablist" aria-label="Ansicht">${VIEWS.map(([k, l]) => `<button role="tab" class="chip" data-al-view="${k}" aria-pressed="${view === k}" aria-selected="${view === k}">${l}</button>`).join('')}</nav>
    ${view === 'geplant' ? `
      <section class="al-sec">${upcoming.length ? upcoming.map(v2TicketHTML).join('') : albumNextHTML([])}</section>
      ${top ? `<section class="al-sec">${top}</section>` : ''}
      ${recent.length ? `<section class="al-sec"><div class="v2-recent-head"><h2 class="v2-h">Zuletzt erlebt</h2><button type="button" class="linkish small" data-al-view="album">Alle ${lived.length}</button></div>
        <div class="v2-recent">${recent.map((d, i) => {
    const ph = photoList(d)[0];
    return ph ? `<button type="button" class="v2-pola" style="--rot:${[-4, 3, -2][i]}deg" data-open-date="${d.id}">${dateStickerHTML(d, '')}${photoImg(ph)}<span class="cap">${esc(dateTitle(d))}</span></button>`
      : `<div class="v2-pola" style="--rot:${[-4, 3, -2][i]}deg">${dateStickerHTML(d, '')}<label class="v2-pola-ph add">${icon('camera')}<span>+ Foto</span><input type="file" accept="image/*" multiple hidden data-al-add="${d.id}"></label><button type="button" class="cap" data-open-date="${d.id}">${esc(dateTitle(d))}</button></div>`;
  }).join('')}</div></section>` : ''}`
    : view === 'erlebt' ? `<section class="al-sec">${albumListHTML([], past)}</section>`
      : view === 'streifen' && !stripsSorted().length ? `<section class="al-sec">${emptyArch({ art: emptyStripArt(), title: 'Euer erster Streifen', line: 'bitte lächeln', text: 'Drei Fotos aus der Mediathek oder direkt mit dem Fotoautomaten.', btn: '<button type="button" class="btn primary" data-strip-start="booth">Fotoautomat</button><button type="button" class="btn" data-strip-start="file">Mediathek</button>' })}</section>`
      : view === 'streifen' ? `<section class="al-sec"><div class="fs-grid">${stripsSorted().map((x) => `<button type="button" class="v2-strip fs-strip mini" data-open-strip="${esc(x.id)}" aria-label="Fotostreifen ansehen">${[0, 1, 2].map((i) => stripCell(x.photos[i])).join('')}${captionHTML(x)}</button>`).join('')}
        <button type="button" class="v2-strip fs-strip mini empty" data-new-strip>${'<span class="fs-cell add"></span>'.repeat(3)}<span class="fs-cap"><b class="fs-add">+ Neuer Streifen</b></span></button></div></section>`
      : view === 'album' ? `
      ${top ? `<section class="al-sec">${top}</section>` : ''}
      ${urkundeHTML()}
      <section class="al-sec al-album">${albumHTML(past)}</section>
      ${bottomYears.length ? `<section class="al-sec"><p class="al-label">Jahresrückblicke</p>${bottomYears.map((y, i) => albumYearCard(y, { collage: i === 0 })).join('')}</section>` : ''}`
        : `<section class="al-sec"><div class="al-map" id="al-map"></div>
        <p class="al-legend"><span><i class="al-dot done"></i>Erlebt</span><span><i class="al-dot plan"></i>Geplant</span></p>
        ${home ? `<p class="muted center">+ ${home} ${home === 1 ? 'Date' : 'Dates'} zuhause</p>` : ''}</section>`}`;

  on('[data-strip-start]', 'click', (_, el) => {
    newStrip();
    $(el.dataset.stripStart === 'booth' ? '#fs-booth' : '#fs-file')?.click();
  });
  on('[data-al-view]', 'click', (_, el) => {
    if (el.dataset.alView === 'kosten') return go('kosten');
    session.datesView = el.dataset.alView;
    render();
    scrollTo(0, 0);
  });
  bindDatesHead();
  on('[data-go-neu]', 'click', () => go('neu'));
  on('[data-open-date]', 'click', (e, el) => {
    if (e.target.closest('[data-prep]')) return;
    const rate = e.target.closest('[data-al-rate]');
    go('date', el.dataset.openDate);
    if (rate) setTimeout(() => $('.panel.rate')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
  });
  on('[data-prep]', 'click', (_, el) => go('date', el.dataset.prep));
  on('[data-feed-plan]', 'click', (_, el) => {
    const idea = favRegistry.get(el.dataset.feedPlan) ?? ideaById(el.dataset.feedPlan);
    if (idea) planIdeaNow(idea, el);
  });
  on('[data-share-urkunde]', 'click', () => shareUrkunde());
  bindHeroStrip();
  hydrateBooth(root);
  on('[data-al-year]', 'click', (_, el) => (el.dataset.story === '1' ? openStory(Number(el.dataset.alYear)) : go('rueckblick', el.dataset.alYear)));
  $$('[data-al-add]').forEach((inp) => inp.addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    addPhotosTo(inp.dataset.alAdd, files);
  }));
  photos.hydratePhotos(root);
  if (view === 'karte') drawDatesMap(mapDates);
}

RENDER.dates = () => {
  if (FE2) return renderDatesAlbum();
  const s = S();
  const t = isoDate(today());
  const upcoming = s.dates.filter((d) => d.date >= t).sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
  const past = s.dates.filter((d) => d.date < t).sort((x, y) => y.date.localeCompare(x.date));

  const item = (d, isPast) => {
    const r = d.ratings ?? {};
    const vals = Object.values(r).filter(Boolean);
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return `
      <button class="date-item" data-open-date="${d.id}">
        <span class="idea-emoji" aria-hidden="true">${glyph(dateEmoji(d))}</span>
        <span class="grow">
          <strong>${esc(dateTitle(d))}</strong>
          <small class="muted">${relDay(d.date) ?? fmtShort(d.date)} · ${d.start} Uhr · ${esc(plannerLabel(d))}${d.archived ? ' · Archiv' : ''}</small>
        </span>
        ${isPast ? (avg ? `<span class="score">${icon('heart')}${avg.toFixed(1).replace('.', ',')}</span>` : '<small class="muted">bewerten</small>') : d.surprise ? `<span class="tag">${icon(isHiddenFromMe(d) ? 'gift' : 'lock')}${isHiddenFromMe(d) ? 'Überraschung' : 'Geheim'}</span>` : icon('right', 'chev')}
      </button>`;
  };

  root.innerHTML = `
    ${topbar({ title: 'Unsere Dates', script: 'eure schönsten Momente', actions: `<button type="button" class="share-btn" data-go-cal aria-label="Kalender">${icon('calendar')}</button>` })}
    ${datesTabs('dates')}
    ${past.length ? `<button class="book-teaser" data-go-book>${icon('book')}<span class="grow"><strong>Jahresrückblick ${today().getFullYear()}</strong><br><small class="muted">Euer Fotobuch mit allen Dates</small></span>${icon('right')}</button>`
      : upcoming.length ? `<div class="book-teaser waiting" aria-disabled="true">${icon('book')}<span class="grow"><strong>Jahresrückblick ${today().getFullYear()}</strong><br><small class="muted">Füllt sich mit eurem ersten Date</small></span></div>` : ''}
    <section class="stack">
      <div class="row between"><h2 class="section-title">Geplant</h2><button type="button" class="btn sm soft" data-go-own>${icon('plus')}Eigenes Date</button></div>
      ${upcoming.length ? `<div class="list-card">${upcoming.map((d) => item(d, false)).join('')}</div>` : `
        <div class="empty"><p>Noch kein Date geplant.</p><div class="row gap center-row"><button class="btn primary" data-go-neu>Date planen</button><button class="btn" data-go-own>Eigenes eintragen</button></div></div>`}
    </section>
    <section class="stack">
      <h2 class="section-title">Erinnerungen</h2>
      ${past.length ? `<div class="list-card">${past.map((d) => item(d, true)).join('')}</div>` : '<p class="muted">Hier sammeln sich eure vergangenen Dates mit euren Bewertungen.</p>'}
    </section>`;
  bindBack();
  bindDatesTabs();
  on('[data-go-book]', 'click', () => go('rueckblick'));
  on('[data-go-cal]', 'click', () => go('kalender'));
  on('[data-go-own]', 'click', () => go('eigen'));
  on('[data-go-neu]', 'click', () => go('neu'));
  on('[data-open-date]', 'click', (_, el) => go('date', el.dataset.openDate));
};

/* ================================================================ Eigenes Date eintragen */

const ownDraft = { stations: [] };
const toMin = (hhmm) => {
  const [h, m] = String(hhmm || '0:0').split(':').map(Number);
  return h * 60 + m;
};


/* ================================================================ Eigenes Date – neues Formular (Vorschau ?ds2)
   Live-Vorschau, Zeitleiste als Herzstück, gleiche Eingabe auch zum Bearbeiten und Anpassen. */

const SYMBOLS = [['🍽️', 'Essen'], ['🍷', 'Bar'], ['☕', 'Café'], ['🎬', 'Kino'], ['🖼️', 'Kunst'], ['🎶', 'Musik'], ['🎭', 'Theater'], ['🎲', 'Spiele'], ['🌿', 'Natur'], ['🥾', 'Berge'], ['🚶', 'Spaziergang'], ['♨️', 'Wellness'], ['🌙', 'Abend'], ['🏠', 'Zuhause'], ['🎄', 'Advent'], ['📸', 'Fotos'], ['🎁', 'Geschenk'], ['📅', 'Allgemein']];
const own2 = { key: null };
const hm = (min) => `${String(Math.floor(((min % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((min % 60) + 60) % 60).padStart(2, '0')}`;

/** Startzustand: neu, Bearbeiten eines Dates oder Vorlage aus dem Planer */
function own2Init(param) {
  if (own2.key === param && own2.d) return own2.d;
  const nowH = new Date().getHours();
  // Standard 19:00; ab 18 Uhr eine halbe Stunde nach jetzt, ab 20:30 lieber morgen um 19:00
  const nowM = nowH * 60 + new Date().getMinutes();
  const late = nowM >= 20 * 60 + 30;
  const baseTime = !late && nowH >= 18 ? hm(Math.ceil((nowM + 30) / 30) * 30) : '19:00';
  let d = { title: '', emoji: '', emojiChosen: false, date: /^\d{4}-\d{2}-\d{2}$/.test(param ?? '') ? param : isoDate(late ? addDays(today(), 1) : today()), stations: [{ k: uid(), time: baseTime, title: '', place: null, note: '' }], end: '', cost: null, surprise: false, openWhen: '2h', hint: '', saveIdea: false, note: '', noteOpen: false, edit: null, base: null };
  const fromPlan = (plan, extra = {}) => {
    const st = (plan.steps ?? []).filter((x) => !x.travel && !/^(anfahrt|weg zu|heimweg|rückfahrt)/i.test(x.title ?? ''));
    return {
      ...d, ...extra, title: plan.title ?? '', emoji: plan.emoji ?? '', emojiChosen: !!plan.emoji && !GENERIC_EMOJI.has(plan.emoji), date: plan.date ?? d.date,
      stations: (st.length ? st : [{ time: plan.start, title: plan.title }]).map((x) => ({ k: uid(), time: x.time || plan.start || '19:00', title: x.title ?? '', place: x.place?.name ? { name: x.place.name, sub: x.place.street ?? '', lat: x.place.lat, lon: x.place.lon, kind: x.place.kind ?? 'ort', category: x.place.category ?? '' } : null, note: x.note ?? '' })),
      end: plan.end ?? '', cost: plan.cost ?? null, note: plan.notes ?? '', noteOpen: !!plan.notes, base: plan,
    };
  };
  if (param?.startsWith('edit:')) {
    const dd = S().dates.find((x) => x.id === param.slice(5));
    const plan = dd ? fullPlan(dd) : null;
    if (plan) d = fromPlan({ ...plan, date: dd.date, start: dd.start, end: dd.end }, { edit: dd.id, surprise: !!dd.surprise, hint: dd.hint ?? '', openWhen: dd.openWhen ?? '2h' });
  } else if (param === 'vorlage' && session.eigenFrom) {
    d = fromPlan(session.eigenFrom);
  }
  own2.key = param;
  own2.d = d;
  return d;
}
function own2Times(d) {
  const st = d.stations;
  const start = st[0]?.time || '19:00';
  const end = d.end || addMinutes(st.at(-1)?.time || start, 90);
  return { start, end };
}
const OWN2_KINDS = [['draussen', 'Draußen', '🌿'], ['drinnen', 'Drinnen', '🏠'], ['essen', 'Essen', '🍽️'], ['kultur', 'Kultur', '🖼️'], ['aktiv', 'Aktiv', '🥾'], ['ueberraschung', 'Überraschung', '🎁']];
function own2Emoji(d) {
  if (d.emojiChosen && d.emoji) return d.emoji;
  return guessOwnEmoji([d.title, ...d.stations.map((x) => x.title)].join(' ')) || OWN2_KINDS.find(([k]) => k === d.kind)?.[2] || '📅';
}
/** Wegzeit zwischen zwei Stationen, wenn beide Orte bekannt sind */
function own2Travel(a, b) {
  if (a?.place?.lat == null || b?.place?.lat == null) return '';
  const km = distanceKm(a.place, b.place);
  if (km < 0.05) return '';
  const t = travelEstimates(km);
  const walk = t.find((x) => x.mode === 'walking');
  const car = t.find((x) => x.mode === 'driving');
  return walk && walk.min <= 25 ? `${walk.min} Min. zu Fuß` : `${car.min} Min. mit dem Auto`;
}
function own2DateChips(d) {
  const t = today();
  const out = [[isoDate(t), 'Heute'], [isoDate(addDays(t, 1)), 'Morgen']];
  for (let i = 2; i < 10 && out.length < 4; i++) {
    const x = addDays(t, i);
    if ([5, 6, 0].includes(x.getDay())) out.push([isoDate(x), `${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][x.getDay()]} ${x.getDate()}.`]);
  }
  const custom = !out.some(([iso]) => iso === d.date);
  return `<div class="chips own2-when">${out.map(([iso, l]) => `<button type="button" class="chip" data-o2-date="${iso}" aria-pressed="${d.date === iso}">${l}</button>`).join('')}
    <label class="chip own2-cal ${custom ? 'on' : ''}" aria-pressed="${custom}">${icon('calendar')}${custom ? fmtShort(d.date) : ''}<input type="date" id="o2-date" value="${esc(d.date)}" aria-label="Anderes Datum"></label></div>`;
}
function own2Preview(d) {
  const { start, end } = own2Times(d);
  const w = session.o2wx?.[d.date];
  const cost = d.cost == null ? '' : fmtEuro(d.cost);
  return `
    <div class="own2-prev-in">
      <span class="reco-ico" aria-hidden="true">${glyph(own2Emoji(d))}</span>
      <div class="grow">
        <p class="eyebrow">${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, ''))} · ${esc(start)}–${esc(end)}</p>
        <h2 class="${d.title.trim() ? '' : 'ph'}">${esc(d.title.trim() || 'Euer Date')}</h2>
        <p class="own2-prev-meta">${[w?.known ? `${w.temp != null ? `${w.temp}° · ` : ''}${esc(w.label ?? '')}` : '', cost].filter(Boolean).join(' · ')}</p>
      </div>
      <button type="button" class="linkish small" id="o2-sym">Symbol</button>
    </div>`;
}
function own2Timeline(d) {
  const { end } = own2Times(d);
  return `
    <ol class="own2-tl" id="o2-tl">
      ${d.stations.map((x, i) => `
        ${i > 0 && own2Travel(d.stations[i - 1], x) ? `<li class="own2-way">${icon('route')}${esc(own2Travel(d.stations[i - 1], x))}</li>` : ''}
        <li class="own2-st" data-k="${x.k}">
          <label class="own2-time tap">${esc(x.time)}<input type="time" data-o2-time="${x.k}" value="${esc(x.time)}" aria-label="Uhrzeit ${esc(x.title || 'Station')}"></label>
          <span class="own2-dot" aria-hidden="true"></span>
          <div class="own2-card-wrap">
            <button type="button" class="own2-card" data-o2-st="${x.k}">
              <strong class="${x.title.trim() ? '' : 'ph'}">${esc(x.title.trim() || (i === 0 ? 'Was macht ihr zuerst?' : 'Und dann?'))}</strong>
              ${x.place?.name ? `<small>${icon('pin')}${esc(x.place.name)}</small>` : ''}
              ${x.note ? `<small class="muted">${esc(x.note)}</small>` : ''}
            </button>
            ${d.stations.length > 1 ? `<span class="own2-drag" data-o2-drag="${x.k}" aria-label="Verschieben" role="button" tabindex="0"><i class="grip" aria-hidden="true"></i></span>` : ''}
          </div>
        </li>`).join('')}
      <li class="own2-add"><span class="own2-time"></span><span class="own2-dot ghost" aria-hidden="true"></span><button type="button" class="own2-card dashed" id="o2-add">${icon('plus')}Station hinzufügen</button></li>
      <li class="own2-end"><label class="own2-time tap end">${esc(end)}<input type="time" id="o2-endtime" value="${esc(end)}" aria-label="Ende ca."></label><span class="own2-dot end" aria-hidden="true"></span><button type="button" class="own2-endbtn" id="o2-end">Ende ca. ${esc(end)}</button></li>
    </ol>`;
}

function renderEigen2(param) {
  const d = own2Init(param);
  const role = myRole();
  const partner = other(role);
  const canSurprise = !!role && (store.syncInfo().mode !== 'shared' || partnerJoined());
  const pLabel = partnerLabel();
  const line = !partnerJoined() ? `Lade ${esc(pLabel)} ein – dann seht ihr das Date beide.` : d.surprise ? `${esc(nameOf(partner))} bekommt den Umschlag – der Inhalt bleibt geheim.` : `${esc(nameOf(partner))} bekommt Bescheid.`;
  const costs = [[0, 'kostenlos'], [30, '~30 €'], [60, '~60 €'], [100, '~100 €']];
  const otherCost = d.cost != null && !costs.some(([v]) => v === d.cost);
  const step = d.step ?? 1;
  const HEAD = [['Was habt<br>ihr vor?', d.edit ? 'euer Date' : 'eure eigene Idee'], ['Wann geht’s<br>los?', 'Tag und Ablauf'], ['Fast<br>geschafft', 'die letzten Details']][step - 1];
  const NEXT = ['Weiter zu Tag & Uhrzeit', 'Weiter zu Kosten & Details'];
  root.innerHTML = `
    <header class="v2-wiz">
      <div class="v2-wiz-top"><button type="button" class="v2-wiz-x" id="o2-close" aria-label="Schließen">${icon('x')}</button><span>Schritt ${step} von 3</span><span class="v2-wiz-sp"></span></div>
      <div class="v2-wiz-bar">${[1, 2, 3].map((n) => `<i class="${n <= step ? 'on' : ''}"></i>`).join('')}</div>
      <h1>${HEAD[0]}</h1>
      <p class="script">${HEAD[1]}</p>
    </header>
    ${step === 1 ? `
    <label class="v2-field"><span class="v2-kicker">Name des Dates</span><input class="v2-line big" id="o2-title" maxlength="60" placeholder="z. B. Konzert und Dinner" value="${esc(d.title)}"></label>
    <div class="v2-field"><span class="v2-kicker">Welche Art?</span>
      <div class="v2-kinds">${OWN2_KINDS.map(([k, l]) => `<button type="button" class="chip" data-o2-kind="${k}" aria-pressed="${d.kind === k}">${l}</button>`).join('')}</div></div>
    <label class="v2-field"><span class="v2-kicker">Notiz (optional)</span><textarea class="v2-line" id="o2-note" rows="1" maxlength="300" placeholder="z. B. Tickets liegen in der Mail">${esc(d.note)}</textarea></label>`
    : step === 2 ? `
    <section class="own2-sec"><span class="v2-kicker">Tag</span>${own2DateChips(d)}
      <label class="own2-start">${icon('clock')}<span>Beginn</span><b>${esc(d.stations[0]?.time ?? '19:00')} Uhr</b><small>ändern</small><input type="time" id="o2-start" value="${esc(d.stations[0]?.time ?? '19:00')}" aria-label="Beginn"></label>
    </section>
    <section class="own2-sec"><span class="v2-kicker">Ablauf</span>${own2Timeline(d)}</section>`
      : `
    <section class="own2-prev" id="o2-prev">${own2Preview(d)}</section>
    <section class="own2-sec"><span class="v2-kicker">Kosten für euch beide</span>
      <div class="chips">${costs.map(([v, l]) => `<button type="button" class="chip" data-o2-cost="${v}" aria-pressed="${d.cost === v}">${l}</button>`).join('')}<button type="button" class="chip" data-o2-cost="x" aria-pressed="${otherCost}">${otherCost ? fmtEuro(d.cost) : 'Anderer Betrag'}</button></div>
      <input class="v2-line own2-costin" id="o2-cost" inputmode="decimal" placeholder="Betrag in €" value="${otherCost ? esc(String(d.cost)) : ''}" ${otherCost || session.o2costOpen ? '' : 'hidden'}>
    </section>
    <section class="sgroup own2-opts"><div class="sgroup-card">
      ${canSurprise ? toggle('id="o2-surprise"', 'Als Überraschung', d.surprise, { sub: `${esc(nameOf(partner))} sieht einen versiegelten Umschlag.` }) : ''}
      ${d.surprise ? `<div class="own2-sub"><input class="v2-line" id="o2-hint" maxlength="80" placeholder="Hinweis, z. B. Bequeme Schuhe" value="${esc(d.hint)}"><span class="label">Umschlag öffnet sich</span>${chips('o2-open', OPEN_WHEN, d.openWhen)}</div>` : ''}
      ${d.edit ? '' : toggle('id="o2-idea"', 'Auch als Idee merken', d.saveIdea, { sub: 'Dann könnt ihr es später einfach wiederholen.' })}
    </div></section>`}
    <div class="own2-save v2-wiz-save">
      ${step < 3 ? `<button class="btn primary big" id="o2-nextstep">${NEXT[step - 1]}</button>` : `<button class="btn primary big" id="o2-save">${d.edit ? 'Änderungen speichern' : 'Date speichern'}</button>
      <p class="muted small center">${line}</p>`}
      ${step > 1 ? '<button type="button" class="linkish small center" id="o2-backstep">Zurück</button>' : ''}
    </div>`;
  $('#o2-nextstep')?.addEventListener('click', () => {
    if (step === 1 && !d.title.trim()) {
      toast('Wie heißt euer Date?');
      return $('#o2-title')?.focus();
    }
    d.step = step + 1;
    render();
    scrollTo(0, 0);
  });
  $('#o2-backstep')?.addEventListener('click', () => {
    d.step = step - 1;
    render();
    scrollTo(0, 0);
  });
  on('[data-o2-kind]', 'click', (_, el) => {
    d.kind = d.kind === el.dataset.o2Kind ? '' : el.dataset.o2Kind;
    if (d.kind === 'ueberraschung' && canSurprise) d.surprise = true;
    $$('[data-o2-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.o2Kind === d.kind)));
  });
  bindEigen2(d, param);
  // Wetter für Tag und Ort (sobald verfügbar)
  session.o2wx ??= {};
  if (session.o2wx[d.date] === undefined) {
    session.o2wx[d.date] = null;
    const geo = d.stations.find((x) => x.place?.lat != null)?.place ?? discoverCenter();
    if (geo) getWeather(geo, d.date, toMin(d.stations[0].time) >= 17 * 60 ? 'abend' : 'tag').then((w) => {
      session.o2wx[d.date] = w;
      const pv = $('#o2-prev');
      if (pv && current.name === 'eigen') pv.innerHTML = own2Preview(d), $('#o2-sym')?.addEventListener('click', () => own2Symbols(d));
    }).catch(() => {});
  }
}

function own2Symbols(d) {
  openSheet('Symbol', `<div class="sym-grid">${SYMBOLS.map(([e, l]) => `<button type="button" class="sym" data-sym="${e}" aria-pressed="${d.emojiChosen && d.emoji === e}">${glyph(e)}<span>${l}</span></button>`).join('')}</div>
    <button type="button" class="linkish center" data-sym="">Automatisch aus dem Titel</button>`, (sh) => {
    sh.querySelectorAll('[data-sym]').forEach((b) => b.addEventListener('click', () => {
      d.emoji = b.dataset.sym;
      d.emojiChosen = !!b.dataset.sym;
      closeSheet();
      render();
    }));
  });
}

function own2Station(d, k) {
  const x = d.stations.find((y) => y.k === k);
  if (!x) return;
  let picked = x.place;
  openSheet('Station', `
    <div class="field"><label class="label" for="st-time">Uhrzeit</label><input class="input" type="time" id="st-time" value="${esc(x.time)}"></div>
    <div class="field"><label class="label" for="st-title">Was?</label><input class="input" id="st-title" maxlength="60" value="${esc(x.title)}" placeholder="z. B. Aperitif"></div>
    <div class="field"><span class="label">Ort <small class="muted">(optional)</small></span>${locField('st-loc', x.place, 'Ort suchen, z. B. Restaurant oder Adresse')}</div>
    <div class="field"><label class="label" for="st-note">Notiz <small class="muted">(optional)</small></label><input class="input" id="st-note" maxlength="100" value="${esc(x.note)}"></div>
    <button type="button" class="btn primary big" id="st-ok">Fertig</button>
    ${d.stations.length > 1 ? '<button type="button" class="btn ghost danger" id="st-del">Station löschen</button>' : ''}`, (sh) => {
    bindLocField('st-loc', (g) => (picked = g));
    sh.querySelector('#st-title').focus();
    sh.querySelector('#st-ok').addEventListener('click', () => {
      x.time = sh.querySelector('#st-time').value || x.time;
      x.title = sh.querySelector('#st-title').value;
      x.note = sh.querySelector('#st-note').value.trim();
      const typed = sh.querySelector('#st-loc').value.trim();
      x.place = picked && typed === picked.name ? picked : typed ? { name: typed } : null;
      d.stations.sort((a, b) => toMin(a.time) - toMin(b.time));
      closeSheet();
      render();
    });
    sh.querySelector('#st-del')?.addEventListener('click', () => {
      d.stations = d.stations.filter((y) => y.k !== k);
      closeSheet();
      render();
    });
  });
}

function bindEigen2(d, param) {
  const prev = () => {
    const pv = $('#o2-prev');
    if (pv) pv.innerHTML = own2Preview(d);
    $('#o2-sym')?.addEventListener('click', () => own2Symbols(d));
  };
  $('#o2-sym')?.addEventListener('click', () => own2Symbols(d));
  $('#o2-close')?.addEventListener('click', () => {
    own2.key = null;
    if (history.length > 1) history.back();
    else go(d.edit ? 'date' : 'dates', d.edit ?? null, { replace: true });
  });
  $('#o2-title')?.addEventListener('input', (e) => {
    d.title = e.target.value;
    prev();
  });
  on('[data-o2-date]', 'click', (_, el) => {
    d.date = el.dataset.o2Date;
    render();
  });
  // Uhrzeiten direkt antippen (iOS-Rad)
  $('#o2-start')?.addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v || !d.stations[0]) return;
    const delta = toMin(v) - toMin(d.stations[0].time);
    d.stations.forEach((x) => (x.time = addMinutes(x.time, delta)));
    if (d.end) d.end = addMinutes(d.end, delta);
    render();
  });
  $$('[data-o2-time]').forEach((inp) => inp.addEventListener('change', () => {
    const x = d.stations.find((y) => y.k === inp.dataset.o2Time);
    if (!x || !inp.value) return;
    x.time = inp.value;
    d.stations.sort((a, b) => toMin(a.time) - toMin(b.time));
    if (d.end && toMin(d.end) <= toMin(d.stations.at(-1).time)) d.end = '';
    render();
  }));
  $('#o2-endtime')?.addEventListener('change', (e) => {
    if (e.target.value) d.end = e.target.value;
    render();
  });
  $('#o2-date')?.addEventListener('change', (e) => {
    if (e.target.value) d.date = e.target.value;
    render();
  });
  on('[data-o2-st]', 'click', (_, el) => {
    if (el.dataset.swiped) return;
    own2Station(d, el.dataset.o2St);
  });
  $('#o2-add')?.addEventListener('click', () => {
    const last = d.stations.at(-1);
    const k = uid();
    d.stations.push({ k, time: addMinutes(last?.time || '19:00', 90), title: '', place: null, note: '' });
    if (d.end && toMin(d.end) <= toMin(d.stations.at(-1).time)) d.end = '';
    render();
    own2Station(d, k);
  });
  $('#o2-end')?.addEventListener('click', () => {
    openSheet('Ende', `<div class="field"><label class="label" for="en-time">Ende ca.</label><input class="input" type="time" id="en-time" value="${esc(own2Times(d).end)}"></div><button type="button" class="btn primary big" id="en-ok">Fertig</button>`, (sh) => {
      sh.querySelector('#en-ok').addEventListener('click', () => {
        d.end = sh.querySelector('#en-time').value;
        closeSheet();
        render();
      });
    });
  });
  // Wischen nach links: Station löschen
  $$('.own2-card[data-o2-st]').forEach((card) => {
    let x0 = null;
    card.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    card.addEventListener('touchmove', (e) => {
      if (x0 == null || d.stations.length < 2) return;
      const dx = Math.min(0, e.touches[0].clientX - x0);
      card.style.transform = `translateX(${dx}px)`;
      card.classList.toggle('del', dx < -80);
    }, { passive: true });
    card.addEventListener('touchend', (e) => {
      const dx = (e.changedTouches[0]?.clientX ?? x0) - x0;
      x0 = null;
      if (dx < -80 && d.stations.length > 1) {
        card.dataset.swiped = '1';
        d.stations = d.stations.filter((y) => y.k !== card.dataset.o2St);
        toast('Station gelöscht');
        return render();
      }
      card.style.transform = '';
      card.classList.remove('del');
    });
  });
  // Ziehen zum Umsortieren: Inhalte wandern, die Uhrzeiten bleiben an ihrer Stelle
  $$('[data-o2-drag]').forEach((h) => {
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const li = h.closest('.own2-st');
      const items = $$('.own2-st');
      const from = items.indexOf(li);
      const y0 = e.clientY;
      li.classList.add('dragging');
      h.setPointerCapture(e.pointerId);
      const move = (ev) => (li.style.transform = `translateY(${ev.clientY - y0}px)`);
      const up = (ev) => {
        h.removeEventListener('pointermove', move);
        li.classList.remove('dragging');
        li.style.transform = '';
        const rows = items.map((x) => x.getBoundingClientRect());
        const y = ev.clientY;
        let to = rows.findIndex((r) => y < r.top + r.height / 2);
        if (to < 0) to = items.length - 1;
        else if (to > from) to -= 1;
        if (to !== from) {
          const times = d.stations.map((x) => x.time);
          const [it] = d.stations.splice(from, 1);
          d.stations.splice(to, 0, it);
          d.stations.forEach((x, i) => (x.time = times[i]));
          render();
        }
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up, { once: true });
    });
  });
  on('[data-o2-cost]', 'click', (_, el) => {
    if (el.dataset.o2Cost === 'x') {
      session.o2costOpen = true;
      const inp = $('#o2-cost');
      inp.hidden = false;
      inp.focus();
      return;
    }
    d.cost = Number(el.dataset.o2Cost);
    session.o2costOpen = false;
    render();
  });
  $('#o2-cost')?.addEventListener('input', (e) => {
    const v = Number(String(e.target.value).replace(',', '.'));
    d.cost = e.target.value.trim() && Number.isFinite(v) ? Math.max(0, Math.round(v)) : null;
    prev();
  });
  $('#o2-surprise')?.addEventListener('change', (e) => {
    d.surprise = e.target.checked;
    render();
  });
  $('#o2-hint')?.addEventListener('input', (e) => (d.hint = e.target.value));
  bindChips(root, 'o2-open', (v) => (d.openWhen = v));
  $('#o2-idea')?.addEventListener('change', (e) => (d.saveIdea = e.target.checked));
  $('#o2-noteon')?.addEventListener('change', (e) => {
    d.noteOpen = e.target.checked;
    render();
    $('#o2-note')?.focus();
  });
  $('#o2-note')?.addEventListener('input', (e) => {
    d.note = e.target.value;
    d.noteOpen = !!d.note.trim();
  });
  $('#o2-save')?.addEventListener('click', () => own2Save(d, param));
}

function own2Save(d, param) {
  const role = myRole();
  const title = d.title.trim();
  if (!title) {
    toast('Was habt ihr vor?');
    d.step = 1;
    return render();
  }
  const { start, end } = own2Times(d);
  const st = d.stations.map((x, i) => ({ ...x, title: x.title.trim() || (i === 0 ? title : 'Station') }));
  const steps = st.map((x, i) => {
    const nextT = st[i + 1]?.time ?? end;
    let min = toMin(nextT) - toMin(x.time);
    if (min <= 0) min += 24 * 60;
    const place = x.place?.name ? { name: x.place.name, street: x.place.sub ?? '', city: '', lat: x.place.lat ?? null, lon: x.place.lon ?? null, website: '', hours: '', price: '', image: '', category: x.place.category ?? '', kind: x.place.kind ?? 'adresse' } : null;
    const raw = { t: x.title, min, ...(place?.lat != null ? { place } : place ? { q: place.name } : {}) };
    const step = { time: x.time, title: x.title, min, note: x.note ?? '', links: stepLinks(raw, {}, { city: S().settings.city, vegan: S().settings.vegan }) };
    if (place?.lat != null) step.place = place;
    else if (place) step.note = [place.name, x.note].filter(Boolean).join(' · ');
    return step;
  });
  let duration = toMin(end) - toMin(start);
  if (duration <= 0) duration += 24 * 60;
  const base = d.base ?? {};
  const plan = {
    ...base, ideaId: base.ideaId ?? `eigen-${uid()}`, title, subtitle: base.subtitle ?? '', emoji: own2Emoji(d), teaser: base.teaser ?? d.note.trim(), cost: d.cost ?? base.cost ?? 0, duration,
    date: d.date, daytime: toMin(start) >= 17 * 60 ? 'abend' : 'tag', start, end, steps, own: base.own ?? !base.ideaId, todos: base.todos ?? [], recipe: base.recipe ?? null, weather: base.weather ?? null, moods: base.moods ?? [], communityId: base.communityId ?? null, place: base.place ?? '',
    ...(d.noteOpen && d.note.trim() ? { notes: d.note.trim() } : {}),
  };
  if (!(d.noteOpen && d.note.trim())) delete plan.notes;
  const surprise = d.surprise && !!role;
  const openExtra = surprise ? { openWhen: d.openWhen, openAt: openAtFor(plan.date, plan.start, d.openWhen) } : {};
  let id = d.edit;
  store.update((s) => {
    if (d.edit) {
      const x = s.dates.find((y) => y.id === d.edit);
      if (!x) return;
      const keep = { id: x.id, plannedBy: x.plannedBy, createdAt: x.createdAt, ratings: x.ratings ?? {}, photos: x.photos, memory: x.memory, sharedId: x.sharedId, checks: x.checks, coverPhoto: x.coverPhoto, questions: x.questions };
      if (x.surprise && x.plannedBy === role) {
        s.secrets[x.id] = { ...(s.secrets[x.id] ?? {}), ...plan, checks: s.secrets[x.id]?.checks ?? {} };
        Object.assign(x, { date: plan.date, start, end, daytime: plan.daytime, hint: d.hint.trim(), ...openExtra });
      } else {
        for (const k of Object.keys(x)) delete x[k];
        Object.assign(x, plan, Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined)), { surprise: false });
      }
      return;
    }
    id = uid();
    const meta = { id, date: plan.date, start, end, daytime: plan.daytime, plannedBy: role ?? 'both', createdAt: Date.now(), ratings: {} };
    if (surprise) {
      s.dates.push({ ...meta, surprise: true, hint: d.hint.trim(), wear: '', ...openExtra });
      s.secrets[id] = { ...plan, checks: {} };
    } else s.dates.push({ ...plan, ...meta, surprise: false });
    if (meta.plannedBy === 'a' || meta.plannedBy === 'b') s.settings.nextTurn = other(meta.plannedBy);
    if (d.saveIdea) {
      s.ideas.push({ id: plan.ideaId, title, emoji: plan.emoji, teaser: d.note.trim() || 'Euer eigenes Date', place: 'drinnen', cost: plan.cost, reach: 1, times: [plan.daytime], moods: [], custom: true, createdBy: role, createdAt: Date.now(), steps: steps.map((x) => ({ t: x.title, min: x.min, ...(x.place ? { place: x.place } : {}) })), start: { [plan.daytime]: start } });
    }
  });
  nudgePush();
  own2.key = null;
  session.eigenFrom = null;
  // Vorschaukarte gleitet nach oben und wird zur Karte auf der Startseite
  const pv = $('#o2-prev');
  const finish = () => {
    toast(d.edit ? 'Gespeichert' : surprise ? 'Überraschung gespeichert' : 'Date gespeichert');
    go(d.edit ? 'date' : 'start', d.edit ? id : null, { replace: true });
  };
  if (pv && !calmMotion()) {
    pv.classList.add('fly');
    setTimeout(finish, 520);
  } else finish();
}

RENDER.eigen = (param) => {
  if (FE2) return renderEigen2(param);
  const role = myRole();
  const d = ownDraft;
  if (d.key !== param || !d.stations.length) {
    Object.assign(d, {
      key: param,
      title: '',
      emoji: '',
      date: /^\d{4}-\d{2}-\d{2}$/.test(param ?? '') ? param : isoDate(today()),
      start: '19:00',
      end: '',
      cost: '',
      note: '',
      surprise: false,
      hint: '',
      saveIdea: false,
      stations: [{ k: uid(), time: '', text: '', place: null }],
    });
  }
  const canSurprise = !!role && (store.syncInfo().mode !== 'shared' || partnerJoined());
  root.innerHTML = `
    ${topbar({ title: 'Eigenes Date', sub: 'Ihr habt schon etwas vor? Tragt es hier ein.', back: ['dates', '', 'Dates'] })}
    <form class="panel form" id="own-form" novalidate>
      <div class="field"><label class="label" for="o-title">Was habt ihr vor?</label><input class="input" id="o-title" maxlength="60" required placeholder="z. B. Konzert & Dinner" value="${esc(d.title)}"></div>
      <div class="field"><span class="label">Symbol <small class="muted">(optional – sonst passend zum Titel)</small></span>${chips('o-emoji', ['✨', ...EMOJIS.filter((e) => e !== '💡')].slice(0, 12).map((e) => [e, glyph(e)]), d.emoji, 'emoji-chips')}</div>
      <div class="field"><label class="label" for="o-date">Wann?</label><input class="input" type="date" id="o-date" value="${esc(d.date)}"></div>
      <div class="row gap">
        <div class="field grow"><label class="label" for="o-start">Von</label><input class="input" type="time" id="o-start" value="${esc(d.start)}"></div>
        <div class="field grow"><label class="label" for="o-end">Bis <small class="muted">(optional)</small></label><input class="input" type="time" id="o-end" value="${esc(d.end)}"></div>
      </div>

      <div class="field">
        <span class="label">Ablauf <small class="muted">(optional)</small></span>
        <div class="own-stations">
          ${d.stations.map((st, i) => `
            <div class="own-station" data-k="${st.k}">
              <div class="row gap">
                <input class="input own-time" type="time" data-st-time="${st.k}" value="${esc(st.time)}" aria-label="Uhrzeit Station ${i + 1}">
                <input class="input grow" data-st-text="${st.k}" maxlength="60" placeholder="${i === 0 ? 'z. B. Aperitif' : 'z. B. Abendessen'}" value="${esc(st.text)}" aria-label="Station ${i + 1}">
                ${d.stations.length > 1 ? `<button type="button" class="icon-btn small" data-st-del="${st.k}" aria-label="Station entfernen">${icon('x')}</button>` : ''}
              </div>
              ${locField(`o-loc-${st.k}`, st.place, 'Ort (optional), z. B. Restaurant oder Adresse')}
            </div>`).join('')}
        </div>
        <button type="button" class="linkish add-toggle" id="o-add">${icon('plus')}Station</button>
      </div>

      <div class="field"><label class="label" for="o-cost">Kosten ca. für euch beide (€)</label><input class="input" id="o-cost" inputmode="decimal" placeholder="z. B. 60" value="${esc(d.cost)}"></div>
      <div class="field"><label class="label" for="o-note">Notiz <small class="muted">(optional)</small></label><textarea class="input" id="o-note" rows="2" maxlength="300" placeholder="z. B. Tickets liegen in der Mail">${esc(d.note)}</textarea></div>
      ${canSurprise ? `
      <label class="switch"><input type="checkbox" id="o-surprise" ${d.surprise ? 'checked' : ''}><span><strong>Als Überraschung planen</strong><br><small class="muted">${esc(nameOf(other(role)))} sieht nur Tag, Uhrzeit und deinen Hinweis.</small></span></label>
      <div class="field" id="o-hint-field" ${d.surprise ? '' : 'hidden'}><label class="label" for="o-hint">Hinweis</label><input class="input" id="o-hint" maxlength="80" placeholder="z. B. Bequeme Schuhe anziehen" value="${esc(d.hint)}"></div>` : ''}
      ${community.api ? `<label class="switch"><input type="checkbox" id="o-share" ${d.share ? 'checked' : ''}><span><strong>Mit der Community teilen</strong><br><small class="muted">Aus: nur für euch zwei. An: andere Paare sehen Ablauf und Stadt – nie eure Adresse.</small></span></label>` : ''}
      <label class="switch"><input type="checkbox" id="o-idea" ${d.saveIdea ? 'checked' : ''}><span><strong>Auch als Idee merken</strong><br><small class="muted">Dann könnt ihr das Date später einfach wiederholen.</small></span></label>
      <button class="btn primary big" type="submit">${icon('check')}Date speichern</button>
    </form>`;

  bindBack();
  const form = $('#own-form');
  const read = () => {
    d.title = $('#o-title').value;
    d.date = $('#o-date').value;
    d.start = $('#o-start').value;
    d.end = $('#o-end').value;
    d.cost = $('#o-cost').value;
    d.note = $('#o-note').value;
    d.surprise = !!$('#o-surprise')?.checked;
    d.hint = $('#o-hint')?.value ?? '';
    d.saveIdea = $('#o-idea').checked;
    d.share = !!$('#o-share')?.checked;
    for (const st of d.stations) {
      st.time = $(`[data-st-time="${st.k}"]`)?.value ?? st.time;
      st.text = $(`[data-st-text="${st.k}"]`)?.value ?? st.text;
      const typed = $(`#o-loc-${st.k}`)?.value.trim() ?? '';
      if (st.place && typed !== st.place.name) st.place = typed ? { name: typed } : null;
      else if (!st.place && typed) st.place = { name: typed };
    }
  };
  bindChips(form, 'o-emoji', (v) => (d.emoji = v));
  for (const st of d.stations) bindLocField(`o-loc-${st.k}`, (g) => (st.place = { name: g.name, sub: g.sub, lat: g.lat, lon: g.lon, kind: g.gps ? 'adresse' : g.kind ?? 'adresse' }));
  $('#o-surprise')?.addEventListener('change', (e) => ($('#o-hint-field').hidden = !e.target.checked));
  $('#o-add').addEventListener('click', () => {
    read();
    d.stations.push({ k: uid(), time: '', text: '', place: null });
    render();
    $(`[data-st-text="${d.stations.at(-1).k}"]`)?.focus();
  });
  on('[data-st-del]', 'click', (_, el) => {
    read();
    d.stations = d.stations.filter((x) => x.k !== el.dataset.stDel);
    render();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    read();
    const title = d.title.trim();
    if (!title) {
      toast('Was habt ihr vor?');
      return $('#o-title').focus();
    }
    if (!d.date) {
      toast('Bitte ein Datum wählen');
      return $('#o-date').focus();
    }
    const start = d.start || '19:00';
    // Stationen mit Uhrzeiten: fehlende Zeiten im Stundentakt ergänzen
    const filled = d.stations.filter((x) => x.text.trim() || x.place?.name);
    let t = start;
    const timed = (filled.length ? filled : [{ text: title, place: null, time: start }]).map((x, i) => {
      const time = x.time || (i === 0 ? start : addMinutes(t, 60));
      t = time;
      return { ...x, time };
    });
    const endTime = d.end || addMinutes(timed.at(-1).time, timed.length > 1 ? 60 : 120);
    const steps = timed.map((x, i) => {
      const nextT = timed[i + 1]?.time ?? endTime;
      let min = toMin(nextT) - toMin(x.time);
      if (min <= 0) min += 24 * 60;
      const place = x.place?.name ? { name: x.place.name, street: x.place.sub ?? '', city: '', lat: x.place.lat ?? null, lon: x.place.lon ?? null, website: '', hours: '', price: '', image: '', category: '', kind: x.place.kind ?? 'adresse' } : null;
      const raw = { t: x.text.trim() || place?.name || title, min, ...(place?.lat != null ? { place } : place ? { q: place.name } : {}) };
      const step = { time: x.time, title: raw.t, min, note: '', links: stepLinks(raw, {}, { city: S().settings.city, vegan: S().settings.vegan }) };
      if (place?.lat != null) step.place = place;
      else if (place) step.note = place.name;
      return step;
    });
    let duration = toMin(endTime) - toMin(start);
    if (duration <= 0) duration += 24 * 60;
    const cost = Math.max(0, Math.round(Number(String(d.cost).replace(',', '.')) || 0));
    const ideaId = `eigen-${uid()}`;
    const plan = {
      ideaId, title, subtitle: '', emoji: d.emoji || guessOwnEmoji([title, ...steps.map((x) => x.title)].join(' ')) || '📅', teaser: d.note.trim(), place: '', moods: [], communityId: null, cost, duration,
      date: d.date, daytime: toMin(start) >= 17 * 60 ? 'abend' : 'tag', start, end: endTime, steps, recipe: null, todos: [], weather: null, own: true,
      ...(d.note.trim() ? { notes: d.note.trim() } : {}),
    };
    const id = uid();
    const surprise = d.surprise && !!role;
    const meta = { id, date: plan.date, start: plan.start, end: plan.end, daytime: plan.daytime, plannedBy: role ?? 'both', createdAt: Date.now(), ratings: {} };
    store.update((s) => {
      if (surprise) {
        s.dates.push({ ...meta, surprise: true, hint: d.hint.trim(), wear: wearHint(plan.weather, plan.place) });
        s.secrets[id] = { ...plan, checks: {} };
      } else {
        s.dates.push({ ...plan, ...meta, surprise: false });
      }
      if (meta.plannedBy === 'a' || meta.plannedBy === 'b') s.settings.nextTurn = other(meta.plannedBy);
      if (d.saveIdea) {
        s.ideas.push({
          id: ideaId, title, emoji: plan.emoji, teaser: d.note.trim() || 'Euer eigenes Date', place: 'drinnen', cost, reach: 1,
          times: [plan.daytime], moods: [], custom: true, createdBy: role, createdAt: Date.now(),
          steps: steps.map((x) => ({ t: x.title, min: x.min, ...(x.place ? { place: x.place } : {}) })),
          start: { [plan.daytime]: start },
        });
      }
    });
    const share = d.share && !surprise;
    ownDraft.stations = [];
    ownDraft.key = null;
    ownDraft.share = false;
    nudgePush();
    toast(surprise ? 'Überraschung gespeichert' : 'Date gespeichert');
    go('date', id, { replace: true });
    if (share) go('teilen', `date:${id}`);
  });
};

/* ================================================================ 7. Mehr / Einstellungen */

/* --- Einstellungen: Gruppen mit Werten rechts, persönliche Kopfzeile --------------- */

const APP_RELEASE = '1.0';
const SPECIAL_LABEL = (d) => (d.kind === 'geburtstag' ? `Geburtstag ${d.who ? nameOf(d.who) : d.name}` : d.kind === 'standesamt' ? 'Hochzeitstag (Standesamt)' : d.kind === 'hochzeit' ? 'Hochzeitstag' : d.kind === 'verlobung' ? 'Tag der Verlobung' : d.kind === 'hochzeit-geplant' ? 'Eure Hochzeit' : d.name || 'Besonderer Tag');
const ddmm = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
const fmtDayShort = (iso) => (iso?.startsWith('0000') ? ddmm(iso) : `${ddmm(iso)}${iso.slice(0, 4)}`);
/** Tage bis zum nächsten Jahrestag dieses Datums. */
function daysUntil(iso) {
  const n = daysBetween(today(), nextOccurrence(iso.slice(5), today()));
  return n === 0 ? 'heute' : n === 1 ? 'morgen' : `noch ${n} Tage`;
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Eine einzeilige Zeile: Symbol · Bezeichnung · Wert rechts · Pfeil. */
const srow = (attrs, ic, label, value = '', { chevron = true, cls = '' } = {}) => `
  <button type="button" class="srow ${cls}" ${attrs}>
    ${ic ? `<span class="srow-ico">${icon(ic)}</span>` : ''}
    <span class="srow-label">${esc(label)}</span>
    ${value ? `<span class="srow-value">${esc(value)}</span>` : '<span class="srow-value"></span>'}
    ${chevron ? icon('right', 'chev') : ''}
  </button>`;
const sgroup = (title, rows) => `<section class="sgroup">${title ? `<h2 class="sgroup-title">${esc(title)}</h2>` : ''}<div class="sgroup-card">${rows.join('')}</div></section>`;
/** iOS-Schalter: Text links, Schalter rechts. */
const toggle = (attrs, label, checked, { sub = '', disabled = false } = {}) => `
  <label class="toggle-row ${disabled ? 'disabled' : ''}">
    <span class="grow"><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</span>
    <input type="checkbox" role="switch" class="ios-switch" ${attrs} ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
  </label>`;

function settingsHeader() {
  const st = S().settings;
  const role = myRole();
  const me = myName() || nameOf(role);
  const p = partnerName();
  const init = (n) => esc((n || '?').trim().charAt(0).toUpperCase());
  let line = '';
  if (partnerJoined() && st.anniversary) {
    const since = parseISO(st.anniversary);
    const months = (today().getFullYear() - since.getFullYear()) * 12 + today().getMonth() - since.getMonth() - (today().getDate() < since.getDate() ? 1 : 0);
    const dur = months >= 12 ? plural(Math.floor(months / 12), 'Jahr', 'Jahre') : months > 0 ? plural(months, 'Monat', 'Monate') : 'frisch verliebt';
    line = `Seit dem ${fmtDayShort(st.anniversary)} zusammen · ${dur}`;
  } else if (partnerJoined()) {
    line = '<button type="button" class="linkish" data-section="tage">Jahrestag eintragen ›</button>';
  } else if (canInvite()) {
    line = `<button type="button" class="linkish" data-go="einladen">${coupleState() === 'offen' ? `${esc(p || 'Einladung')} erinnern` : `${esc(p || 'Lieblingsmenschen')} einladen`} ›</button>`;
  }
  if (FE2 && partnerJoined()) {
    const days = st.anniversary ? daysBetween(parseISO(st.anniversary), today()) + 1 : 0;
    const st8 = coupleState();
    return `
    <section class="me-card set-couple">
      <span class="set-mono" aria-hidden="true">${monogram()}</span>
      <span class="grow"><strong>${esc(`${me} & ${p || nameOf(other(role))}`)}</strong>
        <small>${days > 0 ? `Tag ${days.toLocaleString('de-DE')} zu zweit · ` : ''}${st8 === 'verbunden' ? 'verbunden' : st8 === 'offen' ? 'eingeladen' : 'nicht verbunden'}</small>
        ${st.anniversary ? '' : '<button type="button" class="linkish" data-section="tage">Jahrestag eintragen ›</button>'}</span>
    </section>`;
  }
  return `
    <section class="me-card">
      <span class="avatars"><span class="av">${init(me)}</span>${partnerJoined() || p ? `<span class="av two ${partnerJoined() ? '' : 'ghost'}">${init(p)}</span>` : ''}</span>
      <span class="grow"><strong>${esc(partnerJoined() ? `${me} & ${p || nameOf(other(role))}` : me)}</strong><small>${line}</small></span>
    </section>`;
}

function settingsValues() {
  const st = S().settings;
  const role = myRole();
  const prefs = st.prefs?.[role] ?? {};
  const st8 = coupleState();
  // Nächster besonderer Tag
  const next = [
    ...(st.anniversary ? [{ label: 'Jahrestag', date: st.anniversary }] : []),
    ...st.specialDays.filter((d) => d.date).map((d) => ({ label: SPECIAL_LABEL(d).replace(/^Geburtstag .*/, 'Geburtstag'), date: d.date })),
  ].sort((a, b) => daysBetween(today(), nextOccurrence(a.date.slice(5))) - daysBetween(today(), nextOccurrence(b.date.slice(5))))[0];
  return {
    du: st8 === 'verbunden' ? 'Verbunden' : st8 === 'offen' ? 'Eingeladen' : 'Nicht verbunden',
    tage: next ? `${next.label} ${ddmm(next.date)}` : 'Noch keine',
    vorlieben: [prefs.moods?.length ? plural(prefs.moods.length, 'Stimmung', 'Stimmungen') : '', prefs.budget != null ? budgetLabel(prefs.budget) : ''].filter(Boolean).join(' · ') || 'Noch offen',
    rhythmus: `${plural(st.datesPerMonth, 'Date', 'Dates')} pro Monat`,
    kalender: feedToken() || gcal.isConnected() ? 'Verbunden' : 'Nicht verbunden',
    mitteilungen: L().push?.on && window.Notification?.permission === 'granted' ? 'An' : 'Aus',
    community: commPrefs().rulesAt ? displayNameFor() ?? 'Ohne Namen' : 'Privat',
    konto: auth.user?.email ? auth.user.email.replace(/^(.{5}).*(@.*)$/, '$1…$2') : '',
  };
}

RENDER.mehr = (section) => {
  if (section && SETTINGS_PAGES[section]) return SETTINGS_PAGES[section]();
  const v = settingsValues();
  const p = partnerName();
  const shared = store.syncInfo().backend === 'supabase' || !!auth.cfg;
  root.innerHTML = `
    ${topbar({ title: 'Einstellungen', back: ['start', '', 'Start'] })}
    ${settingsHeader()}
    ${sgroup('Ihr zwei', [
      srow('data-section="du"', 'users', `Du & ${p || 'dein Lieblingsmensch'}`, v.du),
      srow('data-section="tage"', 'heart', 'Besondere Tage', v.tage),
      srow('data-section="vorlieben"', 'sparkle', 'Vorlieben', v.vorlieben),
      srow('data-section="rhythmus"', 'repeat', 'Date-Rhythmus', v.rhythmus),
    ])}
    ${sgroup('App', [
      srow('data-section="kalender"', 'calendar', 'Kalender', v.kalender),
      srow('data-section="mitteilungen"', 'bell', 'Mitteilungen', v.mitteilungen),
      srow('data-section="aussehen"', 'sparkle', 'Aussehen', `${PASS_REWARDS.filter((r) => r.n <= stampCount()).length} von ${PASS_REWARDS.length} freigeschaltet`),
      ...(community.api ? [srow('data-section="community"', 'globe', 'Community', v.community)] : []),
      toggle('id="set-fe2"', 'Vorschau neuer Funktionen', FE2, { sub: 'Neues, das noch nicht fertig ist – zum Ausprobieren. Gilt nur auf diesem Gerät.' }),
      ...(FE2 ? [toggle('id="set-wxfx"', 'Wetter-Effekte', L().wxFx !== false, { sub: 'Feiner Schnee auf der Startseite, wenn es bei euch gerade schneit.' })] : []),
    ])}
    ${sgroup('Datewell', [
      srow('data-feedback="text"', 'chat', 'Feedback geben'),
      srow('data-recommend', 'share', 'Datewell weiterempfehlen'),
      srow('data-feedback="stars"', 'star', 'Datewell bewerten'),
    ])}
    ${sgroup('Konto', [
      srow('data-section="konto"', 'user', shared ? 'Konto' : 'Gemeinsam nutzen', v.konto),
      srow('data-section="daten"', 'doc', 'Daten & Rechtliches'),
    ])}
    <p class="signature"><span class="logo">Date<i>well</i></span> · <i>For the moments that matter.</i><br><small>Version ${APP_RELEASE} (${APP_VERSION})</small></p>`;
  $('#set-fe2').addEventListener('change', (e) => {
    try {
      localStorage.setItem('datewell.fe2', e.target.checked ? '1' : '0');
    } catch { /* ohne Speicher keine Vorschau */ }
    toast(e.target.checked ? 'Vorschau an' : 'Vorschau aus');
    // neu laden – ohne ?ds2 in der Adresse, damit der Schalter gilt
    setTimeout(() => {
      history.replaceState(null, '', `${location.pathname}#mehr`);
      location.reload();
    }, 400);
  });
  $('#set-wxfx')?.addEventListener('change', (e) => {
    L().wxFx = e.target.checked;
    store.saveLocal();
  });
  bindBack();
  on('[data-section]', 'click', (_, el) => go('mehr', el.dataset.section));
  on('[data-go]', 'click', (_, el) => go(el.dataset.go));
  on('[data-feedback]', 'click', (_, el) => openFeedback(el.dataset.feedback));
  on('[data-recommend]', 'click', async () => {
    const text = 'Ich plane meine Dates mit Datewell – Ideen passend zu Wetter und Budget, gemeinsam geplant. Schau mal:';
    const url = location.origin + location.pathname;
    if (navigator.share) {
      try {
        return await navigator.share({ title: 'Datewell', text, url });
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast('Link kopiert');
    } catch {
      prompt('Datewell', url);
    }
  });
};

/** Feedback geben bzw. Datewell bewerten – landet bei uns, nicht öffentlich. */
function openFeedback(kind) {
  let stars = 0;
  openSheet(kind === 'stars' ? 'Datewell bewerten' : 'Feedback geben', `
    <form class="form" id="fb-form" novalidate>
      ${kind === 'stars' ? `<div class="fb-stars" role="radiogroup" aria-label="Bewertung">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="fb-star" data-star="${n}" aria-label="${n} von 5">${icon('heart')}</button>`).join('')}</div>` : ''}
      <div class="field"><label class="label" for="fb-text">${kind === 'stars' ? 'Magst du uns noch etwas sagen? <small class="muted">(freiwillig)</small>' : 'Was können wir besser machen?'}</label>
        <textarea class="input" id="fb-text" rows="4" maxlength="1500" placeholder="${kind === 'stars' ? 'Was gefällt dir, was fehlt?' : 'Idee, Wunsch oder Fehler – alles hilft.'}"></textarea></div>
      <button class="btn primary big" type="submit">Senden</button>
      <small class="muted">Wir lesen alles. Deine Nachricht wird mit deinem Konto verknüpft, damit wir antworten können.</small>
    </form>`, (sh) => {
    sh.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', () => {
      stars = Number(b.dataset.star);
      sh.querySelectorAll('[data-star]').forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= stars));
    }));
    sh.querySelector('#fb-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = sh.querySelector('#fb-text').value.trim();
      if (kind === 'stars' ? !stars : !text) return toast(kind === 'stars' ? 'Tippe auf die Herzen' : 'Schreib uns kurz etwas');
      withBusy(e.submitter, async () => {
        try {
          if (!auth.cfg) throw new Error('offline');
          await sendFeedback(auth.cfg, { stars: stars || null, text, version: APP_VERSION });
          closeSheet();
          toast('Danke! 💛');
        } catch {
          // Ersatzweg: E-Mail
          location.href = `mailto:${LEGAL.email}?subject=${encodeURIComponent('Feedback zu Datewell')}&body=${encodeURIComponent(`${stars ? `${stars}/5 ❤ ` : ''}${text}`)}`;
        }
      });
    });
  });
}

const SET_TAGLINE = { Aussehen: 'ganz euer Stil', 'Besondere Tage': 'Tage, die zählen', Vorlieben: 'was euch gefällt', 'Date-Rhythmus': 'Zeit füreinander', Kalender: 'alles im Blick', Mitteilungen: 'nichts verpassen', Community: 'gemeinsam inspirieren', Konto: 'sicher bei euch', 'Gemeinsam nutzen': 'zu zweit ist schöner', 'Daten & Rechtliches': 'offen und ehrlich' };
const settingsBar = (title) => {
  if (!FE2) return topbar({ title, back: ['mehr', '', 'Einstellungen'] });
  const tag = SET_TAGLINE[title] ?? (/^Du &/.test(title) ? 'ihr zwei' : '');
  return `
    <div class="detail-bar set-bar"><button class="back" data-back="mehr||Einstellungen" aria-label="Zurück zu Einstellungen">${icon('left')}</button><span class="set-kicker">EINSTELLUNGEN</span></div>
    <header class="topbar set-sub"><h1>${title}</h1>${tag ? `<p class="v2-script">${esc(tag)}</p>` : ''}</header>`;
};
const saved = () => toast('Gespeichert ✓');

const SETTINGS_PAGES = {
  /* Aussehen: Belohnungen aus dem Stickerheft (nur Optik) */
  aussehen() {
    const n = stampCount();
    const lk = look();
    const row = (key, title, opts) => {
      const r = PASS_REWARDS.find((x) => x.key === key);
      const open = !r || n >= r.n;
      return `<div class="field"><span class="label">${esc(title)}</span>${open ? chips(`look-${opts.name}`, opts.list, opts.value) : `<p class="muted small">${icon('lock')}Ab ${r.n} Stickern im Stickerheft</p>`}</div>`;
    };
    const backOpts = [['standard', 'Streifen & Karo'], ...(rewardOpen('back-kirschen') ? [['kirschen', 'Kirschen']] : []), ...(rewardOpen('back-goldkaro') ? [['goldkaro', 'Goldkaro']] : [])];
    root.innerHTML = `
      ${settingsBar('Aussehen')}
      <p class="muted">Belohnungen aus eurem Stickerheft – ${n} von ${STAMPS.length} Stickern. Die Auswahl gilt für euch beide.</p>
      <section class="panel form">
        ${row('seal-oliv', 'Siegelfarbe für Umschläge', { name: 'seal', list: [['standard', 'Rosenholz'], ['oliv', 'Oliv']], value: lk.seal })}
        ${row('seal-monogramm', 'Siegel-Inschrift', { name: 'mono', list: [['0', 'Ein Buchstabe'], ['1', 'Euer Monogramm']], value: lk.mono ? '1' : '0' })}
        ${PASS_REWARDS.some((r) => r.key.startsWith('back-') && n >= r.n) ? `<div class="field"><span class="label">Kartenrückseite</span>${chips('look-back', backOpts, lk.back)}</div>` : row('back-kirschen', 'Kartenrückseite', {})}
        ${row('frame-briefmarke', 'Polaroid-Rahmen im Album', { name: 'frame', list: [['standard', 'Weiß'], ['briefmarke', 'Briefmarke']], value: lk.frame })}
        ${row('urkunde', 'Urkunde „Unser volles Stickerheft“', { name: 'u', list: [['1', 'Im Album']], value: '1' })}
      </section>
      <div class="v2-lookprev"><span class="v2-dcp ${lk.back === 'standard' ? 'v2-back-c' : `v2-back-${lk.back}`}" aria-hidden="true"></span><span class="v2-sealp ${lk.seal === 'oliv' ? 'oliv' : ''}" aria-hidden="true"><span class="script">${lk.mono ? monogram() : esc((nameOf(myRole()) || 'D')[0])}</span></span></div>`;
    bindBack();
    const set = (k, v) => store.update((st) => (st.settings.look = { ...(st.settings.look ?? {}), [k]: v }));
    bindChips(root, 'look-seal', (v) => (set('seal', v), render()));
    bindChips(root, 'look-mono', (v) => (set('mono', v === '1'), render()));
    bindChips(root, 'look-back', (v) => (set('back', v), render()));
    bindChips(root, 'look-frame', (v) => (set('frame', v), render()));
  },
  /* Du & Partner: Namen (automatisch gespeichert), einladen, Verbindung */
  du() {
    const st = S().settings;
    const role = myRole();
    const shared = store.syncInfo().backend === 'supabase';
    const joined = partnerJoined();
    const nameField = (r) => {
      const mine = r === role;
      const locked = shared && joined && !mine;
      const val = r === 'a' ? st.nameA : st.nameB;
      return `<div class="field"><label class="label" for="s-name${r.toUpperCase()}">${!role ? (r === 'a' ? 'Erste Person' : 'Zweite Person') : mine ? 'Dein Name' : 'Name deines Lieblingsmenschen'}</label>
        <div class="saved-wrap"><input class="input" id="s-name${r.toUpperCase()}" data-autosave="name${r.toUpperCase()}" value="${esc(val)}" placeholder="Vorname" autocapitalize="words" ${locked ? 'readonly aria-readonly="true"' : ''}><span class="saved-tick" aria-live="polite"></span></div>
        ${locked ? `<small class="muted">Nur ${esc(val || 'dein Partner')} kann diesen Namen ändern.</small>` : ''}</div>`;
    };
    root.innerHTML = `
      ${settingsBar(joined ? `Du & ${partnerName() || nameOf(other(role))}` : 'Du & dein Lieblingsmensch')}
      <section class="panel form">
        ${(role === 'b' ? ['b', 'a'] : ['a', 'b']).map(nameField).join('')}
        ${shared ? '' : `<div class="field"><span class="label">Ich bin</span>${chips('me', [['a', esc(nameOf('a'))], ['b', esc(nameOf('b'))]], role ?? '', 'seg')}</div>`}
      </section>
      ${shared && auth.user ? `<section class="panel form"><div class="panel-head">${icon('rings')}<h2>Verbindung</h2></div>${partnerHTML()}</section>` : ''}`;
    bindBack();
    bindAutosave();
    bindChips(root, 'me', (v) => {
      store.claimRole(v);
      toast(`Du bist ${nameOf(v)}`);
      render();
    });
    on('[data-go]', 'click', (_, el) => go(el.dataset.go));
    $('#pt-share')?.addEventListener('click', () => shareInvite(partnerState.invite));
    $('#pt-copy')?.addEventListener('click', () => copyCode(partnerState.invite.code));
  },

  /* Besondere Tage: alles direkt antippbar, mit Countdown */
  tage() {
    const st = S().settings;
    const rel = relationOf(st);
    const rows = [
      ...(st.anniversary ? [{ id: '__anniv', label: 'Jahrestag', date: st.anniversary }] : []),
      ...st.specialDays.filter((d) => d.date).map((d) => ({ id: d.id, label: SPECIAL_LABEL(d), date: d.date })),
    ].sort((a, b) => daysBetween(today(), nextOccurrence(a.date.slice(5))) - daysBetween(today(), nextOccurrence(b.date.slice(5))));
    root.innerHTML = `
      ${settingsBar('Besondere Tage')}
      ${sgroup('', [
        srow('data-edit-rel', 'rings', 'Ihr seid', REL_OPTS.find(([v]) => v === rel)?.[1] ?? 'Zusammen'),
        ...(st.anniversary ? [] : [srow('data-edit-day="__anniv"', 'heart', 'Jahrestag', 'Eintragen')]),
      ])}
      ${FE2 ? `<section class="sgroup"><h2 class="sgroup-title">Eure Tage</h2><div class="day-tickets">${rows.map((r) => {
    const n = daysBetween(today(), nextOccurrence(r.date.slice(5)));
    return `
          <button type="button" class="day-ticket" data-edit-day="${r.id}">
            <span class="dt-main"><strong>${esc(r.label)}</strong><small>${esc(fmtDayShort(r.date))}</small></span>
            <span class="dt-stub">${n === 0 ? '<b>HEUTE</b>' : `<b>${n}</b><small>${n === 1 ? 'TAG' : 'TAGE'}</small>`}</span>
          </button>`;
  }).join('')}
        <button type="button" class="srow srow-add day-add" id="day-add">${icon('plus')}<span class="srow-label">Tag hinzufügen</span></button></div></section>` : sgroup('Eure Tage', [
        ...rows.map((r) => `
          <button type="button" class="srow" data-edit-day="${r.id}">
            <span class="srow-label">${esc(r.label)}<small>${esc(fmtDayShort(r.date))} · ${esc(daysUntil(r.date))}</small></span>
            ${icon('right', 'chev')}
          </button>`),
        `<button type="button" class="srow srow-add" id="day-add">${icon('plus')}<span class="srow-label">Tag hinzufügen</span></button>`,
      ])}
      ${sgroup('', [toggle('data-toggle="valentine"', 'An den Valentinstag erinnern', !!st.valentine)])}`;
    bindBack();
    bindToggles();
    $('[data-edit-rel]').addEventListener('click', () => {
      let r = relationOf(S().settings);
      const wed = specialOf('hochzeit')?.date ?? specialOf('standesamt')?.date ?? '';
      const planned = specialOf('hochzeit-geplant')?.date ?? '';
      openSheet('Ihr seid', `
        <form class="form" id="rel-form">
          ${chips('rel', REL_OPTS, r, 'seg')}
          <div class="field" data-rel="verlobt" ${r === 'verlobt' ? '' : 'hidden'}><label class="label" for="rel-plan">Wann heiratet ihr? <small class="muted">(freiwillig)</small></label><input class="input" type="date" id="rel-plan" min="${isoDate(today())}" value="${esc(planned)}"></div>
          <div class="field" data-rel="verheiratet" ${r === 'verheiratet' ? '' : 'hidden'}><label class="label" for="rel-wed">Euer Hochzeitstag</label><input class="input" type="date" id="rel-wed" max="${isoDate(today())}" value="${esc(wed)}"></div>
          <button class="btn primary big" type="submit">Speichern</button>
        </form>`, (sh) => {
        enhanceDateInputs(sh);
        bindChips(sh, 'rel', (v) => {
          r = v;
          sh.querySelectorAll('[data-rel]').forEach((el) => (el.hidden = el.dataset.rel !== v));
        });
        sh.querySelector('#rel-form').addEventListener('submit', (e) => {
          e.preventDefault();
          store.update((s) => {
            s.settings.relationship = r;
            const set = (kind, date) => {
              s.settings.specialDays = s.settings.specialDays.filter((d) => d.kind !== kind);
              if (date) s.settings.specialDays.push({ id: `sp-${kind}`, kind, who: null, name: '', date });
            };
            set('hochzeit-geplant', r === 'verlobt' ? sh.querySelector('#rel-plan').value : '');
            set('hochzeit', r === 'verheiratet' ? sh.querySelector('#rel-wed').value : '');
            if (r !== 'verheiratet') set('standesamt', '');
          });
          closeSheet();
          saved();
          render();
        });
      });
    });
    on('[data-edit-day]', 'click', (_, el) => openDaySheet(el.dataset.editDay));
    $('#day-add').addEventListener('click', () => openDaySheet(null));
  },

  /* Vorlieben: Stimmungen, Ernährung, Budget, Zuhause */
  vorlieben() {
    const st = S().settings;
    const role = myRole();
    const p = st.prefs?.[role] ?? {};
    root.innerHTML = `
      ${settingsBar('Vorlieben')}
      <section class="panel form" id="pref-form">
        <div class="field"><span class="label">Worauf hast du am meisten Lust? <small class="muted">(bis zu 4)</small></span>
          <div class="chips" id="pf-moods">${MOODS.map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${(p.moods ?? []).includes(v)}">${l}</button>`).join('')}</div></div>
        <div class="field"><span class="label">Lieber drinnen oder draußen?</span>${chips('pf-place', [['drinnen', 'Drinnen', 'home'], ['draußen', 'Draußen', 'sun'], ['egal', 'Beides']], p.place ?? 'egal', 'seg')}</div>
        <div class="field"><span class="label">Wie isst du?</span>${chips('pf-diet', PREF_DIET, p.diet ?? (st.vegan ? 'vegan' : 'alles'), 'seg')}</div>
        <div class="field">
          <div class="label-row"><span class="label">Typisches Budget für ein Date (zu zweit)</span><output id="pf-budget-out" class="budget-out">${budgetLabel(p.budget ?? 50)}</output></div>
          <input type="range" id="pf-budget" min="0" max="200" step="10" value="${p.budget ?? 50}" aria-label="Budget in Euro">
          <div class="scale"><span>0 €</span><span>50</span><span>100</span><span>150</span><span>200 €+</span></div>
        </div>
      </section>
      <section class="panel">
        <h2 class="section-title">Was auf euch zutrifft</h2>
        ${toggle('id="pf-kids"', 'Wir haben Kinder', !!st.kids, { sub: 'Dann gibt es auch Dates für zuhause, wenn die Kinder schlafen.' })}
        ${toggle('id="pf-distance"', 'Wir führen eine Fernbeziehung', !!st.longDistance, { sub: 'Dann gibt es auch Dates per Videoanruf.' })}
        ${toggle('id="pf-balcony"', 'Wir haben Balkon oder Garten', !!st.balcony, { sub: 'Dann gibt es auch Dates auf dem Balkon oder im Garten.' })}
      </section>
      <section class="panel form">
        <div class="field"><label class="label" for="s-city">Euer Zuhause</label>
          ${locField('s-city', st.geo ? { name: st.geo.name, sub: st.geo.sub ?? st.geo.country ?? '' } : st.city ? { name: st.city } : null)}
          <small class="muted">Von hier aus sucht Datewell Orte und berechnet Wege.</small></div>
      </section>`;
    bindBack();
    const cur = () => ({ moods: [], place: 'egal', diet: 'alles', budget: 50, ...(S().settings.prefs?.[role] ?? {}) });
    const savePref = (patch) => {
      store.update((s) => {
        s.settings.prefs = { ...(s.settings.prefs ?? {}), [role]: { ...cur(), ...patch } };
        s.settings.vegan = Object.values(s.settings.prefs).some((x) => x?.diet === 'vegan');
      });
      saved();
    };
    $('#pf-moods').addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      const moods = new Set(cur().moods);
      const v = b.dataset.m;
      if (moods.has(v)) moods.delete(v);
      else if (moods.size < 4) moods.add(v);
      else return toast('Du kannst bis zu 4 auswählen');
      b.setAttribute('aria-pressed', String(moods.has(v)));
      savePref({ moods: [...moods] });
    });
    $('#pf-kids').addEventListener('change', (e) => {
      store.update((s) => (s.settings.kids = e.target.checked));
      saved();
    });
    $('#pf-distance').addEventListener('change', (e) => {
      store.update((s) => (s.settings.longDistance = e.target.checked));
      saved();
    });
    $('#pf-balcony').addEventListener('change', (e) => {
      store.update((s) => (s.settings.balcony = e.target.checked));
      saved();
    });
    bindChips(root, 'pf-place', (v) => savePref({ place: v }));
    bindChips(root, 'pf-diet', (v) => savePref({ diet: v }));
    $('#pf-budget').addEventListener('input', (e) => ($('#pf-budget-out').textContent = budgetLabel(Number(e.target.value))));
    $('#pf-budget').addEventListener('change', (e) => {
      savePref({ budget: Number(e.target.value) });
      L().lastSearch.budget = Number(e.target.value);
      store.saveLocal();
    });
    bindLocField('s-city', (g) => {
      setHome(g);
      toast(`Zuhause: ${g.name}`);
    });
  },

  /* Date-Rhythmus */
  rhythmus() {
    const st = S().settings;
    root.innerHTML = `
      ${settingsBar('Date-Rhythmus')}
      <section class="panel form">
        <div class="row between">
          <span>Dates pro Monat</span>
          <div class="stepper">
            <button class="icon-btn" data-stepper="-1" type="button" aria-label="Weniger">−</button>
            <output id="per-month">${st.datesPerMonth}</output>
            <button class="icon-btn" data-stepper="1" type="button" aria-label="Mehr">+</button>
          </div>
        </div>
        <small class="muted">Datewell erinnert euch, wenn im Monat noch ein Date fehlt.</small>
      </section>
      ${sgroup('Feste Termine', [
        ...st.fixed.map((f) => `<div class="srow static"><span class="srow-label">${esc(f.title)}<small>${WEEKDAYS[f.weekday]} · ${f.time} Uhr</small></span><button class="icon-btn small" data-del-fixed="${f.id}" aria-label="${esc(f.title)} entfernen">${icon('x')}</button></div>`),
        `<button type="button" class="srow srow-add" id="fx-add">${icon('plus')}<span class="srow-label">Fester Termin</span></button>`,
      ])}
      <p class="muted small s-note">Feste Termine wie „jeden Freitag Date-Night“ erscheinen im Kalender, und Datewell plant drumherum.</p>`;
    bindBack();
    on('[data-stepper]', 'click', (_, el) => {
      store.update((s) => {
        s.settings.datesPerMonth = Math.min(12, Math.max(1, s.settings.datesPerMonth + Number(el.dataset.stepper)));
        s.settings.rhythmSet = true; // echtes Monatsziel: „0 von X“ darf auf der Startseite stehen
      });
      $('#per-month').textContent = S().settings.datesPerMonth;
    });
    on('[data-del-fixed]', 'click', (_, el) => {
      store.update((s) => (s.settings.fixed = s.settings.fixed.filter((f) => f.id !== el.dataset.delFixed)));
      render();
    });
    $('#fx-add').addEventListener('click', () => openSheet('Fester Termin', `
      <form class="form" id="fx-form" novalidate>
        <div class="field"><label class="label" for="fx-title">Was?</label><input class="input" id="fx-title" maxlength="40" placeholder="z. B. Date-Night"></div>
        <div class="row gap">
          <div class="field grow"><label class="label" for="fx-day">Wochentag</label><select class="input" id="fx-day">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<option value="${d}" ${d === 5 ? 'selected' : ''}>${WEEKDAYS[d]}</option>`).join('')}</select></div>
          <div class="field"><label class="label" for="fx-time">Uhrzeit</label><input class="input" id="fx-time" type="time" value="19:00"></div>
        </div>
        <button class="btn primary big" type="submit">Speichern</button>
      </form>`, (sh) => {
      sh.querySelector('#fx-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const title = sh.querySelector('#fx-title').value.trim();
        if (!title) return toast('Was ist es für ein Termin?');
        store.update((s) => s.settings.fixed.push({ id: uid(), title, weekday: Number(sh.querySelector('#fx-day').value), time: sh.querySelector('#fx-time').value }));
        closeSheet();
        render();
      });
    }));
  },

  /* Kalender: ein Knopf, Satz zur Privatsphäre */
  kalender() {
    const parts = [feedToken() ? 'Kalender-Abo' : '', gcal.isConnected() ? 'Google Kalender' : ''].filter(Boolean);
    const p = partnerName() || 'Dein Partner';
    root.innerHTML = `
      ${settingsBar('Kalender')}
      <section class="panel form">
        <p>Eure Dates automatisch im Kalender – auf dem iPhone, Mac oder bei Google.</p>
        ${parts.length ? `<p>${icon('check', 'inline')} Verbunden: ${esc(parts.join(' · '))}</p>` : ''}
        <button type="button" class="btn primary big" id="cal-open">${icon('calendar')}${parts.length ? 'Verbindung ansehen' : 'Kalender verbinden'}</button>
        ${gcal.isConnected() ? '<button type="button" class="btn ghost" id="g-off">Google Kalender trennen</button>' : ''}
        <small class="muted">${icon('lock', 'inline')} ${esc(p)} sieht von deinen Terminen nur „belegt“, keine Titel.</small>
      </section>`;
    bindBack();
    $('#cal-open').addEventListener('click', openCalendarSheet);
    $('#g-off')?.addEventListener('click', () => {
      gcal.disconnect();
      L().gcal = { events: [], fetchedAt: 0 };
      store.saveLocal();
      const role = myRole();
      if (role) store.update((s) => (s.busy = s.busy.filter((b) => b.id !== role)));
      render();
    });
  },

  /* Mitteilungen: Schalter, ausgegraut solange aus */
  mitteilungen() {
    const role = myRole();
    const joined = partnerJoined();
    const p = partnerName() || nameOf(other(role ?? 'a'));
    const active = !!(L().push?.on && window.Notification?.permission === 'granted');
    root.innerHTML = `
      ${settingsBar('Mitteilungen')}
      <section class="panel form">
        <p>${joined
          ? `Erinnerungen am Vorabend und kurz vor dem Date, „Wie war’s?“ am Tag danach – und sofort, wenn ${esc(p)} eine Überraschung plant, sich ein Date wünscht oder ihr ein Match habt. Überraschungen bleiben geheim.`
          : 'Erinnerungen am Vorabend und kurz vor euren Dates, „Wie war’s?“ am Tag danach und ein Hinweis, wenn es mal wieder Zeit für ein Date ist.'}</p>
        ${!auth.cfg ? '<p class="muted small">Mitteilungen gibt es, sobald du ein Konto nutzt.</p>'
          : isIOS() && !isStandalone() ? `<p class="hint">${icon('share')}<span>Auf dem iPhone funktionieren Mitteilungen nur, wenn Datewell auf dem Home-Bildschirm liegt: in Safari auf <strong>Teilen → „Zum Home-Bildschirm“</strong> tippen und Datewell von dort öffnen.</span></p>`
            : active
              ? `<div class="row gap"><button class="btn sm" id="push-test">Test-Mitteilung</button><button class="btn ghost sm" id="push-off">Ausschalten</button></div>`
              : `<button class="btn primary" id="push-on">${icon('bell')}Mitteilungen aktivieren</button>`}
      </section>
      ${auth.cfg && role ? `
      ${sgroup('Welche Mitteilungen?', PUSH_KINDS.filter(([k]) => joined || !['wishes', 'match'].includes(k)).map(([k, l]) => toggle(`data-push-kind="${k}"`, l, active && !(S().settings.pushOff?.[role] ?? []).includes(k), { disabled: !active })))}
      <p class="muted small s-note">${active ? 'Zwischen 21 und 8 Uhr kommen nur Erinnerungen an geplante Dates, alles andere am Morgen.' : 'Aktiviere zuerst die Mitteilungen, dann kannst du hier auswählen.'}</p>` : ''}`;
    bindBack();
    $('#push-on')?.addEventListener('click', async (e) => {
      await withBusy(e.currentTarget, async () => {
        try {
          await enablePush();
          toast('Mitteilungen sind aktiv');
          callNotify(auth.cfg, { action: 'test' }).catch(() => {});
        } catch (err) {
          toast(err.message);
        }
      });
      render();
    });
    $('#push-off')?.addEventListener('click', async (e) => {
      await withBusy(e.currentTarget, disablePush);
      toast('Mitteilungen ausgeschaltet');
      render();
    });
    $('#push-test')?.addEventListener('click', async (e) => {
      await withBusy(e.currentTarget, async () => {
        try {
          const r = await callNotify(auth.cfg, { action: 'test' });
          toast(r.devices ? 'Test-Mitteilung verschickt' : 'Kein Handy angemeldet – bitte neu aktivieren');
        } catch (err) {
          toast(err.message);
        }
      });
    });
    on('[data-push-kind]', 'change', (_, el) => {
      store.update((st) => {
        const off = new Set(st.settings.pushOff?.[role] ?? []);
        if (el.checked) off.delete(el.dataset.pushKind);
        else off.add(el.dataset.pushKind);
        st.settings.pushOff = { ...(st.settings.pushOff ?? {}), [role]: [...off] };
      });
      saved();
    });
  },

  /* Community: zwei Zeilen */
  community() {
    if (!community.api) return go('mehr', null, { replace: true });
    const named = !!commPrefs().rulesAt;
    root.innerHTML = `
      ${settingsBar('Community')}
      ${sgroup('', [
        srow('data-cm="name"', 'user', 'Anzeigename', named ? displayNameFor() ?? 'Ohne Namen' : 'Noch nicht gewählt'),
        srow('data-cm="blocked"', 'eyeOff', 'Ausgeblendete Personen', '…'),
      ])}
      <p class="muted small s-note">Eigene Dates sind privat, bis ihr sie teilt. Andere sehen nur euren Anzeigenamen und die Stadt.</p>`;
    bindBack();
    const blockedRow = $('[data-cm="blocked"] .srow-value');
    let blocked = 0;
    community.api.blockedCount().then((n) => {
      blocked = n;
      if (blockedRow?.isConnected) blockedRow.textContent = String(n);
    });
    $('[data-cm="blocked"]').addEventListener('click', () => openSheet('Ausgeblendete Personen', blocked
      ? `<p>Du hast ${plural(blocked, 'Person', 'Personen')} ausgeblendet. Ihre Dates und Kommentare siehst du nicht.</p><button type="button" class="btn big" id="cm-unblock">Alle wieder anzeigen</button>`
      : '<p class="muted">Du hast niemanden ausgeblendet. Das geht in der Community über „⋯“ auf einer Karte.</p>', (sh) => {
      sh.querySelector('#cm-unblock')?.addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
        await community.api.unblockAll();
        discover.community = null;
        closeSheet();
        toast('Alle wieder sichtbar');
        render();
      }));
    }));
    $('[data-cm="name"]').addEventListener('click', () => {
      const pair = pairName();
      const mode = commPrefs().mode ?? 'vorname';
      openSheet('Anzeigename', `
        <form class="form" id="cm-form" novalidate>
          <div class="radio-list" role="radiogroup">
            <label class="radio-row"><input type="radio" name="cm" value="vorname" ${mode === 'vorname' ? 'checked' : ''}><span><strong>${esc(firstName(myRole()) || 'Vorname')}</strong><br><small class="muted">Dein Vorname</small></span></label>
            ${partnerJoined() ? `<label class="radio-row"><input type="radio" name="cm" value="paar" ${mode === 'paar' ? 'checked' : ''}><span><strong>Als Paar</strong><br><small class="muted">${pair?.name ? `„${esc(pair.name)}“ – ${pairAgreed() ? 'beide haben zugestimmt' : `wartet auf ${esc(partnerName() || 'deinen Partner')}`}` : 'erscheint erst, wenn beide zustimmen'}</small></span></label>` : ''}
            <label class="radio-row"><input type="radio" name="cm" value="fantasie" ${mode === 'fantasie' ? 'checked' : ''}><span><strong>Fantasiename</strong><br><small class="muted">z. B. „Sonntagskinder“</small></span></label>
          </div>
          <div class="field" data-cmf="paar" ${mode === 'paar' ? '' : 'hidden'}><input class="input" id="cm-pair" maxlength="24" placeholder="Euer Paarname" value="${esc(pair?.name ?? '')}"></div>
          <div class="field" data-cmf="fantasie" ${mode === 'fantasie' ? '' : 'hidden'}><input class="input" id="cm-alias" maxlength="24" placeholder="Dein Fantasiename" value="${esc(commPrefs().alias ?? '')}"></div>
          ${commPrefs().rulesAt ? '' : '<label class="switch"><input type="checkbox" id="cm-rules"><span>Ich halte mich an die <a href="#agb" data-legal="agb">Community-Regeln</a>.</span></label>'}
          ${pair?.consent?.[myRole()] ? '<button class="linkish small" type="button" id="cm-revoke">Meine Zustimmung zum Paarnamen zurückziehen</button>' : ''}
          <button class="btn primary big" type="submit">Speichern</button>
        </form>`, (sh) => {
        bindLegalLinks();
        sh.querySelectorAll('input[name=cm]').forEach((r) => r.addEventListener('change', () => sh.querySelectorAll('[data-cmf]').forEach((f) => (f.hidden = f.dataset.cmf !== r.value))));
        sh.querySelector('#cm-revoke')?.addEventListener('click', () => {
          store.update((st) => (st.settings.communityPair.consent = { ...st.settings.communityPair.consent, [myRole()]: false }));
          session.namesSynced = undefined;
          syncCommunityNames();
          closeSheet();
          toast('Zustimmung zurückgezogen');
          render();
        });
        sh.querySelector('#cm-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const v = sh.querySelector('input[name=cm]:checked')?.value ?? 'vorname';
          const pairText = sh.querySelector('#cm-pair')?.value.trim() ?? '';
          const alias = sh.querySelector('#cm-alias').value.trim();
          const bad = v === 'paar' ? nameProblem(pairText) : v === 'fantasie' ? nameProblem(alias) : '';
          if (bad) return toast(bad);
          if (sh.querySelector('#cm-rules') && !sh.querySelector('#cm-rules').checked) return toast('Bitte bestätige die Community-Regeln');
          const role = myRole();
          const partner = other(role);
          store.update((st) => {
            st.settings.community = { ...(st.settings.community ?? {}), [role]: { ...(st.settings.community?.[role] ?? {}), mode: v, ...(v === 'fantasie' ? { alias } : {}), rulesAt: st.settings.community?.[role]?.rulesAt ?? Date.now() } };
            if (v === 'paar') {
              const same = st.settings.communityPair?.name === pairText;
              st.settings.communityPair = { name: pairText, proposedBy: same ? st.settings.communityPair.proposedBy : role, consent: { ...(same ? st.settings.communityPair.consent : {}), [role]: true, ...(same ? {} : { [partner]: null }) } };
            }
          });
          session.namesSynced = undefined;
          syncCommunityNames();
          closeSheet();
          saved();
          render();
        });
      });
    });
  },

  /* Konto */
  konto() {
    const sync = store.syncInfo();
    if (!(sync.backend === 'supabase' && auth.user)) {
      root.innerHTML = `${settingsBar('Gemeinsam nutzen')}<section class="panel form">${sharingHTML()}</section>`;
      bindBack();
      return bindSharing();
    }
    root.innerHTML = `
      ${settingsBar('Konto')}
      ${sgroup('', [
        srow('', 'mail', 'E-Mail', auth.user.email ?? '', { chevron: false, cls: 'static' }),
        srow('id="pw-reset"', 'lock', 'Passwort ändern'),
        srow('id="logout"', 'left', 'Abmelden', '', { chevron: false }),
      ])}
      ${sgroup('', [srow('id="delete-account"', 'trash', 'Konto löschen', '', { chevron: false, cls: 'danger' })])}
      <p class="muted small s-note">${partnerJoined() ? 'Konto löschen trennt zuerst die Verbindung und löscht dann dein Konto und alle deine Daten endgültig.' : 'Konto löschen entfernt dein Konto und alle deine Daten endgültig.'} Das lässt sich nicht rückgängig machen.</p>`;
    bindBack();
    bindSharing();
  },

  /* Daten & Rechtliches: normale Listenzeilen */
  daten() {
    const local = store.syncInfo().mode !== 'shared';
    root.innerHTML = `
      ${settingsBar('Daten & Rechtliches')}
      ${sgroup('', [srow('id="export-me"', 'download', 'Meine Daten herunterladen', '', { chevron: false })])}
      <p class="muted small s-note">Alle Daten, die Datewell zu dir speichert, als Datei – auch deine geheimen Planungen.</p>
      ${sgroup('', [
        srow('data-legal="impressum"', 'doc', 'Impressum'),
        srow('data-legal="datenschutz"', 'lock', 'Datenschutzerklärung'),
        srow('data-legal="agb"', 'doc', 'AGB'),
      ])}
      ${local ? sgroup('', [srow('id="reset"', 'trash', 'Alles auf diesem Gerät löschen', '', { chevron: false, cls: 'danger' })]) : ''}`;
    bindBack();
    bindLegalLinks();
    $('#export-me').addEventListener('click', exportMyData);
    const r = $('#reset');
    if (r) armed(r, () => {
      store.reset();
      toast('Alles gelöscht');
      render(true);
    }, 'Nochmal tippen: wirklich alles löschen');
  },
};

/** Besonderen Tag bearbeiten oder hinzufügen (Blatt von unten). */
function openDaySheet(id) {
  const st = S().settings;
  const isAnniv = id === '__anniv';
  const day = isAnniv ? { kind: 'jahrestag', date: st.anniversary } : id ? st.specialDays.find((d) => d.id === id) : null;
  const role = myRole();
  let kind = day ? (day.kind === 'jahrestag' ? 'jahrestag' : ['geburtstag', 'hochzeit', 'standesamt', 'hochzeit-geplant', 'verlobung'].includes(day.kind) ? day.kind : 'sonstiges') : 'geburtstag';
  let who = day?.kind === 'geburtstag' ? day.who ?? 'x' : role ?? 'a';
  const lockedWho = day?.kind === 'geburtstag' && day.who && day.who !== role && partnerJoined();
  openSheet(day ? (isAnniv ? 'Jahrestag' : SPECIAL_LABEL(day)) : 'Tag hinzufügen', `
    <form class="form" id="day-form" novalidate>
      ${day ? '' : `<div class="field"><span class="label">Was ist es?</span>${chips('day-kind', [['geburtstag', 'Geburtstag'], ['jahrestag', 'Jahrestag'], ['hochzeit', 'Hochzeitstag'], ['sonstiges', 'Anderes']], kind)}</div>
      <div class="field" id="day-who-f"><span class="label">Wessen Geburtstag?</span>${chips('day-who', [[role ?? 'a', 'Meiner'], ...(role && partnerJoined() ? [[other(role), esc(partnerName() || 'Partner')]] : []), ['x', 'Jemand anderes']], who)}</div>`}
      <div class="field" id="day-name-f" ${kind === 'sonstiges' || (kind === 'geburtstag' && who === 'x') ? '' : 'hidden'}><label class="label" for="day-name">Name oder Anlass</label><input class="input" id="day-name" maxlength="40" placeholder="z. B. Mama oder Erster Kuss" value="${esc(day?.name ?? '')}"></div>
      <div class="field"><label class="label" for="day-date">Datum</label><input class="input" type="date" id="day-date" max="2100-12-31" value="${esc(day?.date && !day.date.startsWith('0000') ? day.date : '')}" ${lockedWho ? 'readonly' : ''}>
        ${day?.date?.startsWith('0000') ? `<small class="muted">Bisher ohne Jahr: ${esc(ddmm(day.date))}</small>` : ''}
        ${lockedWho ? `<small class="muted">Nur ${esc(nameOf(day.who))} kann den eigenen Geburtstag ändern.</small>` : ''}</div>
      ${lockedWho ? '' : '<button class="btn primary big" type="submit">Speichern</button>'}
      ${day && !lockedWho ? '<button class="btn ghost danger" type="button" id="day-del">Entfernen</button>' : ''}
    </form>`, (sh) => {
    const f = sh.querySelector('#day-form');
    const sync = () => {
      const wf = sh.querySelector('#day-who-f');
      if (wf) wf.hidden = kind !== 'geburtstag';
      sh.querySelector('#day-name-f').hidden = !(kind === 'sonstiges' || (kind === 'geburtstag' && who === 'x'));
    };
    bindChips(f, 'day-kind', (v) => { kind = v; sync(); });
    bindChips(f, 'day-who', (v) => { who = v; sync(); });
    enhanceDateInputs(sh);
    sh.querySelector('#day-del')?.addEventListener('click', () => {
      store.update((s) => {
        if (isAnniv) s.settings.anniversary = '';
        else s.settings.specialDays = s.settings.specialDays.filter((d) => d.id !== id);
      });
      closeSheet();
      render();
    });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const date = sh.querySelector('#day-date').value || (day?.date?.startsWith('0000') ? day.date : '');
      const name = sh.querySelector('#day-name').value.trim();
      if (!date) return toast('Bitte ein Datum wählen');
      if (!sh.querySelector('#day-name-f').hidden && !name) return toast('Wie heißt der Anlass?');
      store.update((s) => {
        if (day && !isAnniv) {
          const d = s.settings.specialDays.find((x) => x.id === id);
          if (d) Object.assign(d, { date, ...(name ? { name } : {}) });
        } else if (kind === 'jahrestag') s.settings.anniversary = date;
        else if (kind === 'hochzeit') s.settings.specialDays = [...s.settings.specialDays.filter((d) => d.kind !== 'hochzeit'), { id: 'sp-hochzeit', kind: 'hochzeit', who: null, name: '', date }];
        else if (kind === 'geburtstag' && who !== 'x') s.settings.specialDays = [...s.settings.specialDays.filter((d) => !(d.kind === 'geburtstag' && d.who === who)), { id: `sp-geburtstag-${who}`, kind: 'geburtstag', who, name: '', date }];
        else s.settings.specialDays.push({ id: uid(), kind: kind === 'geburtstag' ? 'geburtstag' : 'sonstiges', who: null, name, date });
      });
      closeSheet();
      saved();
      render();
    });
  });
}

/** Namen speichern sich beim Verlassen des Feldes – mit kurzem „Gespeichert ✓“. */
function bindAutosave() {
  on('[data-autosave]', 'change', (_, el) => {
    if (el.readOnly) return;
    const k = el.dataset.autosave;
    store.update((s) => (s.settings[k] = el.value.trim()));
    const tick = el.parentNode.querySelector('.saved-tick');
    if (tick) {
      tick.textContent = 'Gespeichert ✓';
      tick.classList.add('show');
      setTimeout(() => tick.classList.remove('show'), 1800);
    }
  });
}
/** Schalter speichern sofort. */
function bindToggles() {
  on('[data-toggle]', 'change', (_, el) => {
    store.update((s) => (s.settings[el.dataset.toggle] = el.checked));
    saved();
  });
}
function bindObOpen(back) {
  on('[data-ob-open]', 'click', (_, el) => {
    session.obForce = el.dataset.obOpen;
    session.obReturn = back;
    go('start');
  });
}

/** Verbindung zum Partner (Teil von „Du & …“). */
function partnerHTML() {
  const state = coupleState();
  const inv = partnerState.invite;
  const p = partnerName();
  const since = S().settings.connectedSince;
  if (state === 'verbunden') {
    return `
      <p>Verbunden mit <strong>${esc(p || nameOf(other(myRole())))}</strong>${since ? ` seit ${esc(fmtDate(since, { day: 'numeric', month: 'long', year: 'numeric' }))}` : ''}.</p>
      <button class="btn ghost danger" type="button" data-go="trennen">Verbindung trennen</button>`;
  }
  if (state === 'offen') {
    return `
      <p><strong>${esc(inv.partner_name || p || 'Dein Lieblingsmensch')}</strong> ist eingeladen, aber noch nicht dabei.</p>
      <p class="muted small">Code <strong>${esc(inv.code)}</strong> · gültig bis ${esc(fmtExpiry(inv.expires_at))}</p>
      <button class="btn primary" type="button" id="pt-share">${icon('share')}Erneut teilen</button>
      <div class="row gap wrap"><button class="btn" type="button" id="pt-copy">Code kopieren</button><button class="btn ghost" type="button" data-go="einladen">Name ändern oder zurückziehen</button></div>`;
  }
  return `
    <p>Zu zweit plant ihr abwechselnd, wischt beim Date-Match und überrascht euch.</p>
    <button class="btn primary" type="button" data-go="einladen">${icon('heart')}Partner einladen</button>
    <button class="btn" type="button" data-go="code">Ich habe einen Code</button>`;
}

/* ================================================================ Start */

(async function boot() {
  // Einladungslink zuerst lesen – der Router schreibt die Adresse gleich um
  const invite = readInvite();
  if (invite) history.replaceState(null, '', location.pathname);
  // Kein Ziel in der Adresse (Neustart durch iOS)? Dann dort weitermachen, wo man vor kurzem war
  if (!invite && !location.hash) {
    try {
      const last = JSON.parse(localStorage.getItem(ROUTE_KEY) ?? 'null');
      const c = last && Date.now() - last.at < 15 * 60 * 1000 ? parseHash(last.h) : null;
      if (c && RESTORABLE.has(c.name)) history.replaceState(null, '', last.h);
    } catch {
      /* egal */
    }
  }
  const initial = location.hash.replace('#', '');
  if (['kalender', 'dates', 'mehr', 'entdecken'].includes(initial)) current = { name: initial, param: null };
  const deep = parseHash(location.hash);
  if (deep) {
    current = { name: deep.name, param: deep.param };
    if (deep.tab) discover.tab = deep.tab;
  }
  navIdx = history.state?.dately ? history.state.idx ?? 0 : 0; // nach dem Neuladen bleibt der Verlauf erhalten
  history.replaceState({ dately: true, idx: navIdx }, '', hashOf(current));
  navigator.serviceWorker?.addEventListener('message', (e) => {
    const m = String(e.data?.url ?? '').match(/#(date|match)\/([\w-]+)$/);
    if (e.data?.type === 'open' && m) go(m[1], m[2]);
  });
  try {
    await loadIdeas();
  } catch {
    /* ohne Ideenliste weiter */
  }
  if (invite?.invite) {
    setPendingInvite({ code: invite.invite });
    // Wer lädt ein? (ohne Konto abrufbar, verrät nur den Vornamen)
    invitationInfo({ url: SUPABASE.url, key: SUPABASE.key }, invite.invite).then((info) => {
      setPendingInvite({ code: invite.invite, ...info });
      if (current.name === 'konto') render();
    }).catch(() => {});
  } else if (invite) {
    saveConfig({ ...invite, coupleId: null });
  }
  render();
  autoReveal();
  if (await store.connect()) return render();
  if (!getConfig()?.url && !SUPABASE.url) {
    cleanDuplicateSurveys();
    render();
  }
  let cfg = getConfig();
  if (!cfg?.url && SUPABASE.url && SUPABASE.key) cfg = { url: SUPABASE.url, key: SUPABASE.key, coupleId: null, code: null };
  if (cfg?.url && cfg?.key) await startAccount(cfg);
  refreshGpsSilently();
})();
