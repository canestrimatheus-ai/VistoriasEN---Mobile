create extension if not exists "pgcrypto";

create table if not exists public.inspection_schedules (
  id uuid primary key default gen_random_uuid(),
  driver_user_id uuid references auth.users(id) on delete set null,
  assigned_inspector_id uuid references auth.users(id) on delete set null,
  inspection_id uuid references public.inspections(id) on delete set null,
  inspection_type text not null default 'Checklist',
  driver_name text not null,
  truck_plate text not null,
  trailer_plate text not null,
  scheduled_date date not null,
  scheduled_time text,
  status text not null default 'scheduled',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.inspection_schedules
  add column if not exists inspection_type text not null default 'Checklist';

create table if not exists public.inspection_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.inspection_types (name)
values ('Checklist')
on conflict (name) do nothing;

create index if not exists inspection_schedules_driver_idx
on public.inspection_schedules(driver_user_id, scheduled_date desc);

create index if not exists inspection_schedules_inspector_idx
on public.inspection_schedules(assigned_inspector_id, scheduled_date desc);

create index if not exists inspection_schedules_status_idx
on public.inspection_schedules(status, scheduled_date desc);

alter table public.inspection_schedules enable row level security;

drop policy if exists "Users can read related schedules" on public.inspection_schedules;
drop policy if exists "Drivers can create own schedules" on public.inspection_schedules;
drop policy if exists "Drivers can update own schedules" on public.inspection_schedules;

create policy "Users can read related schedules"
on public.inspection_schedules for select
to authenticated
using (
  auth.uid() = driver_user_id
  or auth.uid() = assigned_inspector_id
);

create policy "Drivers can create own schedules"
on public.inspection_schedules for insert
to authenticated
with check (auth.uid() = driver_user_id);

create policy "Drivers can update own schedules"
on public.inspection_schedules for update
to authenticated
using (auth.uid() = driver_user_id)
with check (auth.uid() = driver_user_id);
