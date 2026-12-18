-- Agente do Pulso — checklist por modelo + edição de funções/palavras (18/12/2026).
-- Registro do que foi aplicado no Supabase (complementa agente_caixa.sql e
-- agente_funcoes.sql).
--
-- Decisões do usuário:
--   • Tarefa nova cujo título casa com um modelo (Totem, Impressora, União Hz.,
--     Caixa de baixa, Rede/Roteador, Fixação) e sem checklist → a Caixa sugere
--     as etapas. Aprovar = vira o CHECKLIST da tarefa (não tarefas filhas).
--   • Rejeitou uma vez → não sugere de novo para aquela tarefa.
--   • Funções da equipe e palavras de cada função são editadas no app
--     (engrenagem na Caixa), por quem pode usar a Caixa (agente_pode_usar).

-- ── Caixa: novo tipo 'checklist' + dados extras ─────────────────────────────
alter table public.agente_sugestoes drop constraint if exists agente_sugestoes_tipo_check;
alter table public.agente_sugestoes add constraint agente_sugestoes_tipo_check
  check (tipo in ('responsavel', 'cobranca', 'checklist'));
alter table public.agente_sugestoes add column if not exists dados jsonb;

-- ── Modelos de checklist ────────────────────────────────────────────────────
create table if not exists public.agente_modelos (
  nome text primary key,
  palavras text[] not null,        -- minúsculo e sem acento; casa no começo de palavra
  etapas text[] not null,
  ordem int not null default 0     -- se casar com mais de um, vale o de menor ordem
);
alter table public.agente_modelos enable row level security;
create policy agente_modelos_select on public.agente_modelos for select to authenticated using (true);

insert into public.agente_modelos (nome, palavras, etapas, ordem) values
  ('Totem', '{totem,totens}', '{"Vistoria do local","Fixação","Passar cabo/energia","Configurar IP/MAC","Testar leitura","Cadastrar no Mapa"}', 1),
  ('Impressora', '{impressora}', '{"Verificar local e rede","Instalar e configurar IP","Instalar driver/fila","Teste de impressão","Cadastrar no inventário"}', 2),
  ('União Hz.', '{uniao}', '{"Conferir material","Instalar","Programar","Testar"}', 3),
  ('Caixa de baixa', '{"caixa de baixa"}', '{"Vistoria","Trocar ou ajustar","Testar"}', 4),
  ('Rede / Roteador', '{rede,roteador}', '{"Levantar ponto e IP","Passar cabo ou configurar","Testar sinal/conexão"}', 5),
  ('Fixação', '{fixacao}', '{"Levantar material","Fixar","Conferir alinhamento/segurança"}', 6)
on conflict (nome) do nothing;

create or replace function public.agente_qtd_checklist(c jsonb)
returns int language sql immutable as $$
  select case when jsonb_typeof(c) = 'array' then jsonb_array_length(c) else 0 end;
$$;

create or replace function public.agente_sugerir_checklist()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inicio constant timestamptz := '2026-12-17 00:00:00-03';
  n_exp int; n_new int;
begin
  update agente_sugestoes s set status = 'expirada', decidido_por = 'Agente', decidido_em = now()
  from tarefas t
  where s.status = 'pendente' and s.tipo = 'checklist' and t.id = s.tarefa_id
    and (t.status = 'concluido' or agente_qtd_checklist(t.checklist) > 0);
  get diagnostics n_exp = row_count;

  insert into agente_sugestoes (tarefa_id, tipo, sugestao, motivo, dados)
  select distinct on (t.id) t.id, 'checklist', m.nome, array_to_string(m.etapas, ' · '),
         jsonb_build_object('etapas', to_jsonb(m.etapas))
  from tarefas t
  join agente_modelos m
    on exists (select 1 from unnest(m.palavras) p where agente_sem_acento(t.titulo) ~ ('\m' || p))
  where t.status <> 'concluido' and t.criado_em_iso >= inicio
    and agente_qtd_checklist(t.checklist) = 0
    and not exists (select 1 from agente_sugestoes x
                    where x.tarefa_id = t.id and x.tipo = 'checklist' and x.status <> 'pendente')
  order by t.id, m.ordem
  on conflict (tarefa_id, tipo) where status = 'pendente'
  do update set sugestao = excluded.sugestao, motivo = excluded.motivo, dados = excluded.dados, atualizado_em = now();
  get diagnostics n_new = row_count;

  return jsonb_build_object('expiradas', n_exp, 'checklists', n_new);
end;
$$;
revoke all on function public.agente_sugerir_checklist() from public, anon, authenticated;

-- Mesmo horário (seg–sex 06:50): responsável + cobrança + checklist.
select cron.schedule('agente-sugestoes', '50 9 * * 1-5',
  $$ select public.agente_gerar_sugestoes(); select public.agente_sugerir_checklist(); $$);

-- ── Aprovar / rejeitar: agora também 'checklist' ────────────────────────────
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
  elsif p_aprovar and s.tipo = 'checklist' then
    update tarefas set checklist = (
      select jsonb_agg(jsonb_build_object('id', gen_random_uuid()::text, 'texto', e, 'feito', false) order by n)
      from jsonb_array_elements_text(s.dados -> 'etapas') with ordinality as x(e, n))
    where id = s.tarefa_id and agente_qtd_checklist(checklist) = 0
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

-- ── Edição de funções e palavras (engrenagem da Caixa) ──────────────────────
create or replace function public.agente_set_funcoes(p_nome text, p_funcoes text[])
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare r text[];
begin
  if not agente_pode_usar() then raise exception 'Sem permissão'; end if;
  if exists (select 1 from unnest(coalesce(p_funcoes, '{}')) f where f not in ('suporte', 'desenvolvedor', 'gestor')) then
    raise exception 'Função inválida';
  end if;
  update team set funcoes = coalesce((select array_agg(distinct f order by f) from unnest(p_funcoes) f), '{}')
  where name = p_nome
  returning funcoes into r;
  if not found then raise exception 'Pessoa não encontrada'; end if;
  return r;
end;
$$;
revoke all on function public.agente_set_funcoes(text, text[]) from public, anon;
grant execute on function public.agente_set_funcoes(text, text[]) to authenticated;

create or replace function public.agente_palavra(p_funcao text, p_palavra text, p_remover boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare v text := btrim(regexp_replace(agente_sem_acento(p_palavra), '\s+', ' ', 'g'));
begin
  if not agente_pode_usar() then raise exception 'Sem permissão'; end if;
  if p_funcao not in ('suporte', 'desenvolvedor', 'gestor') then raise exception 'Função inválida'; end if;
  if p_remover then
    delete from agente_funcao_palavras where funcao = p_funcao and palavra = v;
    return v;
  end if;
  if v !~ '^[a-z0-9 ]+$' then raise exception 'Use só letras, números e espaço'; end if;
  if length(v) < 3 then raise exception 'Palavra muito curta (mínimo 3 letras)'; end if;
  insert into agente_funcao_palavras (funcao, palavra) values (p_funcao, v) on conflict do nothing;
  return v;
end;
$$;
revoke all on function public.agente_palavra(text, text, boolean) from public, anon;
grant execute on function public.agente_palavra(text, text, boolean) to authenticated;
