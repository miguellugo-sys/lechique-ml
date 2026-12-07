alter table public.warehouse_order_items
  add column if not exists partial_note text;
alter table public.warehouse_order_items
  drop constraint if exists warehouse_order_items_status_check;
alter table public.warehouse_order_items
  add constraint warehouse_order_items_status_check
  check (status in ('PENDIENTE', 'ENTREGADO', 'SIN_EXISTENCIA', 'PARCIAL'));

create or replace function public.guard_monday_meeting_note()
returns trigger language plpgsql set search_path = public as $$
declare
  actor_role text;
  carry_forward boolean := coalesce(current_setting('app.monday_carry_forward', true), '') = 'on';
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
    if new.meeting_date is distinct from old.meeting_date and
      (actor_role <> 'admin' or not carry_forward or
       new.meeting_date is distinct from old.meeting_date + 7 or old.is_discussed or new.is_discussed) then
      raise exception 'Solo administración puede arrastrar pendientes al lunes siguiente';
    end if;
    if old.author_id <> auth.uid() and
      (new.title is distinct from old.title or
       new.detail is distinct from old.detail or
       new.priority is distinct from old.priority) then
      raise exception 'Solo el autor puede editar su nota';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.carry_forward_unhandled_monday_notes(p_from date, p_to date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  moved_count integer;
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Solo administración puede mover pendientes' using errcode = '42501';
  end if;
  if p_from is null or p_to is distinct from p_from + 7
    or extract(isodow from p_from) <> 1
    or extract(isodow from p_to) <> 1 then
    raise exception 'Selecciona un lunes y su lunes siguiente';
  end if;
  perform set_config('app.monday_carry_forward', 'on', true);
  update public.monday_meeting_notes
    set meeting_date = p_to
    where meeting_date = p_from and is_discussed = false;
  get diagnostics moved_count = row_count;
  return moved_count;
end;
$$;
revoke all on function public.carry_forward_unhandled_monday_notes(date, date) from public, anon;
grant execute on function public.carry_forward_unhandled_monday_notes(date, date) to authenticated;
