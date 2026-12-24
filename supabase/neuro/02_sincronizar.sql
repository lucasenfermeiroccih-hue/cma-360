-- Painel de gestão da NEUROPSIQUIATRIA — sincronização dentro do próprio banco.
-- Só LÊ as tabelas da clínica e só GRAVA em cma360_docs o que mudou de verdade.
-- Paciente aparece só pelo código (P-000123). Mensagens não são copiadas (só a hora da 1ª resposta).

create or replace function public.cma360_iso(t timestamptz) returns text
language sql stable set search_path to '' as $$ select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
-- Dia na hora de Brasília; data pura (meia-noite UTC) fica no próprio dia.
create or replace function public.cma360_dia(t timestamptz) returns text
language sql stable set search_path to '' as $$
  select to_char(case when (t at time zone 'UTC')::time = '00:00' then t at time zone 'UTC' else t at time zone 'America/Sao_Paulo' end, 'YYYY-MM-DD') $$;

-- p_docs = [{id, dados, padrao?}]. Mesclar: mantém no documento o que a equipe preencheu no painel.
-- Remover: tira do espelho o que deixou de existir no sistema. Mês fechado no painel não é tocado.
create or replace function public.cma360_gravar(p_colecao text, p_docs jsonb, p_mesclar boolean, p_remover boolean, p_fechados text[])
returns integer language plpgsql set search_path to '' as $$
declare n integer := 0; m integer;
begin
  with novo as materialized (
    select d ->> 'id' id, d -> 'dados' dados, coalesce(d -> 'padrao', '{}') padrao from jsonb_array_elements(coalesce(p_docs, '[]')) d
  ), alvo as (
    select x.id, case when a.id is null then x.padrao || x.dados when p_mesclar then a.dados || x.dados else x.dados end dados, a.dados antes
      from novo x left join public.cma360_docs a on a.colecao = p_colecao and a.id = x.id
  )
  insert into public.cma360_docs as g (colecao, id, dados)
  select p_colecao, id, dados from alvo
   where dados is distinct from antes
     and not (cardinality(p_fechados) > 0 and (
       left(coalesce(dados ->> 'competencia', dados #>> '{pagamento,data}'), 7) = any (p_fechados)
       or left(coalesce(antes ->> 'competencia', antes #>> '{pagamento,data}'), 7) = any (p_fechados)
       or coalesce(dados -> 'mesesCaixa', '[]') ?| p_fechados or coalesce(antes -> 'mesesCaixa', '[]') ?| p_fechados))
  on conflict (colecao, id) do update set dados = excluded.dados, versao = g.versao + 1, atualizado_por = null;
  get diagnostics n = row_count;
  if p_remover and jsonb_array_length(coalesce(p_docs, '[]')) > 0 then
    delete from public.cma360_docs a
     where a.colecao = p_colecao and (a.dados ->> 'origem' = 'sistema' or p_colecao = 'g_agenda')
       and not exists (select 1 from jsonb_array_elements(p_docs) d where d ->> 'id' = a.id)
       and not (cardinality(p_fechados) > 0 and (left(coalesce(a.dados ->> 'competencia', a.dados #>> '{pagamento,data}'), 7) = any (p_fechados)
                or coalesce(a.dados -> 'mesesCaixa', '[]') ?| p_fechados));
    get diagnostics m = row_count; n := n + m;
  end if;
  return n;
end $$;

create or replace function public.cma360_sincronizar() returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '3s' as $$
declare
  dia0 constant text := '2026-11-01';                       -- a clínica registra despesas desde novembro de 2026
  ini  constant timestamptz := '2026-11-01 00:00:00-03';
  t0 timestamptz := clock_timestamp();
  fech text[]; taxas jsonb; docs jsonb; r jsonb := '{}'; n integer; total integer := 0; orfas jsonb;
begin
  if not pg_try_advisory_xact_lock(360360) then return '{"ocupado":true}'; end if;
  select coalesce(array_agg(coalesce(dados ->> 'mes', id)), '{}') into fech from public.cma360_docs where colecao = 'fechamentos' and dados ->> 'status' = 'Fechado';
  select coalesce(dados -> 'taxas', '[]') into taxas from public.cma360_docs where colecao = 'config' and id = 'politicas';

  -- conta bancária nova no sistema entra na lista do painel (o resto das regras é da gestão)
  update public.cma360_docs c set versao = c.versao + 1, dados = jsonb_set(c.dados, '{contas}', c.dados -> 'contas' || f.novas)
    from (select jsonb_agg(jsonb_build_object('id', b.id, 'nome', b.nome, 'tipo', 'Banco', 'saldoInicial', coalesce(b.saldo_inicial, 0), 'dataSaldoInicial', dia0)) novas
            from public.contas_bancarias b
           where not exists (select 1 from public.cma360_docs p, jsonb_array_elements(p.dados -> 'contas') x where p.colecao = 'config' and p.id = 'politicas' and x ->> 'id' = b.id)) f
   where c.colecao = 'config' and c.id = 'politicas' and f.novas is not null;

  -- 1) preços e percentual de repasse, como estão cadastrados na clínica
  select jsonb_build_array(jsonb_build_object('id', dia0, 'dados', jsonb_build_object('vigencia', dia0, 'nota', 'Preços do sistema da clínica', 'origem', 'sistema', 'planos', '[]'::jsonb,
    'servicos', jsonb_agg(jsonb_build_object('id', p.id, 'servico', p.nome, 'grupo', case when p.nome ilike 'consulta%' then 'Consulta médica' else 'Avaliação' end,
      'particular', p.valor_padrao, 'cma', p.valor_padrao, 'repParticular', x.pct, 'repCma', x.pct, 'ativo', true) order by p.nome))))
    into docs from public.procedimentos p,
      (select coalesce((select round(max(valor) / 100, 4) from public.regras_repasse where ativo and tipo = 'percentual'), 0) pct) x where p.ativo;
  n := public.cma360_gravar('tabelas', docs, false, false, '{}'); r := r || jsonb_build_object('tabelas', n); total := total + n;

  -- 2) atendimentos realizados e o que foi recebido deles
  with alvo as (
    select id from public.agendamentos where inicio >= ini and status = 'finalizado' and not coalesce(bloqueado, false)
    union
    select agendamento_id from public.contas_receber where agendamento_id is not null
       and (recebimento >= ini or status = 'pendente' or (vencimento >= ini and valor_recebido > 0))
  ), contas as (
    select c.*, case when jsonb_typeof(c.lancamentos) = 'array' then c.lancamentos else '[]' end lancs,
           (select sum(coalesce((e ->> 'valorFinal')::numeric, (e ->> 'valor')::numeric))
              from jsonb_array_elements(case when jsonb_typeof(c.lancamentos) = 'array' then c.lancamentos else '[]' end) e where coalesce(e ->> 'recebidoEm', '') <> '') soma
      from public.contas_receber c join alvo on alvo.id = c.agendamento_id
  ), recs as (
    select c.agendamento_id, x.lid, x.v, public.cma360_dia(x.rec) dia, public.cma360_dia(coalesce(x.cred, x.rec)) credito, public.cma360_iso(x.rec) em,
           coalesce(nullif(x.conta, ''), nullif(c.conta_id, ''), 'nao_informada') conta,
           case x.modo when 'PIX' then 'Pix' when 'Cartão Débito' then 'Cartão de débito' when 'Cartão Crédito' then 'Cartão de crédito' else coalesce(nullif(x.modo, ''), 'Não informado') end meio
      from contas c cross join lateral (
        select e ->> 'id' lid, coalesce((e ->> 'valorFinal')::numeric, (e ->> 'valor')::numeric) v, (e ->> 'recebidoEm')::timestamptz rec,
               nullif(e ->> 'creditoEm', '')::timestamptz cred, e ->> 'contaId' conta, e ->> 'modoPagamento' modo
          from jsonb_array_elements(c.lancs) e where c.soma = c.valor_recebido and coalesce(e ->> 'recebidoEm', '') <> ''
        union all
        select c.id, c.valor_recebido, coalesce(c.recebimento, c.vencimento), null, null, null where c.soma is distinct from c.valor_recebido
      ) x where x.v > 0
  ), recj as (
    select q.agendamento_id, sum(q.v) recebido, jsonb_agg(jsonb_build_object('id', 'sis_r_' || q.lid, 'data', q.dia, 'valor', q.v, 'meio', q.meio, 'parcelas', 1, 'conta', q.conta,
             'taxaPct', q.pct, 'taxa', q.tx, 'taxaEstimada', q.est, 'por', 'sistema', 'em', q.em,
             'creditos', jsonb_build_array(jsonb_build_object('n', 1, 'data', q.credito, 'valor', q.v, 'taxa', q.tx, 'liquido', q.v - q.tx, 'conciliado', false))) order by q.dia, q.lid) js,
           array_agg(distinct left(q.dia, 7)) || array_agg(distinct left(q.credito, 7)) meses
      from (select z.*, coalesce((t.t ->> 'pct')::numeric, 0) pct, round(z.v * coalesce((t.t ->> 'pct')::numeric, 0), 2) tx, coalesce((t.t ->> 'estimada')::boolean, true) est
              from recs z left join lateral (select t from jsonb_array_elements(taxas) t where t ->> 'meio' = z.meio and (t ->> 'de')::int <= 1 limit 1) t on true) q
     group by 1
  ), conj as (
    select agendamento_id, sum(valor) valor, sum(case when status = 'recebido' then valor_recebido else greatest(valor, valor_recebido) end) cobrado from contas group by 1
  ), linhas as (
    select a.id, a.status, public.cma360_dia(a.inicio) dia, a.criado_em, pf.nome prof, a.cancelado_em,
           case when p.codigo is not null then 'P-' || lpad(p.codigo::text, 6, '0') else 'P-' || left(coalesce(a.paciente_id::text, 'sem-cod'), 6) end pac,
           case when pr.nome is null or pr.nome ilike 'consulta%' then 'Consulta' else pr.nome end servico, pr.id proc_id,
           coalesce(c.valor, 0) valor, coalesce(c.cobrado, 0) cobrado, coalesce(rj.recebido, 0) recebido, coalesce(rj.js, '[]') js, rj.meses, c.agendamento_id is not null tem_conta,
           (select case when g.tipo = 'percentual' then round(g.valor / 100, 4) when coalesce(c.cobrado, 0) > 0 then round(g.valor / c.cobrado, 6) end
              from public.regras_repasse g where g.ativo and g.profissional_id = a.profissional_id and g.convenio_id is null and (g.procedimento_id is null or g.procedimento_id = a.procedimento_id)
             order by g.procedimento_id nulls last limit 1) pct,
           (a.inicio < ini and not exists (select 1 from contas k join public.contas_pagar g on g.origem = 'repasse' and g.origem_id = k.id where k.agendamento_id = a.id)) sem_rep
      from alvo join public.agendamentos a on a.id = alvo.id
      left join public.pacientes p on p.id = a.paciente_id left join public.profissionais pf on pf.id = a.profissional_id
      left join public.procedimentos pr on pr.id = a.procedimento_id
      left join conj c on c.agendamento_id = a.id left join recj rj on rj.agendamento_id = a.id
     where a.status = 'finalizado' or coalesce(rj.recebido, 0) > 0
  )
  select jsonb_agg(jsonb_build_object('id', 'sis_a_' || id, 'dados', jsonb_build_object(
      'codigo', 'AT-' || upper(left(id::text, 8)), 'data', dia, 'competencia', left(dia, 7), 'paciente', pac, 'profissional', coalesce(prof, 'Não informado'), 'servico', servico,
      'grupo', case when servico = 'Consulta' then 'Consulta médica' else 'Avaliação' end, 'servicoId', coalesce(proc_id::text, ''),
      'modalidade', case when cobrado > 0 then 'Particular' else 'Retorno (sem cobrança)' end, 'origemId', '', 'membroId', '', 'mesmaQueixa', false,
      'status', case when status = 'finalizado' then 'Realizado' when status in ('cancelado', 'nao_compareceu', 'reagendado') then 'Cancelado' else 'Pago antes' end,
      'recebimentos', js, 'mesesCaixa', (select coalesce(jsonb_agg(distinct x order by x), '[]') from unnest(meses) x),
      'tabelaVigencia', dia0, 'precoTabela', greatest(valor, cobrado), 'precoCma', greatest(valor, cobrado), 'precoParticular', greatest(valor, cobrado),
      'desconto', greatest(valor - cobrado, 0), 'valorCobrado', cobrado, 'repPct', case when cobrado > 0 and not sem_rep then coalesce(pct, 0) else 0 end, 'repasseFixo', 0,
      'regra', case when cobrado > 0 and sem_rep then 'Consulta anterior a novembro de 2026: repasse não registrado no sistema' when cobrado > 0 then 'Repasse de ' || trim(to_char(coalesce(pct, 0) * 100, 'FM990D99'), '.,') || '% do valor pago (regra do sistema)'
                    when tem_conta then 'Sem valor cobrado' else 'Sem cobrança registrada no sistema' end,
      'origem', 'sistema', 'idExterno', id, 'criadoEm', public.cma360_iso(criado_em), 'criadoPor', 'Sistema da clínica')
      || case when status in ('cancelado', 'nao_compareceu', 'reagendado') then jsonb_build_object('cancelamento', jsonb_build_object('data', coalesce(public.cma360_dia(cancelado_em), dia), 'motivo', 'Cancelado no sistema', 'por', 'sistema')) else '{}' end))
    into docs from linhas;
  n := public.cma360_gravar('atendimentos', docs, false, true, fech); r := r || jsonb_build_object('atendimentos', n); total := total + n;

  -- 3) contas a pagar (menos repasses) e receitas que não são de atendimento
  select jsonb_agg(d) into docs from (
    select jsonb_build_object('id', 'sis_cp_' || c.id, 'dados', jsonb_build_object(
        'codigo', 'CP-' || upper(left(c.id, 8)), 'natureza', 'pagar', 'categoria', k.cat, 'centroCusto', case when p.codigo in ('4.11', '4.12') then 'Comercial e marketing' else 'Administrativo' end,
        'descricao', coalesce(nullif(c.descricao, ''), p.nome, 'Despesa'), 'contraparte', coalesce(c.pago_a, ''),
        'valor', case when c.status = 'pago' then c.valor_pago else c.valor end, 'competencia', coalesce(c.competencia_mes::text, public.cma360_dia(c.vencimento)), 'vencimento', public.cma360_dia(c.vencimento), 'status', 'Ativo',
        'baixas', case when c.valor_pago > 0 then jsonb_build_array(jsonb_build_object('id', 'sis_b_' || c.id, 'data', public.cma360_dia(coalesce(c.pagamento, c.vencimento)), 'valor', c.valor_pago,
           'conta', coalesce(nullif(c.conta_id, ''), 'nao_informada'), 'conciliado', false, 'por', 'sistema', 'em', public.cma360_iso(coalesce(c.pagamento, c.vencimento)))) else '[]' end,
        'mesesCaixa', case when c.valor_pago > 0 then jsonb_build_array(left(public.cma360_dia(coalesce(c.pagamento, c.vencimento)), 7)) else '[]' end,
        'origem', 'sistema', 'idExterno', c.id, 'criadoEm', public.cma360_iso(c.criado_em), 'criadoPor', 'Sistema da clínica')) d
      from public.contas_pagar c left join public.fin_plano_contas p on p.id = c.plano_conta_id
      cross join lateral (select case
        when p.codigo in ('2.01', '2.02', '2.03', '2.04') then 'Tributos' when p.codigo in ('3.01', '3.02') then 'Repasse multiprofissional' when p.codigo = '3.03' then 'Taxas de cartão'
        when p.codigo = '3.04' then 'Laboratório de apoio' when p.codigo = '3.05' then 'Telelaudo ECG' when p.codigo = '3.06' then 'Materiais de enfermagem' when p.codigo = '4.01' then 'Aluguel e IPTU'
        when p.codigo = '4.02' then 'Energia elétrica' when p.codigo in ('4.03', '4.04', '4.05') then 'Folha e encargos' when p.codigo = '4.06' then 'Contabilidade e jurídico'
        when p.codigo in ('4.07', '4.13') then 'Limpeza e escritório' when p.codigo in ('4.08', '4.15') then 'Licenças e taxas' when p.codigo = '4.09' then 'Sistema e software'
        when p.codigo = '4.10' then 'Internet e telefonia' when p.codigo in ('4.11', '4.12') then 'Marketing' when p.codigo = '4.14' then 'Tarifas bancárias' when p.codigo = '5.01' then 'Juros e multas'
        when p.codigo = '6.01' then 'Pró-labore' when p.codigo = '6.02' then 'Distribuição de lucros' when p.codigo = '6.03' then 'Investimento/Equipamentos' when p.codigo = '6.04' then 'Amortização de empréstimos'
        else 'Outras despesas' end cat) k
     where c.origem is distinct from 'repasse' and (c.vencimento >= ini or c.pagamento >= ini or c.competencia_mes >= dia0::date or c.status = 'pendente')
    union all
    select jsonb_build_object('id', 'sis_cr_' || c.id, 'dados', jsonb_build_object(
        'codigo', 'CR-' || upper(left(c.id, 8)), 'natureza', 'receber', 'categoria', case when c.origem = 'agendamento' then 'Consulta sem agendamento ligado' else coalesce(p.nome, 'Outras receitas') end, 'centroCusto', 'Administrativo',
        'descricao', coalesce(p.nome, 'Receita avulsa'), 'contraparte', '', 'valor', case when c.status = 'recebido' then c.valor_recebido else c.valor end,
        'competencia', coalesce(c.competencia_mes::text, public.cma360_dia(c.vencimento)), 'vencimento', public.cma360_dia(c.vencimento), 'status', 'Ativo',
        'baixas', case when c.valor_recebido > 0 then jsonb_build_array(jsonb_build_object('id', 'sis_b_' || c.id, 'data', public.cma360_dia(coalesce(c.recebimento, c.vencimento)), 'valor', c.valor_recebido,
           'conta', coalesce(nullif(c.conta_id, ''), nullif(c.lancamentos #>> '{0,contaId}', ''), 'nao_informada'), 'conciliado', false, 'por', 'sistema', 'em', public.cma360_iso(coalesce(c.recebimento, c.vencimento)))) else '[]' end,
        'mesesCaixa', case when c.valor_recebido > 0 then jsonb_build_array(left(public.cma360_dia(coalesce(c.recebimento, c.vencimento)), 7)) else '[]' end,
        'origem', 'sistema', 'idExterno', c.id, 'criadoEm', public.cma360_iso(c.criado_em), 'criadoPor', 'Sistema da clínica'))
      from public.contas_receber c left join public.fin_plano_contas p on p.id = c.plano_conta_id
     where c.agendamento_id is null and (c.vencimento >= ini or c.recebimento >= ini or c.status = 'pendente')
       and not (c.origem = 'agendamento' and coalesce(c.valor_recebido, 0) = 0)  -- cobrança de agendamento apagado: vai no aviso, não na receita
  ) q;
  n := public.cma360_gravar('titulos', docs, false, true, fech); r := r || jsonb_build_object('titulos', n); total := total + n;

  -- 4) repasses já pagos no sistema, por profissional, dia e conta (os pendentes o painel calcula)
  select jsonb_agg(jsonb_build_object('id', 'sis_rp_' || md5(prof || dia || conta), 'dados', jsonb_build_object('codigo', 'RP-' || to_char(dia::date, 'DDMMYY') || '-' || upper(left(md5(prof || conta), 3)),
      'profissional', prof, 'periodo', comp, 'itens', itens, 'valor', valor, 'status', 'Pago', 'pagamento', jsonb_build_object('data', dia, 'conta', conta, 'documento', '', 'conciliado', false, 'por', 'sistema'),
      'origem', 'sistema', 'criadoEm', dia || 'T12:00:00.000Z', 'criadoPor', 'Sistema da clínica'))) into docs
    from (select prof, dia, conta, min(comp) || case when max(comp) <> min(comp) then '..' || max(comp) else '' end comp, sum(v) valor, jsonb_object_agg(item, v) itens
      from (select coalesce(c.pago_a, 'Não informado') prof, public.cma360_dia(coalesce(c.pagamento, c.vencimento)) dia, coalesce(nullif(c.conta_id, ''), 'nao_informada') conta,
                   coalesce('sis_a_' || cr.agendamento_id, 'sis_cr_' || coalesce(cr.id, c.id)) item, min(to_char(coalesce(c.competencia_mes, c.vencimento::date), 'YYYY-MM')) comp, sum(c.valor_pago) v
              from public.contas_pagar c left join public.contas_receber cr on cr.id = c.origem_id
             where c.origem = 'repasse' and c.valor_pago > 0 and (c.pagamento >= ini or c.vencimento >= ini) group by 1, 2, 3, 4) i group by 1, 2, 3) g;
  n := public.cma360_gravar('repasses', docs, false, true, fech); r := r || jsonb_build_object('repasses', n); total := total + n;

  -- 5) agenda: um documento por dia, de novembro até 90 dias à frente
  with ev as (
    select agendamento_id, jsonb_agg(jsonb_build_object('em', public.cma360_iso(criado_em), 'de', coalesce(ant, ''), 'para', para, 'por', 'Sistema da clínica', 'motivo', case tipo when 'reagendado' then 'Reagendado no sistema' else '' end) order by criado_em) h,
           max(criado_em) filter (where tipo = 'finalizado') fim, max(criado_em) filter (where tipo = 'cancelado') canc
      from (select e.*, p.para, lag(p.para) over (partition by e.agendamento_id order by e.criado_em, e.id) ant from public.eventos_agendamento e
              cross join lateral (select case e.tipo when 'criado' then 'Agendado' when 'reagendado' then 'Agendado' when 'cancelado' then 'Cancelado' when 'nao_compareceu' then 'Faltou' when 'finalizado' then 'Concluído' end para) p where p.para is not null) e
     group by 1
  ), it as (
    select public.cma360_dia(a.inicio) dia, 'sis_' || a.id id, jsonb_strip_nulls(jsonb_build_object('extId', a.id, 'dia', public.cma360_dia(a.inicio), 'inicio', to_char(a.inicio at time zone 'America/Sao_Paulo', 'HH24:MI'),
        'dur', greatest(5, coalesce(round(extract(epoch from a.fim - a.inicio) / 60), 30)), 'prof', coalesce(pf.nome, ''),
        'servico', case when pr.nome is null or pr.nome ilike 'consulta%' then 'Consulta' else pr.nome end, 'paciente', 'P-' || lpad(p.codigo::text, 6, '0'),
        'status', case a.status when 'agendado' then 'Agendado' when 'confirmado' then 'Confirmado' when 'esperando' then 'Chegou' when 'em_atendimento' then 'Em atendimento' when 'finalizado' then 'Concluído' when 'cancelado' then 'Cancelado' when 'nao_compareceu' then 'Faltou' when 'reagendado' then 'Reagendado' else 'Agendado' end,
        'solicitadoEm', public.cma360_iso(a.criado_em), 'chegada', to_char(a.hora_chegada at time zone 'America/Sao_Paulo', 'HH24:MI'), 'inicioReal', to_char(a.chamado_em at time zone 'America/Sao_Paulo', 'HH24:MI'),
        'fimReal', case when a.status = 'finalizado' and public.cma360_dia(ev.fim) = public.cma360_dia(a.inicio) then to_char(ev.fim at time zone 'America/Sao_Paulo', 'HH24:MI') end,
        'canceladoEm', case when a.status = 'cancelado' then public.cma360_iso(coalesce(a.cancelado_em, ev.canc)) end, 'historico', ev.h,
        'fonte', 'sistema', '_movido', false, 'movidoPara', '', 'atendimentoId', case when a.status = 'finalizado' then 'sis_a_' || a.id else '' end)) item
      from public.agendamentos a left join public.pacientes p on p.id = a.paciente_id left join public.profissionais pf on pf.id = a.profissional_id
      left join public.procedimentos pr on pr.id = a.procedimento_id left join ev on ev.agendamento_id = a.id
     where a.inicio >= ini and a.inicio < now() + interval '90 days' and not coalesce(a.bloqueado, false)
  )
  select jsonb_agg(d) into docs from (select jsonb_build_object('id', dia, 'dados', jsonb_build_object('dia', dia, 'itens', jsonb_object_agg(id, item))) d from it group by dia) q;
  n := public.cma360_gravar('g_agenda', docs, false, true, '{}'); r := r || jsonb_build_object('agenda', n); total := total + n;

  -- 6) pessoas do CRM: paciente só pelo código; interessado com nome e telefone, como no CRM da clínica
  with conv as materialized (
    select tel, bool_or(origem_anuncio is not null) anuncio, bool_or(canal = 'instagram') insta, max(origem_declarada) declarada
      from (select v.*, regexp_replace(regexp_replace(coalesce(telefone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '') tel from public.ia_conversas v where mesclada_em is null) v where tel <> '' group by 1
  ), alvo as (
    select id from public.crm_contatos where criado_em >= ini
    union select n.contato_id from public.crm_negocios n join public.crm_funis f on f.id = n.funil_id and f.tipo in ('agendamentos', 'captacao') where n.criado_em >= ini or n.atualizado_em >= ini
  ), c as (
    select c.*, p.codigo, case when c.telefone ~ '^\d{10,11}$' then c.telefone end fone,
           case when cv.anuncio then 'Meta Ads' when cv.insta or cv.declarada ilike 'instagram%' then 'Instagram orgânico' when cv.declarada ilike 'google%' then 'Busca orgânica' when cv.declarada ilike 'indica%' then 'Indicação espontânea'
                when c.origem ilike 'whatsapp%' then 'WhatsApp direto' end canal,
           (select o.categoria from public.whatsapp_optout o where o.telefone = c.telefone) optout
      from public.crm_contatos c join alvo on alvo.id = c.id left join public.pacientes p on p.id = c.paciente_id left join conv cv on cv.tel = c.telefone
  )
  select jsonb_agg(jsonb_build_object('id', 'vl_' || id, 'dados',
      jsonb_build_object('externo', jsonb_build_object('sistema', 'vitta', 'id', id, 'tipo', case when paciente_id is null then 'lead' else 'paciente' end),
        'touchpoints', case when canal is null then '[]' else jsonb_build_array(jsonb_build_object('em', public.cma360_iso(criado_em), 'canal', canal, 'campanhaId', '', 'tipo', 'vitta', 'utm', '{}'::jsonb)) end)
      || case when paciente_id is null then jsonb_build_object('nome', coalesce(nullif(nome, ''), 'Interessado'), 'telefone', coalesce('55' || fone, ''), 'telNorm', coalesce('+55' || regexp_replace(fone, '^(\d\d)([6-9]\d{7})$', '\19\2'), ''), 'email', lower(coalesce(email, '')), 'emailNorm', lower(coalesce(email, '')))
              else jsonb_build_object('pacienteCodigo', coalesce('P-' || lpad(codigo::text, 6, '0'), 'P-' || left(paciente_id::text, 6)), 'nome', 'Paciente ' || coalesce('P-' || lpad(codigo::text, 6, '0'), 'P-' || left(paciente_id::text, 6)), 'telefone', '', 'telNorm', '', 'email', '', 'emailNorm', '') end
      || case when optout is not null then jsonb_build_object('descadastro', jsonb_build_object('promocional', true, 'canal', 'whatsapp', 'por', 'Sistema da clínica'), 'bloqueioTotal', optout = 'todos') else '{}' end,
      'padrao', jsonb_build_object('criadoEm', public.cma360_iso(criado_em), 'criadoPor', 'Sistema da clínica', 'status', 'ativo', 'responsavel', '', 'pacienteCodigo', '', 'preferencias', '{"whatsapp":true,"telefone":true,"email":false,"sms":false}'::jsonb,
        'consentimentos', '[]'::jsonb, 'descadastro', null, 'bloqueioTotal', false, 'origemInformada', null,
        'jaEraPaciente', paciente_id is not null and exists (select 1 from public.agendamentos a where a.paciente_id = c.paciente_id and a.status = 'finalizado' and a.inicio < c.criado_em)))) into docs from c;
  n := public.cma360_gravar('mk_contatos', docs, true, false, '{}'); r := r || jsonb_build_object('contatos', n); total := total + n;

  -- 7) oportunidades (cartões dos funis de agendamento)
  with conv as materialized (
    select tel, array_agg(conversa_id) ids, max(ultima_msg_paciente_em) ult
      from (select v.*, regexp_replace(regexp_replace(coalesce(telefone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '') tel from public.ia_conversas v where mesclada_em is null) v where tel <> '' group by 1
  ), n1 as (
    select n.id, n.contato_id, n.status, n.valor, n.origem, n.criado_em, n.entrou_na_etapa_em, n.fechado_em, n.atualizado_em, f.tipo, e.chave, m.chave motivo, m.nome motivo_nome, cv.ult, old.dados antes,
           a.id ag, a.inicio ag_inicio, a.status ag_status, pf.nome ag_prof, ct.dados #>> '{touchpoints,0,canal}' canal,
           coalesce(old.dados ->> 'primeiraRespostaEm', (select public.cma360_iso(min(z.criado_em)) from unnest(cv.ids) c(id) cross join lateral
             (select i.criado_em from public.ia_mensagens i where i.conversa_id = c.id and i.criado_em >= n.criado_em and i.papel <> 'paciente' and not i.interna order by i.criado_em limit 1) z)) prim
      from public.crm_negocios n join public.crm_funis f on f.id = n.funil_id and f.tipo in ('agendamentos', 'captacao')
      join public.crm_contatos c on c.id = n.contato_id left join public.crm_etapas e on e.id = n.etapa_id left join public.crm_motivos_perda m on m.id = n.motivo_perda_id
      left join conv cv on cv.tel = c.telefone left join public.cma360_docs old on old.colecao = 'mk_oportunidades' and old.id = 'vl_' || n.id
      left join public.cma360_docs ct on ct.colecao = 'mk_contatos' and ct.id = 'vl_' || n.contato_id
      left join public.agendamentos a on a.id = case when n.referencia ~ '^agendamento:[0-9a-f-]{36}$' then substr(n.referencia, 13)::uuid end left join public.profissionais pf on pf.id = a.profissional_id
     where n.criado_em >= ini or n.atualizado_em >= ini
  ), n2 as (
    select n1.*, case when chave in ('finalizado', 'compareceu') then 'Compareceu' when chave in ('agendado', 'confirmado', 'reagendado', 'falta', 'cancelado', 'agendou') then 'Agendado'
                      when chave in ('atendimento', 'dados') then 'Em atendimento' when chave = 'orcamento' then 'Aguardando resposta' when prim is not null then 'Em atendimento' else 'Novo contato' end etapa from n1
  )
  select jsonb_agg(jsonb_build_object('id', 'vl_' || id, 'dados', jsonb_build_object('contatoId', 'vl_' || contato_id, 'funil', 'agendamento', 'etapa', etapa, 'canal', coalesce(canal, 'Origem não identificada'),
      'entradaEm', public.cma360_iso(criado_em), 'primeiraRespostaEm', prim, 'ultimaInteracaoEm', public.cma360_iso(greatest(entrou_na_etapa_em, criado_em, ult)), 'valorVitta', coalesce(valor, 0),
      'historico', coalesce(antes -> 'historico', '[]') || case when antes ->> 'etapa' is distinct from etapa then jsonb_build_array(jsonb_build_object('de', antes ->> 'etapa', 'para', etapa, 'em', public.cma360_iso(coalesce(entrou_na_etapa_em, criado_em)), 'por', 'Sistema da clínica')) else '[]' end,
      'encerramento', case when status = 'perdido' then jsonb_build_object('tipo', 'perdido', 'motivo', case when motivo = 'faltou' or chave = 'falta' then 'Faltou' when motivo = 'cancelou' or chave = 'cancelado' then 'Cancelou' when motivo = 'sem_resposta' then 'Sem resposta após tentativas' else coalesce(motivo_nome, 'Outro') end, 'em', public.cma360_iso(coalesce(fechado_em, entrou_na_etapa_em, criado_em)), 'por', 'Vitta Link', 'etapa', etapa)
                           when status = 'ganho' and tipo = 'agendamentos' then jsonb_build_object('tipo', 'concluido', 'motivo', '', 'em', public.cma360_iso(coalesce(fechado_em, entrou_na_etapa_em, criado_em)), 'por', 'Vitta Link', 'etapa', etapa) end,
      'agendamentos', case when ag is null then '[]' else jsonb_build_array(jsonb_build_object('id', 'vl_' || ag, 'data', public.cma360_dia(ag_inicio), 'hora', to_char(ag_inicio at time zone 'America/Sao_Paulo', 'HH24:MI'), 'profissional', coalesce(ag_prof, ''),
          'status', case ag_status when 'agendado' then 'agendado' when 'finalizado' then 'realizado' when 'nao_compareceu' then 'falta' when 'cancelado' then 'cancelado' when 'reagendado' then 'reagendado' else 'confirmado' end, 'criadoEm', public.cma360_iso(criado_em), 'origem', 'vitta', 'historico', '[]'::jsonb)) end,
      'atendimentoIds', (select coalesce(jsonb_agg(distinct x), '[]') from (select jsonb_array_elements_text(coalesce(antes -> 'atendimentoIds', '[]')) x union select 'sis_a_' || ag where ag_status = 'finalizado') u),
      'externo', jsonb_build_object('sistema', 'vitta', 'id', id, 'funil', tipo, 'etapa', chave, 'status', status, 'origem', coalesce(origem, ''))),
      'padrao', jsonb_build_object('campanhaId', '', 'servico', '', 'profissional', coalesce(ag_prof, ''), 'responsavel', '', 'proximaAcao', null, 'membroId', '', 'criadoEm', public.cma360_iso(criado_em), 'criadoPor', 'Sistema da clínica')))
    into docs from n2;
  n := public.cma360_gravar('mk_oportunidades', docs, true, false, '{}'); r := r || jsonb_build_object('oportunidades', n); total := total + n;

  if total > 0 then
    select jsonb_build_object('quantas', count(*), 'valor', coalesce(sum(valor), 0)) into orfas from public.contas_receber
     where agendamento_id is null and origem = 'agendamento' and status = 'pendente' and coalesce(valor_recebido, 0) = 0;
    insert into public.cma360_docs as g (colecao, id, dados) values ('cma360_sinc', 'estado', jsonb_build_object('em', public.cma360_iso(now()), 'gravadas', r, 'cobrancasSemAgendamento', orfas))
    on conflict (colecao, id) do update set dados = excluded.dados, versao = g.versao + 1;
  end if;
  return r || jsonb_build_object('total', total, 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $$;

revoke all on function public.cma360_sincronizar(), public.cma360_gravar(text, jsonb, boolean, boolean, text[]), public.cma360_iso(timestamptz), public.cma360_dia(timestamptz) from public, anon, authenticated;
