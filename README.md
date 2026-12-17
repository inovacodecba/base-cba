# Pulso — plataforma da equipe na planta da CBA

Aplicativo web (PWA, funciona no celular como app) usado pela equipe Inovacode na
planta da CBA em Alumínio/SP.

**No ar:** https://inovacodecba.github.io/base-cba/

| Módulo | O que faz |
|---|---|
| Visão Geral | Resumo do estoque, tarefas próximas e banco de horas |
| Base de Dados | Inventário de itens, movimentações (entrada/saída), itens em uso |
| Mapa | 93 equipamentos de rede (totens, Amplimax, impressoras, caixas de baixa) sobre satélite, com MAC/IP, alcance e ocorrências |
| Tarefas | Quadro, tabela editável, linha do tempo, calendário, por pessoa e projetos (estilo Notion) |
| Ponto | Ponto interno por QR Code + banco de horas (não é o ponto oficial) |
| Documentos | Pastas de arquivos e treinamentos/ASOs com alerta de vencimento |

## Tecnologias

- **Front:** React 19 + Vite 6, JavaScript (sem TypeScript), estilos inline com os
  tokens de `src/theme.js`, ícones `lucide-react`, mapa com Leaflet.
- **Back:** Supabase (Postgres + Auth + Storage + Edge Functions), projeto
  `aayayeytzaflbipqppwt`. O front fala com ele por REST com `fetch` (função `sb()` em
  `src/App.jsx`), sem SDK.
- **Hospedagem:** GitHub Pages. Todo push na `main` publica sozinho.

## Rodar no seu computador

Precisa do [Node.js 22](https://nodejs.org/). Depois:

```bash
npm install
npm run dev
```

Abra o endereço que aparecer (normalmente http://localhost:5173/base-cba/).
O app de desenvolvimento usa **o mesmo banco de produção** — cuidado com dados de
teste e apague o que criar.

Outros comandos:

```bash
npm run build   # gera o site em dist/ (rode antes de publicar)
npm run lint    # oxlint
```

## Publicar

1. `npm run build` sem erro.
2. Teste a tela no tamanho de celular (390px) — a maioria usa pelo celular.
3. `git push` na `main`. O workflow `.github/workflows/deploy.yml` compila e publica na
   branch `gh-pages` em ~1 minuto.

A branch `gh-pages` é só o site compilado: **nunca edite nem faça commit nela à mão.**

## Estrutura

```
src/
  App.jsx              tela principal, login, dados, chamadas ao Supabase
  theme.js             cores/tokens (claro e escuro) e helpers de estilo
  constants.js         listas fixas (status, prioridades, tipos de equipamento…)
  components/
    layout/            menu lateral, barra do celular
    dashboard/         Visão Geral
    inventory/         Base de Dados (itens em uso)
    map/               Mapa (NetworkMap, EquipPanel, mapUtils, Ocorrencias)
    tasks/             Tarefas (quadro, tabela, linha do tempo, página da tarefa, projetos)
    ponto/             Ponto por QR Code e banco de horas
    documents/         Documentos e treinamentos
    settings/          Configurações
public/                ícones, manifest e service worker (sw.js) do PWA
supabase/
  functions/           Edge Functions (session-login, send-training-alerts)
  migracoes/           registro das mudanças de banco (ver abaixo)
.github/workflows/     deploy automático e alerta diário de treinamentos
```

## Banco de dados (Supabase)

- As regras de acesso ficam no banco (RLS). Mudanças de banco são aplicadas direto no
  Supabase (SQL Editor) e **registradas** em `supabase/migracoes/<assunto>.sql`.
  Esses arquivos são histórico — não rodam sozinhos.
- Para mexer no banco ou nas Edge Functions você precisa ser convidado para o projeto
  no Supabase (peça ao Rodrigo).
- A chave que aparece em `src/App.jsx` é a **chave pública** do Supabase (pode ficar no
  site). Chaves secretas (service role, Resend, CRON_SECRET) ficam só nos secrets do
  Supabase e do GitHub — **nunca coloque no código**.

### Login

Login por nome + senha → Edge Function `session-login` cria/usa um usuário "sombra" no
Supabase Auth e devolve um token real. `is_admin` vem em `app_metadata`.
O nome confiável da pessoa no banco é `auth.jwt() -> user_metadata ->> display_name`.

### Alerta de treinamentos

Edge Function `send-training-alerts` (e-mail via Resend), disparada 1x por dia.
Secrets necessários: `RESEND_API_KEY` e `CRON_SECRET` no Supabase, e `CRON_SECRET`
no GitHub (Settings → Secrets → Actions).

## Armadilhas já resolvidas (não reintroduzir)

- **GitHub Pages esconde arquivos que começam com `_`** → `vite.config.js` remove o `_`
  do nome dos arquivos gerados e o deploy publica `.nojekyll`. Sem isso o Mapa fica em branco.
- **Service worker** (`public/sw.js`) só guarda respostas OK. Se mudar a estratégia de
  cache, troque o nome `CACHE` (ex.: `base-cba-v3`) para limpar o cache antigo.
- **Hooks:** declare `useCallback`/funções antes de usá-las em dependências de
  `useEffect` (já deu tela branca).
- **Largura do conteúdo:** `.content-inner` precisa de `width: 100%` — sem isso telas
  feitas só com elementos `position: absolute` (como o Mapa) ficam com 2px de largura.
- **Janelas (modais)** abrem num portal no `<body>` (`Overlay` em `common.jsx`); dentro de
  telas animadas elas ficavam presas atrás das abas.

## Trabalhando com o Claude Code

O arquivo `CLAUDE.md` tem as regras e o contexto do projeto para o Claude Code
(quem usa, regras de negócio do Ponto e do banco de horas, armadilhas). Mantenha-o
atualizado quando mudar algo importante.
