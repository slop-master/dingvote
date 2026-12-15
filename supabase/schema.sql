-- Dingvote™ database schema.
-- Paste this whole file into Supabase → SQL Editor → New query, then click Run.
-- Safe to re-run.
--
-- Security model:
--   * Anyone with the site can read polls and votes.
--   * Nobody can write to tables directly; all writes go through the functions below.
--   * Each poll gets a random admin code (returned once, at creation). Only its SHA-256
--     hash is stored, in a table the public key cannot read.
--   * One ballot per name per poll (case-insensitive). Voting again under the same name
--     replaces the earlier ballot. Honor system.

-- ---------- Tables ----------

create table if not exists public.polls (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 2000),
  options     jsonb not null,  -- array of option labels, e.g. ["Room A", "Room B"]
  method      text not null check (method in
                ('plurality','approval','irv','borda','condorcet','score','star')),
  is_open     boolean not null default true,
  hide_results boolean not null default false,
  closes_at   timestamptz,
  created_at  timestamptz not null default now()
);

alter table public.polls add column if not exists hide_results boolean not null default false;

create table if not exists public.poll_secrets (
  poll_id    uuid primary key references public.polls(id) on delete cascade,
  admin_hash text not null
);

create table if not exists public.votes (
  id          uuid primary key default gen_random_uuid(),
  poll_id     uuid not null references public.polls(id) on delete cascade,
  voter_name  text not null check (char_length(btrim(voter_name)) between 1 and 60),
  ballot      jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index if not exists votes_one_per_name
  on public.votes (poll_id, lower(btrim(voter_name)));
create index if not exists votes_poll_id on public.votes (poll_id);

-- ---------- Row level security ----------

alter table public.polls        enable row level security;
alter table public.poll_secrets enable row level security;
alter table public.votes        enable row level security;

drop policy if exists "polls are public" on public.polls;
create policy "polls are public" on public.polls for select using (true);

drop policy if exists "votes are public" on public.votes;
create policy "votes are public" on public.votes for select using (true);

-- poll_secrets has no policies: invisible to the public key.

revoke all on public.polls, public.votes, public.poll_secrets from anon, authenticated;
grant select on public.polls, public.votes to anon, authenticated;

-- ---------- Functions ----------

create or replace function public._dv_hash(p_code text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex');
$$;

create or replace function public._dv_is_admin(p_poll_id uuid, p_code text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from poll_secrets
    where poll_id = p_poll_id and admin_hash = _dv_hash(p_code)
  );
$$;

create or replace function public.create_poll(
  p_title text,
  p_description text,
  p_options jsonb,
  p_method text,
  p_closes_at timestamptz default null,
  p_hide_results boolean default false
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_id   uuid;
  v_code text := replace(gen_random_uuid()::text, '-', '');
begin
  if jsonb_typeof(p_options) <> 'array'
     or jsonb_array_length(p_options) not between 2 and 30 then
    raise exception 'A poll needs between 2 and 30 options';
  end if;

  insert into polls (title, description, options, method, closes_at, hide_results)
  values (btrim(p_title), coalesce(p_description, ''), p_options, p_method, p_closes_at,
          coalesce(p_hide_results, false))
  returning id into v_id;

  insert into poll_secrets (poll_id, admin_hash) values (v_id, _dv_hash(v_code));

  return json_build_object('id', v_id, 'admin_code', v_code);
end;
$$;

create or replace function public.cast_vote(
  p_poll_id uuid,
  p_name text,
  p_ballot jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_poll polls;
begin
  select * into v_poll from polls where id = p_poll_id;
  if not found then
    raise exception 'That poll does not exist';
  end if;
  if not v_poll.is_open or (v_poll.closes_at is not null and v_poll.closes_at <= now()) then
    raise exception 'This poll is closed';
  end if;
  if pg_column_size(p_ballot) > 8000 then
    raise exception 'Ballot too large';
  end if;

  insert into votes (poll_id, voter_name, ballot)
  values (p_poll_id, btrim(p_name), p_ballot)
  on conflict (poll_id, lower(btrim(voter_name)))
  do update set ballot = excluded.ballot,
                voter_name = excluded.voter_name,
                updated_at = now();
end;
$$;

create or replace function public.check_admin(p_poll_id uuid, p_code text)
returns boolean language sql stable security definer set search_path = public as $$
  select _dv_is_admin(p_poll_id, p_code);
$$;

create or replace function public.set_poll_open(p_poll_id uuid, p_code text, p_open boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not _dv_is_admin(p_poll_id, p_code) then
    raise exception 'Wrong admin code';
  end if;
  update polls
     set is_open = p_open,
         closes_at = case when p_open and closes_at <= now() then null else closes_at end
   where id = p_poll_id;
end;
$$;

create or replace function public.delete_poll(p_poll_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not _dv_is_admin(p_poll_id, p_code) then
    raise exception 'Wrong admin code';
  end if;
  delete from polls where id = p_poll_id;
end;
$$;

create or replace function public.delete_vote(p_poll_id uuid, p_code text, p_vote_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not _dv_is_admin(p_poll_id, p_code) then
    raise exception 'Wrong admin code';
  end if;
  delete from votes where id = p_vote_id and poll_id = p_poll_id;
end;
$$;

revoke all on function public._dv_hash(text)                 from public, anon, authenticated;
revoke all on function public._dv_is_admin(uuid, text)       from public, anon, authenticated;
revoke all on function public.create_poll(text, text, jsonb, text, timestamptz, boolean) from public;
revoke all on function public.cast_vote(uuid, text, jsonb)   from public;
revoke all on function public.check_admin(uuid, text)        from public;
revoke all on function public.set_poll_open(uuid, text, boolean) from public;
revoke all on function public.delete_poll(uuid, text)        from public;
revoke all on function public.delete_vote(uuid, text, uuid)  from public;

grant execute on function public.create_poll(text, text, jsonb, text, timestamptz, boolean) to anon, authenticated;
grant execute on function public.cast_vote(uuid, text, jsonb)       to anon, authenticated;
grant execute on function public.check_admin(uuid, text)            to anon, authenticated;
grant execute on function public.set_poll_open(uuid, text, boolean) to anon, authenticated;
grant execute on function public.delete_poll(uuid, text)            to anon, authenticated;
grant execute on function public.delete_vote(uuid, text, uuid)      to anon, authenticated;

-- ---------- Live updates (results refresh as votes come in) ----------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.votes;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.polls;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
