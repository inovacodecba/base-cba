-- Agente do Pulso — Semana 2 (17/12/2026). Registro do que foi aplicado no Supabase.
--
-- Regras combinadas com o Rodrigo:
--   • Comentário "Agente" em tarefa parada há 3+ dias, uma vez por parada
--     ("Parada há N dias. Último movimento: <pessoa>, dd/mm.").
--     Em MODO TESTE o agente não comenta: só lista no e-mail o que comentaria.
--   • Escalonamento (parada ou atrasada há 7+ dias) e tarefas sem responsável
--     (com sugestão de quem costuma fazer) → só no resumo do Francisco.
--   • Segunda-feira: resumo da semana para todos que recebem o resumo.

-- 1) Comentário do agente: sem dono (autor_uid nulo), autor 'Agente'.
--    A policy de insert do app continua exigindo autor_uid = auth.uid(); só a
--    service role (Edge Function) consegue inserir com autor_uid nulo, e só
--    admin consegue apagar (policy de delete já existente).
alter table public.tarefa_comentarios alter column autor_uid drop not null;

-- 2) Último movimento "de gente" de cada tarefa (histórico + comentários de
--    pessoas; comentário do agente não conta) e o último aviso do agente.
create or replace view public.tarefas_movimento
with (security_invoker = true) as
select
  t.id as tarefa_id,
  m.autor as ultimo_autor,
  m.quando as ultimo_movimento,
  (select max(c.criado_em) from public.tarefa_comentarios c
    where c.tarefa_id = t.id and c.autor_uid is null and c.autor = 'Agente') as ultimo_aviso_agente
from public.tarefas t
left join lateral (
  select x.autor, x.quando from (
    select h.autor, h.criado_em as quando from public.tarefa_historico h where h.tarefa_id = t.id
    union all
    select c.autor, c.criado_em from public.tarefa_comentarios c where c.tarefa_id = t.id and c.autor_uid is not null
  ) x order by x.quando desc limit 1
) m on true;

revoke all on public.tarefas_movimento from anon, authenticated;
grant select on public.tarefas_movimento to service_role;
