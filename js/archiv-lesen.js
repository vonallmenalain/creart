// Liest eine alte Excel-Buchhaltung (vor ERSTES_JAHR) für das Archiv und rechnet sie nach.
// Reine Funktionen (tests/archiv.test.mjs): Eingabe sind die Blätter, wie SheetJS sie liefert
// ({ 'A1': { v: Wert, f: Formel }, '!ref': 'A1:AM2000' }), Ausgabe sind Konten und Buchungen in Rappen.
//
// Aufbau der Dateien: Das Blatt "Eingabe" (2017 "Buchungen") hat pro Buchung eine Zeile und rechts davon
// pro Konto eine Spalte. Zeile 2 nennt das Konto, Zeile 3 den Saldo, Zeile 4 die Eröffnung.
// Erfolgsrechnung und Bilanz holen ihre Zahlen aus Zeile 3.
import { berechneAbschluss } from './abschluss.js';

export const ARCHIV_OBJEKTE = ['Creart', 'Couture', 'Photographic', 'Ferienwohnung'];
const ZEILE_NAME = 2, ZEILE_SALDO = 3, ZEILE_EROEFFNUNG = 4;
const TOLERANZ = 5;   // Rappen; Excel rechnet mit Kommazahlen

// ---------- Zellen ----------

const spaltenName = (nr) => (nr > 26 ? spaltenName(Math.floor((nr - 1) / 26)) : '') + String.fromCharCode(65 + (nr - 1) % 26);
const spaltenNr = (name) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
const zelle = (blatt, zeile, spalte) => blatt[spaltenName(spalte) + zeile];
function wert(blatt, zeile, spalte) {
    const z = zelle(blatt, zeile, spalte);
    return !z || z.t === 'e' || z.v === undefined || z.v === null ? '' : z.v;
}
const text = (w) => String(w ?? '').replace(/\s+/g, ' ').trim();
export const kontoSchluessel = (name) => text(name).toLowerCase();   // Excel unterscheidet Gross und Klein nicht
const rappen = (w) => (typeof w === 'number' && Number.isFinite(w) ? Math.round(w * 100) : null);
function groesse(blatt) {
    const m = /([A-Z]+)(\d+)$/.exec(blatt['!ref'] || 'A1');
    return { zeilen: Number(m[2]), spalten: spaltenNr(m[1]) };
}
const chf = (r) => (r / 100).toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- Datei einordnen ----------

// "X Creart" -> { objekt: 'Creart', x: true }. X hiess, was heute Intern oder Privat ist.
export function leseObjekt(roh) {
    const s = kontoSchluessel(roh);
    const objekt = /couture/.test(s) ? 'Couture' : /photogra/.test(s) ? 'Photographic' : /ferienwohnung/.test(s) ? 'Ferienwohnung' : /crea/.test(s) ? 'Creart' : '';
    return { objekt, x: /^x/.test(s) };
}

// Die Schlussversionen liegen in Ordnern wie "Abschluss 2024" oder "Fertig".
export const leseVersion = (pfad) => (/abschluss|fertig|ohne x/i.test(pfad) ? 'abschluss' : 'buchhaltung');

// Jahr der meisten Buchungen; einzelne Daten sind vertippt. Ohne Buchungen zählt Titel oder Dateiname.
function findeJahr(rohdaten, titel, pfad) {
    const anzahl = new Map();
    rohdaten.forEach(({ datum }) => { const j = datum?.slice(0, 4); if (j) anzahl.set(j, (anzahl.get(j) || 0) + 1); });
    const [jahr] = [...anzahl].sort((a, b) => b[1] - a[1])[0] || [];
    return jahr || (/20\d\d/.exec(titel) || /20\d\d(?!.*20\d\d)/.exec(pfad))?.[0] || '';
}

// ---------- Datum ----------

const zwei = (n) => String(n).padStart(2, '0');
function serienDatum(serie, ab1904) {
    const tage = Math.floor(serie) + (ab1904 ? 1462 : 0);
    if (tage < 1 || tage > 2958465) return null;
    return new Date(Date.UTC(1899, 11, 30) + tage * 86400000).toISOString().slice(0, 10);
}
function leseDatum(w, ab1904) {
    if (typeof w === 'number') return { datum: serienDatum(w, ab1904), roh: '' };
    const m = /(\d{1,2})\.\s*(\d{1,2})(?:\.\s*(\d{4}))?/.exec(text(w));
    return { datum: m && m[3] ? `${m[3]}-${zwei(m[2])}-${zwei(m[1])}` : null, teil: m ? [Number(m[2]), Number(m[1])] : null, roh: text(w) };
}
// Jede Zeile gehört ins Jahr der Datei. Tag und Monat bleiben, das falsche Jahr wird ersetzt und vermerkt.
function imJahr(jahr, { datum, teil, roh }, vorher) {
    const [monat, tag] = datum ? datum.split('-').slice(1).map(Number) : teil || [];
    const gueltig = monat >= 1 && monat <= 12 && tag >= 1;
    const neu = gueltig
        ? `${jahr}-${zwei(monat)}-${zwei(Math.min(tag, new Date(Number(jahr), monat, 0).getDate()))}`
        : vorher || `${jahr}-01-01`;
    if (neu === datum) return { datum: neu, hinweis: '' };
    const imExcel = datum && !roh ? datum.split('-').reverse().join('.') : roh || 'leer';
    return { datum: neu, hinweis: `Datum im Excel: ${imExcel}` };
}

// ---------- Konten ----------

// Welche Spalten stehen in Erfolgsrechnung und Bilanz, und in welchem Abschnitt?
function leseBerichte(blaetter) {
    const er = { spalten: new Map(), namen: new Map(), zahlen: {} };
    const bilanz = { spalten: new Map(), namen: new Map(), zahlen: {} };
    Object.entries(blaetter).forEach(([name, blatt]) => {
        const titel = kontoSchluessel(name);
        const ziel = ['er', 'erfolgsrechnung'].includes(titel) ? er : titel === 'bilanz' ? bilanz : null;
        if (!ziel) return;
        const { zeilen, spalten } = groesse(blatt);
        let abschnitt = '';
        for (let z = 1; z <= Math.min(zeilen, 80); z++) {
            let label = '', betrag = null, spalte = null;
            for (let s = 1; s <= Math.min(spalten, 10); s++) {
                const w = wert(blatt, z, s);
                if (typeof w === 'string' && text(w) && !label) label = kontoSchluessel(w);
                if (typeof w === 'number') betrag = rappen(w);
                const bezuege = [...text(zelle(blatt, z, s)?.f).matchAll(/(?:Eingabe|Buchungen)\s*'?!\$?([A-Z]{1,3})\$?3(?!\d)/g)];
                if (bezuege.length === 1) spalte = spaltenNr(bezuege[0][1]);
            }
            if (ziel === er && /^(ertrag|aufwand)$/.test(label)) abschnitt = label === 'ertrag' ? 'Ertrag' : 'Aufwand';
            if (ziel === bilanz && /^umlauf/.test(label)) abschnitt = 'Aktiv';
            if (ziel === bilanz && /^fremd/.test(label)) abschnitt = 'Passiv';
            if (spalte && abschnitt) { ziel.spalten.set(spalte, abschnitt); if (label) ziel.namen.set(label, abschnitt); }
            if (betrag !== null && /^(gewinn|verlust)$/.test(label) && ziel === er) er.zahlen.gewinn = betrag;
            if (betrag !== null && /^total umlauf/.test(label)) bilanz.zahlen.aktiven = betrag;
            if (betrag !== null && /^total fremd/.test(label)) bilanz.zahlen.passiven = betrag;
        }
    });
    return { er, bilanz };
}

// Konten nach Namen. Gleichnamige Spalten sind für Excel dasselbe Konto. typen: wo das Konto zählt; mehrere
// Einträge heissen, dass die Datei nicht eindeutig ist (waehleTypen entscheidet).
function leseKonten(blatt, abSpalte, berichte) {
    const konten = new Map();
    let gruppe = 'Aktiv';
    for (let s = abSpalte; s <= groesse(blatt).spalten; s++) {
        const name = text(wert(blatt, ZEILE_NAME, s));
        if (!name || name === '-') continue;
        const k = kontoSchluessel(name);
        // Die Spalten stehen in fester Reihenfolge: Aktiven, Passiven, Ertrag, Aufwand.
        if (/^(transitorische passiv|hypothek)/.test(k) && gruppe === 'Aktiv') gruppe = 'Passiv';
        else if (/^(verkaufserlöse|mieteinnahmen)/.test(k)) gruppe = 'Ertrag';
        else if (/^(material, waren|anschaffungen)/.test(k)) gruppe = 'Aufwand';
        const bisher = konten.get(k);
        if (!bisher) konten.set(k, { name, gruppe, spalten: [s], eroeffnung: rappen(wert(blatt, ZEILE_EROEFFNUNG, s)) || 0 });
        else bisher.spalten.push(s);
    }
    konten.forEach(k => {
        k.typen = [berichte.er, berichte.bilanz].map(({ spalten }) => k.spalten.map(s => spalten.get(s)).find(Boolean)).filter(Boolean);
        k.imBericht = k.typen.length > 0;
        // Ein Ertrags- oder Aufwandskonto, das in der Erfolgsrechnung fehlt, zählt dort auch im Excel nicht.
        if (!k.imBericht) k.typen = [berichte.er.spalten.size && ['Ertrag', 'Aufwand'].includes(k.gruppe) ? 'Aktiv' : k.gruppe];
    });
    return konten;
}

// Legt fest, wo jedes Konto zählt. Lässt die Datei mehrere Möglichkeiten offen (Konto in beiden Berichten
// oder ohne eigene Spalte), gilt jene, die den Gewinn aus dem Excel ergibt.
function waehleTypen(konten, passt) {
    const offen = [...konten.values()].filter(k => k.typen.length > 1);
    const versuche = Math.min(2 ** offen.length, 64);
    for (let v = 0; v < versuche; v++) {
        konten.forEach(k => { k.typ = k.typen[0]; });
        offen.forEach((k, i) => { k.typ = k.typen[(v >> i) & 1]; });
        if (passt()) return offen;
    }
    konten.forEach(k => { k.typ = k.typen[0]; });
    return offen;
}

// ---------- Datei ----------

// Letzte Zeile, die Excel mitzählt (=SUM(J4:J1998)). Darunter stehen Notizen und Zwischensummen.
function letzteZeile(blatt, abSpalte) {
    const { zeilen, spalten } = groesse(blatt);
    for (let s = abSpalte; s <= spalten; s++) {
        const m = /^SUM\(\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?(\d+)\)$/i.exec(text(zelle(blatt, ZEILE_SALDO, s)?.f));
        if (m) return Math.min(Number(m[1]), zeilen);
    }
    return zeilen;
}

// mappe: { pfad, blaetter, ab1904 }. Liefert { datei, jahr, version, objekte, konten, buchungen, pruefung }
// oder wirft einen Fehler, wenn es keine solche Buchhaltung ist.
export function leseBuchhaltung({ pfad, blaetter, ab1904 = false }) {
    const datei = pfad.split('/').pop();
    const blatt = Object.entries(blaetter).find(([name]) => ['eingabe', 'buchungen'].includes(kontoSchluessel(name)))?.[1];
    if (!blatt) throw new Error('Keine Buchhaltung: Das Blatt «Eingabe» fehlt.');
    let kopf = 0, sKonto = 0;
    for (let z = 1; z <= 15 && !kopf; z++) for (let s = 1; s <= 12; s++) if (text(wert(blatt, z, s)) === 'Konto +') { kopf = z; sKonto = s; break; }
    if (!kopf || sKonto < 3) throw new Error('Keine Buchhaltung: Die Spalte «Konto +» fehlt.');
    const sBetrag = sKonto + 2;
    const mitObjekt = kontoSchluessel(wert(blatt, kopf, sBetrag + 1)) === 'objekt';
    const abSpalte = sBetrag + (mitObjekt ? 2 : 1);
    const titel = text(wert(blatt, 1, 2)) || text(wert(blatt, 1, 1));

    const berichte = leseBerichte(blaetter);
    const konten = leseKonten(blatt, abSpalte, berichte);
    const hinweise = [];

    // 1. Zeilen lesen
    const roh = [];
    let halb = 0;
    for (let z = kopf + 1, ende = letzteZeile(blatt, abSpalte); z <= ende; z++) {
        const betrag = rappen(wert(blatt, z, sBetrag));
        const soll = text(wert(blatt, z, sKonto)), haben = text(wert(blatt, z, sKonto + 1));
        if (betrag === null || (!soll && !haben)) continue;
        if (!soll || !haben) { halb += 1; continue; }
        roh.push({
            nr: text(wert(blatt, z, sKonto - 3)), roh: leseDatum(wert(blatt, z, sKonto - 2), ab1904), text: text(wert(blatt, z, sKonto - 1)),
            soll, haben, betrag, objekt: mitObjekt ? text(wert(blatt, z, sBetrag + 1)) : ''
        });
    }
    if (halb) hinweise.push(`${halb} ${halb === 1 ? 'Zeile hat' : 'Zeilen haben'} nur ein Konto und ${halb === 1 ? 'fehlt' : 'fehlen'} hier.`);

    const jahr = findeJahr(roh.map(b => b.roh), titel, pfad);
    if (!jahr) throw new Error('Das Jahr ist nicht erkennbar.');
    const objektDatei = leseObjekt(datei.replace(/buchhaltung/i, '')).objekt || leseObjekt(titel).objekt;

    // 2. Buchungen aufbauen
    const version = leseVersion(pfad);
    let vorher = '';
    const buchungen = roh.map(b => {
        const { datum, hinweis } = imJahr(jahr, b.roh, vorher);
        vorher = datum;
        const { objekt, x } = leseObjekt(b.objekt);
        [b.soll, b.haben].forEach(name => {
            const k = kontoSchluessel(name);
            if (konten.has(k)) return;
            // Konto ohne eigene Spalte: Der Name kann trotzdem in einem Bericht stehen.
            const typen = [berichte.er.namen.get(k), berichte.bilanz.namen.get(k), 'Aktiv'].filter(Boolean).slice(0, 2);
            konten.set(k, { name, spalten: [], eroeffnung: 0, imBericht: false, typen });
            hinweise.push(`Das Konto «${name}» hat im Excel keine Spalte und fehlt dort in den Summen.`);
        });
        return { nr: b.nr, datum, text: b.text, soll: kontoSchluessel(b.soll), haben: kontoSchluessel(b.haben), betrag: b.betrag, objekt: objekt || objektDatei, x, hinweis };
    });
    if (buchungen.some(b => !b.objekt) || (!buchungen.length && !objektDatei)) throw new Error('Das Objekt (Creart, Couture …) ist nicht erkennbar.');
    const objekte = ARCHIV_OBJEKTE.filter(o => (buchungen.length ? buchungen.some(b => b.objekt === o) : o === objektDatei));

    const falscheDaten = buchungen.filter(b => b.hinweis).length;
    if (falscheDaten) hinweise.push(`${falscheDaten} ${falscheDaten === 1 ? 'Datum passt' : 'Daten passen'} nicht zum Jahr ${jahr}. Das Original steht im Journal bei der Buchung.`);
    buchungen.filter(b => b.soll === b.haben).forEach(b =>
        hinweise.push(`Buchung ${b.nr || b.datum}: Soll und Haben sind beide «${konten.get(b.soll).name}» (CHF ${chf(b.betrag)}). Excel zählt nur eine Seite.`));

    // 3. Nachrechnen, mit demselben Code wie die App
    konten.forEach((k, id) => { if (!k.eroeffnung && !buchungen.some(b => b.soll === id || b.haben === id)) konten.delete(id); });
    const excel = { gewinn: berichte.er.zahlen.gewinn, aktiven: berichte.bilanz.zahlen.aktiven, passiven: berichte.bilanz.zahlen.passiven };
    const gleich = (x, y) => x !== undefined && Math.abs(x - y) <= TOLERANZ;
    const kontenliste = () => [...konten].map(([id, k]) => ({ id, name: k.name, typ: k.typ, eroeffnung: k.eroeffnung }));
    const rechne = () => berechneAbschluss(buchungen, [''], (konto) => konten.get(konto).eroeffnung, kontenliste());
    waehleTypen(konten, () => gleich(excel.gewinn, rechne().gewinn))
        .filter(k => k.imBericht).forEach(k => hinweise.push(`«${k.name}» steht im Excel in der Erfolgsrechnung und in der Bilanz. Hier zählt es als ${k.typ}.`));
    const a = rechne();
    const bilanzOk = gleich(excel.aktiven, a.totalAktiven) && gleich(excel.passiven, a.totalPassiven);
    if (excel.aktiven !== undefined && !bilanzOk) {
        const bilanzKonten = [...a.aktiven, ...a.passiven].filter(k => !konten.get(k.konto).imBericht).map(k => k.name);
        hinweise.push(`Bilanz: Im Excel stehen Aktiven ${chf(excel.aktiven)} und Passiven ${chf(excel.passiven)}, nachgerechnet sind es beidseitig ${chf(a.totalAktiven)}.${bilanzKonten.length ? ` Im Excel-Blatt fehlt: ${bilanzKonten.join(', ')}.` : ''}`);
    }
    const mitX = buchungen.filter(b => b.x).length;

    return {
        datei, pfad, jahr, version, objekte, buchungen, konten: kontenliste(),
        pruefung: { gewinnOk: gleich(excel.gewinn, a.gewinn), bilanzOk, excel, gewinn: a.gewinn, aktiven: a.totalAktiven, passiven: a.totalPassiven, mitX, hinweise }
    };
}
