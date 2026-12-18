// "Aviso no celular" da Caixa do agente (18/12/2026): liga/desliga a
// notificação do app NESTE aparelho (Web Push do PWA). O envio é da Edge
// Function aviso-caixa (seg–sex 06:55, só se houver sugestão pendente).
// Android: funciona no Chrome. iPhone: só com o app instalado na tela inicial
// (iOS 16.4+) — no Safari comum o PushManager nem existe.
import { useState, useEffect } from "react";
import { Bell, BellOff, Send } from "lucide-react";
import { makeStyleHelpers } from "../../theme.js";
import { erroDoBanco } from "./erroDoBanco.js";

const suportado = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const ehIphone = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

// chave VAPID (base64url) → bytes, como o pushManager.subscribe pede
const chaveBytes = (b64) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};

// Espera o service worker; em localhost ele não é registrado (ver index.html).
const registro = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((_, rej) => setTimeout(() => rej(new Error("sem-sw")), 4000)),
]);

export function AvisoCelular({ T, api, showToast }) {
  const { btn, ghost } = makeStyleHelpers(T);
  // carregando | ligado | desligado | sem-suporte | sem-sw | bloqueado
  const [estado, setEstado] = useState(() => !suportado() ? "sem-suporte" : Notification.permission === "denied" ? "bloqueado" : "carregando");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let vivo = true;
    if (!suportado() || Notification.permission === "denied") return;
    registro()
      .then(reg => reg.pushManager.getSubscription())
      .then(sub => { if (vivo) setEstado(sub ? "ligado" : "desligado"); })
      .catch(() => { if (vivo) setEstado("sem-sw"); });
    return () => { vivo = false; };
  }, []);

  const ligar = async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { setEstado(perm === "denied" ? "bloqueado" : "desligado"); return; }
      const chave = await api.vapidPublica();
      if (!chave) throw new Error("Chave do aviso ainda não foi criada");
      const reg = await registro();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(chave) });
      const j = sub.toJSON();
      await api.pushInscrever(j.endpoint, j.keys.p256dh, j.keys.auth);
      setEstado("ligado");
      showToast("Aviso ligado neste aparelho");
    } catch (e) {
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const desligar = async () => {
    setBusy(true);
    try {
      const reg = await registro();
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api.pushCancelar(sub.endpoint);
        await sub.unsubscribe();
      }
      setEstado("desligado");
      showToast("Aviso desligado neste aparelho");
    } catch (e) {
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const testar = async () => {
    setBusy(true);
    try {
      const r = await api.pushTestar();
      if (r?.ok > 0) showToast("Notificação de teste enviada");
      else showToast("Nenhum aparelho recebeu — desligue e ligue de novo", "warn");
    } catch (e) {
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const aviso = {
    "sem-suporte": ehIphone()
      ? "No iPhone, instale o app na tela inicial (Compartilhar → Adicionar à Tela de Início) e abra por lá."
      : "Este navegador não aceita notificações.",
    "sem-sw": "Só funciona no app publicado (não no teste local).",
    bloqueado: "As notificações estão bloqueadas para o Pulso. Libere nas configurações do navegador.",
  }[estado];

  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.textBright }}>Aviso no celular</div>
      <div style={{ fontSize: 11, color: T.textFaint, marginTop: 2, marginBottom: 8, lineHeight: 1.4 }}>
        Dias úteis às 06:55, se tiver sugestão esperando. Vale só para este aparelho.
      </div>
      {aviso && <div style={{ fontSize: 12, color: T.text, lineHeight: 1.4 }}>{aviso}</div>}
      {estado === "desligado" && (
        <button disabled={busy} onClick={ligar} style={{ ...btn(T.accent), display: "flex", alignItems: "center", gap: 5, opacity: busy ? .5 : 1 }}>
          <Bell size={13} /> Ligar aviso
        </button>
      )}
      {estado === "ligado" && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: T.text, marginRight: 4 }}>Ligado ✅</span>
          <button disabled={busy} onClick={testar} style={{ ...ghost(), display: "flex", alignItems: "center", gap: 5, opacity: busy ? .5 : 1 }}>
            <Send size={13} /> Testar
          </button>
          <button disabled={busy} onClick={desligar} style={{ ...ghost(), display: "flex", alignItems: "center", gap: 5, opacity: busy ? .5 : 1 }}>
            <BellOff size={13} /> Desligar
          </button>
        </div>
      )}
    </div>
  );
}
