/* Jarvis sin conexión: guarda la app (página, scripts, iconos y la librería de IA).
   Los modelos los guarda la propia librería en su caché, aquí no se tocan. */
const CACHE = "jarvis-app-v1";
const APP = ["./", "index.html", "esfera.js", "voz.js", "cerebro.js", "manifest.webmanifest",
             "icono-180.png", "icono-192.png", "icono-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("jarvis-app-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const LIBRERIAS = /^(esm\.run|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)$/;

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // La app: primero la red (para recibir mejoras), si no hay conexión, la copia guardada.
    e.respondWith(fetch(req).then(r => {
      if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
      return r;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
  } else if (LIBRERIAS.test(url.hostname)) {
    // Librería de IA y fuentes: una vez descargadas, desde la caché.
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      if (res.ok || res.type === "opaque") { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
      return res;
    })));
  }
  // Lo demás (modelos de Hugging Face, Wikipedia...) va directo.
});
