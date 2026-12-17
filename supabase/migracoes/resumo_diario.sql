-- Resumo diário de tarefas por e-mail (12/2026) — Semana 1 do "agente".
-- Rodar no SQL Editor do Supabase (em 2 partes: PARTE 1 agora, PARTE 2
-- depois que a Edge Function `resumo-diario-tarefas` estiver publicada).
--
-- Regras combinadas com o Rodrigo:
--   • seg–sex, 07:00 (Brasília) = 10:00 UTC
--   • "parada" = tarefa aberta sem nenhum movimento (alteração ou comentário) há 3+ dias
--   • quem não tem pendência recebe "Tudo em dia ✅"
--   • Francisco recebe cópia de todos os resumos
--   • começa em modo TESTE: tudo vai só para o Lucas Davi até liberar (PARTE 3)

-- ── PARTE 1: e-mail de cada pessoa da equipe ────────────────────────────────
-- Tabela separada da `team` de propósito: a `team` pode ser lida por qualquer
-- um (tela de login), e e-mail não deve ficar público. Aqui só admin lê/edita;
-- a Edge Function lê com a service role.
create table if not exists public.team_contatos (
  nome text primary key,
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  atualizado_em timestamptz not null default now()
);
alter table public.team_contatos enable row level security;
create policy team_contatos_admin_all on public.team_contatos for all to authenticated
  using (coalesce((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean, false))
  with check (coalesce((auth.jwt() -> 'app_metadata' ->> 'is_admin')::boolean, false));

-- ── PARTE 1b (17/12/2026): quem recebe o resumo ─────────────────────────────
-- Decisão do Rodrigo: por enquanto só Francisco, Lucas Davi e Rodrigo.
alter table public.team_contatos add column if not exists recebe_resumo boolean not null default false;
insert into public.team_contatos (nome, recebe_resumo)
values ('Francisco Rufino', true), ('Lucas Davi', true), ('Rodrigo Júnior', true)
on conflict (nome) do update set recebe_resumo = true;

-- ── PARTE 2: agendamento (seg–sex 07:00) — em modo TESTE ────────────────────
-- ⚠ SUPERADO: o agendamento que vale está em supabase/migracoes/app_segredos.sql
-- (segredo guardado no banco, sem COLE_AQUI). O texto abaixo fica só como histórico.
-- Obs. (17/12/2026): descobrimos que o 'training-alerts-daily' ainda estava
-- com o texto COLE_AQUI_O_CRON_SECRET (todo dia dava 401 "unauthorized", ou
-- seja, o aviso de treinamentos não estava saindo). Ninguém sabia o valor e
-- a conta não pode editar os Secrets, então o segredo passou para a tabela
-- public.app_segredos (ver app_segredos.sql), e os dois agendamentos foram
-- recriados lendo de lá.
-- Troque COLE_AQUI_O_CRON_SECRET pelo mesmo valor usado no alerta de
-- treinamentos (Edge Functions > Secrets > CRON_SECRET).
select cron.schedule(
  'resumo-diario-tarefas',
  '0 10 * * 1-5',
  $$
  select net.http_post(
    url := 'https://aayayeytzaflbipqppwt.supabase.co/functions/v1/resumo-diario-tarefas',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFheWF5ZXl0emFmbGJpcHFwcHd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyMDg5NzYsImV4cCI6MjA5Nzc4NDk3Nn0.g8ghGa4bJxCIMGFACccw7TY1T5H-Sq9hO7Lo3EjVdxA',
      'x-cron-secret', 'COLE_AQUI_O_CRON_SECRET'
    ),
    body := '{"teste": true}'::jsonb
  );
  $$
);

-- ── PARTE 3 (mais tarde): liberar para todos ────────────────────────────────
-- Rodar de novo o select cron.schedule(...) da PARTE 2 com o MESMO nome
-- ('resumo-diario-tarefas') trocando só o body para '{}'::jsonb — o pg_cron
-- substitui o agendamento antigo.

-- Para desligar de vez:
-- select cron.unschedule('resumo-diario-tarefas');
