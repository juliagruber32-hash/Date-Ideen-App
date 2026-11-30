// Gibt die Filter für „osmium tags-filter“ aus – abgeleitet aus den Ortsarten der App (js/places.js),
// damit Katalog und Live-Suche dieselben Orte kennen. Grob vorfiltern; die genaue Zuordnung macht build.mjs.
//   node tools/katalog/filter.mjs > filter.txt
import { CATEGORIES } from '../../js/places.js';
import { osmCondition } from '../../js/catalog.js';

const out = new Set(CATEGORIES.flatMap((c) => c.filters.map(osmCondition)).filter(Boolean));
out.add('nwr/xmas:feature=market'); // Weihnachtsmärkte, deren Angaben nur in xmas:* stehen
console.log([...out].sort().join('\n'));
