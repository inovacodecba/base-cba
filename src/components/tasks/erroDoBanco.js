// Erro do PostgREST vem como JSON em texto ({"message": ...}): mostra só a mensagem.
export const erroDoBanco = (e) => {
  try { return JSON.parse(e.message).message || e.message; } catch { return e.message; }
};
