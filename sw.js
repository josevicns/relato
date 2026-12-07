// Guarda la app en el iPhone para que abra rápido y sin conexión.
// Los datos de Nocturne, la IA y Open Food Facts nunca se guardan aquí.
const CACHE = 'relato-v1';
const ARCHIVOS = [
  './', 'index.html', 'estilos.css', 'app.js', 'analisis.js', 'motor.js', 'nocturne.js',
  'almacen.js', 'servicios.js', 'manifest.webmanifest', 'icono-180.png', 'icono-192.png', 'icono-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(claves => Promise.all(claves.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Archivos de la app: primero la red (para recibir cambios), si no hay red, la copia.
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then(r => {
          if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
          return r;
        })
        .catch(() => caches.match(req, { ignoreSearch: true })),
    );
    return;
  }

  // Lector de códigos de barras (librería externa): se guarda la primera vez.
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(
      caches.match(req).then(g => g || fetch(req).then(r => {
        if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
        return r;
      })),
    );
  }
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(l => (l.length ? l[0].focus() : self.clients.openWindow('./'))),
  );
});
