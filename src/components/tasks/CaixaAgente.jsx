// "Caixa do agente" (Semana 3 do agente do Pulso, 18/12/2026).
//
// O banco gera sugestões toda manhã (pg_cron seg–sex 06:50 — ver
// supabase/migracoes/agente_caixa.sql e agente_modelos.sql):
//   • responsavel — tarefa sem responsável → "Sugiro Fulano"
//   • cobranca    — tarefa parada 3+ dias → comentário "Agente" pronto
//   • checklist   — título casa com um modelo (Totem, Impressora…) → etapas
// Nada muda sozinho: Aprovar chama a RPC agente_decidir (atribui a tarefa,
// publica o comentário ou cria o checklist); Rejeitar só arquiva a sugestão.
//
// Quem vê: decidido no banco (agente_pode_usar + RLS). Em modo teste só o
// Lucas Davi; depois, admin. Quem não pode usar não vê a caixa.
// A engrenagem abre a edição de funções/palavras (AgenteConfig.jsx).
import { useState, useEffect, useCallback, useRef } from "react";
import { Bot, UserPlus, MessageSquareWarning, ListChecks, Check, X, ChevronDown, Settings } from "lucide-react";
import { makeStyleHelpers } from "../../theme.js";
import { AgenteConfig } from "./AgenteConfig.jsx";
import { erroDoBanco } from "./erroDoBanco.js";
import { AvisoCelular } from "./AvisoCelular.jsx";

const OPEN_KEY = "tk-caixa-aberta";

export function CaixaAgente({ T, api, tasksById, onOpenTask, showToast }) {
  const { btn, ghost } = makeStyleHelpers(T);
  const [pode, setPode] = useState(false);
  const [itens, setItens] = useState([]);
  const [busy, setBusy] = useState(null);
  const [config, setConfig] = useState(false);
  const [aberta, setAberta] = useState(() => { try { return localStorage.getItem(OPEN_KEY) !== "0"; } catch { return true; } });

  // `api` é recriado a cada render do App: guarda numa ref para carregar só
  // ao abrir a tela (e não a cada render).
  const apiRef = useRef(api);
  useEffect(() => { apiRef.current = api; });
  const carregar = useCallback(async () => {
    try { setItens((await apiRef.current.loadSugestoes()) || []); } catch { setItens([]); }
  }, []);
  useEffect(() => {
    apiRef.current.podeUsarAgente().then(v => setPode(v === true)).catch(() => setPode(false));
    carregar();
  }, [carregar]);

  const toggle = () => setAberta(v => { try { localStorage.setItem(OPEN_KEY, v ? "0" : "1"); } catch { /* sem storage */ } return !v; });

  const decidir = async (s, aprovar) => {
    setBusy(s.id);
    try {
      const r = await api.decidirSugestao(s.id, aprovar);
      setItens(p => p.filter(x => x.id !== s.id));
      if (r?.status === "expirada") showToast("A tarefa já mudou — sugestão descartada", "warn");
      else if (!aprovar) showToast("Sugestão rejeitada");
      else if (s.tipo === "responsavel") showToast(`Tarefa atribuída a ${s.sugestao}`);
      else if (s.tipo === "checklist") showToast(`Checklist criado (${(s.dados?.etapas || []).length} etapas)`);
      else showToast("Comentário do agente publicado");
    } catch (e) {
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
      carregar();
    } finally {
      setBusy(null);
    }
  };

  if (!pode) return null;
  // Só mostra sugestões de tarefas que a pessoa consegue ver/abrir.
  const lista = itens.filter(s => tasksById[s.tarefa_id]);

  const roxo = T.isLight ? "#7c3aed" : "#a78bfa";
  const ciano = T.isLight ? "#0e7490" : "#22d3ee";
  const verde = T.isLight ? "#15803d" : "#4ade80";
  const VISUAL = {
    responsavel: { cor: roxo, Icon: UserPlus },
    cobranca: { cor: ciano, Icon: MessageSquareWarning },
    checklist: { cor: verde, Icon: ListChecks },
  };

  const abrirConfig = () => {
    setConfig(c => !c);
    if (!aberta) toggle();
  };

  return (
    <div style={{ background: T.panel, border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <button onClick={toggle} aria-expanded={aberta} style={{
          flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, padding: "11px 6px 11px 14px", background: "transparent",
          border: "none", cursor: "pointer", fontFamily: "inherit", color: T.textBright, textAlign: "left",
        }}>
          <Bot size={16} color={T.accent} />
          <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>Caixa do agente</span>
          {lista.length > 0 && <span style={{ fontSize: 10.5, fontWeight: 700, color: T.accent, background: `${T.accent}1c`, border: `1px solid ${T.accent}30`, borderRadius: 20, padding: "2px 9px" }}>{lista.length}</span>}
          <span style={{ fontSize: 11, color: T.textFaint, marginLeft: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
            {lista.length ? "sugestões esperando aprovação" : "nada esperando aprovação"}
          </span>
          <ChevronDown size={16} color={T.textFaint} style={{ transform: aberta ? "rotate(180deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
        </button>
        <button onClick={abrirConfig} aria-pressed={config} aria-label="Configurar o agente" title="Funções e palavras" style={{
          background: config ? `${T.accent}1c` : "transparent", border: "none", cursor: "pointer", padding: 8, margin: "0 8px 0 2px",
          borderRadius: 8, display: "inline-flex", color: config ? T.accent : T.textFaint,
        }}>
          <Settings size={16} />
        </button>
      </div>

      {aberta && config && (
        <AgenteConfig T={T} api={api} showToast={showToast}>
          <AvisoCelular T={T} api={api} showToast={showToast} />
        </AgenteConfig>
      )}

      {aberta && !config && lista.map(s => {
        const t = tasksById[s.tarefa_id];
        const { cor, Icon } = VISUAL[s.tipo] || VISUAL.cobranca;
        return (
          <div key={s.id} style={{ borderTop: `1px solid ${T.borderSoft}`, padding: "11px 14px", display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
            <span style={{ width: 28, height: 28, borderRadius: 8, background: `${cor}1c`, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <Icon size={15} color={cor} />
            </span>
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <button onClick={() => onOpenTask(t.id)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 600, color: T.textBright, textAlign: "left" }}>
                {t.titulo}
              </button>
              <div style={{ fontSize: 12, color: T.text, marginTop: 3, lineHeight: 1.4 }}>
                {s.tipo === "responsavel" && <>Sugiro <b style={{ color: cor }}>{s.sugestao}</b> como responsável</>}
                {s.tipo === "cobranca" && <>Comentar: <span style={{ color: cor }}>"{s.sugestao}"</span></>}
                {s.tipo === "checklist" && <>Criar checklist de <b style={{ color: cor }}>{s.sugestao}</b></>}
              </div>
              {s.motivo && <div style={{ fontSize: 11, color: T.textFaint, marginTop: 2, lineHeight: 1.4 }}>{s.motivo}</div>}
            </div>
            <div style={{ display: "flex", gap: 6, marginLeft: "auto", alignSelf: "center" }}>
              <button disabled={busy === s.id} onClick={() => decidir(s, false)} style={{ ...ghost(), display: "flex", alignItems: "center", gap: 4, opacity: busy === s.id ? .5 : 1 }}>
                <X size={13} /> Rejeitar
              </button>
              <button disabled={busy === s.id} onClick={() => decidir(s, true)} style={{ ...btn(T.accent), display: "flex", alignItems: "center", gap: 4, opacity: busy === s.id ? .5 : 1 }}>
                <Check size={13} /> Aprovar
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
