-- Visagismo Dueik: equipo con roles e historial compartido por toda la barbería.
-- Ejecutar una vez después de supabase.sql (Supabase → SQL Editor → Run).
-- Roles: super (dueño, uno solo) · admin (gestiona equipo, no toca al super) · barbero (analiza y edita, no borra).

create table if not exists public.perfiles (
  id     uuid primary key references auth.users(id) on delete cascade,
  email  text not null,
  nombre text not null default '',
  rol    text not null default 'barbero' check (rol in ('super', 'admin', 'barbero')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);
alter table public.perfiles enable row level security;
grant select on public.perfiles to authenticated;
grant update (nombre) on public.perfiles to authenticated;   -- cada uno solo puede cambiar su nombre

-- Rol del usuario actual (null si no es miembro activo)
create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = '' as $$
  select rol from public.perfiles where id = auth.uid() and activo
$$;
grant execute on function public.mi_rol() to authenticated;

drop policy if exists "equipo ve equipo" on public.perfiles;
drop policy if exists "cada uno edita su nombre" on public.perfiles;
create policy "equipo ve equipo" on public.perfiles for select to authenticated
  using (public.mi_rol() is not null or id = auth.uid());
create policy "cada uno edita su nombre" on public.perfiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- El dueño de la cuenta actual queda como superusuario
insert into public.perfiles (id, email, nombre, rol)
select id, email, 'Munir', 'super' from auth.users where email = 'munir.dueik2001@gmail.com'
on conflict (id) do update set rol = 'super', activo = true;

-- Historial compartido: la clave pasa a ser solo el id del análisis
alter table public.analisis drop constraint if exists analisis_pkey;
alter table public.analisis add primary key (id);

drop policy if exists "analisis propios" on public.analisis;
drop policy if exists "analisis leer" on public.analisis;
drop policy if exists "analisis crear" on public.analisis;
drop policy if exists "analisis editar" on public.analisis;
drop policy if exists "analisis borrar" on public.analisis;
create policy "analisis leer" on public.analisis for select to authenticated
  using (public.mi_rol() is not null);
create policy "analisis crear" on public.analisis for insert to authenticated
  with check (public.mi_rol() is not null and owner = auth.uid());
create policy "analisis editar" on public.analisis for update to authenticated
  using (public.mi_rol() is not null)
  with check (public.mi_rol() in ('super', 'admin') or borrado = false);   -- solo admin/super borran
create policy "analisis borrar" on public.analisis for delete to authenticated
  using (public.mi_rol() in ('super', 'admin'));

-- Fotos compartidas por el equipo
drop policy if exists "fotos propias leer" on storage.objects;
drop policy if exists "fotos propias subir" on storage.objects;
drop policy if exists "fotos propias cambiar" on storage.objects;
drop policy if exists "fotos propias borrar" on storage.objects;
drop policy if exists "fotos equipo leer" on storage.objects;
drop policy if exists "fotos equipo subir" on storage.objects;
drop policy if exists "fotos equipo cambiar" on storage.objects;
drop policy if exists "fotos equipo borrar" on storage.objects;
create policy "fotos equipo leer" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and public.mi_rol() is not null);
create policy "fotos equipo subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and public.mi_rol() is not null);
create policy "fotos equipo cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.mi_rol() is not null);
create policy "fotos equipo borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and public.mi_rol() in ('super', 'admin'));

-- Acceso del servidor (funciones de Vercel con la clave service_role)
grant all on table public.perfiles to service_role;
grant all on table public.analisis to service_role;

notify pgrst, 'reload schema';
