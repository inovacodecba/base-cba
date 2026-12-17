// Edge Function "resumo-diario-tarefas" — Pulso (Semana 1 do "agente")
//
// Seg–sex às 07:00 (pg_cron, ver supabase/migracoes/resumo_diario.sql) manda
// um e-mail para cada pessoa da equipe com as tarefas DELA:
//   • Atrasadas  — prazo antes de hoje
//   • Vence hoje — prazo = hoje
//   • Paradas    — sem nenhum movimento (alteração ou comentário) há 3+ dias
// Só recebe quem está marcado com "recebe_resumo" em team_contatos (hoje:
// Francisco, Lucas Davi e Rodrigo — decisão do Rodrigo em 17/12/2026).
// Quem não tem nada recebe "Tudo em dia ✅". Francisco recebe cópia de todos.
// Sem IA: é só regra fixa (o Claude entra nas próximas etapas).
//
// Modo teste: corpo {"teste": true} → todos os resumos vão SÓ para o Lucas Davi
// (e-mail dele em team_contatos — pedido do Rodrigo em 17/12/2026),
// com o nome de quem receberia no assunto (inclusive de quem ainda não tem
// e-mail cadastrado), sem cópia para o Francisco.
//
// Envio: Gmail (SMTP 465), igual ao send-training-alerts desde 22/09/2026 — o
// domínio inovacode.com.br não está liberado no Resend desta conta.
// Secrets (já existem no projeto): GMAIL_USER, GMAIL_APP_PASSWORD.
// SUPABASE_URL e SERVICE_ROLE_KEY vêm prontos.
//
// Quem pode chamar: cabeçalho "x-cron-secret" igual ao valor guardado na
// tabela public.app_segredos (chave 'cron_secret', só a service role lê —
// ver supabase/migracoes/app_segredos.sql). Ninguém precisa saber o valor.

import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GMAIL_USER = Deno.env.get("GMAIL_USER")!;
const GMAIL_APP_PASSWORD = Deno.env.get("GMAIL_APP_PASSWORD")!;

const APP_URL = "https://inovacodecba.github.io/base-cba/";
const DIAS_PARADA = 3;
const COPIA_PARA = "Francisco Rufino";        // nome na tabela team
const TESTE_PARA = "Lucas Davi";               // nome na tabela team

const DIA_MS = 86400000;

// Nome do jeito que dá para comparar ("Rodrigo Júnior" = "rodrigo junior").
const norm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// "Hoje" no horário de Brasília (o servidor roda em UTC).
function hojeBrasilia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / DIA_MS);
const fmtData = (d: string) => d.split("-").reverse().join("/");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type Tarefa = { id: number; titulo: string; prazo: string | null; status: string; responsaveis: string[] | null; updated_at: string | null; criado_em_iso: string | null };
type Item = { t: Tarefa; info: string };

function secao(titulo: string, cor: string, itens: Item[]) {
  if (!itens.length) return "";
  const linhas = itens.map(({ t, info }) => `
    <tr><td style="padding:8px 10px;border-bottom:1px solid #eee;">
      <div style="font-size:14px;color:#111;">${esc(t.titulo)}</div>
      <div style="font-size:12px;color:${cor};font-weight:bold;margin-top:2px;">${esc(info)}</div>
    </td></tr>`).join("");
  return `
    <h3 style="margin:22px 0 6px;font-size:15px;color:${cor};">${titulo} (${itens.length})</h3>
    <table style="width:100%;border-collapse:collapse;background:#fafafa;border-radius:6px;">${linhas}</table>`;
}

function emailHtml(nome: string, hoje: string, atrasadas: Item[], hojeItens: Item[], paradas: Item[], aviso: string) {
  const vazio = !atrasadas.length && !hojeItens.length && !paradas.length;
  const primeiro = nome.split(" ")[0];
  return `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#111;">
    ${aviso ? `<p style="background:#fff7d6;border:1px solid #f0d36b;padding:8px 10px;border-radius:6px;font-size:12px;">${aviso}</p>` : ""}
    <h2 style="margin:0 0 4px;">Bom dia, ${esc(primeiro)}!</h2>
    <p style="margin:0;color:#666;font-size:13px;">Suas tarefas no Pulso — ${fmtData(hoje)}</p>
    ${vazio
      ? `<p style="margin:24px 0;padding:14px;background:#e9f9ee;color:#1b7a3d;border-radius:8px;font-size:15px;font-weight:bold;">Tudo em dia ✅ Nenhuma tarefa atrasada, vencendo hoje ou parada.</p>`
      : secao("Atrasadas", "#dc2626", atrasadas) + secao("Vencem hoje", "#d97706", hojeItens) + secao(`Paradas há ${DIAS_PARADA}+ dias`, "#6b7280", paradas)}
    <p style="margin-top:24px;"><a href="${APP_URL}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px;">Abrir o Pulso</a></p>
    <p style="color:#999;font-size:11px;margin-top:24px;">Resumo automático do Pulso, enviado de segunda a sexta às 7h.</p>
  </div>`;
}

Deno.serve(async (req) => {
  const H = { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` };

  const recebido = req.headers.get("x-cron-secret");
  const segRes = await fetch(`${SUPABASE_URL}/rest/v1/app_segredos?chave=eq.cron_secret&select=valor`, { headers: H });
  const [seg] = segRes.ok ? await segRes.json() : [];
  if (!recebido || !seg?.valor || recebido !== seg.valor) {
    return new Response("unauthorized", { status: 401 });
  }
  let teste = false;
  try { teste = !!(await req.json())?.teste; } catch { /* corpo vazio = modo normal */ }

  const get = async (path: string) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H });
    if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
    return r.json();
  };

  const hoje = hojeBrasilia();
  const agora = Date.now();
  const corte = new Date(agora - DIAS_PARADA * DIA_MS).toISOString();

  let team: { name: string }[], contatos: { nome: string; email: string | null; recebe_resumo: boolean }[], tarefas: Tarefa[];
  let hist: { tarefa_id: number; criado_em: string }[], coms: { tarefa_id: number; criado_em: string }[];
  try {
    [team, contatos, tarefas, hist, coms] = await Promise.all([
      get("team?select=name"),
      get("team_contatos?select=nome,email,recebe_resumo"),
      get("tarefas?select=id,titulo,prazo,status,responsaveis,updated_at,criado_em_iso&status=neq.concluido"),
      get(`tarefa_historico?select=tarefa_id,criado_em&criado_em=gte.${encodeURIComponent(corte)}`),
      get(`tarefa_comentarios?select=tarefa_id,criado_em&criado_em=gte.${encodeURIComponent(corte)}`),
    ]);
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), { status: 500 });
  }

  const emailDe = new Map(contatos.filter(c => c.email).map(c => [norm(c.nome), c.email as string]));
  const mexidasRecentemente = new Set([...hist, ...coms].map(r => r.tarefa_id));
  const emailCopia = emailDe.get(norm(COPIA_PARA)) || null;
  const emailTeste = emailDe.get(norm(TESTE_PARA)) || null;
  if (teste && !emailTeste) {
    return new Response(JSON.stringify({ error: `Modo teste: ${TESTE_PARA} sem e-mail cadastrado` }), { status: 500 });
  }
  const recebe = new Set(contatos.filter(c => c.recebe_resumo).map(c => norm(c.nome)));

  // Último movimento conhecido da tarefa (para o texto "parada há N dias").
  const ultimoMov = (t: Tarefa) => Math.max(Date.parse(t.updated_at || "") || 0, Date.parse(t.criado_em_iso || "") || 0);

  const smtp = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_APP_PASSWORD } },
  });
  const FROM = `Pulso <${GMAIL_USER}>`;

  let enviados = 0, erros = 0;
  const semEmail: string[] = [];
  let primeiroErro: string | null = null;

  for (const { name } of team) {
    if (!recebe.has(norm(name))) continue;
    const minhas = tarefas.filter(t => (t.responsaveis || []).some(r => norm(r) === norm(name)));
    const atrasadas: Item[] = [], hojeItens: Item[] = [], paradas: Item[] = [];
    for (const t of minhas) {
      if (t.prazo && t.prazo < hoje) {
        const d = diasEntre(t.prazo, hoje);
        atrasadas.push({ t, info: `Venceu há ${d} dia${d > 1 ? "s" : ""} (${fmtData(t.prazo)})` });
      } else if (t.prazo === hoje) {
        hojeItens.push({ t, info: "Vence hoje" });
      } else if (!mexidasRecentemente.has(t.id) && agora - ultimoMov(t) >= DIAS_PARADA * DIA_MS) {
        const ult = ultimoMov(t);
        const d = ult ? Math.floor((agora - ult) / DIA_MS) : null;
        paradas.push({ t, info: d ? `Sem movimento há ${d} dias` : `Sem movimento há ${DIAS_PARADA}+ dias` });
      }
    }
    atrasadas.sort((a, b) => (a.t.prazo! < b.t.prazo! ? -1 : 1));

    const emailPessoa = emailDe.get(norm(name)) || null;
    if (!emailPessoa) semEmail.push(name);
    if (!teste && !emailPessoa) continue;

    const total = atrasadas.length + hojeItens.length + paradas.length;
    const assuntoBase = total
      ? `Pulso: ${atrasadas.length ? `${atrasadas.length} atrasada(s)` : ""}${atrasadas.length && (hojeItens.length || paradas.length) ? ", " : ""}${hojeItens.length ? `${hojeItens.length} vence(m) hoje` : ""}${hojeItens.length && paradas.length ? ", " : ""}${paradas.length ? `${paradas.length} parada(s)` : ""}`
      : "Pulso: tudo em dia ✅";

    const aviso = teste
      ? `<b>TESTE</b> — este resumo iria para <b>${esc(name)}</b> (${emailPessoa ? esc(emailPessoa) : "sem e-mail cadastrado"})${emailCopia ? `, com cópia para ${esc(COPIA_PARA)}` : ""}.`
      : "";

    const cc = !teste && emailCopia && emailCopia !== emailPessoa ? [emailCopia] : undefined;

    try {
      await smtp.send({
        from: FROM,
        to: teste ? emailTeste! : emailPessoa!,
        ...(cc ? { cc } : {}),
        subject: teste ? `[TESTE → ${name}] ${assuntoBase}` : assuntoBase,
        html: emailHtml(name, hoje, atrasadas, hojeItens, paradas, aviso),
      });
      enviados++;
    } catch (e) {
      erros++; primeiroErro ??= e instanceof Error ? e.message : String(e);
    }
    await sleep(300);
  }
  try { await smtp.close(); } catch { /* já fechado */ }

  return new Response(
    JSON.stringify({ teste, hoje, equipe: team.length, tarefasAbertas: tarefas.length, enviados, erros, semEmail, primeiroErro }),
    { headers: { "Content-Type": "application/json" } },
  );
});
