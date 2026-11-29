// Fester Supabase-Zugang für alle, die Datewell nutzen (Konten, gemeinsamer Speicher, Community).
// Beide Werte sind öffentlich gedacht – geschützt wird über die Zugriffsregeln in supabase/setup.sql.
// Niemals den „secret“- oder „service_role“-Schlüssel hier eintragen.
export const SUPABASE = {
  url: 'https://ybkrnoigcnprymhuylrz.supabase.co',
  key: 'sb_publishable_50SErk-jAkJG8_tkX2az1A_87St1iRT',
  // „Mit Apple anmelden“ – erst einschalten, wenn Apple in Supabase eingerichtet ist (siehe README)
  apple: false,
};

// Google Kalender: OAuth-Client-ID (öffentlich, kein Geheimnis). Wird einmal hier eingetragen – nie von Nutzern.
export const GOOGLE = { clientId: '' };
