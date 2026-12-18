// Service worker do Base de Dados (ex-"Inventário CBA").
//
// Histórico: em 06/08/2026 descobrimos que o app ficava preso numa versão
// antiga mesmo após deploys corretos, porque (1) o cache estático nunca era
// invalidado (nome de CACHE fixo) e (2) a checagem "network-first" da
// navegação podia ser satisfeita pelo cache HTTP do próprio navegador em vez
// de ir à rede de verdade. Este arquivo corrige os dois pontos:
//   - CACHE tem um número de versão: sempre que este arquivo mudar, o
//     navegador detecta o novo Service Worker, ativa e apaga o cache antigo
//     automaticamente (sem precisar o usuário limpar nada na mão).
//   - fetch(..., { cache: "no-store" }) na navegação garante que o HTML
//     (que referencia o JS com hash da build) sempre venha da rede quando
//     há conexão — nunca de um cache HTTP desatualizado.
// v2 (28/09/2026): a v1 guardava também respostas de ERRO (ex.: 404 de um
// arquivo que o GitHub Pages ainda não tinha liberado logo após a publicação)
// e ficava devolvendo esse erro para sempre — tela do Mapa quebrada. Agora só
// guarda respostas OK, e trocar o nome do cache apaga o cache antigo.
const CACHE = "base-cba-v2";
const CORE_ASSETS = ["/base-cba/", "/base-cba/index.html", "/base-cba/manifest.webmanifest"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE_ASSETS)).catch(() => {}));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first (sem cache HTTP) para navegação & Supabase; cache-first só
// para assets estáticos com nome versionado pelo Vite (index-XXXXXXXX.js),
// que são seguros porque o nome muda a cada build.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin.includes("supabase.co") || e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request, { cache: "no-store" })
        .then((res) => {
          if (e.request.mode === "navigate" && res.ok) {
            const resClone = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, resClone));
          }
          return res;
        })
        .catch(() => caches.match(e.request))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request).then((res) => {
      if (res.ok) {
        const resClone = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, resClone));
      }
      return res;
    }).catch(() => cached))
  );
});

// Aviso no celular da Caixa do agente (18/12/2026): a Edge Function
// aviso-caixa manda {title, body, url}; tocar na notificação abre o app
// (reaproveita uma aba aberta do Pulso, se houver).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Pulso", {
    body: d.body || "",
    icon: "/base-cba/icon-192.png",
    badge: "/base-cba/icon-192.png",
    tag: "caixa-agente",
    data: { url: d.url || "/base-cba/?tab=tarefas" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/base-cba/?tab=tarefas";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const aberta = wins.find((w) => w.url.includes("/base-cba/"));
      if (aberta) return aberta.navigate(url).then((w) => (w || aberta).focus()).catch(() => self.clients.openWindow(url));
      return self.clients.openWindow(url);
    })
  );
});
