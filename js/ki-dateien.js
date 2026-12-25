// Dateien für "KI Assistent": Screenshots, Fotos und Dokumente so aufbereiten, dass die KI sie lesen kann.
// Alles geschieht im Browser. Die App speichert die Dateien nicht, sie gehen nur mit der Frage an die KI.
// Rechenteile ohne Browser: tests/ki-dateien.test.mjs. Die Grenzen prüft auch der Server (server/ki.mjs).
import { ladeXlsx } from './xlsx.js';

export const GRENZEN = {
    daten: 4.5 * 1024 * 1024,   // Bilder und PDF eines Gesprächs zusammen (Base64). Netlify nimmt höchstens 6 MB an.
    bilder: 20,                 // pro Gespräch. Bei mehr verlangt der Anbieter kleinere Bilder.
    text: 150000                // Zeichen pro Text- oder Tabellendatei
};
export const ANNEHMEN = 'image/*,application/pdf,.pdf,.xlsx,.xls,.docx,.csv,.txt,.xml';

export class Dateifehler extends Error {}

const ARTEN = {
    bild: /^(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/, pdf: /^pdf$/, tabelle: /^xlsx?$/, word: /^docx$/, text: /^(csv|tsv|txt|xml)$/
};
export function artVon(name, typ = '') {
    const endung = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || '';
    return Object.keys(ARTEN).find(a => ARTEN[a].test(endung)) || (typ.startsWith('image/') ? 'bild' : typ === 'application/pdf' ? 'pdf' : typ.startsWith('text/') ? 'text' : '');
}

// ---------- Bilder ----------

// So gross sieht das Modell ein Bild höchstens: Es teilt es in Felder von 28 Pixeln. Grössere würde der Anbieter verkleinern.
const FELD = 28, MAX_KANTE = 2576, MAX_FELDER = 4784;
const LESBAR = 1200;       // Breite, bei der die Schrift eines Handy-Screenshots gut lesbar bleibt
const MAX_STUECKE = 6;
const passt = (b, h) => Math.max(Math.ceil(b / FELD), Math.ceil(h / FELD)) * FELD <= MAX_KANTE && Math.ceil(b / FELD) * Math.ceil(h / FELD) <= MAX_FELDER;

export function passeEin(breite, hoehe) {
    if (passt(breite, hoehe)) return { breite, hoehe };
    const mit = (f) => ({ breite: Math.max(1, Math.floor(breite * f)), hoehe: Math.max(1, Math.floor(hoehe * f)) });
    let klein = 0, gross = 1;
    for (let i = 0; i < 24; i++) {
        const mitte = (klein + gross) / 2, m = mit(mitte);
        if (passt(m.breite, m.hoehe)) klein = mitte; else gross = mitte;
    }
    return mit(klein);
}

// Ein langer Scroll-Screenshot wäre am Stück unlesbar klein. Er wird in Stücke geteilt, die sich etwas
// überlappen, damit keine Zeile zerschnitten ist. Liefert Ausschnitte des Bilds und ihre Zielgrösse.
export function schneide(breite, hoehe) {
    const ganz = passeEin(breite, hoehe), ziel = Math.min(breite, LESBAR);
    if (ganz.breite >= 0.7 * ziel) return [{ oben: 0, hoehe, ziel: ganz }];
    const stueck = Math.floor(MAX_KANTE * breite / ziel), schritt = Math.floor(stueck * 0.94);
    const anzahl = Math.ceil((hoehe - stueck) / schritt) + 1;
    if (anzahl > MAX_STUECKE) throw new Dateifehler('ist zu lang. Bitte in mehreren kürzeren Screenshots aufnehmen.');
    return Array.from({ length: anzahl }, (_, i) => ({ oben: Math.min(i * schritt, hoehe - stueck), hoehe: stueck, ziel: passeEin(ziel, MAX_KANTE) }));
}

async function leseBild(datei) {
    const adresse = URL.createObjectURL(datei);
    try {
        const bild = new Image();
        bild.src = adresse;
        await bild.decode().catch(() => { throw new Dateifehler('kann dein Browser nicht öffnen. Bitte als JPG oder PNG speichern oder einen Screenshot davon machen.'); });
        // Neu gezeichnet enthält das Bild auch keine versteckten Angaben mehr, etwa den Aufnahmeort.
        return schneide(bild.naturalWidth, bild.naturalHeight).map(({ oben, hoehe, ziel }) => {
            const flaeche = document.createElement('canvas');
            flaeche.width = ziel.breite;
            flaeche.height = ziel.hoehe;
            const stift = flaeche.getContext('2d');
            stift.fillStyle = '#fff';
            stift.fillRect(0, 0, ziel.breite, ziel.hoehe);
            stift.imageSmoothingQuality = 'high';
            stift.drawImage(bild, 0, oben, bild.naturalWidth, hoehe, 0, 0, ziel.breite, ziel.hoehe);
            let daten = flaeche.toDataURL('image/jpeg', 0.9);
            if (daten.length > 1.3e6) daten = flaeche.toDataURL('image/jpeg', 0.75);
            return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: daten.slice(daten.indexOf(',') + 1) } };
        });
    } finally {
        URL.revokeObjectURL(adresse);
    }
}

// ---------- Dokumente ----------

const alsBase64 = (blob) => new Promise((resolve, reject) => {
    const leser = new FileReader();
    leser.onload = () => resolve(leser.result.slice(leser.result.indexOf(',') + 1));
    leser.onerror = () => reject(leser.error);
    leser.readAsDataURL(blob);
});

async function lesePdf(datei) {
    if (datei.size > GRENZEN.daten * 0.74) throw new Dateifehler('ist zu gross (höchstens 3 MB). Bitte nur die nötigen Seiten oder einen Screenshot hochladen.');
    // Vor dem eigentlichen Anfang dürfen einige Zeichen stehen.
    const anfang = new TextDecoder('latin1').decode(await datei.slice(0, 1024).arrayBuffer()).indexOf('%PDF-');
    if (anfang < 0) throw new Dateifehler('ist keine gültige PDF-Datei.');
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await alsBase64(datei.slice(anfang)) }, title: datei.name };
}

// Schweizer Banken liefern CSV-Dateien teils noch in der alten Windows-Kodierung.
export function dekodiere(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder('windows-1252').decode(bytes); }
}

// Text eines Word-Dokuments aus word/document.xml: ein Absatz pro Zeile, Tabellenzellen mit Tabulator getrennt.
const ZEICHEN = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
export const wordText = (xml) => xml
    .replace(/<\/w:p>\s*<\/w:tc>|<w:tab\/>/g, '\t').replace(/<\/w:p>|<\/w:tr>|<w:br\/>/g, '\n').replace(/<w:(instrText|delText)\b[^>]*>[^<]*<\/w:\1>/g, '').replace(/<[^>]+>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|quot|apos|amp));/gi, (_, dez, hex, name) => (name ? ZEICHEN[name.toLowerCase()] : String.fromCodePoint(dez ? Number(dez) : parseInt(hex, 16))));

async function leseOffice(datei, art) {
    const XLSX = await ladeXlsx().catch(() => { throw new Dateifehler('braucht zum Lesen Internet. Bitte nochmals versuchen.'); });
    const bytes = new Uint8Array(await datei.arrayBuffer());
    try {
        if (art === 'word') {
            const zip = XLSX.CFB.read(bytes, { type: 'array' });
            return wordText(new TextDecoder().decode(new Uint8Array(zip.FileIndex[zip.FullPaths.findIndex(p => p.endsWith('/word/document.xml'))].content)));
        }
        // Ohne dateNF kämen Daten in amerikanischer Reihenfolge.
        const mappe = XLSX.read(bytes, { type: 'array', dateNF: 'yyyy-mm-dd' });
        return mappe.SheetNames.map(name => ({ name, zeilen: XLSX.utils.sheet_to_csv(mappe.Sheets[name], { FS: '\t', blankrows: false }) }))
            .filter(b => b.zeilen.trim()).map(b => `Blatt «${b.name}»\n${b.zeilen}`).join('\n\n');
    } catch (e) {
        console.warn('Datei nicht lesbar:', e);
        throw new Dateifehler('lässt sich nicht lesen. Ist sie beschädigt oder mit einem Passwort geschützt?');
    }
}

async function leseText(datei, art) {
    const inhalt = (art === 'text' ? dekodiere(new Uint8Array(await datei.arrayBuffer())) : await leseOffice(datei, art)).replaceAll('\0', '').trim();
    if (!inhalt) throw new Dateifehler('enthält keinen Text.');
    if (inhalt.length > GRENZEN.text) throw new Dateifehler('ist zu lang. Bitte einen kürzeren Zeitraum wählen oder die Datei aufteilen.');
    return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: inhalt }, title: datei.name };
}

// Liest eine Datei. Liefert { name, bloecke }, wie die KI sie erwartet, oder wirft Dateifehler («… ist zu gross»).
export async function leseDatei(datei) {
    const art = artVon(datei.name, datei.type);
    if (!art) throw new Dateifehler('hat ein Format, das hier nicht geht. Möglich sind Bilder, PDF, Excel, Word, CSV, XML und Text.');
    if (datei.size === 0) throw new Dateifehler('ist leer.');
    const name = datei.name.replace(/\s+/g, ' ').slice(-120);
    const bloecke = art === 'bild' ? await leseBild(datei) : [art === 'pdf' ? await lesePdf(datei) : await leseText(datei, art)];
    return { name, bloecke: bloecke.map(b => (b.title ? { ...b, title: name } : b)) };
}

// ---------- Im Gespräch ----------

const istDatei = (b) => b.type === 'image' || b.type === 'document';
const nutzerBloecke = (gespraech) => gespraech.filter(n => n.role === 'user').flatMap(n => n.content);

// Was die Dateien im Gespräch belegen: { daten, bilder }.
export function belegung(bloecke) {
    const dateien = bloecke.filter(istDatei);
    return { daten: dateien.reduce((s, b) => s + (b.source.type === 'base64' ? b.source.data.length : 0), 0), bilder: dateien.filter(b => b.type === 'image').length };
}

// Haben die neuen Dateien neben den bisherigen noch Platz? Liefert den Fehler oder ''.
export function pruefePlatz(gespraech, dateien) {
    const alt = belegung(nutzerBloecke(gespraech)), neu = belegung(dateien.flatMap(d => d.bloecke));
    if (alt.daten + neu.daten <= GRENZEN.daten && alt.bilder + neu.bilder <= GRENZEN.bilder) return '';
    return alt.bilder || alt.daten ? 'hat in diesem Gespräch keinen Platz mehr. Bitte ein neues Gespräch beginnen.' : 'hat keinen Platz mehr. Bitte die Dateien auf mehrere Gespräche verteilen.';
}

// Bilder haben für die KI keinen Namen. Diese Angabe steht vor den Dateien, in derselben Reihenfolge.
export function beschreibeDateien(dateien) {
    if (!dateien.length) return '';
    return ` Zu dieser Nachricht ${dateien.length === 1 ? 'gehört diese Datei' : `gehören diese ${dateien.length} Dateien`}: ${dateien.map((d, i) => `${i + 1}. «${d.name}»${d.bloecke.length > 1 ? ` (ein langes Bild in ${d.bloecke.length} Stücken von oben nach unten; was sich am Rand überlappt, steht doppelt da und zählt nur einmal)` : ''}`).join(', ')}.`;
}

// Für den Speicher des Tabs, wenn die Dateien dort keinen Platz haben: An ihrer Stelle steht ein Hinweis.
const FEHLT = 'Datei nicht mehr vorhanden';
export const ohneDateien = (gespraech) => gespraech.map(n => (n.role === 'user' && n.content.some(istDatei)
    ? { ...n, content: n.content.map(b => (istDatei(b) ? { type: 'text', text: `${FEHLT}: ${b.title || 'Bild'}` } : b)) } : n));
