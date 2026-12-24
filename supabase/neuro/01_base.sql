-- Painel de gestão da NEUROPSIQUIATRIA — estrutura (só cria coisas novas; não altera nada da clínica).
-- Mesmo desenho do painel do Avelar: documentos em cma360_docs, acesso só de gestor, registros
-- vindos do sistema protegidos contra edição.

create table if not exists public.cma360_docs (
  colecao text not null,
  id text not null,
  dados jsonb not null,
  versao integer not null default 1,
  criado_em timestamptz default now(),
  atualizado_em timestamptz default now(),
  atualizado_por uuid,
  primary key (colecao, id)
);
create index if not exists cma360_docs_atualizado_idx on public.cma360_docs (atualizado_em);

-- Pessoas liberadas pela gestão que não são gestoras no sistema da clínica.
create table if not exists public.cma360_acessos (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  papel text not null default 'gestor' check (papel = 'gestor'),
  motivo text,
  concedido_em timestamptz not null default now()
);

alter table public.cma360_docs enable row level security;
alter table public.cma360_acessos enable row level security;
revoke all on public.cma360_docs, public.cma360_acessos from public, anon, authenticated;
grant select, insert, update on public.cma360_docs to authenticated;
grant all on public.cma360_docs, public.cma360_acessos to service_role;

create or replace function public.cma360_papel() returns text
language sql stable security definer set search_path to '' as $$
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

create or replace function public.cma360_pode(papel text, colecao text, escrever boolean) returns boolean
language sql stable set search_path to '' as $$
  select coalesce(case
    when papel is distinct from 'gestor' or colecao is null or escrever is null
         or split_part(colecao, '/', 1) = '' then false
    when split_part(colecao, '/', 1) in ('atendimentos', 'titulos', 'membros', 'tabelas',
           'mk_contatos', 'mk_oportunidades', 'mk_interacoes', 'g_agenda', 'cma360_sinc') then
      (not escrever) or split_part(colecao, '/', 1) not in ('tabelas', 'g_agenda', 'cma360_sinc')
    when split_part(colecao, '/', 1) in ('movimentos', 'repasses', 'socias', 'lucros',
           'conciliacoes', 'fechamentos', 'planejamento', 'config')
         or split_part(colecao, '/', 1) like 'mk\_%'
         or split_part(colecao, '/', 1) like 'g\_%' then true
    when split_part(colecao, '/', 1) = 'auditoria' then
      (not escrever)
      or (array_length(string_to_array(colecao, '/'), 1) = 3
          and split_part(colecao, '/', 2) = (auth.uid())::text
          and split_part(colecao, '/', 3) = 'dias')
    else false
  end, false)
$$;

create or replace function public.cma360_nomes(ids uuid[]) returns table(id uuid, nome text)
language sql stable security definer set search_path to '' as $$
  select p.id, p.nome::text from public.profiles p
   where (select public.cma360_papel()) is not null
     and p.id = any (ids) and p.role in ('gestor', 'secretaria', 'profissional')
$$;

-- Registro vindo do sistema só muda no sistema; em contatos e oportunidades a equipe completa os
-- campos do painel (responsável, próxima ação…), mas não os que vêm da clínica.
create or replace function public.cma360_docs_trava() returns trigger
language plpgsql set search_path to '' as $$
declare
  trav_lead     constant text[] := array['externo','origem','nome','telefone','telNorm','email','emailNorm'];
  trav_paciente constant text[] := array['externo','origem','pacienteCodigo'];
  vazio_ok      constant text[] := array['email','emailNorm'];
  trav_oport    constant text[] := array['externo','origem','contatoId','funil','etapa','canal','campanhaId',
                                         'entradaEm','primeiraRespostaEm','ultimaInteracaoEm','historico',
                                         'encerramento','agendamentos','valorVitta'];
  travados text[]; sis_antes boolean; sis_novo boolean; campo text;
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user not in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' then new.atualizado_em := now(); end if;
    return new;
  end if;
  sis_novo := coalesce(new.dados ->> 'origem', '') = 'sistema' or coalesce(new.dados #>> '{externo,sistema}', '') = 'vitta';
  if tg_op = 'INSERT' then
    if sis_novo then raise exception 'cma360: registros do sistema da clínica são criados só pela sincronização.' using errcode = '42501'; end if;
    new.criado_em := now(); new.atualizado_em := now(); new.atualizado_por := auth.uid();
    return new;
  end if;
  if new.colecao is distinct from old.colecao or new.id is distinct from old.id then
    raise exception 'cma360: não é permitido mudar a coleção ou o id de um documento.' using errcode = '42501';
  end if;
  sis_antes := coalesce(old.dados ->> 'origem', '') = 'sistema' or coalesce(old.dados #>> '{externo,sistema}', '') = 'vitta';
  if sis_antes then
    if old.colecao = 'mk_contatos' then
      travados := case when coalesce(old.dados #>> '{externo,tipo}', '') = 'lead' then trav_lead else trav_paciente end;
    elsif old.colecao = 'mk_oportunidades' then travados := trav_oport;
    else raise exception 'cma360: este registro vem do sistema da clínica e só pode ser alterado lá.' using errcode = '42501';
    end if;
    for campo in select jsonb_object_keys(old.dados) union select jsonb_object_keys(new.dados) loop
      if campo = any (travados) and (old.dados -> campo) is distinct from (new.dados -> campo)
         and not (travados = trav_lead and campo = any (vazio_ok) and coalesce(old.dados ->> campo, '') = '') then
        raise exception 'cma360: o campo "%" vem do sistema da clínica e só pode ser alterado lá.', campo using errcode = '42501';
      end if;
    end loop;
  elsif sis_novo then
    raise exception 'cma360: não é permitido marcar um registro como vindo do sistema.' using errcode = '42501';
  end if;
  new.criado_em := old.criado_em; new.atualizado_em := now(); new.atualizado_por := auth.uid();
  return new;
end $$;

drop trigger if exists cma360_docs_trava on public.cma360_docs;
create trigger cma360_docs_trava before insert or update on public.cma360_docs
  for each row execute function public.cma360_docs_trava();

create policy cma360_docs_ler on public.cma360_docs for select to authenticated
  using (public.cma360_pode((select public.cma360_papel()), colecao, false));
create policy cma360_docs_criar on public.cma360_docs for insert to authenticated
  with check (public.cma360_pode((select public.cma360_papel()), colecao, true)
    and coalesce(dados ->> 'origem', '') <> 'sistema' and coalesce(dados #>> '{externo,sistema}', '') <> 'vitta');
create policy cma360_docs_alterar on public.cma360_docs for update to authenticated
  using (public.cma360_pode((select public.cma360_papel()), colecao, true))
  with check (public.cma360_pode((select public.cma360_papel()), colecao, true));

revoke all on function public.cma360_papel(), public.cma360_pode(text, text, boolean), public.cma360_nomes(uuid[]), public.cma360_docs_trava() from public, anon;
grant execute on function public.cma360_papel(), public.cma360_pode(text, text, boolean), public.cma360_nomes(uuid[]) to authenticated, service_role;

insert into storage.buckets (id, name, public) values ('cma360-arquivos', 'cma360-arquivos', false) on conflict (id) do nothing;
create policy cma360_arquivos_ler on storage.objects for select to authenticated
  using (bucket_id = 'cma360-arquivos' and (select public.cma360_papel()) = 'gestor');
create policy cma360_arquivos_gravar on storage.objects for insert to authenticated
  with check (bucket_id = 'cma360-arquivos' and (select public.cma360_papel()) = 'gestor');
create policy cma360_arquivos_alterar on storage.objects for update to authenticated
  using (bucket_id = 'cma360-arquivos' and (select public.cma360_papel()) = 'gestor')
  with check (bucket_id = 'cma360-arquivos' and (select public.cma360_papel()) = 'gestor');

-- Regras iniciais do painel (depois a gestão ajusta em Configurações; a sincronização não mexe nelas).
-- Tributos: soma das alíquotas já cadastradas no sistema da clínica (fin_config_fiscal).
-- Taxas de cartão: zero e marcadas como "estimada" até a clínica informar as reais.
insert into public.cma360_docs (colecao, id, dados)
select 'config', 'politicas', jsonb_build_object(
  'taxas', (select jsonb_agg(jsonb_build_object('meio', m, 'de', 1, 'ate', 12, 'pct', 0, 'prazo', 0, 'estimada', m like 'Cartão%'))
              from unnest(array['Pix','Dinheiro','Transferência','Boleto','Cartão de débito','Cartão de crédito']) m),
  'contas', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'tipo', 'Banco', 'saldoInicial', coalesce(saldo_inicial, 0), 'dataSaldoInicial', '2026-11-01') order by nome), '[]') from public.contas_bancarias)
            || '[{"id":"nao_informada","nome":"Conta não informada no sistema","tipo":"A classificar","saldoInicial":0,"dataSaldoInicial":"2026-11-01"}]'::jsonb,
  'socias', '[]'::jsonb,
  'repasse', jsonb_build_object('base', 'Valor pago pelo paciente', 'momento', 'Quando o paciente paga', 'diaPagamento', (select dia_vencimento_repasse from public.fin_config_fiscal limit 1)),
  'diaPagamentoRepasse', coalesce((select dia_vencimento_repasse from public.fin_config_fiscal limit 1), 10),
  'tributosRegra', 'maior',  -- vale a estimativa enquanto os tributos lançados no mês forem menores que ela
  'retornoDias', 30, 'depreciacaoMensal', 0,
  'tributosPct', coalesce((select round(coalesce(aliquota_iss,0) + coalesce(aliquota_pis,0) + coalesce(aliquota_cofins,0)
       + coalesce(presuncao_irpj,0) * coalesce(aliquota_irpj,0) + coalesce(presuncao_csll,0) * coalesce(aliquota_csll,0), 4)
     from public.fin_config_fiscal where regime = 'presumido' limit 1), 0),
  'centrosCusto', '["Administrativo","Consultórios médicos","Avaliação neuropsicológica","Comercial e marketing"]'::jsonb,
  'categoriasDespesaExtras', '["Repasse multiprofissional","Taxas de cartão","Laboratório de apoio","Juros e multas","Pró-labore"]'::jsonb,
  'profissionais', (select coalesce(jsonb_agg(nome order by nome), '[]') from public.profissionais))
on conflict do nothing;

alter publication supabase_realtime add table public.cma360_docs;
