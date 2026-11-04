-- FabStock SII — compte superadmin protégé.
-- Le compte amir.farid.feiz@gmail.com (« Compte Test ») reste Admin : les autres admins ne peuvent ni
-- changer son rôle, son e-mail ou ses droits de stock, ni le supprimer, ni donner son e-mail à un autre membre.
-- Seul ce compte (ou un accès direct à la base : SQL Editor) peut le modifier. Relançable sans risque.
-- Pour changer de superadmin : remplacer l'adresse ici ET dans services/superAdmin.ts.

create or replace function public.protect_superadmin() returns trigger
language plpgsql
set search_path = public
as $$
declare
  superadmin constant text := 'amir.farid.feiz@gmail.com';
  claims text := current_setting('request.jwt.claims', true);
  actor text := lower(coalesce(nullif(claims, '')::jsonb ->> 'email', ''));
begin
  -- Pas d'utilisateur connecté derrière la requête (SQL Editor, scripts) ou le superadmin lui-même : autorisé
  if actor = '' or actor = superadmin then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then
    if lower(old.data ->> 'email') = superadmin then
      raise exception 'Modification non autorisée sur ce compte' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and lower(old.data ->> 'email') = superadmin then
    if new.data ->> 'role' is distinct from old.data ->> 'role'
       or lower(new.data ->> 'email') is distinct from superadmin
       or new.data -> 'canManageStock' is distinct from old.data -> 'canManageStock' then
      raise exception 'Modification non autorisée sur ce compte' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Donner l'e-mail du superadmin à un autre membre (nouveau ou existant) : refusé
  if lower(new.data ->> 'email') = superadmin
     and exists (select 1 from public.team t where lower(t.data ->> 'email') = superadmin and t.id <> new.id)
     or (tg_op = 'UPDATE' and lower(new.data ->> 'email') = superadmin and lower(old.data ->> 'email') is distinct from superadmin) then
    raise exception 'Cet e-mail est déjà utilisé par un membre de l''équipe' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists protect_superadmin on public.team;
create trigger protect_superadmin
  before insert or update or delete on public.team
  for each row execute function public.protect_superadmin();

-- Le superadmin est Admin, avec la gestion du stock (créé s'il n'existe pas encore dans l'équipe)
update public.team
   set data = jsonb_set(jsonb_set(data, '{role}', '"Admin"'), '{canManageStock}', 'true')
 where lower(data ->> 'email') = 'amir.farid.feiz@gmail.com';

insert into public.team (id, data)
select 'superadmin', jsonb_build_object(
  'id', 'superadmin', 'name', 'Compte Test', 'email', 'amir.farid.feiz@gmail.com',
  'role', 'Admin', 'canManageStock', true, 'avatarColor', 'bg-indigo-600')
where not exists (select 1 from public.team where lower(data ->> 'email') = 'amir.farid.feiz@gmail.com');
