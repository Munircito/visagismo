-- Visagismo Dueik: cuentas de cliente. Un cliente solo ve sus propios análisis, fotos y cortes probados.
-- Ejecutar después de supabase_equipo.sql. Se puede ejecutar más de una vez.

-- 1) Nuevo rol "cliente", ligado al nombre del cliente (misma clave que agrupa sus visitas en la app)
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('super', 'admin', 'barbero', 'cliente'));
alter table public.perfiles add column if not exists cliente_clave text;

-- 2) Clave del cliente de cada análisis (nombre en minúsculas y con espacios normalizados), calculada por la base
alter table public.analisis add column if not exists cliente_clave text
  generated always as (lower(regexp_replace(btrim(coalesce(datos->>'cliente', '')), '\s+', ' ', 'g'))) stored;
create index if not exists analisis_cliente_clave on public.analisis (cliente_clave);

-- 3) ¿Es del equipo? / ¿Qué cliente soy?
create or replace function public.es_equipo() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and activo and rol in ('super', 'admin', 'barbero'))
$$;
create or replace function public.mi_cliente() returns text
language sql stable security definer set search_path = '' as $$
  select cliente_clave from public.perfiles where id = auth.uid() and activo and rol = 'cliente'
$$;
grant execute on function public.es_equipo() to authenticated;
grant execute on function public.mi_cliente() to authenticated;

-- 4) Reglas: el equipo como antes; el cliente solo lee lo suyo
drop policy if exists "equipo ve equipo" on public.perfiles;
create policy "equipo ve equipo" on public.perfiles for select to authenticated
  using (public.es_equipo() or id = auth.uid());

drop policy if exists "analisis leer" on public.analisis;
drop policy if exists "analisis crear" on public.analisis;
drop policy if exists "analisis editar" on public.analisis;
create policy "analisis leer" on public.analisis for select to authenticated
  using (public.es_equipo() or (public.mi_cliente() is not null and cliente_clave = public.mi_cliente()));
create policy "analisis crear" on public.analisis for insert to authenticated
  with check (public.es_equipo() and owner = auth.uid());
create policy "analisis editar" on public.analisis for update to authenticated
  using (public.es_equipo())
  with check (public.mi_rol() in ('super', 'admin') or borrado = false);

drop policy if exists "fotos equipo leer" on storage.objects;
drop policy if exists "fotos equipo subir" on storage.objects;
drop policy if exists "fotos equipo cambiar" on storage.objects;
create policy "fotos equipo leer" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (public.es_equipo() or exists (
    select 1 from public.analisis a
    where a.id = split_part(name, '/', 2) and public.mi_cliente() is not null and a.cliente_clave = public.mi_cliente())));
create policy "fotos equipo subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and public.es_equipo());
create policy "fotos equipo cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.es_equipo());

notify pgrst, 'reload schema';
