<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/banner-escuro.png">
  <img alt="Pulso — plataforma da equipe Inovacode na planta da CBA" src="docs/img/banner-claro.png" width="100%">
</picture>

<br>

[![Site no ar](https://img.shields.io/badge/site-no%20ar-22c55e?style=for-the-badge&logo=githubpages&logoColor=white)](https://inovacodecba.github.io/base-cba/)
[![Deploy](https://img.shields.io/github/actions/workflow/status/inovacodecba/base-cba/deploy.yml?branch=main&style=for-the-badge&label=deploy&logo=githubactions&logoColor=white)](https://github.com/inovacodecba/base-cba/actions/workflows/deploy.yml)
[![Último commit](https://img.shields.io/github/last-commit/inovacodecba/base-cba/main?style=for-the-badge&label=atualizado&color=8b5cf6)](https://github.com/inovacodecba/base-cba/commits/main)

![React](https://img.shields.io/badge/React_19-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite_6-646CFF?style=flat-square&logo=vite&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-1c1c1c?style=flat-square&logo=supabase&logoColor=3ECF8E)
![Leaflet](https://img.shields.io/badge/Leaflet-199900?style=flat-square&logo=leaflet&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-5A0FC8?style=flat-square&logo=pwa&logoColor=white)

**Inventário, mapa de rede, tarefas, ponto e documentos num só app — feito para o celular.**

[**Abrir o app**](https://inovacodecba.github.io/base-cba/) · [Rodar no computador](#-rodar-no-computador) · [Como publicar](#-publicar) · [Estrutura](#-estrutura)

</div>

---

> As imagens abaixo usam **dados de exemplo**. Nenhum nome, MAC ou registro real da equipe aparece aqui.

## ✨ O que o Pulso faz

<table>
<tr>
<td width="50%" valign="top">

### 🗺️ Mapa de equipamentos
93 equipamentos de rede (totens RFID, Amplimax, impressoras e caixas de baixa) sobre imagem de satélite.
- Busca por nome, área, **MAC ou IP**
- Pontos agrupados de longe, ícone por tipo
- **Alcance do Amplimax** e ligação totem → Amplimax
- Ficha com MAC/IP de cada lado, ocorrências e tarefas
- Camadas que ligam e desligam

</td>
<td width="50%" valign="top">

### ✅ Tarefas estilo Notion
- Quadro, **tabela editável**, **linha do tempo**, calendário, por pessoa e projetos
- Página da tarefa com checklist, subtarefas, anexos, comentários e histórico
- Tudo salva sozinho
- Tarefa ligada ao equipamento do mapa

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📦 Base de Dados
Inventário de itens, entradas e saídas, itens em uso, alertas de estoque baixo e com defeito.

</td>
<td width="50%" valign="top">

### ⏱️ Ponto e banco de horas
Ponto interno por **QR Code** com GPS, deslocamento entre locais e saldo de horas automático.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 📁 Documentos
Pastas de arquivos e treinamentos/ASOs com **alerta por e-mail** antes de vencer.

</td>
<td width="50%" valign="top">

### 📱 Feito para o celular
PWA instalável, gaveta de baixo no lugar de janelas, animações suaves e modo claro/escuro.

</td>
</tr>
</table>

## 🖼️ Telas

### Mapa de equipamentos
<img src="docs/img/mapa.png" alt="Mapa de equipamentos com alcance do Amplimax e ficha do totem" width="100%">

### Tarefas
<img src="docs/img/tarefas-quadro.png" alt="Quadro de tarefas" width="100%">

<table>
<tr>
<td width="50%"><img src="docs/img/tarefas-linha-do-tempo.png" alt="Linha do tempo das tarefas"><p align="center"><sub>Linha do tempo — arraste as barras para mudar os dias</sub></p></td>
<td width="50%"><img src="docs/img/tarefas-tabela.png" alt="Tabela editável de tarefas"><p align="center"><sub>Tabela — edita direto na célula, como planilha</sub></p></td>
</tr>
</table>

<details>
<summary><b>Ver a página da tarefa</b></summary>
<br>
<img src="docs/img/tarefas-pagina.png" alt="Página da tarefa com checklist e subtarefas" width="100%">
</details>

### No celular
<img src="docs/img/celular.png" alt="Pulso no celular: mapa, linha do tempo e página da tarefa" width="100%">

## 🧩 Como funciona

```mermaid
flowchart LR
    U["📱 Equipe<br/>celular ou computador"] -->|abre| S["🌐 Site Pulso<br/>GitHub Pages"]
    S -->|REST + login| DB[("🗄️ Supabase<br/>Postgres + RLS")]
    S -->|login| F1["⚙️ Edge Function<br/>session-login"]
    F1 --> DB
    S -->|fotos e PDFs| ST["🗂️ Supabase Storage"]
    S -->|satélite| E["🛰️ Esri World Imagery"]
    GH["🔁 GitHub Actions"] -->|push na main| S
    GH -->|1x por dia| F2["📧 send-training-alerts"]
    F2 -->|e-mail| R["✉️ Resend"]
```

## 🚀 Rodar no computador

Precisa do [Node.js 22](https://nodejs.org/).

```bash
npm install
```

```bash
npm run dev
```

Abra o endereço que aparecer (normalmente `http://localhost:5173/base-cba/`).

> ⚠️ O ambiente de desenvolvimento usa **o mesmo banco de produção**. Apague os dados de teste que criar.

| Comando | O que faz |
|---|---|
| `npm run dev` | Abre o app no seu computador |
| `npm run build` | Gera o site em `dist/` |
| `npm run lint` | Confere o código (oxlint) |

## 📤 Publicar

1. `npm run build` sem erro.
2. Teste no tamanho de celular (390px) — a maioria usa pelo celular.
3. `git push` na `main`. O [workflow de deploy](.github/workflows/deploy.yml) publica sozinho em ~1 minuto.

> A branch `gh-pages` é só o site compilado: **nunca edite nem faça commit nela à mão.**

## 🗂️ Estrutura

```
src/
├─ App.jsx              tela principal, login, dados e chamadas ao Supabase
├─ theme.js             cores (claro/escuro) e helpers de estilo
├─ constants.js         listas fixas (status, prioridades, tipos…)
└─ components/
   ├─ layout/           menu lateral e barra do celular
   ├─ dashboard/        Visão Geral
   ├─ inventory/        Base de Dados
   ├─ map/              Mapa (NetworkMap, EquipPanel, mapUtils, Ocorrencias)
   ├─ tasks/            Tarefas (quadro, tabela, linha do tempo, página, projetos)
   ├─ ponto/            Ponto por QR Code e banco de horas
   ├─ documents/        Documentos e treinamentos
   └─ settings/         Configurações
public/                 ícones, manifest e service worker do PWA
supabase/
├─ functions/           Edge Functions (session-login, send-training-alerts)
└─ migracoes/           registro das mudanças de banco
docs/img/               imagens deste README
```

## 🗄️ Banco de dados (Supabase)

- Regras de acesso ficam no banco (**RLS**). Mudanças são aplicadas no Supabase e **registradas** em `supabase/migracoes/<assunto>.sql` (é histórico, não roda sozinho).
- Para mexer no banco ou nas Edge Functions é preciso ser convidado para o projeto no Supabase.
- A chave em `src/App.jsx` é a **chave pública** do Supabase. Chaves secretas (service role, Resend, `CRON_SECRET`) ficam só nos secrets do Supabase e do GitHub — **nunca no código**.

<details>
<summary><b>Login</b></summary>

Nome + senha → Edge Function `session-login` cria/usa um usuário "sombra" no Supabase Auth e devolve um token real. `is_admin` vem em `app_metadata`. O nome confiável da pessoa no banco é `auth.jwt() -> user_metadata ->> display_name`.
</details>

<details>
<summary><b>Alerta de treinamentos</b></summary>

Edge Function `send-training-alerts` (e-mail via Resend), disparada 1x por dia. Secrets: `RESEND_API_KEY` e `CRON_SECRET` no Supabase, e `CRON_SECRET` no GitHub (Settings → Secrets → Actions).
</details>

## 🧯 Armadilhas já resolvidas

<details>
<summary>Ver lista (não reintroduzir)</summary>

- **GitHub Pages esconde arquivos que começam com `_`** → `vite.config.js` remove o `_` dos arquivos gerados e o deploy publica `.nojekyll`. Sem isso o Mapa fica em branco.
- **Service worker** (`public/sw.js`) só guarda respostas OK. Se mudar a estratégia de cache, troque o nome `CACHE` (ex.: `base-cba-v3`).
- **Hooks:** declare `useCallback`/funções antes de usá-las em dependências de `useEffect` (já deu tela branca).
- **Largura do conteúdo:** `.content-inner` precisa de `width: 100%` — sem isso telas feitas só com elementos `position: absolute` (como o Mapa) ficam com 2px.
- **Janelas (modais)** abrem num portal no `<body>` (`Overlay` em `common.jsx`); dentro de telas animadas elas ficavam presas atrás das abas.
</details>

## 🤖 Trabalhando com o Claude Code

O arquivo [`CLAUDE.md`](CLAUDE.md) tem as regras e o contexto do projeto (quem usa, regras do Ponto e do banco de horas, armadilhas). Mantenha-o atualizado quando mudar algo importante.

---

<div align="center">
<img src="docs/img/pulso-mark.svg" width="44" alt="">
<br>
<sub>Feito pela equipe <b>Inovacode</b> na planta da CBA · Alumínio/SP</sub>
</div>
