// Google-Bewertungen – nur live auf der Detailseite eines Orts, ohne Zwischenspeichern
// (Nutzungsbedingungen der Google Maps Platform). Die Abfrage läuft über die Server-Funktion „places“:
// Der Schlüssel bleibt geheim, und ein Tageslimit hält die Nutzung im kostenlosen Kontingent.

let gProxy = null;
export function setGoogleProxy(fn) {
  gProxy = fn;
}
export const googleViaServer = () => !!gProxy;

/**
 * Bewertung eines Orts bei Google: { rating, count, mapsUri } oder null (nicht gefunden).
 * { limited: true }, wenn das Tageslimit erreicht ist – dann nur auf Google Maps verlinken.
 */
export async function googleRating(place) {
  if (!gProxy) return null;
  const data = await gProxy({ action: 'google_details', place: { name: place.name, street: place.street ?? '', lat: place.lat, lon: place.lon } });
  if (data?.limited) return { limited: true };
  return data?.rating ? { rating: data.rating, count: data.count ?? 0, mapsUri: data.mapsUri ?? '' } : null;
}
