-- Lista de conversas para a tela "Conversas" do CMA 360 (só leitura, só acréscimo).
-- Segue as mesmas regras de visibilidade da Caixa do sistema (caixa_pode_ver e crm_canal_ok),
-- mas confere a permissão uma vez por combinação, e não uma vez por conversa: por isso é leve.
create or replace function public.cma360_conversas(
  p_filtro text default 'todas', p_busca text default '', p_limite int default 60, p_conversa text default null)
returns json language sql stable security definer set search_path = public as $$
  with eu as (select auth.uid() uid),
  -- "materialized" é o que garante uma conferência por combinação (sem ele o banco confere conversa por conversa)
  combinacoes as materialized (select distinct assumida_por, departamento_id from ia_conversas),
  pares as materialized (
    select x.assumida_por, x.departamento_id from combinacoes x, eu
     where public.caixa_pode_ver(eu.uid, x.assumida_por, x.departamento_id)
  ),
  base as materialized (
    select c.conversa_id, c.paciente_id, c.telefone, c.com_humano, c.motivo_transferencia, c.assumida_por, c.transferida_em,
           c.finalizada_em, c.atualizado_em, c.departamento_id, c.oculta, c.ia_desligada, c.foto_url, c.ultima_msg_paciente_em,
           c.finalizada_em is null and not c.oculta aberta,
           c.ultima_msg_paciente_em > coalesce(l.lido_em, '-infinity'::timestamptz) nao_lida,
           case when c.conversa_id like 'app:%' then 'app' when c.conversa_id like 'wa:%' then 'whatsapp'
                when c.conversa_id like 'ig:%' then 'ig:' || coalesce(mc.page_id, '')
                when c.conversa_id like 'fb:%' then 'fb:' || coalesce(mc.page_id, '') else 'datacrazy' end canal,
           u.id u_id, u.papel u_papel, u.criado_em u_em
      from ia_conversas c
      join pares p on p.assumida_por is not distinct from c.assumida_por and p.departamento_id is not distinct from c.departamento_id
      left join caixa_leituras l on l.conversa_id = c.conversa_id and l.user_id = (select uid from eu)
      left join meta_conversas mc on mc.conversa_id = c.conversa_id
      left join lateral (select m.id, m.papel, m.criado_em from ia_mensagens m
                          where m.conversa_id = c.conversa_id and not m.interna order by m.criado_em desc limit 1) u on true
     where c.mesclada_em is null and c.conversa_id not like 'teste-%' and c.conversa_id not like 'sim-%'
  ),
  todos_canais as materialized (select distinct canal from base),
  canais as materialized (select x.canal from todos_canais x where public.crm_canal_ok((select uid from eu), x.canal)),
  visiveis as (select b.* from base b join canais using (canal)),
  busca as (select nullif(btrim(coalesce(p_busca, '')), '') t, nullif(regexp_replace(coalesce(p_busca, ''), '\D', '', 'g'), '') d),
  pac as materialized (select p.id from pacientes p, busca b where b.t is not null and p.nome_completo ilike '%' || b.t || '%'),
  tels as materialized (select c.telefone from crm_contatos c, busca b where b.t is not null and c.nome ilike '%' || b.t || '%' and c.telefone <> ''),
  escolhidas as (
    select v.* from visiveis v, busca b, eu
     where case when p_conversa is not null then v.conversa_id = p_conversa else
       case p_filtro
         when 'minhas' then v.aberta and v.assumida_por = eu.uid
         when 'aguardando' then v.aberta and v.com_humano and v.u_papel = 'paciente'
         when 'abertas' then v.aberta and v.com_humano
         when 'ia' then v.aberta and not v.com_humano and not v.ia_desligada
         when 'nao_lidas' then not v.oculta and v.nao_lida
         when 'finalizadas' then not v.oculta and v.finalizada_em is not null
         when 'ocultas' then v.oculta
         else not v.oculta end
       and (b.t is null
         or (b.d is not null and length(b.d) >= 4 and regexp_replace(coalesce(v.telefone, ''), '\D', '', 'g') like '%' || b.d || '%')
         or v.paciente_id in (select id from pac)
         or public.crm_tel(v.telefone) in (select telefone from tels)) end
     order by coalesce(v.u_em, v.atualizado_em) desc
     limit least(greatest(p_limite, 1), 300)
  )
  select json_build_object(
    'eu', (select json_build_object('uid', eu.uid, 'papel', (select role from profiles where id = eu.uid),
                                    'atende', exists (select 1 from profiles where id = eu.uid and role in ('gestor', 'secretaria') and not coalesce(suspenso, false)),
                                    've', public.tem_permissao(eu.uid, 'crm_caixa')) from eu),
    'contagens', (select json_build_object(
        'minhas', count(*) filter (where aberta and assumida_por = (select uid from eu)),
        'aguardando', count(*) filter (where aberta and com_humano and u_papel = 'paciente'),
        'abertas', count(*) filter (where aberta and com_humano),
        'ia', count(*) filter (where aberta and not com_humano and not ia_desligada),
        'nao_lidas', count(*) filter (where not oculta and nao_lida),
        'todas', count(*) filter (where not oculta),
        'finalizadas', count(*) filter (where not oculta and finalizada_em is not null),
        'ocultas', count(*) filter (where oculta)) from visiveis),
    'lista', coalesce((select json_agg(json_build_object(
        'conversa_id', e.conversa_id, 'paciente_id', e.paciente_id, 'nome', coalesce(p.nome_completo, ct.nome), 'contato_id', ct.id,
        'telefone', case when e.canal = 'app' then p.celular else e.telefone end,
        'com_humano', e.com_humano, 'motivo', e.motivo_transferencia, 'assumida_por', e.assumida_por, 'assumida_nome', pr.nome,
        'transferida_em', e.transferida_em, 'finalizada_em', e.finalizada_em, 'atualizado_em', e.atualizado_em,
        'departamento_id', e.departamento_id, 'departamento', d.nome, 'departamento_cor', d.cor, 'oculta', e.oculta, 'ia_desligada', e.ia_desligada,
        'nao_lida', coalesce(e.nao_lida, false), 'ultima_papel', e.u_papel, 'ultima_texto', left(m.texto, 160), 'ultima_em', e.u_em,
        'canal', case when e.canal = 'app' then 'app' when e.canal like 'ig:%' or length(regexp_replace(coalesce(e.telefone, ''), '\D', '', 'g')) > 13 and e.canal = 'datacrazy' then 'instagram'
                      when e.canal like 'fb:%' then 'messenger' else 'whatsapp' end)
        order by coalesce(e.u_em, e.atualizado_em) desc)
      from escolhidas e
      left join pacientes p on p.id = e.paciente_id
      left join profiles pr on pr.id = e.assumida_por
      left join crm_departamentos d on d.id = e.departamento_id
      left join ia_mensagens m on m.id = e.u_id
      left join lateral (select x.id, x.nome from crm_contatos x where x.telefone = public.crm_tel(e.telefone)
                          order by (x.paciente_id is not null) desc limit 1) ct on true), '[]'::json));
$$;
revoke all on function public.cma360_conversas(text, text, int, text) from public, anon;
grant execute on function public.cma360_conversas(text, text, int, text) to authenticated;
