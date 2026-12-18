// Aviso no celular da "Caixa do agente" (18/12/2026) — notificação do próprio
// app (Web Push do PWA), grátis.
//
// Duas formas de chamar:
//   • pg_cron (seg–sex 06:55, depois das sugestões das 06:50), cabeçalho
//     "x-cron-secret" = app_segredos 'cron_secret' → se há sugestões pendentes,
//     manda UMA notificação "N sugestões esperando na Caixa" para quem pode
//     usar a Caixa (modo teste: só o uid em app_segredos 'agente_caixa_teste';
//     depois: admins).
//   • Pelo app, com o token da pessoa (botão "Testar" da engrenagem) → manda
//     uma notificação de teste só para os aparelhos dessa pessoa.
//
// Chaves VAPID: geradas aqui na primeira chamada e guardadas em app_segredos
// ('vapid_publica' / 'vapid_privada'). A pública o app lê pela RPC
// agente_vapid_publica(); a privada só a service role lê.
// Inscrições (aparelhos) ficam em public.push_inscricoes (ver
// supabase/migracoes/agente_push.sql). Aparelho que o navegador deu como
// encerrado (404/410) é apagado.

import webpush from "npm:web-push@3.6.7";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APP_URL = "https://inovacodecba.github.io/base-cba/";
const H = { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" };

type Inscricao = { id: number; uid: string; endpoint: string; p256dh: string; auth: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });

async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function segredo(chave: string): Promise<string | null> {
  const [s] = await rest(`app_segredos?chave=eq.${encodeURIComponent(chave)}&select=valor`);
  return s?.valor ?? null;
}

async function chavesVapid() {
  let pub = await segredo("vapid_publica");
  let priv = await segredo("vapid_privada");
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    await rest("app_segredos?on_conflict=chave", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify([{ chave: "vapid_publica", valor: k.publicKey }, { chave: "vapid_privada", valor: k.privateKey }]),
    });
    pub = k.publicKey; priv = k.privateKey;
  }
  webpush.setVapidDetails(APP_URL, pub, priv);
}

async function enviar(inscricoes: Inscricao[], payload: Record<string, unknown>) {
  let ok = 0, falhas = 0, removidas = 0;
  for (const s of inscricoes) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 6 * 3600 });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        await rest(`push_inscricoes?id=eq.${s.id}`, { method: "DELETE" });
        removidas++;
      } else {
        falhas++;
        console.error("push falhou", code, (e as Error).message);
      }
    }
  }
  return { ok, falhas, removidas };
}

// Quem pode usar a Caixa (mesma regra de agente_pode_usar no banco).
async function podeUsar(uids: string[]): Promise<Set<string>> {
  const teste = await segredo("agente_caixa_teste");
  if (teste) return new Set(uids.filter(u => u === teste));
  const sim = new Set<string>();
  for (const uid of new Set(uids)) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${uid}`, { headers: H });
    if (r.ok && (await r.json())?.app_metadata?.is_admin === true) sim.add(uid);
  }
  return sim;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    } });
  }
  try {
    const recebido = req.headers.get("x-cron-secret");
    const cron = recebido ? recebido === await segredo("cron_secret") : false;

    // ── Pelo app: teste só para a própria pessoa ──
    if (!cron) {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` } });
      const user = u.ok ? await u.json() : null;
      if (!user?.id) return json({ error: "unauthorized" }, 401);
      await chavesVapid();
      const minhas: Inscricao[] = await rest(`push_inscricoes?uid=eq.${user.id}&select=id,uid,endpoint,p256dh,auth`);
      const r = await enviar(minhas, { title: "Pulso", body: "Aviso no celular ligado ✅", url: `${APP_URL}?tab=tarefas` });
      return json({ teste: true, aparelhos: minhas.length, ...r });
    }

    // ── Cron: resumo da Caixa ──
    const body = await req.json().catch(() => ({}));
    await chavesVapid();
    if (body?.so_chaves) return json({ chaves: true });

    const pend: { id: number }[] = await rest("agente_sugestoes?status=eq.pendente&select=id");
    if (!pend.length) return json({ pendentes: 0, enviados: 0 });

    const todas: Inscricao[] = await rest("push_inscricoes?select=id,uid,endpoint,p256dh,auth");
    const pode = await podeUsar(todas.map(s => s.uid));
    const alvo = todas.filter(s => pode.has(s.uid));
    const n = pend.length;
    const r = await enviar(alvo, {
      title: "Caixa do agente",
      body: `${n} sugest${n === 1 ? "ão esperando" : "ões esperando"} aprovação`,
      url: `${APP_URL}?tab=tarefas`,
    });
    return json({ pendentes: n, aparelhos: alvo.length, ...r });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
