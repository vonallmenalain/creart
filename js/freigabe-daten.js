// Erstellt den Auszug für eine Freigabe. Reine Funktionen (tests/freigabe-daten.test.mjs).
// Der Auszug enthält ausschliesslich, was freigegeben ist: Ausgeblendete Buchungen und nicht
// gewählte Bereiche verlassen das Gerät nie, sie werden nicht erst in der Ansicht versteckt.
import { kontenplan } from './config.js';
import { kontoMap, teileBuchungen, filtereMarkierte, berechneAbschluss } from './abschluss.js';
import { baueArchivJahr, istArchivJahr } from './archiv.js';

// Bereiche in der Reihenfolge der Ansicht. sammlung: zusätzlich nötige Daten.
export const BEREICHE = [
    { id: 'er', name: 'Erfolgsrechnung', gruppe: 'Buchhaltung' },
    { id: 'bilanz', name: 'Bilanz', gruppe: 'Buchhaltung' },
    { id: 'journal', name: 'Journal', gruppe: 'Buchhaltung' },
    { id: 'kontenplan', name: 'Kontenplan', gruppe: 'Buchhaltung' },
    { id: 'verkaeufe', name: 'Verkäufe & Events', gruppe: 'Verwaltung', sammlung: 'verkaeufe_events' },
    { id: 'debitoren', name: 'Debitoren', gruppe: 'Verwaltung', sammlung: 'debitoren', mitNamen: true },
    { id: 'ferienwohnung', name: 'Ferienwohnung', gruppe: 'Verwaltung', sammlung: 'ferienwohnung_buchungen', mitNamen: true }
];
const BUCHHALTUNG = ['er', 'bilanz', 'journal'];

const zahl = (wert) => (Number.isFinite(Number(wert)) ? Math.round(Number(wert)) : 0);
const text = (wert) => String(wert ?? '').trim();
const inZeitraum = (datum, { von, bis }) => !!datum && datum >= von && datum <= bis;

// auswahl: { titel, von, bis, objekte: [], bereiche: [], intern, privat, nachverfolgung,
//            markierungen, namen, hinweis, abschluss }
//          In Archivjahren (js/archiv.js) steht intern für die X-Buchungen und abschluss für die Schlussversion.
// daten:   { buchungen, eroeffnungsbilanz, verkaeufe_events, debitoren, ferienwohnung_buchungen, archiv }
export function erstelleAuszug(auswahl, daten, jetzt = new Date()) {
    const jahr = auswahl.von.slice(0, 4);
    if (auswahl.bis.slice(0, 4) !== jahr) throw new Error('Der Zeitraum muss innerhalb eines Jahres liegen.');
    const bereiche = BEREICHE.map(b => b.id).filter(id => auswahl.bereiche.includes(id));
    const archiv = istArchivJahr(jahr) ? baueArchivJahr(daten.archiv, jahr, auswahl.abschluss) : null;
    if (istArchivJahr(jahr) && !archiv) throw new Error(`Für ${jahr} sind keine Excel-Dateien im Archiv.`);
    const konten = archiv ? archiv.konten : kontenplan;
    const auszug = {
        titel: text(auswahl.titel), von: auswahl.von, bis: auswahl.bis, stand: jetzt.toISOString(), bereiche
    };

    if (bereiche.some(id => BUCHHALTUNG.includes(id))) {
        auszug.objekte = [...auswahl.objekte];
        if (archiv) auszug.quelle = `Excel-${archiv.abschluss ? 'Abschluss' : 'Buchhaltung'} ${jahr}`;
        const alle = (archiv ? archiv.zeilen : teileBuchungen(daten.buchungen, jahr))
            .filter(b => auswahl.objekte.includes(b.objekt) && inZeitraum(b.datum_eingabe, auswahl));
        const zeilen = filtereMarkierte(alle, archiv ? { intern: !archiv.abschluss && auswahl.intern } : auswahl, konten);
        if (auswahl.hinweis) {
            const sichtbar = new Set(zeilen);
            auszug.ausgeblendet = new Set(alle.filter(b => !sichtbar.has(b)).map(b => b.id)).size;
        }

        const startsaldo = (konto, objekt) => {
            const eintrag = daten.eroeffnungsbilanz.find(e => e.id === `${jahr}_${konto}_${objekt}`);
            return Number.isFinite(eintrag?.betrag) ? eintrag.betrag : 0;
        };
        const { probleme, ...a } = berechneAbschluss(zeilen, auswahl.objekte, archiv ? archiv.startsaldo : startsaldo, konten);
        if (bereiche.includes('er')) {
            auszug.er = { ertrag: a.ertrag, aufwand: a.aufwand, totalErtrag: a.totalErtrag, totalAufwand: a.totalAufwand, gewinn: a.gewinn };
        }
        if (bereiche.includes('bilanz')) {
            auszug.bilanz = {
                aktiven: a.aktiven, passiven: a.passiven, eroeffnungssaldo: a.eroeffnungssaldo, gewinn: a.gewinn,
                totalAktiven: a.totalAktiven, totalPassiven: a.totalPassiven, differenz: a.differenz
            };
        }
        if (bereiche.includes('journal')) {
            auszug.journal = (auswahl.markierungen ? zeilen : fasseTeileZusammen(zeilen))
                .sort((x, y) => x.datum_eingabe.localeCompare(y.datum_eingabe))
                .map(b => ({
                    datum: b.datum_eingabe, objekt: text(b.objekt), unterobjekt: text(b.unterobjekt), text: `${text(b.text)}${b.hinweis ? ` (${b.hinweis})` : ''}`,
                    soll: kontoText(b.soll, archiv), haben: kontoText(b.haben, archiv), betrag: zahl(b.betrag),
                    ...(auswahl.markierungen ? { marken: markenVon(b) } : {})
                }));
        }
    }
    if (bereiche.includes('kontenplan')) auszug.kontenplan = konten.map(({ id, name, typ }) => ({ id: archiv ? '' : id, name, typ }));

    if (bereiche.includes('verkaeufe')) {
        auszug.verkaeufe = daten.verkaeufe_events
            .filter(v => inZeitraum(v.datum, auswahl))
            .sort((x, y) => x.datum.localeCompare(y.datum))
            .map(v => {
                const produkte = (v.produkte || []).map(p => ({ name: text(p.name), anzahl: Number(p.anzahl) || 0, betrag: zahl(p.betrag_rappen) }));
                return {
                    datum: v.datum, name: text(v.event_name || v.typ), ort: text(v.ort), produkte,
                    anzahl: produkte.reduce((s, p) => s + p.anzahl, 0), betrag: produkte.reduce((s, p) => s + p.betrag, 0)
                };
            });
    }
    if (bereiche.includes('debitoren')) {
        auszug.debitoren = daten.debitoren
            .filter(d => inZeitraum(d.rechnungsdatum, auswahl))
            .sort((x, y) => String(x.nummer || '').localeCompare(String(y.nummer || ''), 'de-CH', { numeric: true }))
            .map(d => ({
                nummer: text(d.nummer), datum: d.rechnungsdatum, betrag: zahl(d.betrag_rappen),
                bezahlt: text(d.bezahlt_status) || 'Nein', bezahltAm: text(d.bezahlt_am), mahnstufe: zahl(d.mahnstufe),
                ...(auswahl.namen ? { name: `${text(d.vorname)} ${text(d.nachname)}`.trim(), ort: text(d.ort) } : {})
            }));
    }
    if (bereiche.includes('ferienwohnung')) {
        // Wie in der Verwaltung: Aufenthalte, die den Zeitraum berühren.
        auszug.ferienwohnung = daten.ferienwohnung_buchungen
            .filter(f => f.datum_von && (f.datum_bis || f.datum_von) >= auswahl.von && f.datum_von <= auswahl.bis)
            .sort((x, y) => x.datum_von.localeCompare(y.datum_von))
            .map(f => ({
                objekt: text(f.objekt), von: f.datum_von, bis: text(f.datum_bis), preis: zahl(f.preis_rappen), netto: zahl(f.netto_rappen),
                reinigung: zahl(f.reinigung_rappen), kurtaxe: zahl(f.kurtaxe_rappen), bezahlt: text(f.bezahlt) || 'Nein',
                ...(auswahl.namen ? { name: text(f.name) } : {})
            }));
    }
    return auszug;
}

// Eine teils private Buchung besteht intern aus mehreren Teilen. Ohne Markierungen gehören sie in eine
// Zeile, sonst wäre die Aufteilung an doppelten Einträgen erkennbar.
function fasseTeileZusammen(zeilen) {
    const jeBuchung = new Map();
    zeilen.forEach(z => {
        const bisher = jeBuchung.get(z.id);
        jeBuchung.set(z.id, bisher ? { ...bisher, betrag: bisher.betrag + z.betrag } : z);
    });
    return [...jeBuchung.values()];
}
function kontoText(id, archiv) {
    if (archiv) return archiv.konten.find(k => k.id === id)?.name || '';   // Konten im Archiv haben keine Nummer
    const konto = kontoMap.get(id);
    return konto ? `${id} ${konto.name}` : text(id);
}
function markenVon(b) {
    return [b.x && 'X', b.intern_only && !b.x && 'Intern', b.privat && 'Privat', b.nachverfolgung && 'Nachverfolgung'].filter(Boolean);
}

// Kurze Beschreibung für Liste und Bestätigung, z.B. "Erfolgsrechnung, Bilanz · ohne Intern".
export function beschreibeAuswahl(auswahl) {
    const namen = BEREICHE.filter(b => auswahl.bereiche.includes(b.id)).map(b => b.name).join(', ');
    if (!auswahl.bereiche.some(id => BUCHHALTUNG.includes(id))) return namen;
    const jahr = auswahl.von?.slice(0, 4);
    if (istArchivJahr(jahr)) {
        return `${namen} · ${auswahl.objekte.join(', ')} · Excel-${auswahl.abschluss ? 'Abschluss' : `Buchhaltung ${auswahl.intern ? 'mit' : 'ohne'} X`} ${jahr}`;
    }
    const ohne = [['intern', 'Intern'], ['privat', 'Privat'], ['nachverfolgung', 'Nachverfolgung']].filter(([k]) => !auswahl[k]).map(([, n]) => n);
    return `${namen} · ${auswahl.objekte.join(', ')}${ohne.length ? ` · ohne ${ohne.join(', ')}` : ''}`;
}
