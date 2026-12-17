// Edge Function "resumo-diario-tarefas" — o "agente" do Pulso (Semanas 1 e 2)
//
// Seg–sex às 07:00 (pg_cron, ver supabase/migracoes/app_segredos.sql).
//
// Semana 1 — resumo diário: um e-mail para cada pessoa com as tarefas DELA:
//   • Atrasadas  — prazo antes de hoje
//   • Vence hoje — prazo = hoje
//   • Paradas    — sem movimento de gente (alteração ou comentário) há 3+ dias
// Só recebe quem está com "recebe_resumo" em team_contatos (hoje: Francisco,
// Lucas Davi e Rodrigo). Quem não tem nada recebe "Tudo em dia ✅".
// Francisco recebe cópia dos resumos dos outros.
//
// Semana 2 (regras combinadas com o Rodrigo em 17/12/2026):
//   • Comentário "Agente" na tarefa parada há 3+ dias, UMA vez por parada:
//     "Parada há N dias. Último movimento: <pessoa>, dd/mm."
//   • Só no resumo do Francisco: "Travadas na equipe" (parada ou atrasada há
//     7+ dias) e "Sem responsável" com sugestão de quem costuma fazer aquele
//     tipo de tarefa (mesma categoria/projeto). Só sugere: não muda nada.
//   • Segunda-feira: e-mail extra "Resumo da semana" (concluídas nos últimos
//     7 dias, travadas, vencem nesta semana) para todos que recebem o resumo.
// Sem IA: tudo é regra fixa (o Claude entra na Semana 3).
//
// Modo teste: corpo {"teste": true} → todos os e-mails vão SÓ para o Lucas Davi
// (e-mail dele em team_contatos), sem cópia, com o nome de quem receberia no
// assunto. E o agente NÃO comenta nas tarefas: só lista o que comentaria.
// {"semanal": true} força o resumo da semana em qualquer dia (para testar).
//
// Envio: Gmail (SMTP 465), igual ao send-training-alerts — o domínio
// inovacode.com.br não está liberado no Resend desta conta.
// Secrets (já existem): GMAIL_USER, GMAIL_APP_PASSWORD.
//
// Quem pode chamar: cabeçalho "x-cron-secret" igual ao valor em
// public.app_segredos (chave 'cron_secret', só a service role lê).

import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GMAIL_USER = Deno.env.get("GMAIL_USER")!;
const GMAIL_APP_PASSWORD = Deno.env.get("GMAIL_APP_PASSWORD")!;

const APP_URL = "https://inovacodecba.github.io/base-cba/";
const DIAS_PARADA = 3;
const DIAS_TRAVADA = 7;
const GESTOR = "Francisco Rufino";             // recebe cópia, travadas e sem responsável
const TESTE_PARA = "Lucas Davi";               // recebe tudo em modo teste
const AGENTE = "Agente";                       // autor dos comentários automáticos
// Tarefas criadas antes disto são ignoradas (decisão de 17/12/2026: as 59
// antigas, paradas desde novembro, ficam de fora; o agente começa pelas novas).
const INICIO_AGENTE = Date.parse("2026-12-17T00:00:00-03:00");

const DIA_MS = 86400000;

const norm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const primeiroNome = (s: string) => (s || "").trim().split(/\s+/)[0] || s;

// Datas no horário de Brasília (o servidor roda em UTC).
const dataBR = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
const diaSemanaBR = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(d);
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate + "T00:00:00Z") - Date.parse(de + "T00:00:00Z")) / DIA_MS);
const somaDias = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * DIA_MS).toISOString().slice(0, 10);
const fmtData = (d: string) => d.split("-").reverse().join("/");
const fmtDiaMes = (iso: string) => fmtData(dataBR(new Date(iso))).slice(0, 5);
const plural = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// Assunto com acento/seta: o denomailer 1.6.0 codifica em quoted-printable e
// QUEBRA a linha a cada 74 caracteres, o que desmonta o cabeçalho em assuntos
// longos (o e-mail chega com o assunto "=?utf-8?Q?..." e o corpo em código).
// Aqui o assunto vai já codificado (RFC 2047, base64, pedaços curtos numa
// linha só). Começa com uma palavra sem acento ("[TESTE" / "Pulso") para o
// denomailer não codificar de novo (ele recodifica o que começa com "=?").
function assuntoMime(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const m = s.match(/^([\x21-\x3c\x3e-\x7e]+) (.*)$/s);
  if (!m) return s;
  const enc = new TextEncoder();
  const partes: string[] = [];
  let cur = "";
  for (const ch of m[2]) {
    if (enc.encode(cur + ch).length > 45) { partes.push(cur); cur = ""; }
    cur += ch;
  }
  if (cur) partes.push(cur);
  const b64 = (t: string) => btoa(String.fromCharCode(...enc.encode(t)));
  return m[1] + " " + partes.map(p => `=?utf-8?B?${b64(p)}?=`).join(" ");
}

type Tarefa = {
  id: number; titulo: string; prazo: string | null; status: string; responsaveis: string[] | null;
  categoria: string | null; projeto_id: number | null; criado_por: string | null;
  updated_at: string | null; criado_em_iso: string | null;
};
type Mov = { tarefa_id: number; ultimo_autor: string | null; ultimo_movimento: string | null; ultimo_aviso_agente: string | null };
type Item = { t: Tarefa; info: string };

// ── HTML (e-mail: tabelas + estilo inline, para funcionar no Gmail/celular) ─
// Visual do Pulso: tema escuro do app (src/theme.js), fonte DM Sans, logo da
// fita colorida e listas no mesmo jeito das telas do app.
const C = {
  fundo: "#060608", painel: "#0f0f16", linha: "#1a1a24", borda: "#22222e",
  texto: "#d8dae8", forte: "#eceef8", suave: "#8086a0", fraco: "#5c6278",
  destaque: "#fb7185", sobreDestaque: "#0b0d12",
};
const FONTE = "'DM Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'DM Mono',ui-monospace,Consolas,'Courier New',monospace";
// As chamadas usam as cores do tema claro; no fundo escuro elas ficam apagadas.
const NO_ESCURO: Record<string, string> = {
  "#dc2626": "#f87171", "#d97706": "#fbbf24", "#64748b": "#94a3b8", "#b91c1c": "#ef4444",
  "#7c3aed": "#a78bfa", "#0e7490": "#22d3ee", "#15803d": "#4ade80",
};
const tom = (cor: string) => NO_ESCURO[cor] || cor;
const MAX_ITENS = 15; // lista longa mostra as primeiras e "+ N outras"

// Logo (fita do PulsoLogo.jsx) em PNG, vai embutido no e-mail (cid:pulso-logo)
const LOGO_PNG = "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";
const LOGO_ANEXO = { filename: "pulso.png", contentType: "image/png", encoding: "base64" as const, content: LOGO_PNG, contentID: "pulso-logo" };

function secao(titulo: string, cor: string, itens: Item[], vazio = "") {
  if (!itens.length && !vazio) return "";
  const c = tom(cor);
  const cab = `
    <tr><td style="padding:16px 18px 10px;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.suave};">
      <span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${c};margin-right:8px;"></span>${titulo}${itens.length ? `<span style="color:${c};font-family:${MONO};margin-left:8px;">${itens.length}</span>` : ""}
    </td></tr>`;
  const linhas = itens.length
    ? itens.slice(0, MAX_ITENS).map(({ t, info }, i) => `
    <tr><td style="padding:10px 18px;${i ? `border-top:1px solid ${C.linha};` : ""}">
      <div style="font-size:14px;font-weight:600;color:${C.forte};line-height:1.35;">${esc(t.titulo)}</div>
      <div style="font-size:12px;color:${c};margin-top:3px;line-height:1.35;">${esc(info)}</div>
    </td></tr>`).join("")
      + (itens.length > MAX_ITENS ? `<tr><td style="padding:10px 18px;border-top:1px solid ${C.linha};font-size:12px;color:${C.suave};">+ ${itens.length - MAX_ITENS} outras no Pulso</td></tr>` : "")
    : `<tr><td style="padding:0 18px 4px;font-size:13px;color:${C.suave};">${vazio}</td></tr>`;
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.painel}" style="margin-top:12px;background:${C.painel};border:1px solid ${C.borda};border-radius:12px;border-collapse:separate;">
    ${cab}${linhas}
    <tr><td style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
  </table>`;
}

function numeros(stats: { n: number; label: string; cor: string }[]) {
  const w = Math.floor(100 / stats.length);
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.painel}" style="background:${C.painel};border:1px solid ${C.borda};border-radius:12px;border-collapse:separate;">
    <tr>${stats.map((st, i) => `
      <td width="${w}%" style="padding:14px 16px;${i ? `border-left:1px solid ${C.linha};` : ""}">
        <div style="font-family:${MONO};font-size:24px;font-weight:700;line-height:1;color:${st.n ? tom(st.cor) : C.fraco};">${st.n}</div>
        <div style="font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.suave};margin-top:7px;">${st.label}</div>
      </td>`).join("")}
    </tr>
  </table>`;
}

const divisor = (txt: string) => `
  <div style="margin:26px 2px 0;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${C.destaque};">${txt}</div>`;

function moldura(aviso: string, titulo: string, subtitulo: string, corpo: string, rodape: string, stats?: { n: number; label: string; cor: string }[]) {
  return `
<div style="margin:0;padding:0;background:${C.fundo};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.fundo}" style="background:${C.fundo};">
  <tr><td align="center" style="padding:24px 12px 32px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${FONTE};color:${C.texto};">
      <tr><td style="padding:0 2px 22px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="vertical-align:middle;padding-right:10px;"><img src="cid:pulso-logo" width="34" height="28" alt="" style="display:block;border:0;width:34px;height:28px;"></td>
          <td style="vertical-align:middle;font-size:20px;font-weight:800;letter-spacing:1px;color:${C.forte};">PULSO</td>
        </tr></table>
      </td></tr>
      ${aviso ? `<tr><td style="padding:0 0 14px;"><div style="background:#1f1a0a;border:1px solid #4a3b10;color:#fbbf24;padding:9px 12px;border-radius:10px;font-size:12px;line-height:1.45;">${aviso}</div></td></tr>` : ""}
      <tr><td style="padding:0 2px 16px;">
        <div style="font-size:22px;font-weight:700;color:${C.forte};line-height:1.25;">${titulo}</div>
        <div style="font-size:13px;color:${C.suave};margin-top:4px;">${subtitulo}</div>
      </td></tr>
      ${stats ? `<tr><td>${numeros(stats)}</td></tr>` : ""}
      <tr><td>${corpo}</td></tr>
      <tr><td style="padding:24px 0 0;">
        <a href="${APP_URL}" style="display:inline-block;background:${C.destaque};color:${C.sobreDestaque};text-decoration:none;font-weight:700;font-size:13px;padding:11px 22px;border-radius:999px;">Abrir o Pulso &rarr;</a>
      </td></tr>
      <tr><td style="padding:22px 2px 0;font-size:11px;color:${C.fraco};border-top:0;">${rodape}</td></tr>
    </table>
  </td></tr>
</table>
</div>`;
}

const tudoEmDia = `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.painel}" style="margin-top:12px;background:${C.painel};border:1px solid ${C.borda};border-radius:12px;border-collapse:separate;">
    <tr><td style="padding:18px;">
      <div style="font-size:15px;font-weight:700;color:#4ade80;">Tudo em dia</div>
      <div style="font-size:13px;color:${C.suave};margin-top:4px;">Nenhuma tarefa atrasada, vencendo hoje ou parada.</div>
    </td></tr>
  </table>`;

// ── Handler ─────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  const H = { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}` };

  const recebido = req.headers.get("x-cron-secret");
  const segRes = await fetch(`${SUPABASE_URL}/rest/v1/app_segredos?chave=eq.cron_secret&select=valor`, { headers: H });
  const [seg] = segRes.ok ? await segRes.json() : [];
  if (!recebido || !seg?.valor || recebido !== seg.valor) {
    return new Response("unauthorized", { status: 401 });
  }
  let corpo: { teste?: boolean; semanal?: boolean } = {};
  try { corpo = (await req.json()) || {}; } catch { /* corpo vazio = modo normal */ }
  const teste = !!corpo.teste;

  const get = async (path: string) => {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: H });
    if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
    return r.json();
  };

  const agora = new Date();
  const hoje = dataBR(agora);
  const segunda = diaSemanaBR(agora) === "Mon";
  const fazSemanal = segunda || !!corpo.semanal;
  const semanaAtras = new Date(agora.getTime() - 7 * DIA_MS).toISOString();
  const domingo = somaDias(hoje, (7 - ((new Date(hoje + "T12:00:00Z").getUTCDay() + 6) % 7 + 1)) % 7);

  const TAREFA_COLS = "id,titulo,prazo,status,responsaveis,categoria,projeto_id,criado_por,updated_at,criado_em_iso";
  let team: { name: string }[], contatos: { nome: string; email: string | null; recebe_resumo: boolean }[];
  let abertas: Tarefa[], concluidas: Tarefa[], movs: Mov[], concluidasSemana: { tarefa_id: number; autor: string; criado_em: string }[];
  try {
    [team, contatos, abertas, concluidas, movs, concluidasSemana] = await Promise.all([
      get("team?select=name"),
      get("team_contatos?select=nome,email,recebe_resumo"),
      get(`tarefas?select=${TAREFA_COLS}&status=neq.concluido`),
      get("tarefas?select=id,titulo,responsaveis,categoria,projeto_id&status=eq.concluido"),
      get("tarefas_movimento?select=tarefa_id,ultimo_autor,ultimo_movimento,ultimo_aviso_agente"),
      fazSemanal
        ? get(`tarefa_historico?select=tarefa_id,autor,criado_em&campo=eq.status&para=eq.concluido&criado_em=gte.${encodeURIComponent(semanaAtras)}`)
        : Promise.resolve([]),
    ]);
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), { status: 500 });
  }

  const abertasTotal = abertas.length;
  abertas = abertas.filter(t => (Date.parse(t.criado_em_iso || "") || 0) >= INICIO_AGENTE);

  const emailDe = new Map(contatos.filter(c => c.email).map(c => [norm(c.nome), c.email as string]));
  const emailGestor = emailDe.get(norm(GESTOR)) || null;
  const emailTeste = emailDe.get(norm(TESTE_PARA)) || null;
  if (teste && !emailTeste) {
    return new Response(JSON.stringify({ error: `Modo teste: ${TESTE_PARA} sem e-mail cadastrado` }), { status: 500 });
  }
  const recebe = team.map(t => t.name).filter(n => contatos.some(c => c.recebe_resumo && norm(c.nome) === norm(n)));
  const movDe = new Map(movs.map(m => [m.tarefa_id, m]));

  // Último movimento de gente: histórico/comentários (view) ou, se a tarefa é
  // antiga e não tem histórico, updated_at / criação.
  const ultimo = (t: Tarefa) => {
    const m = movDe.get(t.id);
    const cand = [
      { quando: Date.parse(m?.ultimo_movimento || "") || 0, autor: m?.ultimo_autor || null },
      { quando: Date.parse(t.updated_at || "") || 0, autor: null },
      { quando: Date.parse(t.criado_em_iso || "") || 0, autor: t.criado_por },
    ].sort((a, b) => b.quando - a.quando);
    const quando = cand[0].quando;
    const autor = cand.find(c => c.autor)?.autor || null;
    return { quando, autor };
  };
  const diasParada = (t: Tarefa) => { const u = ultimo(t).quando; return u ? Math.floor((agora.getTime() - u) / DIA_MS) : null; };
  const estaParada = (t: Tarefa) => { const d = diasParada(t); return d === null || d >= DIAS_PARADA; };
  const diasAtraso = (t: Tarefa) => (t.prazo && t.prazo < hoje ? diasEntre(t.prazo, hoje) : 0);
  const textoParada = (t: Tarefa) => { const d = diasParada(t); return d === null ? `Sem movimento há ${DIAS_PARADA}+ dias` : `Sem movimento há ${d} dias`; };
  const nomesResp = (t: Tarefa) => (t.responsaveis || []).length ? (t.responsaveis || []).map(primeiroNome).join(", ") : "sem responsável";

  // ── Comentários do agente (uma vez por parada) ────────────────────────────
  const paraComentar: { t: Tarefa; texto: string }[] = [];
  for (const t of abertas) {
    if (!estaParada(t)) continue;
    const u = ultimo(t);
    const aviso = Date.parse(movDe.get(t.id)?.ultimo_aviso_agente || "") || 0;
    if (aviso && aviso >= u.quando) continue; // já avisou desde o último movimento
    const d = diasParada(t);
    const quem = u.autor ? `${primeiroNome(u.autor)}, ${fmtDiaMes(new Date(u.quando).toISOString())}` : (u.quando ? fmtDiaMes(new Date(u.quando).toISOString()) : "sem registro");
    paraComentar.push({ t, texto: `Parada há ${d === null ? `${DIAS_PARADA}+` : d} dias. Último movimento: ${quem}.` });
  }
  let comentados = 0;
  if (!teste) {
    for (const { t, texto } of paraComentar) {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/tarefa_comentarios`, {
        method: "POST",
        headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ tarefa_id: t.id, autor: AGENTE, autor_uid: null, texto }),
      });
      if (r.ok) comentados++;
    }
  }

  // ── Visão da equipe (Francisco / resumo da semana) ────────────────────────
  const travadas: Item[] = abertas
    .map(t => {
      const atraso = diasAtraso(t), parada = diasParada(t);
      const motivos: string[] = [];
      if (atraso >= DIAS_TRAVADA) motivos.push(`atrasada há ${atraso} dias`);
      if (parada === null || parada >= DIAS_TRAVADA) motivos.push(parada === null ? "parada" : `parada há ${parada} dias`);
      return motivos.length ? { t, info: `${nomesResp(t)} · ${motivos.join(" e ")}`, peso: Math.max(atraso, parada ?? 999) } : null;
    })
    .filter((x): x is Item & { peso: number } => !!x)
    .sort((a, b) => b.peso - a.peso);

  // Sugestão de responsável: quem mais aparece em tarefas da mesma categoria
  // (peso 2) e do mesmo projeto (peso 1). Só pessoas que ainda estão na equipe.
  const naEquipe = new Set(team.map(t => norm(t.name)));
  const todas = [...abertas, ...concluidas];
  const sugerir = (t: Tarefa) => {
    const pontos = new Map<string, number>();
    for (const o of todas) {
      if (o.id === t.id || !(o.responsaveis || []).length) continue;
      const p = (t.categoria && o.categoria && norm(o.categoria) === norm(t.categoria) ? 2 : 0) + (t.projeto_id && o.projeto_id === t.projeto_id ? 1 : 0);
      if (!p) continue;
      for (const r of o.responsaveis!) if (naEquipe.has(norm(r))) pontos.set(r, (pontos.get(r) || 0) + p);
    }
    const [melhor] = [...pontos.entries()].sort((a, b) => b[1] - a[1]);
    return melhor ? melhor[0] : null;
  };
  const semResponsavel: Item[] = abertas
    .filter(t => !(t.responsaveis || []).length)
    .map(t => { const s = sugerir(t); return { t, info: s ? `Sugestão: ${s} (costuma fazer esse tipo de tarefa)` : "Sem sugestão (nenhuma tarefa parecida com responsável)" }; });

  // ── Envio ─────────────────────────────────────────────────────────────────
  const smtp = new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_APP_PASSWORD } },
  });
  const FROM = `Pulso <${GMAIL_USER}>`;
  let enviados = 0, erros = 0;
  let primeiroErro: string | null = null;
  const semEmail: string[] = [];

  const enviar = async (nome: string, emailReal: string | null, assunto: string, html: string, cc?: string[]) => {
    try {
      await smtp.send({
        from: FROM,
        to: teste ? emailTeste! : emailReal!,
        ...(!teste && cc?.length ? { cc } : {}),
        subject: assuntoMime(teste ? `[TESTE → ${nome}] ${assunto}` : assunto),
        attachments: [LOGO_ANEXO],
        // sem espaço no fim da linha: o denomailer vira " \n" em "=20" e o
        // "=" sai codificado, então aparecia um "=20" solto no e-mail
        html: html.replace(/[ \t]+$/gm, ""),
      });
      enviados++;
    } catch (e) {
      erros++; primeiroErro ??= e instanceof Error ? e.message : String(e);
    }
    await sleep(300);
  };
  const avisoTeste = (nome: string, emailReal: string | null, extra = "") => teste
    ? `<b>TESTE</b> — este e-mail iria para <b>${esc(nome)}</b> (${emailReal ? esc(emailReal) : "sem e-mail cadastrado"})${extra}.`
    : "";

  // 1) Resumo diário de cada pessoa
  for (const name of recebe) {
    const emailPessoa = emailDe.get(norm(name)) || null;
    if (!emailPessoa) semEmail.push(name);
    if (!teste && !emailPessoa) continue;
    const ehGestor = norm(name) === norm(GESTOR);

    const minhas = abertas.filter(t => (t.responsaveis || []).some(r => norm(r) === norm(name)));
    const atrasadas: Item[] = [], hojeItens: Item[] = [], paradas: Item[] = [];
    for (const t of minhas) {
      if (t.prazo && t.prazo < hoje) {
        const d = diasAtraso(t);
        atrasadas.push({ t, info: `Venceu há ${plural(d, "dia", "dias")} (${fmtData(t.prazo)})` });
      } else if (t.prazo === hoje) {
        hojeItens.push({ t, info: "Vence hoje" });
      } else if (estaParada(t)) {
        paradas.push({ t, info: textoParada(t) });
      }
    }
    atrasadas.sort((a, b) => (a.t.prazo! < b.t.prazo! ? -1 : 1));

    const total = atrasadas.length + hojeItens.length + paradas.length;
    const partes = [
      atrasadas.length && `${atrasadas.length} atrasada(s)`,
      hojeItens.length && `${hojeItens.length} vence(m) hoje`,
      paradas.length && `${paradas.length} parada(s)`,
      ehGestor && travadas.length && `${travadas.length} travada(s) na equipe`,
    ].filter(Boolean);
    const assunto = partes.length ? `Pulso: ${partes.join(", ")}` : "Pulso: tudo em dia ✅";

    let corpoHtml = total ? secao("Atrasadas", "#dc2626", atrasadas) + secao("Vencem hoje", "#d97706", hojeItens) + secao(`Paradas há ${DIAS_PARADA}+ dias`, "#64748b", paradas) : tudoEmDia;
    if (ehGestor) {
      corpoHtml += divisor("Visão da equipe");
      corpoHtml += secao(`Travadas na equipe (${DIAS_TRAVADA}+ dias)`, "#b91c1c", travadas, "Nenhuma tarefa travada.");
      corpoHtml += secao("Sem responsável", "#7c3aed", semResponsavel, "Todas as tarefas abertas têm responsável.");
    }
    if (teste && ehGestor && paraComentar.length) {
      corpoHtml += secao("Comentários que o agente faria (modo teste: não comentou)", "#0e7490",
        paraComentar.map(({ t, texto }) => ({ t, info: texto })));
    }

    const cc = !ehGestor && emailGestor && emailGestor !== emailPessoa ? [emailGestor] : undefined;
    const html = moldura(
      avisoTeste(name, emailPessoa, cc ? `, com cópia para ${esc(GESTOR)}` : ""),
      `Bom dia, ${esc(primeiroNome(name))}!`, `Suas tarefas no Pulso — ${fmtData(hoje)}`,
      corpoHtml, "Resumo automático do Pulso · segunda a sexta, 7h",
      [
        { n: atrasadas.length, label: "Atrasadas", cor: "#dc2626" },
        { n: hojeItens.length, label: "Vencem hoje", cor: "#d97706" },
        { n: paradas.length, label: "Paradas", cor: "#64748b" },
      ],
    );
    await enviar(name, emailPessoa, assunto, html, cc);
  }

  // 2) Resumo da semana (segunda-feira) — visão da equipe para todos
  if (fazSemanal) {
    const tituloDe = new Map(todas.map(t => [t.id, t]));
    const vistos = new Set<number>();
    const feitas: Item[] = [];
    for (const h of [...concluidasSemana].sort((a, b) => (a.criado_em < b.criado_em ? 1 : -1))) {
      const t = tituloDe.get(h.tarefa_id);
      if (!t || vistos.has(t.id) || t.status === "a_fazer" || t.status === "em_andamento") continue;
      vistos.add(t.id);
      feitas.push({ t, info: `Concluída por ${primeiroNome(h.autor)} em ${fmtDiaMes(h.criado_em)}` });
    }
    const vencemSemana: Item[] = abertas
      .filter(t => t.prazo && t.prazo >= hoje && t.prazo <= domingo)
      .sort((a, b) => (a.prazo! < b.prazo! ? -1 : 1))
      .map(t => ({ t, info: `${nomesResp(t)} · vence ${fmtData(t.prazo!)}` }));

    const corpoSem =
      secao("Concluídas nos últimos 7 dias", "#15803d", feitas, "Nenhuma tarefa concluída na semana.") +
      secao(`Travadas (${DIAS_TRAVADA}+ dias)`, "#b91c1c", travadas, "Nenhuma tarefa travada.") +
      secao("Vencem nesta semana", "#d97706", vencemSemana, "Nada vence nesta semana.");
    const assuntoSem = `Pulso — semana: ${plural(feitas.length, "concluída", "concluídas")}, ${plural(travadas.length, "travada", "travadas")}, ${vencemSemana.length} vence(m)`;

    for (const name of recebe) {
      const emailPessoa = emailDe.get(norm(name)) || null;
      if (!teste && !emailPessoa) continue;
      const html = moldura(
        avisoTeste(name, emailPessoa),
        "Resumo da semana", `Equipe no Pulso — até ${fmtData(domingo)}`,
        corpoSem, "Resumo semanal automático do Pulso · segundas, 7h",
        [
          { n: feitas.length, label: "Concluídas", cor: "#15803d" },
          { n: travadas.length, label: "Travadas", cor: "#b91c1c" },
          { n: vencemSemana.length, label: "Vencem", cor: "#d97706" },
        ],
      );
      await enviar(name, emailPessoa, assuntoSem, html);
    }
  }
  try { await smtp.close(); } catch { /* já fechado */ }

  return new Response(
    JSON.stringify({
      teste, hoje, semanal: fazSemanal, recebem: recebe, tarefasAbertas: abertas.length, ignoradasAntigas: abertasTotal - abertas.length,
      travadas: travadas.length, semResponsavel: semResponsavel.length,
      paradasParaComentar: paraComentar.length, comentados, enviados, erros, semEmail, primeiroErro,
    }),
    { headers: { "Content-Type": "application/json" } },
  );
});
