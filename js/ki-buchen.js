// Speichert Vorschläge der KI, nachdem die Person sie bestätigt hat. Einziger Weg, auf dem Einträge aus
// "KI Assistent" in die Datenbank kommen. Die ID jedes neuen Eintrags steht schon im Vorschlag fest: Ein
// zweiter Klick oder ein neuer Versuch nach einem Abbruch legt deshalb nichts doppelt an.
import { serverTimestamp } from './firestore.js';
import { stapel } from './daten.js';
import { ladeAlle } from './laden.js';
import { KUNDEN, anlegenMitNummer, debitorenFuer, kundeSicherstellen } from './nummern.js';
import { pruefeStand, sammlungenZumSpeichern } from './ki-vorschlaege.js';

const FEHLER = 'Nicht gespeichert. Bitte nochmals versuchen.';
const mitNummer = (v) => v.aktion === 'neu' && ['kunden', 'debitoren'].includes(v.bereich);

function aktionenFuer(v, daten) {
    const { aktion, sammlung, id } = v;
    if (aktion === 'neu') return [{ art: 'setzen', sammlung, id, daten: { ...v.daten, erstellt_am: serverTimestamp() } }];
    if (aktion === 'loeschen') return [{ art: 'loeschen', sammlung, id }];
    if (aktion === 'setzen') return [{ art: 'setzen', sammlung, id, daten: v.daten }];
    // Ältere Debitoren haben die Mahnstufe nur im Text der Bemerkungen: wie im Formular immer mitspeichern.
    const zusatz = sammlung === 'debitoren' ? { mahnstufe: v.vorher.mahnstufe, aktualisiert_am: serverTimestamp() } : {};
    const geaendert = { art: 'aendern', sammlung, id, daten: { ...zusatz, ...v.daten } };
    if (aktion === 'aendern') return [geaendert];
    // Zusammenführen wie in der Adressliste: Rechnungen umhängen, doppelte Einträge löschen.
    const weg = v.doppelte.map(k => k.id);
    const kunde_nummer = daten.kunden_adressen.find(k => k.id === id).kundennummer || '';
    return [
        geaendert,
        ...daten.debitoren.filter(d => weg.includes(d.kunde_id)).map(d => ({ art: 'aendern', sammlung: 'debitoren', id: d.id, daten: { kunde_id: id, kunde_nummer } })),
        ...weg.map(k => ({ art: 'loeschen', sammlung, id: k }))
    ];
}

async function legeMitNummerAn(v, daten) {
    if (v.bereich === 'kunden') {
        const { nummer } = await anlegenMitNummer(KUNDEN, v.daten, daten.kunden_adressen, v.id);
        daten.kunden_adressen.push({ id: v.id, ...v.daten, kundennummer: nummer });
        return;
    }
    const kunde = await kundeSicherstellen(v.daten, daten.kunden_adressen, v.daten.kunde_id);
    if (kunde.created_customer) daten.kunden_adressen.push({ ...v.daten, id: kunde.kunde_id, kundennummer: kunde.kunde_nummer });
    const { nummer } = await anlegenMitNummer(debitorenFuer(v.daten.rechnungsdatum.slice(0, 4)), { ...v.daten, ...kunde, aktualisiert_am: serverTimestamp() }, daten.debitoren, v.id);
    daten.debitoren.push({ id: v.id, ...v.daten, debitor_id: nummer });
}

// Liefert je Vorschlag { nr, status: 'gespeichert' | 'fehler', meldung }. Einträge ohne laufende Nummer
// werden gemeinsam gespeichert: alle oder keiner. Kunden kommen vor Rechnungen, damit diese sie finden.
export async function speichereVorschlaege(vorschlaege) {
    const geladen = await ladeAlle(sammlungenZumSpeichern(vorschlaege));
    const daten = Object.fromEntries(Object.entries(geladen).map(([name, liste]) => [name, [...liste]]));
    const ergebnis = new Map(), melde = (v, status, meldung = '') => ergebnis.set(v.nr, { nr: v.nr, status, meldung });
    const bereit = vorschlaege.filter(v => {
        const { schon, fehler } = pruefeStand(v, daten);
        if (schon) melde(v, 'gespeichert');
        else if (fehler) melde(v, 'fehler', fehler);
        return !schon && !fehler;
    });

    const gemeinsam = bereit.filter(v => !mitNummer(v));
    if (gemeinsam.length) {
        try {
            await stapel(gemeinsam.flatMap(v => aktionenFuer(v, daten)));
            gemeinsam.forEach(v => melde(v, 'gespeichert'));
        } catch (e) {
            console.error(e);
            gemeinsam.forEach(v => melde(v, 'fehler', FEHLER));
        }
    }
    const einzeln = bereit.filter(mitNummer).sort((a, b) => (a.bereich === 'kunden' ? 0 : 1) - (b.bereich === 'kunden' ? 0 : 1));
    for (const v of einzeln) {
        try {
            await legeMitNummerAn(v, daten);
            melde(v, 'gespeichert');
        } catch (e) {
            console.error(e);
            melde(v, 'fehler', FEHLER);
        }
    }
    return vorschlaege.map(v => ergebnis.get(v.nr));
}
