-- ============================================================
-- NEXUS INGENIERÍA — Plataforma web
-- 013 — Contraseña temporal: cambio obligatorio en el primer ingreso
-- ============================================================

-- Todo usuario nuevo entra con la contraseña temporal que le dio el
-- administrador y debe cambiarla antes de usar el panel.
alter table public.profiles
  add column must_change_password boolean not null default true;

comment on column public.profiles.must_change_password is
  'true hasta que el usuario cambie su contraseña temporal. Solo lo limpia el servidor (service_role).';

-- Los socios que ya existían tienen su propia contraseña.
update public.profiles set must_change_password = false;

-- Sin grant de update sobre esta columna para authenticated (ver 001):
-- el usuario no puede saltarse el cambio editando su perfil.

-- El bloqueo también vale en la base: con la contraseña temporal no se es
-- socio para RLS, así que ni la API ni el cliente del navegador leen datos.
-- Su propio perfil sigue visible (política de 001: id = auth.uid()).
create or replace function public.is_partner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and role = 'partner'
      and not must_change_password
  );
$$;
