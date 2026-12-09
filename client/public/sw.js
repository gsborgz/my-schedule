// Service worker: recebe os push do servidor e mostra a notificação,
// mesmo com o app fechado. Também trata os botões da notificação (ex.: Feito / Adiar).

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'My Schedule', body: event.data?.text() ?? '' };
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'My Schedule', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      tag: data.tag,
      renotify: Boolean(data.tag),
      requireInteraction: Boolean(data.requireInteraction),
      actions: data.actions || [],
      data: { url: data.url || '/', actionUrl: data.actionUrl, actionToken: data.actionToken },
    }),
  );
});

async function openApp(url) {
  const target = new URL(url, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if (new URL(client.url).origin === self.location.origin) {
      await client.focus();
      if ('navigate' in client) await client.navigate(target);
      return;
    }
  }
  await self.clients.openWindow(target);
}

/** Avisa as abas abertas para recarregarem os dados (ex.: lembrete concluído pela notificação). */
async function notifyClients(message) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) client.postMessage(message);
}

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const { url, actionUrl, actionToken } = notification.data || {};
  notification.close();

  // Clique num botão: executa a ação no servidor sem abrir o app.
  if (event.action && actionUrl) {
    event.waitUntil(
      (async () => {
        try {
          const res = await fetch(actionUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: event.action, token: actionToken }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await notifyClients({ type: 'data-changed', source: 'notification-action' });
        } catch {
          // Se falhar (ex.: sem internet), abre o app para o usuário resolver por lá.
          await openApp(url || '/');
        }
      })(),
    );
    return;
  }

  event.waitUntil(openApp(url || '/'));
});
