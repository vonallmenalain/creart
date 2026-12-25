// Einträge, die die KI vorbereitet. Reine Funktionen (tests/ki-vorschlaege.test.mjs).
// Die KI speichert nie selbst: Ein Aufruf ergibt geprüfte Vorschläge, die die Seite zeigt (js/ki-karte.js).
// Erst der Klick der Person speichert sie (js/ki-buchen.js). Es gelten dieselben Regeln wie in den
// Formularen (js/eintraege.js). Gespeicherte Adressen, Telefonnummern, E-Mail-Adressen und Bemerkungen
// zu Personen ergänzt der Browser hier selbst, in den Antworten an die KI kommen sie nicht vor.
import { kontenplan, objekte, unterobjekte, produkte, ERSTES_JAHR } from './config.js';
import {
    BEZAHLT_STATUS, DEBITOR_ONLINE, findeKunde, istBezahlt, kundenName, mahnstufeVon, mitNummer, naechsteRechnungsnummer,
    pruefeAufenthalt, pruefeBuchung, pruefeDebitor, pruefeVerkauf
} from './eintraege.js';
import { datum, pruefeEingabe, werkzeug } from './ki-werkzeuge.js';
import { formatCHF, formatDatumCH } from './utils.js';

const MAX_EINTRAEGE = 15;   // pro Aufruf, damit eine Antwort sicher fertig wird
const wohnungen = unterobjekte.Ferienwohnung;
const kontoName = new Map(kontenplan.map(k => [k.id, `${k.id} ${k.name}`]));

// ---------- Felder ----------
// angabe: Name bei der KI, feld: Name in der Datenbank, name: Beschriftung, art: Darstellung und Umrechnung

const F = (angabe, feld, name, art, schema) => ({ angabe, feld, name, art, schema });
const text = (description) => ({ type: 'string', description });
const auswahl = (werte, description) => ({ type: 'string', enum: werte, ...(description ? { description } : {}) });
const zahl = (description) => ({ type: 'number', description });
const ganz = (minimum, maximum, description) => ({ type: 'integer', minimum, maximum, description });
const ja = (description) => ({ type: 'boolean', description });
const ERGAENZEN = 'Text, der an die bestehenden Bemerkungen angehängt wird. Bei Änderungen immer das hier verwenden, ausser jemand will die Bemerkungen ausdrücklich ersetzen.';

const BEREICHE = {
    buchungen: {
        werkzeug: 'buchungen_vorbereiten', sammlung: 'buchungen', einzahl: 'Buchung', mehrzahl: 'Buchungen', lesen: ['buchungen'],
        beschreibung: 'Buchungen im Journal vorbereiten: neu, ändern oder löschen.',
        felder: [
            F('datum', 'datum_eingabe', 'Datum', 'datum', datum(`Buchungsdatum JJJJ-MM-TT, ab ${ERSTES_JAHR}-01-01.`)),
            F('text', 'text', 'Text', 'text', text('Buchungstext, kurz und im Stil der bisherigen Buchungen.')),
            F('betrag_chf', 'betrag', 'Betrag', 'chf', zahl('Betrag in CHF.')),
            F('soll', 'soll', 'Soll', 'konto', auswahl([...kontoName.keys()], 'Nummer des Soll-Kontos.')),
            F('haben', 'haben', 'Haben', 'konto', auswahl([...kontoName.keys()], 'Nummer des Haben-Kontos.')),
            F('objekt', 'objekt', 'Objekt', 'text', auswahl(objekte)),
            F('unterobjekt', 'unterobjekt', 'Unterobjekt', 'text', auswahl(['', ...wohnungen], 'Nur beim Objekt Ferienwohnung.')),
            F('intern', 'intern_only', 'Intern', 'ja', ja('Markierung «Intern».')),
            F('anteil_intern_chf', 'anteil_intern', 'Anteil intern', 'chf', zahl('Nur wenn ein Teil des Betrags intern ist.')),
            F('privat', 'privat', 'Privat', 'ja', ja('Markierung «Privat».')),
            F('anteil_privat_chf', 'anteil_privat', 'Anteil privat', 'chf', zahl('Nur wenn ein Teil des Betrags privat ist.')),
            F('nachverfolgung', 'nachverfolgung', 'Nachverfolgung', 'ja', ja('Markierung für Buchungen, die man nochmals anschauen will.'))
        ],
        pflicht: ['datum', 'text', 'betrag_chf', 'soll', 'haben', 'objekt'],
        leer: { datum_eingabe: '', text: '', betrag: 0, soll: '', haben: '', objekt: '', unterobjekt: '', intern_only: false, anteil_intern: 0, privat: false, anteil_privat: 0, nachverfolgung: false },
        imKopf: ['datum_eingabe', 'text', 'betrag'],
        kopf: (d) => `${formatDatumCH(d.datum_eingabe)} · ${d.text}`, betrag: (d) => d.betrag,
        ergaenze(d, gegeben) {
            if (gegeben.anteil_intern > 0 && gegeben.intern_only === undefined) d.intern_only = true;
            if (gegeben.anteil_privat > 0 && gegeben.privat === undefined) d.privat = true;
            if (!d.intern_only) d.anteil_intern = 0;
            if (!d.privat) d.anteil_privat = 0;
            if (gegeben.unterobjekt === undefined && !(unterobjekte[d.objekt] || []).includes(d.unterobjekt)) d.unterobjekt = '';
        },
        pruefe: (d, { heute }) => jahrFehler(d.datum_eingabe, heute) || pruefeBuchung(d)
            || (d.unterobjekt && !(unterobjekte[d.objekt] || []).includes(d.unterobjekt) ? `Das Unterobjekt «${d.unterobjekt}» gibt es bei ${d.objekt} nicht.` : ''),
        hinweise: (d, { daten }, id) => daten.buchungen
            .filter(b => b.id !== id && b.datum_eingabe === d.datum_eingabe && b.betrag === d.betrag && b.soll === d.soll && b.haben === d.haben).slice(0, 1)
            .map(b => `Eine Buchung mit gleichem Datum, Betrag und Konten gibt es schon: «${b.text}».`)
    },
    debitoren: {
        werkzeug: 'debitoren_vorbereiten', sammlung: 'debitoren', einzahl: 'Debitor', mehrzahl: 'Debitoren', lesen: ['debitoren', 'kunden_adressen'],
        beschreibung: 'Rechnungen an Kundinnen und Kunden vorbereiten: neu, ändern (z.B. bezahlt oder gemahnt) oder löschen. Gibt es die Person schon, vorher mit kunden_suchen die kunde_id holen: Die App füllt dann Name und Adresse aus. Sonst legt sie beim Speichern automatisch einen neuen Kunden an, dafür braucht es kein kunden_vorbereiten.',
        felder: [
            F('rechnungsnummer', 'nummer', 'Rechnungsnummer', 'text', text('Weglassen, damit die App die nächste freie Nummer JJJJ-NNN nimmt.')),
            F('datum', 'rechnungsdatum', 'Rechnungsdatum', 'datum', datum('Rechnungsdatum JJJJ-MM-TT.')),
            F('vorname', 'vorname', 'Vorname', 'text', text('Nur ohne kunde_id.')),
            F('nachname', 'nachname', 'Nachname', 'text', text('Nur ohne kunde_id.')),
            F('strasse', 'strasse', 'Strasse', 'text', text('Strasse und Nummer.')),
            F('plz', 'plz', 'PLZ', 'text', text('Postleitzahl.')),
            F('ort', 'ort', 'Ort', 'text', text('Wohnort.')),
            F('betrag_chf', 'betrag_rappen', 'Betrag', 'chf', zahl('Rechnungsbetrag in CHF.')),
            F('produkte', 'produkte', 'Produkte', 'text', text('Was bestellt wurde, freier Text.')),
            F('online', 'online', 'Online', 'liste', { type: 'array', items: auswahl(DEBITOR_ONLINE), description: 'Kürzel, woher die Bestellung kam.' }),
            F('bezahlt', 'bezahlt_status', 'Bezahlt', 'text', auswahl(BEZAHLT_STATUS)),
            F('bezahlt_am', 'bezahlt_am', 'Bezahlt am', 'datum', datum('Tag der Zahlung. Ohne Angabe heute.')),
            F('mahnstufe', 'mahnstufe', 'Mahnstufe', 'mahnstufe', ganz(0, 3, '0: keine Mahnung.')),
            F('gemahnt_am', 'gemahnt_am', 'Gemahnt am', 'datum', datum('Tag der letzten Mahnung. Ohne Angabe heute.')),
            F('bemerkungen', 'mahnung', 'Bemerkungen', 'text', text('Ersetzt die Bemerkungen.'))
        ],
        verdeckt: ['kunde_id', 'kunde_nummer'],
        zusatz: { kunde_id: text('id aus kunden_suchen.'), bemerkungen_ergaenzen: text(ERGAENZEN) }, ergaenzen: { bemerkungen_ergaenzen: 'mahnung' },
        pflicht: ['datum', 'betrag_chf'],
        leer: {
            nummer: '', rechnungsdatum: '', vorname: '', nachname: '', strasse: '', plz: '', ort: '', betrag_rappen: 0, produkte: '', online: [], bezahlt_status: 'Nein',
            bezahlt_am: '', mahnstufe: 0, gemahnt_am: '', mahnung: '', kunde_id: '', kunde_nummer: ''
        },
        lese: (doc) => ({ mahnstufe: mahnstufeVon(doc), online: Array.isArray(doc.online) ? doc.online : [doc.online].filter(Boolean) }),
        imKopf: ['nummer', 'vorname', 'nachname', 'betrag_rappen'],
        kopf: (d) => `${d.nummer || 'ohne Nummer'} · ${kundenName(d)}`, betrag: (d) => d.betrag_rappen,
        ergaenze(d, gegeben, { heute, daten, offene, neu }) {
            // Andere Person als im bisherigen Vorschlag: Deren Adresse gehört nicht dazu.
            if (neu && !gegeben.kunde_id && d.kunde_id && (gegeben.vorname !== undefined || gegeben.nachname !== undefined)) {
                Object.assign(d, { kunde_id: '', kunde_nummer: '', strasse: gegeben.strasse ?? '', plz: gegeben.plz ?? '', ort: gegeben.ort ?? '' });
            }
            const kunde = gegeben.kunde_id ? daten.kunden_adressen.find(k => k.id === gegeben.kunde_id) : neu && !d.kunde_id ? findeKunde(daten.kunden_adressen, d) : null;
            if (gegeben.kunde_id && !kunde) return 'Diese kunde_id gibt es nicht. Bitte zuerst mit kunden_suchen nachsehen.';
            if (kunde) {
                ['vorname', 'nachname', 'strasse', 'plz', 'ort'].forEach(f => { if (gegeben[f] === undefined) d[f] = kunde[f] || ''; });
                d.kunde_id = kunde.id;
                d.kunde_nummer = kunde.kundennummer || '';
            }
            if (gegeben.bezahlt_am && !istBezahlt(d)) return '«bezahlt_am» geht nur zusammen mit «bezahlt».';
            if (gegeben.gemahnt_am && !d.mahnstufe) return '«gemahnt_am» geht nur zusammen mit «mahnstufe».';
            if (!istBezahlt(d)) d.bezahlt_am = '';
            else if (gegeben.bezahlt_status && !d.bezahlt_am) d.bezahlt_am = heute;
            if (!d.mahnstufe) d.gemahnt_am = '';
            else if (gegeben.mahnstufe && !gegeben.gemahnt_am) d.gemahnt_am = heute;
            if (neu && gegeben.nummer === undefined && !d.nummer) {
                d.nummer = naechsteRechnungsnummer([...daten.debitoren, ...offene.filter(v => v.bereich === 'debitoren' && v.aktion === 'neu').map(v => v.daten)], d.rechnungsdatum.slice(0, 4));
            }
            return '';
        },
        pruefe: (d, { neu }) => pruefeDebitor(d) || (neu && !d.nachname && !d.vorname ? 'Der Name der Kundin oder des Kunden fehlt.' : ''),
        hinweise(d, { daten, neu, heute, gegeben }, id) {
            const doppelt = d.nummer && mitNummer(daten.debitoren, d.nummer, id);
            const gleicherName = neu && !d.kunde_id && daten.kunden_adressen.find(k => gleicheWorte(kundenName(k), kundenName(d)));
            return [
                doppelt && `Die Rechnungsnummer ${d.nummer} gibt es schon bei ${kundenName(doppelt)} (${formatDatumCH(doppelt.rechnungsdatum)}, CHF ${formatCHF(doppelt.betrag_rappen)}).`,
                neu && !d.kunde_id && `Neuer Kunde: ${kundenName(d)} wird beim Speichern in der Adressliste angelegt.`,
                gegeben?.bezahlt_am && d.bezahlt_am > heute && `Der Tag der Zahlung (${formatDatumCH(d.bezahlt_am)}) liegt in der Zukunft.`,
                gegeben?.bezahlt_am && d.bezahlt_am < d.rechnungsdatum && `Die Zahlung (${formatDatumCH(d.bezahlt_am)}) liegt vor dem Rechnungsdatum (${formatDatumCH(d.rechnungsdatum)}). Gehört sie zu dieser Rechnung?`,
                gleicherName && `Diesen Namen gibt es schon in der Adressliste: ${[gleicherName.kundennummer, kundenName(gleicherName), gleicherName.ort].filter(Boolean).join(', ')}.`
            ].filter(Boolean);
        }
    },
    kunden: {
        werkzeug: 'kunden_vorbereiten', sammlung: 'kunden_adressen', einzahl: 'Kunde', mehrzahl: 'Kunden', lesen: ['kunden_adressen', 'debitoren'],
        beschreibung: 'Einträge der Adressliste vorbereiten: neu, ändern, löschen oder doppelte zusammenführen. Vorher mit kunden_suchen nachsehen, ob es die Person schon gibt.',
        aktionen: ['neu', 'aendern', 'loeschen', 'zusammenfuehren'],
        felder: [
            F('vorname', 'vorname', 'Vorname', 'text', text('Vorname.')),
            F('nachname', 'nachname', 'Nachname', 'text', text('Nachname.')),
            F('strasse', 'strasse', 'Strasse', 'text', text('Strasse und Nummer.')),
            F('plz', 'plz', 'PLZ', 'text', text('Postleitzahl.')),
            F('ort', 'ort', 'Ort', 'text', text('Wohnort.')),
            F('bemerkungen', 'produkte', 'Produkte / Infofeld', 'text', text('Freies Infofeld. Ersetzt den bisherigen Text.'))
        ],
        zusatz: {
            bemerkungen_ergaenzen: text(ERGAENZEN),
            doppelte_ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10, description: 'Nur beim Zusammenführen: ids der doppelten Einträge. Sie werden gelöscht, ihre Rechnungen gehören danach zum Eintrag «id».' }
        },
        ergaenzen: { bemerkungen_ergaenzen: 'produkte' },
        pflicht: [], leer: { vorname: '', nachname: '', strasse: '', plz: '', ort: '', produkte: '' }, imKopf: ['vorname', 'nachname'],
        kopf: (d) => [kundenName(d), d.ort].filter(Boolean).join(', '),
        pruefe: (d) => (!d.vorname && !d.nachname ? 'Der Name fehlt.' : ''),
        hinweise(d, { daten, neu, aktion }, id) {
            const gleich = neu && daten.kunden_adressen.find(k => gleicheWorte(kundenName(k), kundenName(d)));
            const rechnungen = aktion === 'loeschen' ? daten.debitoren.filter(x => x.kunde_id === id).length : 0;
            return [
                gleich && `Diesen Namen gibt es schon: ${[gleich.kundennummer, kundenName(gleich), gleich.ort].filter(Boolean).join(', ')}.`,
                rechnungen && `Mit diesem Kunden ${rechnungen === 1 ? 'ist 1 Rechnung' : `sind ${rechnungen} Rechnungen`} verknüpft. ${rechnungen === 1 ? 'Sie bleibt' : 'Sie bleiben'} bestehen.`
            ].filter(Boolean);
        }
    },
    verkaeufe: {
        werkzeug: 'verkaeufe_vorbereiten', sammlung: 'verkaeufe_events', einzahl: 'Verkauf', mehrzahl: 'Verkäufe', lesen: ['verkaeufe_events'],
        beschreibung: 'Verkäufe an Märkten und sonstige Verkäufe vorbereiten: neu, ändern oder löschen.',
        felder: [
            F('art', 'typ', 'Art', 'verkaufsart', auswahl(['markt', 'sonstige'], '«markt»: Markt oder Ausstellung.')),
            F('datum', 'datum', 'Datum', 'datum', datum(`JJJJ-MM-TT, ab ${ERSTES_JAHR}-01-01.`)),
            F('bezeichnung', 'event_name', 'Bezeichnung', 'text', text('Name des Marktes mit Ort oder Beschreibung des Verkaufs.')),
            F('bemerkungen', 'ort', 'Bemerkungen', 'text', text('Nur bei Märkten, z.B. Wetter.')),
            F('produkte', 'produkte', 'Produkte', 'produkte', {
                type: 'array', minItems: 1, maxItems: produkte.length, description: 'Verkaufte Produkte. Bei einer Änderung immer die ganze Liste angeben.',
                items: { type: 'object', properties: { name: auswahl(produkte), stueck: ganz(-10000, 10000, 'Stückzahl.'), betrag_chf: zahl('Total für dieses Produkt in CHF, nicht der Stückpreis.') }, required: ['name', 'stueck', 'betrag_chf'], additionalProperties: false }
            })
        ],
        pflicht: ['art', 'datum', 'bezeichnung', 'produkte'], leer: { typ: 'markt', datum: '', event_name: '', ort: '', produkte: [] }, imKopf: ['datum', 'event_name'],
        lese: (doc) => ({ typ: doc.typ || 'markt', produkte: (doc.produkte || []).map(p => ({ name: p.name, anzahl: Number(p.anzahl) || 0, betrag_rappen: Number(p.betrag_rappen) || 0 })) }),
        kopf: (d) => `${formatDatumCH(d.datum)} · ${d.event_name}`, betrag: (d) => d.produkte.reduce((s, p) => s + p.betrag_rappen, 0),
        ergaenze(d) { if (d.typ !== 'markt') d.ort = ''; },
        pruefe: (d, { heute }) => jahrFehler(d.datum, heute) || (new Set(d.produkte.map(p => p.name)).size < d.produkte.length ? 'Jedes Produkt darf nur einmal vorkommen.' : '') || pruefeVerkauf(d),
        hinweise: (d, { daten }, id) => daten.verkaeufe_events
            .filter(v => v.id !== id && v.datum === d.datum && gleicheWorte(v.event_name, d.event_name)).slice(0, 1).map(() => 'Für diesen Tag gibt es schon einen Eintrag mit gleichem Namen.')
    },
    ferienwohnung: {
        werkzeug: 'ferienwohnung_vorbereiten', sammlung: 'ferienwohnung_buchungen', einzahl: 'Aufenthalt', mehrzahl: 'Aufenthalte', lesen: ['ferienwohnung_buchungen'],
        beschreibung: 'Aufenthalte in der Ferienwohnung vorbereiten: neu, ändern oder löschen.',
        felder: [
            F('wohnung', 'objekt', 'Wohnung', 'text', auswahl(wohnungen)),
            F('von', 'datum_von', 'Anreise', 'datum', datum('Anreise JJJJ-MM-TT.')),
            F('bis', 'datum_bis', 'Abreise', 'datum', datum('Abreise JJJJ-MM-TT.')),
            F('gast', 'name', 'Gast', 'text', text('Vorname und Nachname.')),
            F('adresse', 'adresse', 'Adresse', 'text', text('Strasse und Nummer.')),
            F('plz_ort', 'plz_ort', 'PLZ Ort', 'text', text('z.B. 3000 Bern.')),
            F('email', 'email', 'E-Mail', 'text', text('E-Mail-Adresse.')),
            F('telefon', 'telefon', 'Telefon', 'text', text('Telefonnummer.')),
            F('erwachsene', 'erwachsene', 'Erwachsene', 'zahl', ganz(0, 50, 'Anzahl, ohne Angabe 1.')),
            F('kinder', 'kinder', 'Kinder', 'zahl', ganz(0, 50, 'Anzahl, ohne Angabe 0.')),
            F('anbieter', 'anbieter', 'Anbieter', 'text', text('Plattform, z.B. Airbnb oder Booking.')),
            F('buchungsdatum', 'buchungsdatum', 'Gebucht am', 'datum', datum('Tag, an dem der Gast gebucht hat.')),
            F('reinigung_chf', 'reinigung_rappen', 'Reinigung', 'chf', zahl('CHF.')),
            F('kurtaxe_chf', 'kurtaxe_rappen', 'Kurtaxe', 'chf', zahl('CHF.')),
            F('preis_chf', 'preis_rappen', 'Preis gesamt', 'chf', zahl('Was der Gast bezahlt, CHF.')),
            F('netto_chf', 'netto_rappen', 'Nettoeinnahmen', 'chf', zahl('Was nach Abzug der Provision bleibt, CHF.')),
            F('anzahlung_chf', 'anzahlung_rappen', 'Anzahlung', 'chf', zahl('CHF.')),
            F('bezahlt', 'bezahlt', 'Bezahlt', 'text', auswahl(['Nein', 'Ja'])),
            F('bemerkungen', 'bemerkungen', 'Bemerkungen', 'text', text('Ersetzt die Bemerkungen.'))
        ],
        zusatz: { bemerkungen_ergaenzen: text(ERGAENZEN) }, ergaenzen: { bemerkungen_ergaenzen: 'bemerkungen' },
        pflicht: ['wohnung', 'von', 'bis', 'gast'],
        leer: {
            objekt: '', datum_von: '', datum_bis: '', name: '', adresse: '', plz_ort: '', email: '', telefon: '', erwachsene: 1, kinder: 0, anbieter: '', buchungsdatum: '',
            reinigung_rappen: 0, kurtaxe_rappen: 0, preis_rappen: 0, netto_rappen: 0, anzahlung_rappen: 0, bezahlt: 'Nein', bemerkungen: ''
        },
        imKopf: ['objekt', 'datum_von', 'datum_bis', 'name', 'preis_rappen'],
        kopf: (d) => `${d.objekt} · ${formatDatumCH(d.datum_von)} – ${formatDatumCH(d.datum_bis)} · ${d.name}`, betrag: (d) => d.preis_rappen,
        pruefe: (d) => pruefeAufenthalt(d) || (d.email && !/^[^\s@]+@[^\s@]+$/.test(d.email) ? 'Die E-Mail-Adresse ist ungültig.' : '')
            || (['reinigung_rappen', 'kurtaxe_rappen', 'preis_rappen', 'netto_rappen', 'anzahlung_rappen'].some(f => d[f] < 0) ? 'Beträge dürfen nicht negativ sein.' : ''),
        hinweise: (d, { daten }, id) => daten.ferienwohnung_buchungen
            .filter(f => f.id !== id && f.objekt === d.objekt && f.datum_von < d.datum_bis && f.datum_bis > d.datum_von).slice(0, 1)
            .map(f => `Überschneidet sich mit ${f.name}, ${formatDatumCH(f.datum_von)} – ${formatDatumCH(f.datum_bis)}.`)
    },
    eroeffnungsbilanz: {
        werkzeug: 'eroeffnungsbilanz_vorbereiten', sammlung: 'eroeffnungsbilanz', einzahl: 'Startsaldo', mehrzahl: 'Startsaldi', lesen: ['eroeffnungsbilanz'],
        beschreibung: 'Startsaldi der Eröffnungsbilanz vorbereiten, je Jahr, Konto und Objekt.', aktionen: null,
        felder: [
            F('jahr', 'year', 'Jahr', 'text', { type: 'string', pattern: '^\\d{4}$', description: `Ab ${ERSTES_JAHR}.` }),
            F('konto', 'accountId', 'Konto', 'konto', auswahl(kontenplan.filter(k => ['Aktiv', 'Passiv'].includes(k.typ)).map(k => k.id))),
            F('objekt', 'objekt', 'Objekt', 'text', auswahl(objekte)),
            F('betrag_chf', 'betrag', 'Startsaldo', 'chf', zahl('Neuer Startsaldo in CHF, 0 zum Leeren.'))
        ],
        pflicht: ['jahr', 'konto', 'objekt', 'betrag_chf'], leer: { year: '', accountId: '', objekt: '', betrag: 0 }, imKopf: ['year', 'accountId', 'objekt'],
        lese: (doc) => ({ betrag: Number.isFinite(doc.betrag) ? doc.betrag : 0 }),
        kopf: (d) => `Eröffnungsbilanz ${d.year} · ${kontoName.get(d.accountId)} · ${d.objekt}`,
        pruefe: (d, { heute }) => jahrFehler(`${d.year}-01-01`, heute), hinweise: () => []
    }
};
const nachWerkzeug = new Map(Object.entries(BEREICHE).map(([id, b]) => [b.werkzeug, { id, ...b }]));

// ---------- Beschreibung für die KI ----------

const AKTION = {
    neu: 'neuer Eintrag', aendern: 'nur die Angaben mitgeben, die ändern', loeschen: 'nur id mitgeben', zusammenfuehren: 'doppelte Einträge in den Eintrag «id» übernehmen'
};
export const VORSCHLAG_WERKZEUGE = [...nachWerkzeug.values()].map(b => {
    const aktionen = b.aktionen === null ? null : b.aktionen || ['neu', 'aendern', 'loeschen'];
    const pflicht = aktionen ? ` Pflicht bei «neu»: ${[...b.pflicht, ...(b.id === 'debitoren' ? ['kunde_id oder nachname'] : []), ...(b.id === 'kunden' ? ['nachname oder vorname'] : [])].join(', ')}.` : '';
    return werkzeug(b.werkzeug,
        `${b.beschreibung}${pflicht} Speichert nichts: Die Einträge erscheinen der Person zum Prüfen und werden erst mit ihrem Klick gespeichert.`,
        {
            eintraege: {
                type: 'array', minItems: 1, maxItems: MAX_EINTRAEGE, description: `Höchstens ${MAX_EINTRAEGE} pro Aufruf, weitere in einem nächsten Aufruf.`,
                items: {
                    type: 'object', additionalProperties: false, required: aktionen ? ['aktion'] : b.pflicht,
                    properties: {
                        ...(aktionen ? {
                            aktion: auswahl(aktionen, aktionen.map(a => `«${a}»: ${AKTION[a]}`).join('; ') + '.'),
                            id: text('Bei allem ausser «neu»: id aus einem Suchergebnis oder Nummer eines früheren Vorschlags, z.B. "V3". So wird auch ein noch offener Vorschlag korrigiert («aendern») oder zurückgezogen («loeschen»).')
                        } : {}),
                        ...Object.fromEntries(b.felder.map(f => [f.angabe, f.schema])), ...b.zusatz
                    }
                }
            }
        }, ['eintraege']);
});
export const istVorschlag = (name) => nachWerkzeug.has(name);
export const vorschlagSammlungen = (name) => nachWerkzeug.get(name)?.lesen || [];
export const beschreibeVorbereitung = (name) => nachWerkzeug.get(name)?.mehrzahl || 'Einträge';

// ---------- Hilfen ----------

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const worte = (wert) => String(wert || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
const gleicheWorte = (a, b) => worte(a) === worte(b);

// Jahre, die sich in der App auswählen lassen (js/config.js). Ausserhalb wäre der Eintrag nicht zu sehen.
function jahrFehler(tag, heute) {
    const jahr = Number(String(tag).slice(0, 4)), bis = Math.max(Number(heute.slice(0, 4)) + 1, ERSTES_JAHR);
    return jahr >= ERSTES_JAHR && jahr <= bis ? '' : `Das Jahr muss zwischen ${ERSTES_JAHR} und ${bis} liegen. Frühere Jahre stammen aus dem Excel-Archiv und lassen sich nicht ändern.`;
}

class Ungueltig extends Error {}
function rappen(chf, name) {
    const wert = Math.round(chf * 100);
    if (Math.abs(chf * 100 - wert) > 1e-6) throw new Ungueltig(`«${name}» darf höchstens zwei Nachkommastellen haben.`);
    return wert;
}
function umgerechnet(f, wert) {
    if (f.art === 'chf') return rappen(wert, f.angabe);
    if (f.art === 'produkte') {
        return wert.map(p => ({ name: p.name, anzahl: p.stueck, betrag_rappen: rappen(p.betrag_chf, 'betrag_chf') }))
            .filter(p => p.anzahl !== 0 || p.betrag_rappen !== 0).sort((a, b) => produkte.indexOf(a.name) - produkte.indexOf(b.name));
    }
    if (f.art === 'liste') return DEBITOR_ONLINE.filter(o => wert.includes(o));
    return typeof wert === 'string' ? wert.trim() : wert;
}
const feldNamen = (b) => [...b.felder.map(f => f.feld), ...(b.verdeckt || [])];
// Die Felder eines gespeicherten Eintrags; fehlende (ältere Einträge) mit ihrem Vorgabewert.
const leseFelder = (b, doc) => ({ ...Object.fromEntries(feldNamen(b).map(f => [f, doc[f] ?? b.leer[f]])), ...b.lese?.(doc) });
const nurFelder = (d, namen) => Object.fromEntries(namen.map(f => [f, d[f]]));

// ---------- Vorbereiten ----------

const istOffen = (v) => ['offen', 'fehler'].includes(v.status);

function bereiteEintragVor(b, e, umgebung) {
    const { daten, heute, neueId, alle } = umgebung;
    const aktion = e.aktion || 'setzen';
    const gegeben = Object.fromEntries(b.felder.filter(f => e[f.angabe] !== undefined).map(f => [f.feld, umgerechnet(f, e[f.angabe])]));
    if (e.kunde_id) gegeben.kunde_id = e.kunde_id;

    const frueher = e.id && alle.find(v => v.nr === e.id);
    if (frueher && frueher.bereich !== b.id) throw new Ungueltig(`${e.id} ist kein Vorschlag aus diesem Bereich.`);
    if (frueher && !istOffen(frueher) && frueher.status !== 'gespeichert') throw new Ungueltig(`${e.id} gilt nicht mehr (${frueher.status}).`);
    if (aktion === 'neu' && e.id) throw new Ungueltig('«id» gehört nicht zu einem neuen Eintrag.');
    if (['aendern', 'loeschen', 'zusammenfuehren'].includes(aktion) && !e.id) throw new Ungueltig('«id» fehlt.');
    // Ein offener Vorschlag wird zurückgezogen, der gespeicherte Eintrag dahinter bleibt.
    if (frueher && istOffen(frueher) && aktion === 'loeschen') return { ersetzt: [frueher.nr] };
    const unfertig = frueher && istOffen(frueher) && frueher.aktion === 'neu' ? frueher : null;

    if (aktion === 'setzen') {
        const id = `${gegeben.year}_${gegeben.accountId}_${gegeben.objekt}`;
        const vorher = { ...leseFelder(b, daten.eroeffnungsbilanz.find(d => d.id === id) || {}), ...nurFelder(gegeben, ['year', 'accountId', 'objekt']) };
        const fehler = b.pruefe(gegeben, umgebung) || (vorher.betrag === gegeben.betrag ? 'Dieser Startsaldo ist schon so gespeichert.' : '');
        if (fehler) throw new Ungueltig(fehler);
        return { vorschlag: { aktion, id, vorher, daten: gegeben, hinweise: [] } };
    }

    const neu = aktion === 'neu' || !!unfertig;
    const id = unfertig?.id || (neu ? neueId(b.sammlung) : frueher?.id || e.id);
    const doc = neu ? null : daten[b.sammlung].find(d => d.id === id);
    if (!neu && !doc) throw new Ungueltig('Diesen Eintrag gibt es nicht. Bitte die id aus einem Suchergebnis nehmen.');
    const vorher = neu ? null : leseFelder(b, doc);
    const umfeld = { ...umgebung, neu, aktion, offene: alle.filter(v => istOffen(v) && v.id !== id) };
    if (aktion === 'loeschen') return { vorschlag: { aktion, id, vorher, daten: null, hinweise: b.hinweise(vorher, umfeld, id).filter(() => b.id === 'kunden') } };
    if (aktion === 'zusammenfuehren') return { vorschlag: fuehreZusammen(b, e, id, vorher, gegeben, daten) };

    if (aktion === 'neu') {
        const fehlt = b.pflicht.find(p => e[p] === undefined);
        if (fehlt) throw new Ungueltig(`«${fehlt}» fehlt.`);
    }
    // Ist für denselben Eintrag schon eine Änderung offen, gilt sie weiter.
    const offeneAenderung = !neu && alle.find(v => istOffen(v) && v.id === id && v.aktion === 'aendern');
    const d = { ...(neu ? structuredClone(b.leer) : vorher), ...unfertig?.daten, ...offeneAenderung?.daten, ...gegeben };
    Object.entries(b.ergaenzen || {}).forEach(([angabe, feld]) => { if (e[angabe]?.trim()) d[feld] = [d[feld], e[angabe].trim()].filter(Boolean).join('\n'); });
    const fehler = b.ergaenze?.(d, gegeben, umfeld) || b.pruefe(d, umfeld);
    if (fehler) throw new Ungueltig(fehler);
    const geaendert = neu ? feldNamen(b) : feldNamen(b).filter(f => !gleich(d[f], vorher[f]));
    if (geaendert.length === 0) throw new Ungueltig('Damit ändert sich nichts am Eintrag.');
    return { vorschlag: { aktion: neu ? 'neu' : 'aendern', id, vorher, daten: nurFelder(d, geaendert), hinweise: b.hinweise(d, { ...umfeld, gegeben }, id) } };
}

// Wie «Duplikate prüfen» in der Adressliste: Leere Felder kommen von den doppelten Einträgen, Infofelder werden aneinandergehängt.
function fuehreZusammen(b, e, id, vorher, gegeben, daten) {
    const weg = [...new Set(e.doppelte_ids || [])].filter(x => x !== id);
    if (weg.length === 0) throw new Ungueltig('«doppelte_ids» fehlt.');
    const doppelte = weg.map(x => daten.kunden_adressen.find(k => k.id === x));
    if (doppelte.includes(undefined)) throw new Ungueltig('Eine der doppelte_ids gibt es nicht.');
    const d = Object.fromEntries(feldNamen(b).filter(f => f !== 'produkte').map(f => [f, gegeben[f] ?? (vorher[f] || doppelte.find(k => k[f])?.[f] || '')]));
    const infos = [vorher, ...doppelte].map(k => String(k.produkte || '').trim()).filter(Boolean);
    d.produkte = gegeben.produkte ?? infos.filter((t, i) => infos.findIndex(x => gleicheWorte(x, t)) === i).join('\n---\n');
    const rechnungen = daten.debitoren.filter(x => weg.includes(x.kunde_id)).length;
    return {
        aktion: 'zusammenfuehren', id, vorher, daten: d, doppelte: doppelte.map(k => ({ id: k.id, ...leseFelder(b, k) })),
        hinweise: [`${weg.length === 1 ? 'Der doppelte Eintrag wird' : `${weg.length} doppelte Einträge werden`} gelöscht.${rechnungen ? ` ${rechnungen === 1 ? '1 Rechnung wird' : `${rechnungen} Rechnungen werden`} umgehängt.` : ''}`]
    };
}

// Führt einen Aufruf der KI aus. Liefert { inhalt, fehler, vorschlaege } und dabei die neue vollständige Liste.
// Ist ein Eintrag ungültig, gilt der ganze Aufruf nicht: Die KI liest alle Fehler und versucht es nochmals.
// vorschlaege: bisherige Vorschläge des Gesprächs, frage: Stelle der Frage im Gespräch
export function bereiteVor(name, eingabe, { daten, heute, neueId, vorschlaege, frage }) {
    const b = nachWerkzeug.get(name);
    const ungueltig = pruefeEingabe(VORSCHLAG_WERKZEUGE.find(w => w.name === name).input_schema, eingabe);
    if (ungueltig) return { inhalt: `Ungültige Angaben: ${ungueltig}`, fehler: true, vorschlaege };
    let alle = vorschlaege, nummer = Math.max(0, ...vorschlaege.map(v => Number(v.nr.slice(1))));
    const fehler = [], neue = [], zurueck = [];
    eingabe.eintraege.forEach((e, i) => {
        try {
            const { vorschlag, ersetzt = [] } = bereiteEintragVor(b, e, { daten, heute, neueId, alle });
            zurueck.push(...ersetzt);
            const weg = (v) => istOffen(v) && (ersetzt.includes(v.nr) || (vorschlag && v.id === vorschlag.id && v.bereich === b.id));
            alle = alle.map(v => (weg(v) ? { ...v, status: 'ersetzt' } : v));
            if (!vorschlag) return;
            nummer += 1;
            neue.push(`V${nummer}`);
            alle = [...alle, { nr: `V${nummer}`, bereich: b.id, sammlung: b.sammlung, frage, status: 'offen', ...vorschlag }];
        } catch (err) {
            if (!(err instanceof Ungueltig)) throw err;
            fehler.push(`Eintrag ${i + 1}: ${err.message}`);
        }
    });
    if (fehler.length) return { inhalt: `Nichts vorbereitet. ${fehler.join(' ')}`, fehler: true, vorschlaege };
    const inhalt = JSON.stringify({
        vorbereitet: alle.filter(v => neue.includes(v.nr) && v.status === 'offen').map(v => ({ nr: v.nr, eintrag: kurz(v), ...(v.hinweise.length ? { hinweise: v.hinweise } : {}) })),
        ...(zurueck.length ? { zurueckgezogen: zurueck } : {}),
        stand: 'Noch nicht gespeichert. Die Person sieht die Einträge unter deiner Antwort und bestätigt sie dort.'
    });
    return { inhalt, fehler: false, vorschlaege: alle };
}

// Was seither mit den Vorschlägen passiert ist. Geht mit der nächsten Frage an die KI.
export function beschreibeStand(vorschlaege) {
    const nummern = (...status) => vorschlaege.filter(v => status.includes(v.status)).map(v => v.nr).join(', ');
    const teile = [['gespeichert', nummern('gespeichert')], ['noch nicht bestätigt', nummern('offen', 'fehler')], ['verworfen', nummern('verworfen')]].filter(([, n]) => n);
    return teile.length ? ` Stand deiner Vorschläge: ${teile.map(([was, n]) => `${was}: ${n}`).join('; ')}.` : '';
}

// ---------- Anzeige ----------

const stand = (v) => ({ ...v.vorher, ...v.daten });
const AKTION_NAME = { neu: 'neu', aendern: 'ändern', loeschen: 'löschen', zusammenfuehren: 'zusammenführen', setzen: 'ändern' };

function zeige(f, wert) {
    if (f.art === 'chf') return formatCHF(wert);
    if (f.art === 'datum') return wert ? formatDatumCH(wert) : '';
    if (f.art === 'ja') return wert ? 'Ja' : 'Nein';
    if (f.art === 'konto') return kontoName.get(wert) || wert;
    if (f.art === 'liste') return wert.join(', ');
    if (f.art === 'mahnstufe') return wert ? `${wert}. Mahnung` : 'Keine';
    if (f.art === 'verkaufsart') return wert === 'sonstige' ? 'Sonstige Verkäufe' : 'Markt / Ausstellung';
    if (f.art === 'produkte') return wert.map(p => `${p.name}: ${p.anzahl} Stück, CHF ${formatCHF(p.betrag_rappen)}`).join('\n');
    return String(wert ?? '');
}

function kurz(v) {
    const b = BEREICHE[v.bereich], d = v.aktion === 'loeschen' ? v.vorher : stand(v);
    return `${b.einzahl} ${AKTION_NAME[v.aktion]}: ${b.kopf(d)}${b.betrag ? `, CHF ${formatCHF(b.betrag(d))}` : v.aktion === 'setzen' ? `, CHF ${formatCHF(d.betrag)}` : ''}`;
}

// Alles, was die Person vor dem Klick sehen muss: { titel, kopf, betrag, angaben: [{ name, wert, alt }], hinweise }.
// Bei Änderungen steht der bisherige Wert in alt.
export function beschreibeVorschlag(v) {
    const b = BEREICHE[v.bereich];
    const d = stand(v), mitAlt = ['aendern', 'setzen', 'zusammenfuehren'].includes(v.aktion);
    // Ändert der Betrag selbst, steht er mit altem und neuem Wert bei den Angaben.
    const betrag = b.betrag && !(v.aktion === 'aendern' && b.betrag(d) !== b.betrag(v.vorher)) ? formatCHF(b.betrag(d)) : '';
    const angaben = b.felder
        .filter(f => (mitAlt ? !gleich(d[f.feld], v.vorher[f.feld]) : !b.imKopf.includes(f.feld) && !gleich(d[f.feld], b.leer[f.feld])))
        .map(f => ({ name: f.name, wert: zeige(f, d[f.feld]) || 'leer', ...(mitAlt ? { alt: zeige(f, v.vorher[f.feld]) || 'leer' } : {}) }));
    if (v.doppelte) angaben.push(...v.doppelte.map(k => ({ name: 'Wird gelöscht', wert: [kundenName(k), k.strasse, [k.plz, k.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ') })));
    return {
        titel: `${b.einzahl} ${AKTION_NAME[v.aktion]}`, kopf: b.kopf(mitAlt ? v.vorher : d),
        betrag, angaben, hinweise: v.hinweise
    };
}

// Beschriftung des Knopfs für mehrere Vorschläge.
export function beschreibeKnopf(vorschlaege) {
    const wort = vorschlaege.every(v => v.aktion === 'loeschen') ? 'löschen'
        : vorschlaege.some(v => v.aktion === 'loeschen') ? 'ausführen'
            : vorschlaege.every(v => v.bereich === 'buchungen' && v.aktion === 'neu') ? 'buchen' : 'speichern';
    return vorschlaege.length === 1 ? wort[0].toUpperCase() + wort.slice(1) : `Alle ${vorschlaege.length} ${wort}`;
}

// ---------- Vor dem Speichern ----------

export const sammlungenZumSpeichern = (vorschlaege) => [...new Set(vorschlaege.flatMap(v => BEREICHE[v.bereich].lesen))];

// Zwischen Vorschlag und Klick kann Zeit vergehen. Liefert { schon } (bereits gespeichert), { fehler } oder {}.
export function pruefeStand(v, daten) {
    const b = BEREICHE[v.bereich];
    const doc = daten[v.sammlung].find(d => d.id === v.id);
    if (v.aktion === 'neu') {
        if (doc) return { schon: true };
        if (v.daten.kunde_id && !daten.kunden_adressen.some(k => k.id === v.daten.kunde_id)) return { fehler: 'Diesen Kunden gibt es nicht mehr. Bitte die KI nochmals fragen.' };
        const doppelt = v.bereich === 'debitoren' && v.daten.nummer && mitNummer(daten.debitoren, v.daten.nummer);
        return doppelt && !v.hinweise.some(h => h.startsWith('Die Rechnungsnummer')) ? { fehler: `Die Rechnungsnummer ${v.daten.nummer} ist inzwischen vergeben. Bitte die KI nach einer neuen fragen.` } : {};
    }
    if (!doc && v.aktion === 'loeschen') return { schon: true };
    if (!doc && v.aktion !== 'setzen') return { fehler: 'Diesen Eintrag gibt es nicht mehr.' };
    const jetzt = { ...leseFelder(b, doc || {}), ...(v.aktion === 'setzen' ? nurFelder(v.daten, ['year', 'accountId', 'objekt']) : {}) };
    if (['aendern', 'setzen'].includes(v.aktion) && Object.keys(v.daten).every(f => gleich(jetzt[f], v.daten[f]))) return { schon: true };
    const geaendert = 'Der Eintrag wurde inzwischen geändert. Bitte die KI nochmals fragen.';
    if (!feldNamen(b).every(f => gleich(jetzt[f], v.vorher[f]))) return { fehler: geaendert };
    if (v.doppelte?.some(k => { const d = daten.kunden_adressen.find(x => x.id === k.id); return !d || !feldNamen(b).every(f => gleich(leseFelder(b, d)[f], k[f])); })) return { fehler: geaendert };
    return {};
}
