/* eslint-disable no-restricted-globals */
/**
 * Service Worker（离线 App Shell）
 * 说明：
 * - 预缓存：index.html / style.css / script.js / manifest / icon
 * - 运行时缓存：favicon（google s2）等请求
 */

const VERSION = "v1.0.0";
const CACHE_APP = `nav-app-${VERSION}`;
const CACHE_RUNTIME = `nav-runtime-${VERSION}`;

const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./assets/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_APP);
      await cache.addAll(APP_SHELL);
      self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => ![CACHE_APP, CACHE_RUNTIME].includes(k))
          .map((k) => caches.delete(k))
      );
      self.clients.claim();
    })()
  );
});

function isNavigationRequest(request) {
  return request.mode === "navigate" || (request.destination === "" && request.headers.get("accept")?.includes("text/html"));
}

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

function isFaviconRequest(url) {
  return url.hostname === "www.google.com" && url.pathname.startsWith("/s2/favicons");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // HTML 导航：离线优先返回缓存的 index.html（App Shell）
  if (isNavigationRequest(request)) {
    event.respondWith(
      (async () => {
        try {
          const network = await fetch(request);
          const cache = await caches.open(CACHE_APP);
          cache.put("./index.html", network.clone());
          return network;
        } catch {
          const cache = await caches.open(CACHE_APP);
          return (await cache.match("./index.html")) || Response.error();
        }
      })()
    );
    return;
  }

  // 站内静态资源：stale-while-revalidate
  if (isSameOrigin(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_APP);
        const cached = await cache.match(request, { ignoreSearch: false });
        const fetchPromise = fetch(request)
          .then((res) => {
            if (res && res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => null);
        return cached || (await fetchPromise) || Response.error();
      })()
    );
    return;
  }

  // favicon：运行时缓存（离线时尽量命中）
  if (isFaviconRequest(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_RUNTIME);
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request, { mode: "no-cors" });
          // no-cors 会得到 opaque response，也可以缓存
          cache.put(request, res.clone());
          return res;
        } catch {
          return cached || Response.error();
        }
      })()
    );
  }
});

