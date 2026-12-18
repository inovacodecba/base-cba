// "Caixa do agente" (Semana 3 do agente do Pulso, 18/12/2026).
//
// O banco gera sugestões toda manhã (função agente_gerar_sugestoes, pg_cron
// seg–sex 06:50 — ver supabase/migracoes/agente_caixa.sql):
//   • responsavel — tarefa sem responsável → "Sugiro Fulano"
//   • cobranca    — tarefa parada 3+ dias → comentário "Agente" pronto
// Nada muda sozinho: Aprovar chama a RPC agente_decidir (atribui a tarefa ou
// publica o comentário); Rejeitar só arquiva a sugestão.
//
// Quem vê: decidido no banco (RLS). Em modo teste só o Lucas Davi; depois,
// admin. Quem não pode ver recebe lista vazia e a caixa nem aparece.
import { useState, useEffect, useCallback, useRef } from "react";
import { Bot, UserPlus, MessageSquareWarning, Check, X, ChevronDown } from "lucide-react";
import { makeStyleHelpers } from "../../theme.js";

const OPEN_KEY = "tk-caixa-aberta";

export function CaixaAgente({ T, api, tasksById, onOpenTask, showToast }) {
  const { btn, ghost } = makeStyleHelpers(T);
  const [itens, setItens] = useState([]);
  const [busy, setBusy] = useState(null);
  const [aberta, setAberta] = useState(() => { try { return localStorage.getItem(OPEN_KEY) !== "0"; } catch { return true; } });

  // `api` é recriado a cada render do App: guarda numa ref para carregar só
  // ao abrir a tela (e não a cada render).
  const apiRef = useRef(api);
  useEffect(() => { apiRef.current = api; });
  const carregar = useCallback(async () => {
    try { setItens((await apiRef.current.loadSugestoes()) || []); } catch { setItens([]); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const toggle = () => setAberta(v => { try { localStorage.setItem(OPEN_KEY, v ? "0" : "1"); } catch { /* sem storage */ } return !v; });

  const decidir = async (s, aprovar) => {
    setBusy(s.id);
    try {
      const r = await api.decidirSugestao(s.id, aprovar);
      setItens(p => p.filter(x => x.id !== s.id));
      if (r?.status === "expirada") showToast("A tarefa já mudou — sugestão descartada", "warn");
      else if (!aprovar) showToast("Sugestão rejeitada");
      else showToast(s.tipo === "responsavel" ? `Tarefa atribuída a ${s.sugestao}` : "Comentário do agente publicado");
    } catch (e) {
      showToast(`Erro: ${e.message}`, "err");
      carregar();
    } finally {
      setBusy(null);
    }
  };

  // Só mostra sugestões de tarefas que a pessoa consegue ver/abrir.
  const lista = itens.filter(s => tasksById[s.tarefa_id]);
  if (!lista.length) return null;

  const roxo = T.isLight ? "#7c3aed" : "#a78bfa";
  const ciano = T.isLight ? "#0e7490" : "#22d3ee";

  return (
    <div style={{ background: T.panel, border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden" }}>
      <button onClick={toggle} aria-expanded={aberta} style={{
        width: "100%", display: "flex", alignItems: "center", gap: 8, padding: "11px 14px", background: "transparent",
        border: "none", cursor: "pointer", fontFamily: "inherit", color: T.textBright, textAlign: "left",
      }}>
        <Bot size={16} color={T.accent} />
        <span style={{ fontSize: 13, fontWeight: 700 }}>Caixa do agente</span>
        <span style={{ fontSize: 10.5, fontWeight: 700, color: T.accent, background: `${T.accent}1c`, border: `1px solid ${T.accent}30`, borderRadius: 20, padding: "2px 9px" }}>{lista.length}</span>
        <span style={{ fontSize: 11, color: T.textFaint, marginLeft: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>
          sugestões esperando aprovação
        </span>
        <ChevronDown size={16} color={T.textFaint} style={{ transform: aberta ? "rotate(180deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
      </button>

      {aberta && lista.map(s => {
        const t = tasksById[s.tarefa_id];
        const resp = s.tipo === "responsavel";
        const cor = resp ? roxo : ciano;
        const Icon = resp ? UserPlus : MessageSquareWarning;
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
                {resp
                  ? <>Sugiro <b style={{ color: cor }}>{s.sugestao}</b> como responsável</>
                  : <>Comentar: <span style={{ color: cor }}>"{s.sugestao}"</span></>}
              </div>
              {s.motivo && <div style={{ fontSize: 11, color: T.textFaint, marginTop: 2 }}>{s.motivo}</div>}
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
