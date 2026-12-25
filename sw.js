// Service Worker der CreArt-App.
// - App-Dateien (HTML/CSS/JS/Icons): zuerst aus dem Netz, damit immer die aktuelle
//   Version läuft. Ohne Verbindung oder bei sehr langsamem Netz aus dem Cache – so
//   startet die App auch offline.
// - Firebase- und Excel-Bibliothek: Adressen enthalten die Version und ändern sich nie,
//   deshalb dauerhaft aus dem Cache.
// - Datenbank- und Login-Anfragen werden nicht angefasst (Firestore hat einen eigenen Cache).
// scripts/bauen.mjs ersetzt "dev" durch den Commit: Jede Veröffentlichung legt so einen frischen
// Satz App-Dateien an, ohne dass hier eine Nummer erhöht werden muss.
const APP_CACHE = 'creart-app-dev';
const LIB_CACHE = 'creart-lib-v1';
const NETZ_TIMEOUT_MS = 3500;
const APP_DATEIEN = [
    './', 'index.html', 'eingabe.html', 'verwaltung.html', 'admin.html', 'teilen.html', 'archiv.html', 'ki.html',
    'css/styles.css', 'css/berichte.css', 'css/freigabe.css', 'css/archiv.css', 'css/ki.css',
    'js/firebase.js', 'js/firestore.js', 'js/utils.js', 'js/config.js', 'js/ui.js', 'js/daten.js', 'js/nummern.js', 'js/sync.js', 'js/pwa.js',
    'js/aktualisierung.js', 'js/version.js', 'js/zeitraum.js', 'js/profil.js',
    'js/abschluss.js', 'js/teilen.js', 'js/freigabe-daten.js', 'js/freigabe-ansicht.js',
    'js/archiv.js', 'js/archiv-lesen.js', 'js/archiv-import.js', 'js/xlsx.js',
    'js/eintraege.js', 'js/laden.js', 'js/sprache.js',
    'js/ki.js', 'js/ki-werkzeuge.js', 'js/ki-vorschlaege.js', 'js/ki-karte.js', 'js/ki-buchen.js', 'js/ki-anzeige.js', 'js/ki-anhang.js', 'js/ki-dateien.js',
    'manifest.webmanifest',
    'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(APP_CACHE)
            .then(cache => cache.addAll(APP_DATEIEN.map(pfad => new Request(pfad, { cache: 'reload' }))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(namen => Promise.all(namen.filter(n => ![APP_CACHE, LIB_CACHE].includes(n)).map(n => caches.delete(n))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const anfrage = event.request;
    if (anfrage.method !== 'GET') return;
    const url = new URL(anfrage.url);
    if (url.searchParams.has('pruefen')) return;   // Versionsabfrage: immer direkt vom Server
    if (url.origin === self.location.origin) {
        event.respondWith(netzZuerst(anfrage));
    } else if ((url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) || url.hostname === 'cdnjs.cloudflare.com') {
        event.respondWith(cacheZuerst(anfrage));
    }
});

async function netzZuerst(anfrage) {
    const cache = await caches.open(APP_CACHE);
    const ausNetz = fetch(anfrage).then(antwort => {
        if (antwort.ok && antwort.type === 'basic') cache.put(anfrage, antwort.clone());
        return antwort;
    });
    // Netlify zeigt die Seiten auch ohne Endung (/verwaltung), gespeichert sind sie mit .html.
    const ausCache = async () => {
        const treffer = await cache.match(anfrage, { ignoreSearch: true });
        if (treffer || anfrage.mode !== 'navigate') return treffer;
        return await cache.match(`${new URL(anfrage.url).pathname}.html`) || cache.match('index.html');
    };

    // Langsames Netz: nach NETZ_TIMEOUT_MS die gespeicherte Version zeigen, das Netz-Ergebnis
    // landet trotzdem im Cache für das nächste Mal.
    const zeitlimit = new Promise(resolve => setTimeout(() => resolve('zeitlimit'), NETZ_TIMEOUT_MS));
    try {
        const erstes = await Promise.race([ausNetz, zeitlimit]);
        if (erstes !== 'zeitlimit') return erstes;
        const gespeichert = await ausCache();
        return gespeichert || await ausNetz;
    } catch (fehler) {
        const gespeichert = await ausCache();
        if (gespeichert) return gespeichert;
        throw fehler;
    }
}

async function cacheZuerst(anfrage) {
    const cache = await caches.open(LIB_CACHE);
    const treffer = await cache.match(anfrage);
    if (treffer) return treffer;
    const antwort = await fetch(anfrage);
    if (antwort.ok) cache.put(anfrage, antwort.clone());
    return antwort;
}
