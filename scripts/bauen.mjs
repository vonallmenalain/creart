// Stellt die App für die Veröffentlichung auf Netlify zusammen (netlify.toml):
// kopiert die App-Dateien nach dist/ und trägt die Kennung der Version ein. An ihr erkennt
// die offene App, dass es eine neue Version gibt (js/pwa.js).
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const wurzel = new URL('../', import.meta.url);
const ziel = new URL('dist/', wurzel);
const APP = ['index.html', 'eingabe.html', 'verwaltung.html', 'admin.html', 'teilen.html', 'archiv.html', 'ki.html', 'freigabe.html', 'css', 'js', 'icons', 'manifest.webmanifest', 'sw.js'];

const kennung = (process.env.COMMIT_REF || `lokal-${Date.now()}`).slice(0, 20);
if (!/^[\w-]+$/.test(kennung)) throw new Error(`Ungültige Kennung: ${kennung}`);

// Nummer des Pull Requests: in der Netlify-Vorschau von Netlify, sonst aus dem Squash-Merge "Titel (#28)".
function pullRequest() {
    if (/^\d+$/.test(process.env.REVIEW_ID || '')) return process.env.REVIEW_ID;
    try {
        const betreff = execFileSync('git', ['log', '-1', '--format=%s', process.env.COMMIT_REF || 'HEAD'], { cwd: wurzel, encoding: 'utf8' });
        return betreff.match(/\(#(\d+)\)\s*$/)?.[1] || '';
    } catch (e) {
        return '';   // ohne Git-Verlauf zeigt das Profilmenü den Commit
    }
}
const pr = pullRequest();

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
await ersetze('js/version.js', "PR = ''", `PR = '${pr}'`);
await ersetze('js/version.js', "GEBAUT = ''", `GEBAUT = '${new Date().toISOString()}'`);
await ersetze('sw.js', "'creart-app-dev'", `'creart-app-${kennung}'`);

// Jede Datei, die der Service Worker für den Offline-Start vorlädt, muss es geben:
// Fehlt eine, schlägt seine Installation fehl.
const sw = await readFile(new URL('sw.js', ziel), 'utf8');
const liste = sw.match(/APP_DATEIEN = \[([\s\S]*?)\]/)[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
for (const datei of liste.filter(d => d !== './')) await readFile(new URL(datei, ziel));

console.log(`dist/ erstellt, Version ${kennung}${pr ? ` (#${pr})` : ''}, ${liste.length} Dateien für den Offline-Start geprüft.`);
