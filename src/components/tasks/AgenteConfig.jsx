// Engrenagem da "Caixa do agente" (18/12/2026): edita quem recebe sugestão de
// responsável (função de cada pessoa) e as palavras do título que apontam
// cada função. Quem pode editar é decidido no banco (agente_pode_usar): em
// modo teste só o Lucas Davi; depois, admin. Regras e validação nas RPCs
// agente_set_funcoes / agente_palavra (supabase/migracoes/agente_modelos.sql).
import { useState, useEffect } from "react";
import { X, Plus } from "lucide-react";
import { makeStyleHelpers } from "../../theme.js";
import { erroDoBanco } from "./erroDoBanco.js";

const FUNCOES = [
  { id: "desenvolvedor", nome: "Desenvolvedor" },
  { id: "suporte", nome: "Suporte técnico" },
  { id: "gestor", nome: "Gestor" },
];


export function AgenteConfig({ T, api, showToast, children }) {
  const { inp, btn } = makeStyleHelpers(T);
  const [pessoas, setPessoas] = useState(null);
  const [palavras, setPalavras] = useState([]);
  const [novas, setNovas] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let vivo = true;
    api.loadAgenteConfig()
      .then(c => { if (vivo) { setPessoas(c.pessoas); setPalavras(c.palavras); } })
      .catch(e => { if (vivo) { setPessoas([]); showToast(`Erro: ${erroDoBanco(e)}`, "err"); } });
    return () => { vivo = false; };
    // carrega uma vez ao abrir a engrenagem
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const trocarFuncao = async (p, f) => {
    const antes = p.funcoes || [];
    const depois = antes.includes(f) ? antes.filter(x => x !== f) : [...antes, f];
    setPessoas(ps => ps.map(x => x.name === p.name ? { ...x, funcoes: depois } : x));
    try {
      const r = await api.setFuncoes(p.name, depois);
      setPessoas(ps => ps.map(x => x.name === p.name ? { ...x, funcoes: r || [] } : x));
    } catch (e) {
      setPessoas(ps => ps.map(x => x.name === p.name ? { ...x, funcoes: antes } : x));
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    }
  };

  const adicionar = async (f) => {
    const texto = (novas[f] || "").trim();
    if (!texto || busy) return;
    setBusy(true);
    try {
      const v = await api.salvarPalavra(f, texto);
      setPalavras(ps => ps.some(x => x.funcao === f && x.palavra === v) ? ps : [...ps, { funcao: f, palavra: v }]);
      setNovas(n => ({ ...n, [f]: "" }));
    } catch (e) {
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    } finally {
      setBusy(false);
    }
  };

  const remover = async (f, palavra) => {
    setPalavras(ps => ps.filter(x => !(x.funcao === f && x.palavra === palavra)));
    try { await api.salvarPalavra(f, palavra, true); } catch (e) {
      setPalavras(ps => [...ps, { funcao: f, palavra }]);
      showToast(`Erro: ${erroDoBanco(e)}`, "err");
    }
  };

  const titulo = (txt, sub) => (
    <div style={{ marginBottom: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: T.textBright }}>{txt}</div>
      {sub && <div style={{ fontSize: 11, color: T.textFaint, marginTop: 2, lineHeight: 1.4 }}>{sub}</div>}
    </div>
  );
  const chip = (ativo) => ({
    fontSize: 11.5, fontWeight: 600, padding: "5px 10px", borderRadius: 20, cursor: "pointer", fontFamily: "inherit",
    border: `1px solid ${ativo ? `${T.accent}66` : T.border}`, background: ativo ? `${T.accent}1f` : "transparent",
    color: ativo ? T.accent : T.textFaint,
  });

  if (!pessoas) return <div style={{ borderTop: `1px solid ${T.borderSoft}`, padding: 14, fontSize: 12, color: T.textFaint }}>Carregando…</div>;

  return (
    <div style={{ borderTop: `1px solid ${T.borderSoft}`, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 18 }}>
      {children}

      <div>
        {titulo("Função de cada pessoa", "Só recebe sugestão de responsável quem tem pelo menos uma função.")}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {pessoas.map(p => (
            <div key={p.name} style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12.5, color: (p.funcoes || []).length ? T.text : T.textFaint, minWidth: 130, flex: "1 1 130px" }}>{p.name}</span>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {FUNCOES.map(f => {
                  const ativo = (p.funcoes || []).includes(f.id);
                  return <button key={f.id} aria-pressed={ativo} onClick={() => trocarFuncao(p, f.id)} style={chip(ativo)}>{f.nome}</button>;
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        {titulo("Palavras do título", "Se o título da tarefa tem uma dessas palavras, a tarefa é dessa função. Acento não importa.")}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {FUNCOES.map(f => {
            const lista = palavras.filter(x => x.funcao === f.id).sort((a, b) => a.palavra.localeCompare(b.palavra, "pt-BR"));
            return (
              <div key={f.id}>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: T.textFaint, marginBottom: 6, textTransform: "uppercase", letterSpacing: .4 }}>{f.nome}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 7 }}>
                  {lista.map(x => (
                    <span key={x.palavra} style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 12, color: T.text, background: T.panelAlt, border: `1px solid ${T.border}`, borderRadius: 20, padding: "3px 4px 3px 10px" }}>
                      {x.palavra}
                      <button onClick={() => remover(f.id, x.palavra)} aria-label={`Remover ${x.palavra}`} style={{ background: "none", border: "none", padding: 2, cursor: "pointer", display: "inline-flex", color: T.textFaint }}>
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                  {!lista.length && <span style={{ fontSize: 11.5, color: T.textFaint }}>Nenhuma palavra.</span>}
                </div>
                <form onSubmit={e => { e.preventDefault(); adicionar(f.id); }} style={{ display: "flex", gap: 6 }}>
                  <input value={novas[f.id] || ""} onChange={e => setNovas(n => ({ ...n, [f.id]: e.target.value }))}
                    placeholder="Nova palavra" maxLength={40} style={inp({ flex: 1, minWidth: 0 })} />
                  <button type="submit" disabled={busy || !(novas[f.id] || "").trim()} style={{ ...btn(T.accent), display: "flex", alignItems: "center", gap: 4, opacity: busy || !(novas[f.id] || "").trim() ? .5 : 1 }}>
                    <Plus size={13} /> Adicionar
                  </button>
                </form>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
