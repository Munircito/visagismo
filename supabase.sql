-- Visagismo Pro: base de datos para sincronizar clientes y fotos entre equipos.
-- Ejecutar una vez en Supabase → SQL Editor → New query → Run.

create table if not exists public.analisis (
  owner       uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id          text        not null,
  datos       jsonb       not null,
  fotos       jsonb       not null default '{}'::jsonb,
  actualizado timestamptz not null,
  borrado     boolean     not null default false,
  modificado  timestamptz not null default now(),
  primary key (owner, id)
);
create index if not exists analisis_owner_modificado on public.analisis (owner, modificado);

-- Acceso para usuarios con sesión (los proyectos nuevos no lo dan por defecto)
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.analisis to authenticated;

-- Cada cuenta ve y modifica solo sus propios análisis
alter table public.analisis enable row level security;
drop policy if exists "analisis propios" on public.analisis;
create policy "analisis propios" on public.analisis
  for all to authenticated
  using (owner = auth.uid())
  with check (owner = auth.uid());

-- Marca de tiempo del servidor para saber qué cambió desde la última sincronización
create or replace function public.tocar_modificado() returns trigger
language plpgsql as $$ begin new.modificado := now(); return new; end $$;
drop trigger if exists analisis_modificado on public.analisis;
create trigger analisis_modificado before insert or update on public.analisis
  for each row execute function public.tocar_modificado();

-- Fotos privadas: carpeta por cuenta  fotos/<id de la cuenta>/<análisis>/<vista>.jpg
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', false)
on conflict (id) do nothing;

drop policy if exists "fotos propias leer" on storage.objects;
drop policy if exists "fotos propias subir" on storage.objects;
drop policy if exists "fotos propias cambiar" on storage.objects;
drop policy if exists "fotos propias borrar" on storage.objects;
create policy "fotos propias leer" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos propias subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos propias cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "fotos propias borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (storage.foldername(name))[1] = auth.uid()::text);
