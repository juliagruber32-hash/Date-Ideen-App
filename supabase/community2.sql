-- Datewell – Community, Ausbau 2
-- Zustimmung beider Partner, Melden von Fotos und Links, Link-Prüfung für neue Konten,
-- „Nachgemacht“ mit Tipp-Chips und Fotos, „Wollen wir auch!“, Empfehlungen von Datewell.
-- Voraussetzung: setup.sql, partner.sql und community.sql sind ausgeführt.
-- Einmal im Supabase SQL Editor ausführen (läuft auch mehrfach ohne Schaden).

-- ------------------------------------------------------------ Neue Spalten
alter table public.community_ideas add column if not exists pending boolean not null default false;   -- wartet auf Zustimmung des Partners
alter table public.community_ideas add column if not exists curated boolean not null default false;   -- „Von Datewell empfohlen“ (nur Moderation)
alter table public.community_reports add column if not exists target text not null default 'date';    -- date | photo | link | recipe | review
alter table public.community_reports add column if not exists ref text;                                -- Foto- oder Link-Adresse

drop index if exists public.community_reports_once;
create unique index if not exists community_reports_once2 on public.community_reports
  (idea_id, user_id, coalesce(review_id, '00000000-0000-0000-0000-000000000000'::uuid), target, coalesce(ref, ''));

-- Nur die Moderation darf „curated“ setzen; Teilende dürfen „pending“ beim Anlegen setzen
revoke update on public.community_ideas from authenticated;
grant update (idea, display_name, appeal, appeal_at) on public.community_ideas to authenticated;

-- ------------------------------------------------------------ Hilfsfunktionen
-- Gehört u zum selben Paar wie die angemeldete Person (oder ist es die Person selbst)?
create or replace function public.same_couple(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select u = auth.uid() or exists (
    select 1 from members a join members b on a.couple_id = b.couple_id
     where a.user_id = auth.uid() and b.user_id = u);
$$;
create or replace function public.my_couple() returns uuid language sql stable security definer set search_path = public as $$
  select couple_id from members where user_id = auth.uid() order by joined_at limit 1;
$$;

-- Neue Konten (jünger als 14 Tage oder noch kein erlebtes Date): Links erst nach Freigabe sichtbar
create or replace function public.needs_link_review(u uuid) returns boolean language sql stable security definer set search_path = public, auth as $$
  select coalesce((select created_at > now() - interval '14 days' from auth.users where id = u), true)
      or not exists (
        select 1 from members m join docs d on d.couple_id = m.couple_id
         where m.user_id = u and d.path like 'dates/%' and (d.data->>'date') < to_char(now() at time zone 'Europe/Berlin', 'YYYY-MM-DD'));
$$;

-- ------------------------------------------------------------ Geheimnisse im Supabase Vault (verschlüsselt)
-- Das cron-Geheimnis, der Schlüssel für die Link-Signatur und die Schlüssel für Handy-Mitteilungen liegen
-- verschlüsselt im Vault (Supabase → Project Settings → Vault). In dieser Datei, im Repo und in der App steht kein Wert:
-- Neue Geheimnisse erzeugt die Datenbank selbst (je 64 zufällige Hex-Zeichen). Lesen dürfen sie nur die
-- Server-Funktionen (Service-Schlüssel) über server_secret() und die Datenbank selbst (Trigger, Zeitsteuerung).
-- Werte aus der früheren Tabelle app_secrets (notify.sql) werden übernommen und dort gelöscht.
do $$ begin
  create extension if not exists supabase_vault with schema vault;
exception when others then null; -- bei Supabase vorinstalliert
end $$;
create extension if not exists pgcrypto with schema extensions;

do $$
declare
  n text;
  v text;
begin
  foreach n in array array['cron', 'links', 'vapid_public', 'vapid_private'] loop
    if not exists (select 1 from vault.secrets where name = 'datewell_' || n) then
      v := null;
      if to_regclass('public.app_secrets') is not null then
        execute 'select value from public.app_secrets where name = $1' into v using n;
      end if;
      if v is null and n in ('cron', 'links') then
        v := encode(extensions.gen_random_bytes(32), 'hex');
      end if;
      if v is not null then
        perform vault.create_secret(v, 'datewell_' || n, 'Datewell: ' || n);
      end if;
    end if;
  end loop;
  if to_regclass('public.app_secrets') is not null then
    execute 'delete from public.app_secrets where name in (''cron'', ''links'', ''vapid_public'', ''vapid_private'')';
  end if;
end $$;

-- Nur für die Server-Funktionen (Service-Schlüssel): Geheimnis lesen bzw. einmalig anlegen (VAPID)
create or replace function public.server_secret(n text) returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'datewell_' || n limit 1;
$$;
create or replace function public.set_server_secret(n text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if n not in ('vapid_public', 'vapid_private') then raise exception 'nicht erlaubt'; end if;
  if not exists (select 1 from vault.secrets where name = 'datewell_' || n) then
    perform vault.create_secret(v, 'datewell_' || n, 'Datewell: ' || n);
  end if;
end $$;
revoke execute on function public.server_secret(text) from public, anon, authenticated;
revoke execute on function public.set_server_secret(text, text) from public, anon, authenticated;
grant execute on function public.server_secret(text) to service_role;
grant execute on function public.set_server_secret(text, text) to service_role;

-- Mitteilungen alle 10 Minuten: das cron-Geheimnis jetzt aus dem Vault (ersetzt den Eintrag aus notify.sql)
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'dately-notify';
  perform cron.schedule('dately-notify', '*/10 * * * *', $job$
    select net.http_post(
      url := 'https://ybkrnoigcnprymhuylrz.supabase.co/functions/v1/notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'datewell_cron')),
      body := '{"action":"cron"}'::jsonb
    );
  $job$);
exception when others then null;
end $$;

-- ------------------------------------------------------------ Signatur geprüfter Links
-- Die Server-Funktion „links“ signiert jede geprüfte Adresse (HMAC-SHA256 mit dem Vault-Geheimnis „datewell_links“).
-- Neue Links ohne gültige Signatur lehnt die Datenbank ab – auch wenn jemand die App umgeht.

-- ------------------------------------------------------------ Links an geteilten Dates prüfen (bei jedem Speichern)
-- Nur https, keine gekürzten Links, höchstens 3. Neue Links von neuen Konten: „pending“ bis zur Freigabe.
create or replace function public.check_links() returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  l jsonb;
  out jsonb := '[]'::jsonb;
  old_ok text[] := '{}';
  old_all text[] := '{}';
  newbie boolean;
  u text;
  secret text := (select decrypted_secret from vault.decrypted_secrets where name = 'datewell_links' limit 1);
begin
  -- Server (Link-Check) und Moderation dürfen den Prüfstatus selbst setzen
  if auth.uid() is null or public.is_moderator() then return new; end if;
  if not (new.idea ? 'links') or jsonb_typeof(new.idea->'links') <> 'array' then return new; end if;
  if tg_op = 'UPDATE' and old.idea ? 'links' then
    select coalesce(array_agg(x->>'url'), '{}') into old_ok
      from jsonb_array_elements(old.idea->'links') x where coalesce(x->>'review', 'ok') = 'ok';
    select coalesce(array_agg(x->>'url'), '{}') into old_all from jsonb_array_elements(old.idea->'links') x;
  end if;
  newbie := public.needs_link_review(new.author);
  for l in select * from jsonb_array_elements(new.idea->'links') loop
    u := coalesce(l->>'url', '');
    if u !~* '^https://[^/\s]+' then raise exception 'Nur sichere Links (https) sind erlaubt.'; end if;
    if u ~* '^https://(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|rb\.gy|t\.ly|s\.id|lnkd\.in|amzn\.to|kurzelinks\.de)(/|$)' then
      raise exception 'Gekürzte Links sind nicht erlaubt – bitte die vollständige Adresse einfügen.';
    end if;
    -- Neuer Link: muss von der Server-Funktion geprüft und signiert sein
    if not (u = any(old_all)) and (secret is null or coalesce(l->>'sig', '') <> encode(hmac(u, secret, 'sha256'), 'hex')) then
      raise exception 'Dieser Link wurde nicht geprüft. Bitte den Link in der App neu hinzufügen.';
    end if;
    l := l - 'review';
    l := l || jsonb_build_object('review', case when u = any(old_ok) or not newbie then 'ok' else 'pending' end);
    out := out || jsonb_build_array(l);
  end loop;
  if jsonb_array_length(out) > 3 then raise exception 'Höchstens 3 Links pro Date.'; end if;
  new.idea := jsonb_set(new.idea, '{links}', out);
  return new;
end $$;
drop trigger if exists check_links on public.community_ideas;
create trigger check_links before insert or update of idea on public.community_ideas for each row execute function public.check_links();

-- ------------------------------------------------------------ Zustimmung beider Partner
-- Der Partner stimmt zu: Date wird sichtbar, gewählte Fotos werden eingetragen.
create or replace function public.approve_share(i uuid, photos text[] default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from community_ideas where id = i and public.same_couple(author)) then raise exception 'keine Berechtigung'; end if;
  update community_ideas
     set pending = false,
         idea = case when photos is null then idea else jsonb_set(idea, '{photos}', to_jsonb(photos[1:12])) end
   where id = i;
end $$;
-- Fotos eines geteilten Dates setzen – auch durch den Partner (nicht nur die teilende Person)
create or replace function public.couple_set_photos(i uuid, photos text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from community_ideas where id = i and public.same_couple(author)) then raise exception 'keine Berechtigung'; end if;
  update community_ideas set idea = case when coalesce(array_length(photos, 1), 0) = 0 then idea - 'photos' else jsonb_set(idea, '{photos}', to_jsonb(photos[1:12])) end where id = i;
end $$;
-- Zurückziehen – auch durch den Partner
create or replace function public.couple_withdraw(i uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from community_ideas where id = i and public.same_couple(author);
end $$;

-- ------------------------------------------------------------ Nachgemacht, Tipp-Chips, „Wollen wir auch!“
create table if not exists public.community_did (
  idea_id uuid not null references public.community_ideas(id) on delete cascade,
  couple_id uuid not null,
  user_id uuid not null default auth.uid(),
  chips text[] not null default '{}',
  photos text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (idea_id, couple_id)
);
create table if not exists public.community_wants (
  idea_id uuid not null references public.community_ideas(id) on delete cascade,
  couple_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (idea_id, couple_id)
);
-- Protokoll für „Euer Date wurde 5× übernommen“ (wöchentliche Mitteilung)
create table if not exists public.community_uses (
  idea_id uuid not null references public.community_ideas(id) on delete cascade,
  couple_id uuid,
  at timestamptz not null default now()
);
create index if not exists community_uses_idea on public.community_uses(idea_id, at);
alter table public.community_did enable row level security;
alter table public.community_wants enable row level security;
alter table public.community_uses enable row level security;
-- Gelesen wird nur über Funktionen (keine Paar-Kennungen nach außen)

-- Erlaubte Tipp-Chips
create or replace function public.valid_chips(c text[]) returns text[] language sql immutable as $$
  select coalesce(array_agg(x), '{}') from unnest(c) x
   where x in ('offen', 'geschlossen', 'reservieren', 'parken', 'oepnv', 'regen', 'guenstiger', 'teurer', 'ruhig', 'voll');
$$;

create or replace function public.did_idea(i uuid, chips text[], photos text[]) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid := public.my_couple();
begin
  if c is null or public.is_banned() then raise exception 'nicht möglich'; end if;
  if exists (select 1 from community_ideas where id = i and public.same_couple(author)) then return; end if; -- eigenes Date zählt nicht
  insert into community_did (idea_id, couple_id, user_id, chips, photos)
       values (i, c, auth.uid(), public.valid_chips(chips), coalesce(photos[1:6], '{}'))
  on conflict (idea_id, couple_id) do update set chips = excluded.chips, photos = excluded.photos, user_id = excluded.user_id;
end $$;

create or replace function public.want_idea(i uuid, want boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid := public.my_couple();
begin
  if c is null then raise exception 'nicht angemeldet'; end if;
  if want then insert into community_wants (idea_id, couple_id) values (i, c) on conflict do nothing;
  else delete from community_wants where idea_id = i and couple_id = c; end if;
end $$;

create or replace function public.my_wants() returns setof uuid language sql stable security definer set search_path = public as $$
  select idea_id from community_wants where couple_id = public.my_couple();
$$;

-- Übernehmen zählt weiter mit und wird protokolliert
create or replace function public.use_idea(i uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update community_ideas set uses = uses + 1 where id = i and not hidden;
  if found and not exists (select 1 from community_ideas where id = i and public.same_couple(author)) then
    insert into community_uses (idea_id, couple_id) values (i, public.my_couple());
  end if;
end $$;

-- Details für die Detailseite: Tipp-Chips mit Anzahl und Fotos von Paaren, die es nachgemacht haben
create or replace function public.community_details(i uuid)
returns table (chips jsonb, did_photos text[], did_count int, want_count int, i_want boolean, i_did boolean)
language sql stable security definer set search_path = public as $$
  select
    coalesce((select jsonb_object_agg(chip, n) from (select unnest(chips) chip, count(*) n from community_did where idea_id = i group by 1) x), '{}'::jsonb),
    coalesce((select array_agg(p) from (select unnest(d.photos) p from community_did d where d.idea_id = i order by d.created_at desc limit 12) y
               where p not in (select coalesce(ref, '') from community_reports where idea_id = i and target = 'photo' and not done group by ref having count(*) >= 3)), '{}'),
    (select count(*)::int from community_did where idea_id = i),
    (select count(*)::int from community_wants where idea_id = i),
    exists (select 1 from community_wants where idea_id = i and couple_id = public.my_couple()),
    exists (select 1 from community_did where idea_id = i and couple_id = public.my_couple());
$$;

-- Eigene geteilte Dates des Paares (beide Partner) mit Zahlen
create or replace function public.couple_shares()
returns table (id uuid, idea jsonb, city text, display_name text, hidden boolean, pending boolean, mod_reason text, appeal text,
               created_at timestamptz, uses int, did_count int, want_count int, avg_stars numeric, rating_count int)
language sql stable security definer set search_path = public as $$
  select i.id, i.idea, i.city, i.display_name, i.hidden, i.pending, i.mod_reason, i.appeal, i.created_at, i.uses,
         (select count(*)::int from community_did d where d.idea_id = i.id),
         (select count(*)::int from community_wants w where w.idea_id = i.id),
         coalesce((select round(avg(r.stars)::numeric, 1) from community_ratings r where r.idea_id = i.id and not r.hidden), 0),
         (select count(*)::int from community_ratings r where r.idea_id = i.id and not r.hidden)
    from community_ideas i
   where public.same_couple(i.author)
   order by i.created_at desc;
$$;

-- Zahlen für die Übersicht (die Tabellen selbst sind nicht lesbar)
create or replace function public.did_count(i uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from community_did where idea_id = i;
$$;
create or replace function public.want_count(i uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from community_wants where idea_id = i;
$$;
grant execute on function public.did_count(uuid) to authenticated;
grant execute on function public.want_count(uuid) to authenticated;

-- ------------------------------------------------------------ Übersicht: ohne Wartende, ohne gemeldete Fotos/ungeprüfte Links
drop view if exists public.community_feed;
create view public.community_feed with (security_invoker = true) as
  select i.id,
         case when public.same_couple(i.author) then i.idea else
           jsonb_set(i.idea, '{links}', coalesce((
             select jsonb_agg(l) from jsonb_array_elements(coalesce(i.idea->'links', '[]'::jsonb)) l
              where coalesce(l->>'review', 'ok') = 'ok' and not coalesce((l->>'hidden')::boolean, false) and coalesce(l->>'status', 'ok') not in ('broken', 'unsafe')), '[]'::jsonb))
         end as idea,
         i.city, i.lat, i.lon, i.moods, i.cost, i.place, i.uses, i.created_at, i.display_name, i.curated,
         public.same_couple(i.author) as mine,
         coalesce(round(avg(r.stars)::numeric, 1), 0) as avg_stars,
         count(r.stars)::int as rating_count,
         public.did_count(i.id) as did_count,
         public.want_count(i.id) as want_count
    from public.community_ideas i
    left join public.community_ratings r on r.idea_id = i.id and not r.hidden
   where not i.hidden
     and (not i.pending or public.same_couple(i.author))
     and i.author not in (select blocked from public.community_blocks where user_id = auth.uid())
     and not public.user_banned(i.author)
   group by i.id;
grant select on public.community_feed to authenticated;

-- ------------------------------------------------------------ Melden: auch Fotos, Links, eigene Rezepte
-- target: 'date' | 'photo' | 'link' | 'recipe'; ref: Foto- bzw. Link-Adresse
create or replace function public.report_item(i uuid, target text, ref text, reason text, note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'nicht angemeldet'; end if;
  if target not in ('date', 'photo', 'link', 'recipe') then raise exception 'unbekannt'; end if;
  insert into community_reports (idea_id, user_id, reason, note, target, ref, title)
       values (i, auth.uid(), left(reason, 60), left(note, 500), target, nullif(left(ref, 600), ''), (select left(idea->>'title', 80) from community_ideas where id = i))
  on conflict do nothing;
end $$;

-- Nach drei Meldungen: Date ausblenden bzw. Foto/Link/Rezept herausnehmen, bis die Moderation entscheidet
create or replace function public.hide_reported()
returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if new.review_id is not null then
    if (select count(*) from community_reports where review_id = new.review_id and not done) >= 3 then
      update community_ratings set hidden = true where id = new.review_id;
    end if;
    return new;
  end if;
  if coalesce(new.target, 'date') = 'date' then
    if (select count(*) from community_reports where idea_id = new.idea_id and review_id is null and coalesce(target, 'date') = 'date' and not done) >= 3 then
      update community_ideas set hidden = true, mod_reason = coalesce(mod_reason, 'Mehrfach gemeldet – wird geprüft'), moderated_at = now() where id = new.idea_id;
    end if;
    return new;
  end if;
  select count(*) into n from community_reports where idea_id = new.idea_id and target = new.target and coalesce(ref, '') = coalesce(new.ref, '') and not done;
  if n < 3 then return new; end if;
  if new.target = 'photo' then
    update community_ideas set idea = jsonb_set(idea, '{photos}', coalesce((select jsonb_agg(p) from jsonb_array_elements_text(coalesce(idea->'photos', '[]')) p where p <> new.ref), '[]'::jsonb))
                                     || jsonb_build_object('removedPhotos', coalesce(idea->'removedPhotos', '[]'::jsonb) || to_jsonb(new.ref))
     where id = new.idea_id;
  elsif new.target = 'link' then
    update community_ideas set idea = jsonb_set(idea, '{links}', coalesce((select jsonb_agg(case when l->>'url' = new.ref then l || '{"hidden": true}'::jsonb else l end)
                                     from jsonb_array_elements(coalesce(idea->'links', '[]')) l), '[]'::jsonb))
     where id = new.idea_id;
  elsif new.target = 'recipe' then
    update community_ideas set idea = idea || jsonb_build_object('ownRecipeHidden', true) where id = new.idea_id;
  end if;
  return new;
end $$;
drop trigger if exists hide_reported on public.community_reports;
create trigger hide_reported after insert on public.community_reports for each row execute function public.hide_reported();

-- ------------------------------------------------------------ Moderation: auch Fotos, Links (inkl. Freigabe neuer Konten), Rezepte
drop function if exists public.moderation_queue();
create or replace function public.moderation_queue()
returns table (idea_id uuid, review_id uuid, title text, content jsonb, comment text, display_name text, city text, hidden boolean,
               mod_reason text, appeal text, reports int, reasons text[], notes text[], last_report timestamptz, target text, ref text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_moderator() then raise exception 'keine Berechtigung'; end if;
  return query
    select i.id, rp.review_id, i.idea->>'title', i.idea, rv.comment, i.display_name, i.city,
           coalesce(rv.hidden, i.hidden), i.mod_reason, i.appeal,
           count(rp.*)::int, array_agg(distinct rp.reason), array_remove(array_agg(rp.note), null), max(rp.created_at),
           coalesce(rp.target, 'date'), rp.ref
      from community_reports rp
      join community_ideas i on i.id = rp.idea_id
      left join community_ratings rv on rv.id = rp.review_id
     where not rp.done
     group by i.id, rp.review_id, rv.comment, rv.hidden, rp.target, rp.ref
    union all
    -- Einsprüche gegen Ausblendungen ohne offene Meldung
    select i.id, null::uuid, i.idea->>'title', i.idea, null::text, i.display_name, i.city, i.hidden, i.mod_reason, i.appeal, 0, '{}'::text[], '{}'::text[], i.appeal_at, 'date', null::text
      from community_ideas i
     where i.hidden and i.appeal is not null
       and not exists (select 1 from community_reports rp where rp.idea_id = i.id and not rp.done)
    union all
    -- Links von neuen Konten, die auf Freigabe warten
    select i.id, null::uuid, i.idea->>'title', i.idea, null::text, i.display_name, i.city, i.hidden, null::text, null::text, 0, '{}'::text[], '{}'::text[], i.created_at, 'link-review', l->>'url'
      from community_ideas i, jsonb_array_elements(coalesce(i.idea->'links', '[]'::jsonb)) l
     where l->>'review' = 'pending'
    order by 14 desc;
end $$;
grant execute on function public.moderation_queue() to authenticated;

-- action: 'keep' (in Ordnung / Link freigeben) | 'remove' (Foto/Link/Rezept entfernen) | wie bisher 'hide' | 'delete' | 'ban'
create or replace function public.moderate_item(i uuid, target text, ref text, action text, reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_moderator() then raise exception 'keine Berechtigung'; end if;
  if target in ('date', 'review') or target is null then raise exception 'bitte moderate() verwenden'; end if;
  if target = 'photo' then
    if action = 'keep' then -- zurückholen, falls automatisch entfernt
      update community_ideas set idea = jsonb_set(idea - 'removedPhotos', '{photos}', coalesce(idea->'photos', '[]'::jsonb) || to_jsonb(ref))
                                       || jsonb_build_object('removedPhotos', coalesce((select jsonb_agg(p) from jsonb_array_elements_text(coalesce(idea->'removedPhotos', '[]')) p where p <> ref), '[]'::jsonb))
       where id = i and coalesce(idea->'removedPhotos', '[]'::jsonb) ? ref;
    else
      update community_ideas set idea = jsonb_set(idea, '{photos}', coalesce((select jsonb_agg(p) from jsonb_array_elements_text(coalesce(idea->'photos', '[]')) p where p <> ref), '[]'::jsonb)) where id = i;
      update community_did set photos = array_remove(photos, ref) where idea_id = i;
    end if;
  elsif target in ('link', 'link-review') then
    update community_ideas set idea = jsonb_set(idea, '{links}', coalesce((
      select jsonb_agg(case when l->>'url' = ref then (l - 'hidden') || '{"review": "ok"}'::jsonb else l end) from jsonb_array_elements(coalesce(idea->'links', '[]')) l
       where action = 'keep' or l->>'url' <> ref), '[]'::jsonb))
     where id = i;
  elsif target = 'recipe' then
    if action = 'keep' then update community_ideas set idea = idea - 'ownRecipeHidden' where id = i;
    else update community_ideas set idea = idea - 'ownRecipe' - 'ownRecipeHidden' where id = i; end if;
  end if;
  update community_reports set done = true, outcome = action where idea_id = i and community_reports.target = moderate_item.target and coalesce(community_reports.ref, '') = coalesce(moderate_item.ref, '') and not done;
  if action = 'ban' then
    insert into community_bans (user_id, reason) select author, nullif(reason, '') from community_ideas where id = i
    on conflict (user_id) do update set reason = excluded.reason;
  end if;
end $$;

-- Empfehlungen von Datewell (nur Moderation): als „Von Datewell empfohlen“ markieren
create or replace function public.set_curated(i uuid, on_ boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_moderator() then raise exception 'keine Berechtigung'; end if;
  update community_ideas set curated = on_ where id = i;
end $$;

-- ------------------------------------------------------------ Link-Check (Server, monatlich): Ergebnis eintragen
-- Nur mit dem Service-Schlüssel der Server-Funktion „links“ aufrufbar (nicht aus der App).
create or replace function public.set_link_status(i uuid, url text, status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update community_ideas set idea = jsonb_set(idea, '{links}', coalesce((
    select jsonb_agg(case when l->>'url' = url then l || jsonb_build_object('status', status, 'checked', to_char(now(), 'YYYY-MM-DD')) else l end)
      from jsonb_array_elements(coalesce(idea->'links', '[]')) l), '[]'::jsonb))
   where id = i;
end $$;
revoke execute on function public.set_link_status(uuid, text, text) from public, anon, authenticated;

-- ------------------------------------------------------------ Rechte
grant execute on function public.same_couple(uuid) to authenticated;
grant execute on function public.approve_share(uuid, text[]) to authenticated;
grant execute on function public.couple_set_photos(uuid, text[]) to authenticated;
grant execute on function public.couple_withdraw(uuid) to authenticated;
grant execute on function public.did_idea(uuid, text[], text[]) to authenticated;
grant execute on function public.want_idea(uuid, boolean) to authenticated;
grant execute on function public.my_wants() to authenticated;
grant execute on function public.use_idea(uuid) to authenticated;
grant execute on function public.community_details(uuid) to authenticated;
grant execute on function public.couple_shares() to authenticated;
grant execute on function public.report_item(uuid, text, text, text, text) to authenticated;
grant execute on function public.moderate_item(uuid, text, text, text, text) to authenticated;
grant execute on function public.set_curated(uuid, boolean) to authenticated;
revoke execute on function public.needs_link_review(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------ Meldungen begrenzen
-- Höchstens 10 Meldungen pro Konto in 24 Stunden. Dasselbe Konto zählt pro Inhalt nur einmal
-- (eindeutiger Index community_reports_once2 oben) – auch beim automatischen Ausblenden nach 3 Meldungen.
create or replace function public.limit_reports() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from community_reports where user_id = new.user_id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'Du hast heute schon 10 Meldungen geschickt – danke! Weitere Meldungen gehen morgen wieder.';
  end if;
  return new;
end $$;
drop trigger if exists limit_reports on public.community_reports;
create trigger limit_reports before insert on public.community_reports for each row execute function public.limit_reports();

-- ------------------------------------------------------------ Titelbilder für Ideen und Sammlungen
-- Schlüssel: Ideen-ID (z. B. „pasta-abend“) oder „coll:<Sammlung>“ (z. B. „coll:advent“).
-- Lesen dürfen alle, schreiben nur die Moderation (Rolle in der Datenbank, Row Level Security).
create table if not exists public.idea_images (
  key text primary key check (char_length(key) <= 80),
  url text not null check (url ~ '^https://'),
  credit text not null check (char_length(credit) between 2 and 120),       -- Quelle/Fotograf
  license text not null check (char_length(license) between 2 and 60),      -- z. B. „Eigenes Foto“, „Unsplash-Lizenz“, „CC0“
  source text check (source is null or source ~ '^https://'),               -- Link zur Bildquelle (optional)
  path text,                                                                -- Datei im Speicher idea-images
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.idea_images enable row level security;
drop policy if exists "titelbilder lesen" on public.idea_images;
create policy "titelbilder lesen" on public.idea_images for select using (true);
drop policy if exists "titelbilder schreiben" on public.idea_images;
create policy "titelbilder schreiben" on public.idea_images for all to authenticated using (public.is_moderator()) with check (public.is_moderator());
grant select on public.idea_images to anon, authenticated;
grant insert, update, delete on public.idea_images to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('idea-images', 'idea-images', true, 4194304, array['image/jpeg', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "titelbilder hochladen" on storage.objects;
create policy "titelbilder hochladen" on storage.objects for insert to authenticated
  with check (bucket_id = 'idea-images' and public.is_moderator());
drop policy if exists "titelbilder ersetzen" on storage.objects;
create policy "titelbilder ersetzen" on storage.objects for update to authenticated
  using (bucket_id = 'idea-images' and public.is_moderator());
drop policy if exists "titelbilder löschen" on storage.objects;
create policy "titelbilder löschen" on storage.objects for delete to authenticated
  using (bucket_id = 'idea-images' and public.is_moderator());
drop policy if exists "titelbilder lesen" on storage.objects;
create policy "titelbilder lesen" on storage.objects for select
  using (bucket_id = 'idea-images');

-- ------------------------------------------------------------ Limit für Link-Prüfungen (Server-Funktion „links“: 30 pro Konto und Stunde)
create table if not exists public.link_checks (
  user_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists link_checks_user on public.link_checks(user_id, at);
alter table public.link_checks enable row level security; -- nur die Server-Funktion (Service-Schlüssel) schreibt und liest
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'datewell-link-checks-cleanup';
  perform cron.schedule('datewell-link-checks-cleanup', '37 4 * * *', 'delete from public.link_checks where at < now() - interval ''1 day''');
exception when others then null;
end $$;

-- ------------------------------------------------------------ Gesprächskarten: weitere Stapel ohne App-Update
-- Die freigegebenen Grundstapel liegen in data/gespraechskarten.json. Neue Stapel legt die Moderation hier an
-- (in der App: Moderation → Gesprächskarten). Gleicher Schlüssel = ersetzt den Stapel aus der Datei.
create table if not exists public.talk_decks (
  key text primary key check (key ~ '^[a-z0-9-]{2,40}$'),
  title text not null check (char_length(title) between 2 and 60),
  subtitle text check (subtitle is null or char_length(subtitle) <= 140),
  questions text[] not null check (array_length(questions, 1) between 3 and 60),
  active boolean not null default true,
  sort int not null default 100,
  updated_at timestamptz not null default now()
);
alter table public.talk_decks enable row level security;
drop policy if exists "stapel lesen" on public.talk_decks;
create policy "stapel lesen" on public.talk_decks for select using (true);
drop policy if exists "stapel schreiben" on public.talk_decks;
create policy "stapel schreiben" on public.talk_decks for all to authenticated using (public.is_moderator()) with check (public.is_moderator());
grant select on public.talk_decks to anon, authenticated;
grant insert, update, delete on public.talk_decks to authenticated;

-- ------------------------------------------------------------ Monatlicher Link-Check (Server-Funktion „links-cron“, am 1. um 5:23 Uhr)
-- Braucht pg_cron/pg_net; das cron-Geheimnis kommt aus dem Vault (siehe oben).
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'datewell-links';
  perform cron.schedule('datewell-links', '23 5 1 * *', $job$
    select net.http_post(
      url := 'https://ybkrnoigcnprymhuylrz.supabase.co/functions/v1/links-cron',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'datewell_cron')),
      body := '{"action":"cron"}'::jsonb,
      timeout_milliseconds := 300000
    );
  $job$);
exception when others then null;
end $$;
