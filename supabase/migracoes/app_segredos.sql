-- Segredo dos agendamentos guardado no próprio banco (17/12/2026).
--
-- Motivo: o CRON_SECRET das Edge Functions só pode ser trocado pelo dono da
-- organização no painel, e ninguém sabia o valor — o 'training-alerts-daily'
-- ainda tinha o texto de exemplo e dava 401 todo dia (aviso de treinamentos
-- não saía). Agora:
--   • o banco gera o segredo sozinho (ninguém digita nem vê);
--   • a tabela não tem policy: só a service role (Edge Functions) lê;
--   • o pg_cron lê o valor na hora de chamar (não fica escrito no cron.job);
--   • as funções comparam o cabeçalho x-cron-secret com esse valor.

create table if not exists public.app_segredos (
  chave text primary key,
  valor text not null
);
alter table public.app_segredos enable row level security;
revoke all on public.app_segredos from anon, authenticated;

insert into public.app_segredos (chave, valor)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (chave) do nothing;

-- Agendamentos (o header é calculado a cada execução):
--   training-alerts-daily  → todo dia 11:00 UTC (08:00 Brasília), body '{}'
--   resumo-diario-tarefas  → seg–sex 10:00 UTC (07:00 Brasília), body '{"teste": true}'
--                            (modo teste; trocar para '{}' para liberar a todos)
-- Ex.:
-- select cron.schedule('resumo-diario-tarefas', '0 10 * * 1-5', $$
--   select net.http_post(
--     url := 'https://aayayeytzaflbipqppwt.supabase.co/functions/v1/resumo-diario-tarefas',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <anon key>',
--       'x-cron-secret', (select valor from public.app_segredos where chave = 'cron_secret')
--     ),
--     body := '{"teste": true}'::jsonb);
-- $$);
