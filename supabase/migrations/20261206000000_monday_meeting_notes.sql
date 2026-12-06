create table if not exists public.monday_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  meeting_date date not null check (extract(isodow from meeting_date) = 1),
  author_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  detail text not null default '',
  priority text not null default 'normal' check (priority in ('normal', 'importante', 'urgente')),
  is_discussed boolean not null default false,
  moderator_followup text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists monday_meeting_notes_date_author_idx
  on public.monday_meeting_notes (meeting_date, author_id);

alter table public.monday_meeting_notes enable row level security;

drop policy if exists "Leaders read own notes and admins read all" on public.monday_meeting_notes;
create policy "Leaders read own notes and admins read all"
  on public.monday_meeting_notes for select to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and (p.role = 'admin' or
        (p.role in ('gerente_capitan', 'sous_chef') and author_id = auth.uid()))
  ));

drop policy if exists "Leaders insert own notes" on public.monday_meeting_notes;
create policy "Leaders insert own notes"
  on public.monday_meeting_notes for insert to authenticated
  with check (author_id = auth.uid() and exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef')
  ));

drop policy if exists "Authors and admins update notes" on public.monday_meeting_notes;
create policy "Authors and admins update notes"
  on public.monday_meeting_notes for update to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and (p.role = 'admin' or
        (p.role in ('gerente_capitan', 'sous_chef') and author_id = auth.uid()))
  ))
  with check (exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and (p.role = 'admin' or
        (p.role in ('gerente_capitan', 'sous_chef') and author_id = auth.uid()))
  ));

drop policy if exists "Authors delete own notes" on public.monday_meeting_notes;
create policy "Authors delete own notes"
  on public.monday_meeting_notes for delete to authenticated
  using (author_id = auth.uid() and exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef')
  ));

create or replace function public.guard_monday_meeting_note()
returns trigger language plpgsql set search_path = public as $$
declare actor_role text;
begin
  select role into actor_role from public.profiles where id = auth.uid();
  if tg_op = 'INSERT' then
    if new.is_discussed or new.moderator_followup <> '' then
      raise exception 'Solo el moderador puede registrar acuerdos';
    end if;
  else
    if new.author_id is distinct from old.author_id
      or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at then
      raise exception 'No se puede cambiar el autor ni la identidad de la nota';
    end if;
    if actor_role <> 'admin' and
      (new.is_discussed is distinct from old.is_discussed or
       new.moderator_followup is distinct from old.moderator_followup) then
      raise exception 'Solo el moderador puede registrar acuerdos';
    end if;
    if old.author_id <> auth.uid() and
      (new.meeting_date is distinct from old.meeting_date or
       new.title is distinct from old.title or
       new.detail is distinct from old.detail or
       new.priority is distinct from old.priority) then
      raise exception 'Solo el autor puede editar su nota';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists guard_monday_meeting_note on public.monday_meeting_notes;
create trigger guard_monday_meeting_note
  before insert or update on public.monday_meeting_notes
  for each row execute function public.guard_monday_meeting_note();

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'monday_meeting_notes') then
    alter publication supabase_realtime add table public.monday_meeting_notes;
  end if;
end;
$$;
