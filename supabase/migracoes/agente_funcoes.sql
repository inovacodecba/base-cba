-- Agente do Pulso — função de cada pessoa para sugerir responsável (18/12/2026).
-- Registro do que foi aplicado no Supabase (complementa agente_caixa.sql).
--
-- Decisões do usuário:
--   • Só 3 pessoas recebem sugestão: Lucas Davi (desenvolvedor), Rodrigo Júnior
--     (suporte técnico), Francisco Rufino (gestor + suporte técnico).
--     Quem não tem função cadastrada nunca é sugerido.
--   • Palavras do título → função (tabela agente_funcao_palavras, sem acento).
--     "monitoramento" entra em desenvolvedor.
--   • Em tarefa de suporte, o gestor tem MENOS prioridade que quem é só suporte,
--     MAS se essa pessoa já tem 3+ tarefas abertas, a próxima vai para o gestor.
--   • Ordem: função compatível → já fez tarefas parecidas → menos tarefas abertas.
--     Sem função compatível e sem histórico = não sugere.

alter table public.team add column if not exists funcoes text[] not null default '{}';
update public.team set funcoes = '{desenvolvedor}' where name = 'Lucas Davi';
update public.team set funcoes = '{suporte}' where name = 'Rodrigo Júnior';
update public.team set funcoes = '{gestor,suporte}' where name = 'Francisco Rufino';

create table if not exists public.agente_funcao_palavras (
  funcao text not null check (funcao in ('suporte', 'desenvolvedor', 'gestor')),
  palavra text not null,           -- minúsculo e sem acento; casa no começo de palavra
  primary key (funcao, palavra)
);
alter table public.agente_funcao_palavras enable row level security;
create policy agente_funcao_palavras_select on public.agente_funcao_palavras for select to authenticated using (true);

insert into public.agente_funcao_palavras (funcao, palavra) values
  ('suporte', 'totem'), ('suporte', 'totens'), ('suporte', 'impressora'), ('suporte', 'uniao'),
  ('suporte', 'fixacao'), ('suporte', 'caixa de baixa'), ('suporte', 'rede'), ('suporte', 'roteador'),
  ('suporte', 'tomada'), ('suporte', 'leitor'), ('suporte', 'balanca'), ('suporte', 'rfid'),
  ('desenvolvedor', 'sistema'), ('desenvolvedor', 'relatorio'), ('desenvolvedor', 'kpi'),
  ('desenvolvedor', 'app'), ('desenvolvedor', 'pulso'), ('desenvolvedor', 'integracao'),
  ('desenvolvedor', 'rota'), ('desenvolvedor', 'dashboard'), ('desenvolvedor', 'monitoramento'),
  ('gestor', 'compra'), ('gestor', 'proposta'), ('gestor', 'materiais'), ('gestor', 'levantar'),
  ('gestor', 'projeto')
on conflict do nothing;

create or replace function public.agente_sem_acento(s text)
returns text language sql immutable as $$
  select translate(lower(coalesce(s, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc');
$$;

-- agente_gerar_sugestoes: passos 1 e 2 iguais aos de agente_caixa.sql; o
-- passo 3 (responsável) passa a usar a função de cada pessoa.
create or replace function public.agente_gerar_sugestoes()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inicio constant timestamptz := '2026-12-17 00:00:00-03';
  n_resp int; n_cob int; n_exp int;
begin
  with ult as (
    select t.id, greatest(coalesce(m.ultimo_movimento, '-infinity'), t.updated_at, t.criado_em_iso) as quando
    from tarefas t left join tarefas_movimento m on m.tarefa_id = t.id
  )
  update agente_sugestoes s set status = 'expirada', decidido_por = 'Agente', decidido_em = now()
  from tarefas t, ult u
  where s.status = 'pendente' and t.id = s.tarefa_id and u.id = t.id
    and (t.status = 'concluido'
      or (s.tipo = 'responsavel' and cardinality(t.responsaveis) > 0)
      or (s.tipo = 'cobranca' and u.quando > s.criado_em));
  get diagnostics n_exp = row_count;

  with base as (
    select t.id, coalesce(m.ultimo_autor, t.criado_por) as autor, m.ultimo_aviso_agente,
           greatest(coalesce(m.ultimo_movimento, '-infinity'), t.updated_at, t.criado_em_iso) as quando
    from tarefas t left join tarefas_movimento m on m.tarefa_id = t.id
    where t.status <> 'concluido' and t.criado_em_iso >= inicio
  ), paradas as (
    select b.*, floor(extract(epoch from now() - b.quando) / 86400)::int as dias from base b
  )
  insert into agente_sugestoes (tarefa_id, tipo, sugestao, motivo)
  select p.id, 'cobranca',
         format('Parada há %s dias. Último movimento: %s, %s.', p.dias,
                coalesce(split_part(trim(p.autor), ' ', 1), 'sem registro'),
                to_char(p.quando at time zone 'America/Sao_Paulo', 'DD/MM')),
         format('Sem movimento há %s dias', p.dias)
  from paradas p
  where p.dias >= 3
    and (p.ultimo_aviso_agente is null or p.ultimo_aviso_agente < p.quando)
    and not exists (select 1 from agente_sugestoes x
                    where x.tarefa_id = p.id and x.tipo = 'cobranca' and x.status <> 'pendente' and x.criado_em >= p.quando)
  on conflict (tarefa_id, tipo) where status = 'pendente'
  do update set sugestao = excluded.sugestao, motivo = excluded.motivo, atualizado_em = now();
  get diagnostics n_cob = row_count;

  with alvo as (
    select t.id, t.categoria, t.projeto_id, agente_sem_acento(t.titulo) as tit,
           lower(split_part(trim(t.titulo), ' ', 1)) as palavra
    from tarefas t
    where t.status <> 'concluido' and t.criado_em_iso >= inicio and cardinality(t.responsaveis) = 0
  ), pessoas as (
    select tm.name as nome, tm.funcoes,
           (select count(*) from tarefas x where tm.name = any(x.responsaveis) and x.status <> 'concluido') as abertas
    from team tm where cardinality(tm.funcoes) > 0
  ), funcs as (
    select a.id, array_agg(distinct fp.funcao) as f
    from alvo a join agente_funcao_palavras fp on a.tit ~ ('\m' || fp.palavra)
    group by a.id
  ), hist as (
    select a.id as tarefa_id, r.nome, count(distinct o.id) as parecidas
    from alvo a
    join tarefas o on o.id <> a.id
    cross join lateral unnest(o.responsaveis) as r(nome)
    where (length(a.palavra) >= 4 and lower(split_part(trim(o.titulo), ' ', 1)) = a.palavra)
       or (a.categoria is not null and lower(o.categoria) = lower(a.categoria))
       or (a.projeto_id is not null and o.projeto_id = a.projeto_id)
    group by a.id, r.nome
  ), cand as (
    select a.id as tarefa_id, p.nome, p.abertas, coalesce(h.parecidas, 0) as parecidas,
           (select x from unnest(p.funcoes) x where x = any(fu.f) order by x = 'gestor' limit 1) as funcao,
           case
             when fu.f is null or not (p.funcoes && fu.f) then 0
             when 'gestor' = any(fu.f) and 'gestor' = any(p.funcoes) then 3  -- tarefa de gestor
             when 'gestor' = any(p.funcoes) then 2                           -- gestor em tarefa de outra função
             when p.abertas >= 3 then 1                                      -- cheio: passa para o gestor
             else 3
           end as nota
    from alvo a
    cross join pessoas p
    left join funcs fu on fu.id = a.id
    left join hist h on h.tarefa_id = a.id and lower(h.nome) = lower(p.nome)
  ), melhor as (
    select distinct on (tarefa_id) * from cand
    where nota > 0 or parecidas > 0
    order by tarefa_id, nota desc, parecidas desc, abertas asc, nome
  )
  insert into agente_sugestoes (tarefa_id, tipo, sugestao, motivo)
  select m.tarefa_id, 'responsavel', m.nome,
         concat_ws(' · ',
           case m.funcao when 'suporte' then 'Suporte técnico' when 'desenvolvedor' then 'Desenvolvedor' when 'gestor' then 'Gestor' end,
           case when m.parecidas > 0 then format('fez %s parecida%s', m.parecidas, case when m.parecidas = 1 then '' else 's' end) end,
           format('%s aberta%s', m.abertas, case when m.abertas = 1 then '' else 's' end))
  from melhor m
  where not exists (select 1 from agente_sugestoes x
                    where x.tarefa_id = m.tarefa_id and x.tipo = 'responsavel' and x.status = 'rejeitada' and x.sugestao = m.nome)
  on conflict (tarefa_id, tipo) where status = 'pendente'
  do update set sugestao = excluded.sugestao, motivo = excluded.motivo, atualizado_em = now();
  get diagnostics n_resp = row_count;

  return jsonb_build_object('expiradas', n_exp, 'cobrancas', n_cob, 'responsaveis', n_resp);
end;
$$;
revoke all on function public.agente_gerar_sugestoes() from public, anon, authenticated;
