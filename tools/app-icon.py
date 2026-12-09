#!/usr/bin/env python3
"""Erzeugt das App-Icon (Variante B „Sticker auf Streifen“) als SVG mit Schrift-Pfaden.

Aufruf:  python3 tools/app-icon.py  → icons/app-icon.svg und icons/app-icon-maskable.svg
Die PNG-Größen rendert tools/app-icon-png.cjs (Playwright/Chromium).
Benötigt: pip install fonttools brotli
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen

ROOT = Path(__file__).resolve().parent.parent
W = 1024
WEIN, ROSE, CREME, ROSENHOLZ = '#4D0E12', '#DFB4B5', '#F4EEE3', '#85383E'


def text_path(font_file, text, size):
    """Text als SVG-Pfad (Ursprung: Grundlinie links), dazu die Umrissbox."""
    f = TTFont(ROOT / 'fonts' / font_file)
    gs, cmap, upm = f.getGlyphSet(), f.getBestCmap(), f['head'].unitsPerEm
    hmtx = f['hmtx']
    s = size / upm
    x = 0
    parts, box = [], [1e9, 1e9, -1e9, -1e9]
    for ch in text:
        g = cmap[ord(ch)]
        pen = SVGPathPen(gs)
        gs[g].draw(pen)
        bp = BoundsPen(gs)
        gs[g].draw(bp)
        if bp.bounds:
            x0, y0, x1, y1 = bp.bounds
            box = [min(box[0], x + x0), min(box[1], y0), max(box[2], x + x1), max(box[3], y1)]
        # Schrift-Koordinaten: y nach oben → im SVG spiegeln
        parts.append(f'<path transform="translate({x * s:.2f} 0) scale({s:.5f} {-s:.5f})" d="{pen.getCommands()}"/>')
        x += hmtx[g][0]
    return ''.join(parts), [v * s for v in box]


def icon(circle=0.62):
    stripe = W / 8
    stripes = ''.join(f'<rect x="{i * stripe:.0f}" y="0" width="{stripe:.0f}" height="{W}" fill="{WEIN if i % 2 == 0 else ROSE}"/>' for i in range(8))
    r = W * circle / 2
    k = circle / 0.62  # Inhalt mit dem Kreis skalieren
    d_path, d_box = text_path('Gloock-latin.woff2', 'D', W * 0.25 * k)
    w_path, w_box = text_path('PinyonScript-latin.woff2', 'well', W * 0.13 * k)
    # D: Höhe der Umrissbox → mittig, etwas über der Kreismitte
    d_w, d_h = d_box[2] - d_box[0], d_box[3] - d_box[1]
    w_w, w_h = w_box[2] - w_box[0], w_box[3] - w_box[1]
    gap = -0.02 * W * k  # „well“ greift leicht unter das D
    total = d_h + gap + w_h
    top = W / 2 - total / 2
    d_x = W / 2 - d_w / 2 - d_box[0]
    d_base = top + d_box[3]  # Grundlinie (y=0) so, dass die Box oben bei top beginnt
    w_x = W / 2 - w_w / 2 - w_box[0] + 0.03 * W * k
    w_base = top + d_h + gap + w_box[3]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">
<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="{8 * k:.1f}" stdDeviation="{10 * k:.1f}" flood-color="#000" flood-opacity=".25"/></filter></defs>
{stripes}
<circle cx="{W / 2}" cy="{W / 2}" r="{r:.1f}" fill="{CREME}" filter="url(#sh)"/>
<g fill="{WEIN}" transform="translate({d_x:.1f} {d_base:.1f})">{d_path}</g>
<g fill="{ROSENHOLZ}" transform="translate({w_x:.1f} {w_base:.1f})">{w_path}</g>
</svg>
'''


(ROOT / 'icons' / 'app-icon.svg').write_text(icon())
(ROOT / 'icons' / 'app-icon-maskable.svg').write_text(icon(0.5))
print('ok')
