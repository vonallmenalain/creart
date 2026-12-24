// Archivjahre aus den alten Excel-Dateien (vor ERSTES_JAHR), nur zum Ansehen.
// Reine Funktionen (tests/archiv.test.mjs). Jede Excel-Datei ist ein Dokument der Sammlung "archiv".
// Von einem Jahr kann es zwei Versionen geben: "buchhaltung" (mit den X-Buchungen) und "abschluss"
// (Schlussversion). Welche Datei welches Objekt liefert, entscheidet baueArchivJahr.
import { ERSTES_JAHR } from './config.js';
import { ARCHIV_OBJEKTE, leseObjekt } from './archiv-lesen.js';

export const ARCHIV = 'archiv';
export const istArchivJahr = (jahr) => Number(jahr) > 0 && Number(jahr) < ERSTES_JAHR;
export const archivJahre = (dokumente) => [...new Set(dokumente.map(d => d.jahr))].sort().reverse();
const TYPEN = ['Aktiv', 'Passiv', 'Ertrag', 'Aufwand'];

// ---------- Speichern ----------

// Der Inhalt steht als ein Text im Dokument: So lädt die App viele Jahre schnell und liest nur das gewählte.
export function packe({ jahr, version, objekte, datei, konten, buchungen, pruefung }) {
    const stelle = new Map(konten.map((k, i) => [k.id, i]));
    return {
        id: `${jahr}_${version}_${objekte.join('-')}`,
        daten: {
            jahr, version, objekte, datei, anzahl: buchungen.length, gewinn: pruefung.gewinn,
            inhalt: JSON.stringify({
                konten: konten.map(k => [k.name, k.typ, k.eroeffnung]),
                buchungen: buchungen.map(b => [b.datum, b.text, stelle.get(b.soll), stelle.get(b.haben), b.betrag, objekte.indexOf(b.objekt), b.x ? 1 : 0, b.nr, b.hinweis])
            })
        }
    };
}

export const ueberschneidet = (a, b) => a.jahr === b.jahr && a.version === b.version && a.objekte.some(o => b.objekte.includes(o));

// ---------- Jahr zusammensetzen ----------

// Eröffnungssalden je Objekt. Führt eine Datei mehrere Objekte oder wurde sie für ein weiteres Objekt kopiert
// (gleiche Eröffnung in beiden), entscheidet der Kontoname ("Bankkonto Couture"), sonst das erste Objekt.
function verteileEroeffnung(quellen) {
    const gruppen = new Map();
    quellen.forEach(q => {
        const eroeffnung = q.konten.filter(k => k.eroeffnung);
        if (eroeffnung.length === 0) return;
        const merkmal = JSON.stringify(eroeffnung.map(k => [k.id, k.eroeffnung]));
        const gruppe = gruppen.get(merkmal) || { eroeffnung, objekte: [] };
        gruppe.objekte.push(...q.objekte);
        gruppen.set(merkmal, gruppe);
    });
    const salden = new Map();
    gruppen.forEach(({ eroeffnung, objekte }) => eroeffnung.forEach(k => {
        const imNamen = leseObjekt(k.name).objekt;
        const schluessel = `${k.id}|${objekte.includes(imNamen) ? imNamen : objekte[0]}`;
        salden.set(schluessel, (salden.get(schluessel) || 0) + k.eroeffnung);
    }));
    return salden;
}

// Liefert null, wenn es für das Jahr keine Dateien gibt, sonst:
//   konten      [{ id, name, typ }]
//   zeilen      Buchungen im Format der App. intern_only = X-Buchung, die im Abschluss nicht zählt.
//               x = im Excel als X bezeichnet
//   startsaldo  (kontoId, objekt) => Rappen
//   objekte     vorhandene Objekte
//   ersatz      Objekte, die es in der gewünschten Version nicht gibt und die aus der anderen stammen
export function baueArchivJahr(dokumente, jahr, abschluss = false) {
    const vomJahr = dokumente.filter(d => d.jahr === String(jahr));
    if (vomJahr.length === 0) return null;
    const gewuenscht = abschluss ? 'abschluss' : 'buchhaltung';
    const objekte = ARCHIV_OBJEKTE.filter(o => vomJahr.some(d => d.objekte.includes(o)));
    const ersatz = [];
    const jeDokument = new Map();
    objekte.forEach(o => {
        const passend = vomJahr.filter(d => d.objekte.includes(o));
        const dok = passend.find(d => d.version === gewuenscht) || passend[0];
        if (dok.version !== gewuenscht) ersatz.push(o);
        jeDokument.set(dok, [...(jeDokument.get(dok) || []), o]);
    });

    const konten = new Map();
    const zeilen = [];
    const quellen = [...jeDokument].map(([dok, seine]) => {
        const inhalt = JSON.parse(dok.inhalt);
        const eigene = inhalt.konten.map(([name, typ, eroeffnung]) => {
            const id = `${typ}|${name.toLowerCase()}`;
            if (!konten.has(id)) konten.set(id, { id, name, typ });
            return { id, name, eroeffnung };
        });
        inhalt.buchungen.forEach(([datum, text, soll, haben, betrag, objekt, x, nr, hinweis], i) => {
            const name = dok.objekte[objekt];
            if (!seine.includes(name)) return;
            zeilen.push({
                id: `${dok.id}#${i}`, datum_eingabe: datum, text, soll: eigene[soll].id, haben: eigene[haben].id, betrag, objekt: name,
                intern_only: !!x && dok.version === 'buchhaltung', x: !!x, nr, hinweis
            });
        });
        return { konten: eigene, objekte: seine };
    });
    const salden = verteileEroeffnung(quellen);
    return {
        jahr: String(jahr), abschluss, objekte, ersatz, zeilen,
        konten: [...konten.values()].sort((a, b) => TYPEN.indexOf(a.typ) - TYPEN.indexOf(b.typ)),
        startsaldo: (konto, objekt) => salden.get(`${konto}|${objekt}`) || 0
    };
}

// ---------- Anzeige ----------

// Woher die Zahlen stammen, z.B. "Gezeigt wird die Abschlussversion. Für Photographic gibt es …".
export function beschreibeQuelle(stand) {
    const gezeigt = stand.abschluss ? 'Gezeigt wird die Abschlussversion. ' : 'Gezeigt wird die normale Version. ';
    return ((stand.ersatz.length < stand.objekte.length ? gezeigt : '') + beschreibeErsatz(stand)).trim();
}
// Nur der Hinweis auf Objekte, die es in der gewählten Version nicht gibt.
export function beschreibeErsatz({ abschluss, objekte, ersatz }) {
    if (ersatz.length === 0) return '';
    const fuer = ersatz.length === objekte.length ? 'Für dieses Jahr' : `Für ${ersatz.join(', ')}`;
    return abschluss ? `${fuer} gibt es keine Abschlussversion, gezeigt wird die normale Version ohne X-Buchungen.` : `${fuer} gibt es nur die Abschlussversion.`;
}

// Fügt die Archivjahre in eine Jahresauswahl ein und behält die Auswahl.
export function ergaenzeArchivJahre(select, jahre) {
    const gewaehlt = select.value;
    select.querySelector('optgroup')?.remove();
    if (jahre.length) {
        const gruppe = document.createElement('optgroup');
        gruppe.label = 'Archiv (Excel)';
        gruppe.append(...jahre.map(j => new Option(j, j)));
        select.append(gruppe);
    }
    if ([...select.options].some(o => o.value === gewaehlt)) select.value = gewaehlt;
}
