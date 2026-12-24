// Stellt die App für die Veröffentlichung auf Netlify zusammen (netlify.toml):
// kopiert die App-Dateien nach dist/ und trägt die Kennung der Version ein. An ihr erkennt
// die offene App, dass es eine neue Version gibt (js/pwa.js).
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const wurzel = new URL('../', import.meta.url);
const ziel = new URL('dist/', wurzel);
const APP = ['index.html', 'eingabe.html', 'verwaltung.html', 'admin.html', 'css', 'js', 'icons', 'manifest.webmanifest', 'sw.js'];

const kennung = (process.env.COMMIT_REF || `lokal-${Date.now()}`).slice(0, 20);
if (!/^[\w-]+$/.test(kennung)) throw new Error(`Ungültige Kennung: ${kennung}`);

async function ersetze(datei, alt, neu) {
    const pfad = new URL(datei, ziel);
    const inhalt = await readFile(pfad, 'utf8');
    if (!inhalt.includes(alt)) throw new Error(`${datei}: "${alt}" nicht gefunden – Kennung nicht eingetragen.`);
    await writeFile(pfad, inhalt.replace(alt, neu));
}

await rm(ziel, { recursive: true, force: true });
await mkdir(ziel, { recursive: true });
for (const name of APP) await cp(new URL(name, wurzel), new URL(name, ziel), { recursive: true });
await ersetze('js/version.js', "VERSION = 'dev'", `VERSION = '${kennung}'`);
await ersetze('sw.js', "'creart-app-dev'", `'creart-app-${kennung}'`);

// Jede Datei, die der Service Worker für den Offline-Start vorlädt, muss es geben:
// Fehlt eine, schlägt seine Installation fehl.
const sw = await readFile(new URL('sw.js', ziel), 'utf8');
const liste = sw.match(/APP_DATEIEN = \[([\s\S]*?)\]/)[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
for (const datei of liste.filter(d => d !== './')) await readFile(new URL(datei, ziel));

console.log(`dist/ erstellt, Version ${kennung}, ${liste.length} Dateien für den Offline-Start geprüft.`);
