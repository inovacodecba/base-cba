-- Agente do Pulso — aviso no celular (notificação do app / Web Push) (18/12/2026).
-- Registro do que foi aplicado no Supabase. Edge Function: aviso-caixa.
--
-- Decisões do usuário:
--   • Aviso pela notificação do próprio app (grátis). Android direto; iPhone só
--     com o app instalado na tela inicial (iOS 16.4+).
--   • UMA notificação por dia útil, 06:55, só se houver sugestão pendente na
--     Caixa, para quem pode usar a Caixa (modo teste: só o Lucas Davi).
--   • Cada pessoa liga o aviso no próprio aparelho (engrenagem da Caixa).

-- Aparelhos inscritos. Sem acesso direto pelo app: só pelas RPCs abaixo
-- (e a Edge Function lê com a service role).
create table if not exists public.push_inscricoes (
  id bigint generated always as identity primary key,
  uid uuid not null,
  nome text,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now()
);
alter table public.push_inscricoes enable row level security;
revoke all on public.push_inscricoes from anon, authenticated;

create or replace function public.push_inscrever(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sem login'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Inscrição inválida'; end if;
  insert into push_inscricoes (uid, nome, endpoint, p256dh, auth)
  values (auth.uid(), auth.jwt() -> 'user_metadata' ->> 'display_name', p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set uid = excluded.uid, nome = excluded.nome, p256dh = excluded.p256dh, auth = excluded.auth, criado_em = now();
end;
$$;
revoke all on function public.push_inscrever(text, text, text) from public, anon;
grant execute on function public.push_inscrever(text, text, text) to authenticated;

create or replace function public.push_cancelar(p_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from push_inscricoes where endpoint = p_endpoint and uid = auth.uid();
$$;
revoke all on function public.push_cancelar(text) from public, anon;
grant execute on function public.push_cancelar(text) to authenticated;

-- Chave pública VAPID (gerada pela Edge Function na 1ª chamada). Pública por
-- natureza; a privada ('vapid_privada') continua só para a service role.
create or replace function public.agente_vapid_publica()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select valor from app_segredos where chave = 'vapid_publica';
$$;
revoke all on function public.agente_vapid_publica() from public, anon;
grant execute on function public.agente_vapid_publica() to authenticated;

-- seg–sex 06:55 (Brasília) = 09:55 UTC, depois das sugestões das 06:50.
select cron.schedule('agente-aviso-push', '55 9 * * 1-5', $$
  select net.http_post(
    url := 'https://aayayeytzaflbipqppwt.supabase.co/functions/v1/aviso-caixa',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFheWF5ZXl0emFmbGJpcHFwcHd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIyMDg5NzYsImV4cCI6MjA5Nzc4NDk3Nn0.g8ghGa4bJxCIMGFACccw7TY1T5H-Sq9hO7Lo3EjVdxA',
      'x-cron-secret', (select valor from public.app_segredos where chave = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
$$);

-- Para desligar: select cron.unschedule('agente-aviso-push');
