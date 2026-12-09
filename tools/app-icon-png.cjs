// Rendert icons/app-icon.svg in alle Icon-Größen (Playwright/Chromium).
// Aufruf: node tools/app-icon-png.cjs   (vorher: python3 tools/app-icon.py) – rendert auch die iOS-Startbilder
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SIZES = [1024, 180, 167, 152, 120, 87, 80, 76, 60, 58, 40, 29, 20];

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ deviceScaleFactor: 1 });
  const shot = async (svgFile, size, out) => {
    const svg = fs.readFileSync(path.join(ROOT, 'icons', svgFile), 'utf8');
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:#4D0E12"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" style="display:block"></body></html>`);
    await p.waitForTimeout(50);
    await p.screenshot({ path: path.join(ROOT, 'icons', out), omitBackground: false });
  };
  fs.mkdirSync(path.join(ROOT, 'icons', 'ios'), { recursive: true });
  for (const s of SIZES) await shot('app-icon.svg', s, `ios/icon-${s}.png`);
  await shot('app-icon.svg', 180, 'apple-touch-icon.png');
  await shot('app-icon.svg', 192, 'icon-192.png');
  await shot('app-icon.svg', 512, 'icon-512.png');
  await shot('app-icon-maskable.svg', 512, 'icon-maskable-512.png');
  // iOS-Startbilder: die 8 Icon-Streifen über die volle Fläche (erstes Bild der Startanimation)
  const stripes = Array.from({ length: 8 }, (_, i) => `<i style="flex:1;background:${i % 2 ? '#DFB4B5' : '#4D0E12'}"></i>`).join('');
  for (const f of fs.readdirSync(path.join(ROOT, 'icons', 'startup'))) {
    const m = f.match(/^start-(\d+)x(\d+)@(\d)x\.png$/);
    if (!m) continue;
    const [w, h, r] = [+m[1], +m[2], +m[3]];
    const sp = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: r });
    await sp.setContent(`<html><body style="margin:0"><div style="display:flex;width:100vw;height:100vh">${stripes}</div></body></html>`);
    await sp.screenshot({ path: path.join(ROOT, 'icons', 'startup', f) });
    await sp.close();
  }
  await b.close();
  console.log('ok');
})();
