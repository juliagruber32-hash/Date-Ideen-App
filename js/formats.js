// Date-Formate: wiederkehrende Abläufe, nach denen Datewell Dates aus echten Orten zusammenstellt.
// Erweiterbar: neues Format hinzufügen, Ortsarten (Kategorien aus places.js) und Bedingungen angeben.
// Später pro Land anpassbar (z. B. Weihnachtsmarkt nur, wo es ihn gibt).

/**
 * mains: Ortsarten für das Hauptprogramm. then: [Ortsart, Station, Minuten, 'vorher' | 'danach'].
 * Ortsart 'walk' = Spaziergang ohne festen Ort (nur trocken). when: Bedingungen.
 */
export const FORMATS = [
  {
    id: 'aktiv', name: 'Aktiv & Aufwärmen',
    mains: ['icerink', 'climbing', 'bowling', 'minigolf', 'karting', 'escape', 'arcade'],
    then: [['xmas', 'Punsch', 45, 'danach'], ['cafe', 'Kakao & Kuchen', 45, 'danach'], ['bar', 'Drink', 60, 'danach'], ['restaurant', 'Essen', 75, 'danach']],
    when: { moods: ['aktiv', 'lustig', 'abenteuerlich'] },
  },
  {
    id: 'dinner-walk', name: 'Dinner & Spaziergang',
    mains: ['restaurant', 'finedining'],
    then: [['walk', 'Abendspaziergang', 30, 'danach'], ['wine', 'Ein Glas Wein', 60, 'danach'], ['bar', 'Drink', 60, 'danach'], ['wine', 'Aperitif', 45, 'vorher']],
    when: { moods: ['romantisch', 'kulinarisch'] },
  },
  {
    id: 'kultur', name: 'Kultur & Drink',
    mains: ['cinema', 'theatre', 'livemusic', 'museum', 'gallery'],
    then: [['restaurant', 'Essen', 75, 'vorher'], ['wine', 'Ein Glas Wein', 60, 'danach'], ['bar', 'Drink', 60, 'danach'], ['cafe', 'Kaffee & Kuchen', 60, 'danach']],
    when: { moods: ['kultur', 'romantisch'] },
  },
  {
    id: 'genuss', name: 'Genuss-Abend',
    mains: ['wine', 'cocktail', 'bar', 'brewery'],
    then: [['restaurant', 'Abendessen', 105, 'danach']],
    when: { moods: ['kulinarisch', 'romantisch', 'lustig'] },
  },
  {
    id: 'draussen', name: 'Draußen & Picknick',
    mains: ['park', 'viewpoint', 'lake', 'zoo', 'boat'],
    then: [['icecream', 'Eis', 30, 'danach'], ['cafe', 'Café', 45, 'danach'], ['beergarden', 'Biergarten', 60, 'danach']],
    when: { moods: ['entspannt', 'romantisch'], dry: true, daylight: true },
  },
  {
    id: 'saison', name: 'Saisonal',
    mains: ['xmas', 'openair'],
    then: [['restaurant', 'Abendessen', 90, 'danach'], ['wine', 'Ein Glas Wein', 60, 'danach']],
    when: { moods: ['romantisch', 'gemütlich'] },
  },
  {
    id: 'wellness', name: 'Wellness & Ruhe',
    mains: ['spa', 'massage'],
    then: [['restaurant', 'Leichtes Abendessen', 75, 'danach']],
    when: { moods: ['entspannt', 'romantisch'] },
  },
];

export const formatOf = (catId) => FORMATS.find((f) => f.mains.includes(catId)) ?? null;

// Wie heißt das Essen im Titel? „Kino & Pasta davor“ statt „Kino & Restaurant“
const FOOD = [
  [/ital|pizza|pasta|trattoria|osteria/i, 'Pasta'], [/sushi|japan/i, 'Sushi'], [/ramen/i, 'Ramen'], [/thai/i, 'Thai-Curry'],
  [/vietnam|pho/i, 'Pho'], [/chines|asia/i, 'Asiatisch'], [/indi|curry/i, 'Curry'], [/griech|greek/i, 'Gyros'],
  [/burger/i, 'Burger'], [/steak|grill/i, 'Steak'], [/mexi|taco/i, 'Tacos'], [/span|tapas/i, 'Tapas'],
  [/bayer|bavar|regional|deutsch|german|wirt|bräu|gasthof|gasthaus/i, 'Wirtshaus'], [/französ|french|bistro/i, 'Bistro'], [/türk|turk|döner|kebab/i, 'Mezze'],
];
export function foodWord(p) {
  const t = `${p?.cuisine ?? ''} ${p?.name ?? ''}`;
  return FOOD.find(([re]) => re.test(t))?.[1] ?? 'Dinner';
}
