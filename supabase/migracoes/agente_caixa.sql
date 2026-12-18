-- Agente do Pulso — Semana 3: "Caixa do agente" (18/12/2026). Registro do que
-- foi aplicado no Supabase.
--
-- Decisões do usuário (18/12/2026):
--   • Entram na Caixa: sugestão de responsável (tarefa sem responsável) e
--     cobrança de tarefa parada (comentário "Agente" pronto).
--   • Nada muda sozinho: só quando alguém aprova. Aprovar responsável =
--     atribui a tarefa; aprovar cobrança = publica o comentário "Agente".
--   • Sem IA e sem nada pago: regras fixas, geradas pelo próprio banco
--     (pg_cron, seg–sex 06:50, antes do resumo das 07:00).
--   • Modo teste: só o Lucas Davi vê/usa a Caixa (uid guardado em
--     app_segredos, chave 'agente_caixa_teste'). Para liberar aos admins:
--       delete from public.app_segredos where chave = 'agente_caixa_teste';
--   • Mesmas regras do resumo: ignora tarefas criadas antes de 17/12/2026,
--     "parada" = 3+ dias sem movimento de gente.
--   • Sugestão de responsável: quem mais fez tarefas parecidas — mesma 1ª
--     palavra do título (Totem, Impressora, União…) ou mesma categoria (peso 2),
--     mesmo projeto (peso 1). Só pessoas que estão na equipe.
--
-- ⚠ Ao sair do modo teste, a Edge Function resumo-diario-tarefas NÃO deve mais
--   comentar sozinha (hoje, fora do modo teste, ela comenta direto): a cobrança
--   passa a sair só pela Caixa.

create table if not exists public.agente_sugestoes (
  id bigint generated always as identity primary key,
  tarefa_id bigint not null references public.tarefas(id) on delete cascade,
  tipo text not null check (tipo in ('responsavel', 'cobranca')),
  sugestao text not null,          -- nome sugerido ou texto do comentário
  motivo text,
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'rejeitada', 'expirada')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  decidido_por text,
  decidido_em timestamptz
);
create unique index if not exists agente_sugestoes_pendente_uk
  on public.agente_sugestoes (tarefa_id, tipo) where status = 'pendente';
create index if not exists agente_sugestoes_tarefa_idx on public.agente_sugestoes (tarefa_id);

-- Quem pode ver/decidir: em modo teste só o uid guardado; depois, admin.
create or replace function public.agente_pode_usar()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (select 1 from app_segredos where chave = 'agente_caixa_teste')
      then auth.uid()::text = (select valor from app_segredos where chave = 'agente_caixa_teste')
    else coalesce((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean, false)
  end;
$$;
revoke all on function public.agente_pode_usar() from public, anon;
grant execute on function public.agente_pode_usar() to authenticated;

alter table public.agente_sugestoes enable row level security;
revoke all on public.agente_sugestoes from anon, authenticated;
grant select on public.agente_sugestoes to authenticated;
create policy agente_sugestoes_select on public.agente_sugestoes
  for select to authenticated using (public.agente_pode_usar());
-- sem insert/update/delete pelo app: só as funções abaixo escrevem

insert into public.app_segredos (chave, valor)
select 'agente_caixa_teste', id::text from auth.users
where raw_user_meta_data ->> 'display_name' = 'Lucas Davi'
order by created_at limit 1
on conflict (chave) do nothing;

-- ── Gera as sugestões (pg_cron) ─────────────────────────────────────────────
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
  -- 1) Vence o que não faz mais sentido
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

  -- 2) Cobrança de tarefa parada (3+ dias sem movimento de gente)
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

  -- 3) Responsável sugerido (tarefa sem responsável)
  with alvo as (
    select t.id, t.titulo, t.categoria, t.projeto_id,
           lower(split_part(trim(t.titulo), ' ', 1)) as palavra
    from tarefas t
    where t.status <> 'concluido' and t.criado_em_iso >= inicio and cardinality(t.responsaveis) = 0
  ), pontos as (
    select a.id as tarefa_id, r.nome, count(distinct o.id) as parecidas,
           sum((case when length(a.palavra) >= 4 and lower(split_part(trim(o.titulo), ' ', 1)) = a.palavra then 2 else 0 end)
             + (case when a.categoria is not null and lower(o.categoria) = lower(a.categoria) then 2 else 0 end)
             + (case when a.projeto_id is not null and o.projeto_id = a.projeto_id then 1 else 0 end)) as p
    from alvo a
    join tarefas o on o.id <> a.id and cardinality(o.responsaveis) > 0
    cross join lateral unnest(o.responsaveis) as r(nome)
    where exists (select 1 from team tm where lower(tm.name) = lower(r.nome))
      and ((length(a.palavra) >= 4 and lower(split_part(trim(o.titulo), ' ', 1)) = a.palavra)
        or (a.categoria is not null and lower(o.categoria) = lower(a.categoria))
        or (a.projeto_id is not null and o.projeto_id = a.projeto_id))
    group by a.id, r.nome
  ), melhor as (
    select distinct on (tarefa_id) * from pontos order by tarefa_id, p desc, parecidas desc, nome
  )
  insert into agente_sugestoes (tarefa_id, tipo, sugestao, motivo)
  select m.tarefa_id, 'responsavel', m.nome,
         format('Fez %s tarefa%s parecida%s', m.parecidas, case when m.parecidas = 1 then '' else 's' end,
                case when m.parecidas = 1 then '' else 's' end)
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

-- ── Aprovar / rejeitar (app) ────────────────────────────────────────────────
create or replace function public.agente_decidir(p_id bigint, p_aprovar boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s agente_sugestoes;
  t tarefas;
  quem text := coalesce(auth.jwt() -> 'user_metadata' ->> 'display_name', 'Desconhecido');
begin
  if not agente_pode_usar() then
    raise exception 'Sem permissão para a Caixa do agente';
  end if;
  select * into s from agente_sugestoes where id = p_id for update;
  if not found or s.status <> 'pendente' then
    raise exception 'Essa sugestão já foi decidida';
  end if;

  if p_aprovar and s.tipo = 'responsavel' then
    update tarefas set responsaveis = array[s.sugestao]
    where id = s.tarefa_id and cardinality(responsaveis) = 0
    returning * into t;
    if not found then
      update agente_sugestoes set status = 'expirada', decidido_por = quem, decidido_em = now() where id = p_id;
      return jsonb_build_object('status', 'expirada');
    end if;
  elsif p_aprovar and s.tipo = 'cobranca' then
    insert into tarefa_comentarios (tarefa_id, autor, autor_uid, texto)
    values (s.tarefa_id, 'Agente', null, s.sugestao);
  end if;

  update agente_sugestoes
  set status = case when p_aprovar then 'aprovada' else 'rejeitada' end, decidido_por = quem, decidido_em = now()
  where id = p_id;
  return jsonb_build_object('status', case when p_aprovar then 'aprovada' else 'rejeitada' end,
                            'tarefa', case when t.id is not null then to_jsonb(t) end);
end;
$$;
revoke all on function public.agente_decidir(bigint, boolean) from public, anon;
grant execute on function public.agente_decidir(bigint, boolean) to authenticated;

-- ── Agendamento: seg–sex 06:50 (Brasília) = 09:50 UTC ───────────────────────
select cron.schedule('agente-sugestoes', '50 9 * * 1-5', $$ select public.agente_gerar_sugestoes(); $$);
