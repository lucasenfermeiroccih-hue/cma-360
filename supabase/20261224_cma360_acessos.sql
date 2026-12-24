-- Aplicada no Supabase do Avelar (shahlfscrmigoneobxfc) em 24/12/2026, migração "cma360_acessos".
-- ATENÇÃO, desenvolvedor do Vitta Link: copie para supabase/migrations do clinica-sistema.
-- Uma migração futura que recrie cma360_papel() sem este trecho tira o acesso das contas da lista.
--
-- CMA360 — acesso de gestor no CMA360 para contas que não são gestor no Vitta Link.
-- Cria a lista cma360_acessos (só o banco lê; sem policies) e faz cma360_papel()
-- devolver 'gestor' também para quem está nela, ativo e com a 2FA exigida cumprida.
-- Não muda o papel da pessoa no Vitta Link.
begin;

create table if not exists public.cma360_acessos (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  papel       text not null default 'gestor' check (papel in ('gestor')),
  motivo      text not null,
  concedido_em timestamptz not null default now()
);
comment on table public.cma360_acessos is
  'CMA360: contas com acesso de gestor no painel CMA360 sem ser gestor no Vitta Link. Lida só por cma360_papel() (security definer).';
alter table public.cma360_acessos enable row level security;
revoke all on table public.cma360_acessos from public, anon, authenticated;
grant all on table public.cma360_acessos to service_role;

create or replace function public.cma360_papel()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when auth.uid() is null then null
    when coalesce(public.is_gestor(auth.uid()), false) then 'gestor'
    when exists (
      select 1 from public.cma360_acessos a
        join public.profiles p on p.id = a.user_id
       where a.user_id = auth.uid() and not p.suspenso
    ) and coalesce(public.sessao_cumpre_2fa(auth.uid()), false) then 'gestor'
    else null
  end
$$;

insert into public.cma360_acessos (user_id, motivo)
select u.id, 'Liberado a pedido do Lucas em 24/12/2026 (acesso só ao CMA360; no Vitta Link continua profissional).'
  from auth.users u where lower(u.email) = 'lucasenfermeiroccih@gmail.com'
on conflict (user_id) do nothing;

commit;
