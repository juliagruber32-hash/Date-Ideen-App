#!/usr/bin/env python3
"""Erzeugt das App-Icon („Ringe auf Streifen“) als SVG.

8 senkrechte Streifen Weinrot/Rosé, mittig ein Creme-Kreis mit weichem Schatten,
darin die zwei verschlungenen Ringe (Datewell-Ringe-Logo) in Weinrot.
Ringe: Linienstärke ca. 4,5 % der Icon-Breite, Gesamtbreite ca. 60 % des Creme-Kreises.

Aufruf:  python3 tools/app-icon.py  → icons/app-icon.svg, icons/app-icon-maskable.svg, icons/icon.svg
Die PNG-Größen rendert tools/app-icon-png.cjs (Playwright/Chromium).
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
W = 1024
WEIN, ROSE, CREME = '#4D0E12', '#DFB4B5', '#F4EEE3'


def rings(cx, cy, circle_d, stroke):
    """Ringe-Logo (wie im App-Logo: Radius 15, Mittelpunkte 20 auseinander) auf Kreisbreite skaliert."""
    total = circle_d * 0.60          # Außenbreite der Ringe inkl. Linie
    r = (total - stroke) / (2 + 20 / 15)
    d = r * 20 / 15
    return (f'<g fill="none" stroke="{WEIN}" stroke-width="{stroke:.1f}">'
            f'<circle cx="{cx - d / 2:.1f}" cy="{cy}" r="{r:.1f}"/>'
            f'<circle cx="{cx + d / 2:.1f}" cy="{cy}" r="{r:.1f}"/></g>')


def icon(circle=0.62):
    stripe = W / 8
    stripes = ''.join(f'<rect x="{i * stripe:.0f}" y="0" width="{stripe:.0f}" height="{W}" fill="{WEIN if i % 2 == 0 else ROSE}"/>' for i in range(8))
    k = circle / 0.62
    cd = W * circle
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">
<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="{8 * k:.1f}" stdDeviation="{10 * k:.1f}" flood-color="#000" flood-opacity=".25"/></filter></defs>
{stripes}
<circle cx="{W / 2}" cy="{W / 2}" r="{cd / 2:.1f}" fill="{CREME}" filter="url(#sh)"/>
{rings(W / 2, W / 2, cd, 46 * k)}
</svg>
'''


svg = icon()
(ROOT / 'icons' / 'app-icon.svg').write_text(svg)
(ROOT / 'icons' / 'icon.svg').write_text(svg)
(ROOT / 'icons' / 'app-icon-maskable.svg').write_text(icon(0.5))
print('ok')
