// Abfragen der KI. Reine Funktionen (tests/ki-werkzeuge.test.mjs).
// Die KI hat keinen Zugriff auf die Datenbank: Sie nennt ein Werkzeug mit Angaben, der Browser rechnet
// mit denselben Funktionen wie die Berichte und schickt nur das Ergebnis. Alle Werkzeuge hier lesen nur,
// Einträge bereitet js/ki-vorschlaege.js vor.
// Adressen, Telefonnummern, E-Mail-Adressen und Bemerkungen sind in keinem Ergebnis enthalten.
import { kontenplan, objekte, ERSTES_JAHR } from './config.js';
import { teileBuchungen, filtereMarkierte } from './abschluss.js';
import { ARCHIV, istArchivJahr, archivJahre, baueArchivJahr, beschreibeQuelle } from './archiv.js';
import { ARCHIV_OBJEKTE } from './archiv-lesen.js';
import { erstelleAuszug } from './freigabe-daten.js';
import { istBezahlt, kundenName, mahnstufeVon } from './eintraege.js';

const MAX_ZEILEN = 100;
const alleObjekte = [...new Set([...objekte, ...ARCHIV_OBJEKTE])];

// ---------- Beschreibung für die KI (der Server schickt sie mit, server/ki.mjs) ----------

export const datum = (text) => ({ type: 'string', format: 'date', description: text });
const VON_BIS = { von: datum('Erster Tag, JJJJ-MM-TT.'), bis: datum('Letzter Tag, JJJJ-MM-TT.') };
const OBJEKTE = { type: 'array', items: { type: 'string', enum: alleObjekte }, description: 'Nur diese Objekte. Weglassen für alle.' };
const AUSBLENDEN = {
    type: 'array', items: { type: 'string', enum: ['intern', 'privat', 'nachverfolgung'] },
    description: `Buchungen mit diesen Markierungen weglassen. Weglassen, um alles zu zählen. In Jahren vor ${ERSTES_JAHR} steht «intern» für die X-Buchungen.`
};
const VERSION = {
    type: 'string', enum: ['abschluss', 'normal'],
    description: `Nur für Jahre vor ${ERSTES_JAHR}: «abschluss» ist die Schlussversion, «normal» die laufende Buchhaltung mit den X-Buchungen. Ohne Angabe gilt «abschluss».`
};
const ZEILEN = { type: 'integer', minimum: 0, maximum: MAX_ZEILEN, description: 'So viele einzelne Einträge zurückgeben. Ohne Angabe 30, bei einer Gruppierung 0. Anzahl und Summen gelten immer für alle Treffer.' };
const gruppieren = (...werte) => ({ type: 'string', enum: werte, description: 'Treffer zusammenzählen nach diesem Merkmal.' });
export const werkzeug = (name, description, properties, required = []) => ({
    name, description, input_schema: { type: 'object', properties, required, additionalProperties: false }
});

export const WERKZEUGE = [
    werkzeug('jahresabschluss',
        'Erfolgsrechnung und Bilanz eines oder mehrerer Jahre, gerechnet wie in der App. Für Gewinn, Verlust, Umsatz, Ertrag, Aufwand, Kontostände und Jahresvergleiche immer dieses Werkzeug verwenden.',
        {
            jahre: { type: 'array', items: { type: 'string', pattern: '^\\d{4}$' }, minItems: 1, maxItems: 20, description: 'Die Jahre, z.B. ["2025", "2026"].' },
            umfang: { type: 'string', enum: ['totale', 'erfolgsrechnung', 'alles'], description: '«totale»: nur Ertrag, Aufwand und Gewinn. «erfolgsrechnung»: dazu jedes Ertrags- und Aufwandskonto. «alles»: dazu die Bilanz.' },
            objekte: OBJEKTE, ausblenden: AUSBLENDEN, archiv_version: VERSION,
            bis_monat: { type: 'integer', minimum: 1, maximum: 12, description: 'Nur Januar bis Ende dieses Monats zählen, z.B. um ein laufendes Jahr mit dem Vorjahr zu vergleichen.' }
        }, ['jahre', 'umfang']),
    werkzeug('buchungen_suchen',
        'Buchungen im Journal suchen und zusammenzählen, auch über mehrere Jahre. Für einzelne Buchungen, Ausgaben bei einem Lieferanten, Verlauf eines Kontos nach Monaten und die grössten Posten.',
        {
            ...VON_BIS,
            text: { type: 'string', description: 'Wörter, die alle im Buchungstext vorkommen. Gross- und Kleinschreibung ist egal.' },
            konto: { type: 'string', description: `Kontonummer oder Teil des Kontonamens, z.B. "6300" oder "Werbe". Jahre vor ${ERSTES_JAHR} haben keine Nummern und teils andere Namen.` },
            kontotyp: { type: 'string', enum: ['Ertrag', 'Aufwand', 'Aktiv', 'Passiv'], description: 'Nur Buchungen auf Konten dieser Art.' },
            objekte: OBJEKTE,
            unterobjekt: { type: 'string', description: 'Unterobjekt der Ferienwohnung, z.B. "Studio".' },
            nur_markierung: { type: 'string', enum: ['intern', 'privat', 'nachverfolgung', 'x'], description: 'Nur Buchungen mit dieser Markierung.' },
            ausblenden: AUSBLENDEN,
            betrag_von: { type: 'number', description: 'Mindestbetrag in CHF.' },
            betrag_bis: { type: 'number', description: 'Höchstbetrag in CHF.' },
            archiv_version: VERSION,
            gruppieren: gruppieren('monat', 'jahr', 'konto', 'objekt', 'text'),
            sortierung: { type: 'string', enum: ['neueste', 'aelteste', 'groesste'], description: 'Reihenfolge der einzelnen Buchungen. Ohne Angabe «neueste».' },
            zeilen: ZEILEN
        }, ['von', 'bis']),
    werkzeug('debitoren',
        'Rechnungen an Kundinnen und Kunden (Verwaltung, Debitoren): offene und bezahlte Rechnungen, Mahnungen, Umsatz nach Kunde.',
        {
            von: datum('Rechnungsdatum ab, JJJJ-MM-TT. Weglassen für alle.'), bis: datum('Rechnungsdatum bis, JJJJ-MM-TT. Weglassen für alle.'),
            status: { type: 'string', enum: ['alle', 'offen', 'bezahlt', 'gemahnt'], description: '«gemahnt»: offen und mindestens einmal gemahnt.' },
            suche: { type: 'string', description: 'Wörter aus Name, Ort, Produkten oder Rechnungsnummer.' },
            betrag_von: { type: 'number', description: 'Mindestbetrag in CHF.' }, betrag_bis: { type: 'number', description: 'Höchstbetrag in CHF. Für einen genauen Betrag beide gleich setzen.' },
            gruppieren: gruppieren('monat', 'jahr', 'kunde', 'ort', 'status'), zeilen: ZEILEN
        }, ['status']),
    werkzeug('verkaeufe_events',
        'Verkäufe an Märkten und Ausstellungen sowie sonstige Verkäufe (Verwaltung, Verkäufe & Events) mit Stückzahl und Betrag je Produkt.',
        { ...VON_BIS, suche: { type: 'string', description: 'Wörter aus Bezeichnung oder Ort.' }, gruppieren: gruppieren('produkt', 'monat', 'jahr', 'event'), zeilen: ZEILEN },
        ['von', 'bis']),
    werkzeug('ferienwohnung',
        'Aufenthalte in der Ferienwohnung (Verwaltung, Ferienwohnung): Gäste, Nächte, Preise, Kurtaxen, offene Zahlungen. Gezählt wird jeder Aufenthalt, der den Zeitraum berührt.',
        {
            ...VON_BIS, bezahlt: { type: 'string', enum: ['alle', 'ja', 'nein'], description: 'Ohne Angabe «alle».' },
            suche: { type: 'string', description: 'Wörter aus Name, Anbieter oder Wohnung.' },
            gruppieren: gruppieren('monat', 'jahr', 'wohnung', 'anbieter'), zeilen: ZEILEN
        }, ['von', 'bis']),
    werkzeug('kunden_suchen',
        'Kundinnen und Kunden in der Adressliste suchen (Verwaltung, Adressliste). Liefert id, Kundennummer, Name, Ort und Anzahl Rechnungen, aber keine Adresse.',
        { suche: { type: 'string', description: 'Wörter aus Name, Ort oder Kundennummer. Leer für alle.' }, zeilen: ZEILEN }, ['suche'])
];

// ---------- Angaben prüfen ----------

const istTag = (wert) => /^\d{4}-\d{2}-\d{2}$/.test(wert) && !Number.isNaN(Date.parse(wert)) && new Date(wert).toISOString().startsWith(wert);

// Prüft die Angaben der KI gegen die Beschreibung oben. Liefert den ersten Fehler oder ''.
export function pruefeEingabe(schema, wert, name = 'Eingabe') {
    if (schema.type === 'object') {
        if (typeof wert !== 'object' || wert === null || Array.isArray(wert)) return `${name} muss ein Objekt sein.`;
        const fremd = Object.keys(wert).find(k => !Object.hasOwn(schema.properties, k));
        if (fremd) return `Unbekannte Angabe «${fremd}».`;
        const fehlt = schema.required.find(k => wert[k] === undefined);
        if (fehlt) return `«${fehlt}» fehlt.`;
        return Object.keys(wert).map(k => pruefeEingabe(schema.properties[k], wert[k], `«${k}»`)).find(Boolean) || '';
    }
    if (schema.type === 'array') {
        if (!Array.isArray(wert)) return `${name} muss eine Liste sein.`;
        if (wert.length < (schema.minItems ?? 0) || wert.length > (schema.maxItems ?? 100)) return `${name} hat zu wenige oder zu viele Einträge.`;
        return wert.map((w, i) => { const f = pruefeEingabe(schema.items, w, name); return f && schema.items.type === 'object' ? `Eintrag ${i + 1}: ${f}` : f; }).find(Boolean) || '';
    }
    if (schema.type === 'string') {
        if (typeof wert !== 'string') return `${name} muss ein Text sein.`;
        if (schema.enum && !schema.enum.includes(wert)) return `${name} muss einer dieser Werte sein: ${schema.enum.join(', ')}.`;
        if (schema.pattern && !new RegExp(schema.pattern).test(wert)) return `${name} ist ungültig.`;
        if (schema.format === 'date' && !istTag(wert)) return `${name} muss ein Datum JJJJ-MM-TT sein.`;
        return '';
    }
    if (schema.type === 'boolean') return typeof wert === 'boolean' ? '' : `${name} muss true oder false sein.`;
    if (typeof wert !== 'number' || !Number.isFinite(wert) || (schema.type === 'integer' && !Number.isInteger(wert))) return `${name} muss eine Zahl sein.`;
    if (wert < (schema.minimum ?? -Infinity) || wert > (schema.maximum ?? Infinity)) return `${name} liegt ausserhalb von ${schema.minimum} bis ${schema.maximum}.`;
    return '';
}

// ---------- Hilfen ----------

const chf = (rappen) => Number(((Number(rappen) || 0) / 100).toFixed(2));
const norm = (wert) => String(wert ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const enthaelt = (heuhaufen, suche) => { const h = norm(heuhaufen); return norm(suche).split(/\s+/).filter(Boolean).every(w => h.includes(w)); };
const text = (wert) => String(wert ?? '').trim();
const inZeitraum = (tag, von, bis) => !!tag && (!von || tag >= von) && (!bis || tag <= bis);
const ohneLeere = (o) => Object.fromEntries(Object.entries(o).filter(([, w]) => w !== '' && w !== undefined && w !== null && !(Array.isArray(w) && w.length === 0)));
const tageZwischen = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const summiere = (liste, feld) => liste.reduce((s, e) => s + (Number(typeof feld === 'function' ? feld(e) : e[feld]) || 0), 0);

// Zählt Einträge je Gruppe zusammen. schluessel(e) darf mehrere Gruppen liefern: [[name, eintrag], …].
// werte: { spalte: (eintrag) => Zahl }, Beträge in Rappen heissen "…_rappen" und werden zu CHF.
function gruppiere(liste, schluessel, werte, zeitlich) {
    const gruppen = new Map();
    liste.forEach(e => schluessel(e).forEach(([name, teil]) => {
        const g = gruppen.get(name) || { anzahl: 0, summen: Object.keys(werte).map(() => 0) };
        g.anzahl += 1;
        Object.values(werte).forEach((f, i) => { g.summen[i] += Number(f(teil)) || 0; });
        gruppen.set(name, g);
    }));
    const zeilen = [...gruppen].sort((a, b) => (zeitlich ? a[0].localeCompare(b[0]) : Math.abs(b[1].summen[0]) - Math.abs(a[1].summen[0])));
    return {
        gruppen: zeilen.slice(0, MAX_ZEILEN).map(([gruppe, g]) => ({
            gruppe, anzahl: g.anzahl, ...Object.fromEntries(Object.keys(werte).map((k, i) => (k.endsWith('_rappen') ? [k.replace('_rappen', '_chf'), chf(g.summen[i])] : [k, g.summen[i]])))
        })),
        ...(zeilen.length > MAX_ZEILEN ? { weitere_gruppen: zeilen.length - MAX_ZEILEN } : {})
    };
}
const einfach = (fn) => (e) => [[text(fn(e)) || '(ohne Angabe)', e]];
const zeitraumGruppe = (art, tag) => (art === 'monat' ? tag.slice(0, 7) : tag.slice(0, 4));

function auswahlZeilen(eingabe) {
    return eingabe.zeilen ?? (eingabe.gruppieren ? 0 : 30);
}

// ---------- Buchhaltung ----------

const archivStand = (daten, jahr, eingabe) => baueArchivJahr(daten.archiv, jahr, eingabe.archiv_version !== 'normal');

function jahresabschluss(eingabe, daten) {
    const ausblenden = eingabe.ausblenden || [];
    const jahre = eingabe.jahre.map(jahr => {
        const archiv = istArchivJahr(jahr);
        const stand = archiv && archivStand(daten, jahr, eingabe);
        if (archiv && !stand) return { jahr, hinweis: 'Für dieses Jahr gibt es keine Daten in der App.' };
        const vorhanden = archiv ? stand.objekte : objekte;
        const gewaehlt = vorhanden.filter(o => !eingabe.objekte?.length || eingabe.objekte.includes(o));
        if (gewaehlt.length === 0) return { jahr, hinweis: `Diese Objekte gibt es in diesem Jahr nicht. Vorhanden: ${vorhanden.join(', ')}.` };
        const monat = eingabe.bis_monat || 12;
        const bis = `${jahr}-${String(monat).padStart(2, '0')}-${String(new Date(Date.UTC(Number(jahr), monat, 0)).getUTCDate())}`;
        const a = erstelleAuszug({
            titel: '', von: `${jahr}-01-01`, bis, objekte: gewaehlt, bereiche: ['er', 'bilanz'],
            intern: !ausblenden.includes('intern'), privat: !ausblenden.includes('privat'), nachverfolgung: !ausblenden.includes('nachverfolgung'),
            abschluss: eingabe.archiv_version !== 'normal'
        }, daten);
        const konten = (liste) => liste.map(k => ({ konto: k.name, chf: chf(k.betrag) }));
        return ohneLeere({
            jahr, objekte: gewaehlt, bis: monat < 12 ? bis : '', quelle: archiv ? beschreibeQuelle({ ...stand, objekte: gewaehlt, ersatz: stand.ersatz.filter(o => gewaehlt.includes(o)) }) : '',
            hinweis: !archiv && !daten.buchungen.some(b => String(b.datum_eingabe).startsWith(jahr)) ? 'In diesem Jahr ist noch keine Buchung erfasst.' : '',
            ertrag_chf: chf(a.er.totalErtrag), aufwand_chf: chf(a.er.totalAufwand), gewinn_chf: chf(a.er.gewinn),
            ...(eingabe.umfang !== 'totale' ? { ertrag: konten(a.er.ertrag), aufwand: konten(a.er.aufwand) } : {}),
            ...(eingabe.umfang === 'alles' ? { bilanz: {
                aktiven: konten(a.bilanz.aktiven), passiven: konten(a.bilanz.passiven), eroeffnungssaldo_chf: chf(a.bilanz.eroeffnungssaldo),
                total_aktiven_chf: chf(a.bilanz.totalAktiven), total_passiven_mit_gewinn_chf: chf(a.bilanz.totalPassiven)
            } } : {})
        });
    });
    return { jahre };
}

// Buchungen aller Jahre im Zeitraum in einer einheitlichen Form, aus der App und aus dem Excel-Archiv.
function sammleBuchungen(eingabe, daten) {
    const ausblenden = eingabe.ausblenden || [];
    const vonJahr = Number(eingabe.von.slice(0, 4)), bisJahr = Number(eingabe.bis.slice(0, 4));
    const imArchiv = archivJahre(daten.archiv).filter(j => Number(j) >= vonJahr && Number(j) <= bisJahr);
    const inDerApp = [...new Set(daten.buchungen.map(b => String(b.datum_eingabe || '').slice(0, 4)))].filter(j => j && !istArchivJahr(j) && Number(j) >= vonJahr && Number(j) <= bisJahr);
    const optionen = { privat: !ausblenden.includes('privat'), nachverfolgung: !ausblenden.includes('nachverfolgung') };
    const ganzerBetrag = new Map(daten.buchungen.map(b => [b.id, b.betrag]));
    const alle = [], kontenListe = new Set();
    [...imArchiv, ...inDerApp].forEach(jahr => {
        const stand = istArchivJahr(jahr) ? archivStand(daten, jahr, eingabe) : null;
        const konten = stand ? stand.konten : kontenplan;
        const jeId = new Map(konten.map(k => [k.id, { name: stand ? k.name : `${k.id} ${k.name}`, typ: k.typ }]));
        jeId.forEach(k => kontenListe.add(k.name));
        const intern = !ausblenden.includes('intern') && !stand?.abschluss;
        filtereMarkierte(stand ? stand.zeilen : teileBuchungen(daten.buchungen, jahr), stand ? { intern } : { intern: !ausblenden.includes('intern'), ...optionen }, konten)
            .filter(b => inZeitraum(b.datum_eingabe, eingabe.von, eingabe.bis))
            .forEach(b => alle.push({
                id: b.id, archiv: !!stand, datum: b.datum_eingabe, text: text(b.text), betrag: Number(b.betrag) || 0, teilVon: b.is_split_part ? ganzerBetrag.get(b.id) : 0, objekt: text(b.objekt), unterobjekt: text(b.unterobjekt),
                soll: jeId.get(b.soll) || { name: text(b.soll), typ: '' }, haben: jeId.get(b.haben) || { name: text(b.haben), typ: '' },
                marken: [b.x && 'x', b.intern_only && !b.x && 'intern', b.privat && 'privat', b.nachverfolgung && 'nachverfolgung'].filter(Boolean)
            }));
    });
    return { alle, kontenListe };
}

function buchungenSuchen(eingabe, daten) {
    const { alle, kontenListe } = sammleBuchungen(eingabe, daten);
    const mitKonto = !!(eingabe.konto || eingabe.kontotyp);
    const passt = (k) => (!eingabe.kontotyp || k.typ === eingabe.kontotyp) && (!eingabe.konto || enthaelt(k.name, eingabe.konto));
    // Bewegung eines Kontos in seiner natürlichen Richtung: Aufwand und Aktiven wachsen im Soll, Ertrag und Passiven im Haben.
    const bewegungen = (b) => [
        ...(!mitKonto || passt(b.soll) ? [{ konto: b.soll, betrag: ['Aktiv', 'Aufwand'].includes(b.soll.typ) ? b.betrag : -b.betrag }] : []),
        ...(!mitKonto || passt(b.haben) ? [{ konto: b.haben, betrag: ['Aktiv', 'Aufwand'].includes(b.haben.typ) ? -b.betrag : b.betrag }] : [])
    ];
    const treffer = alle
        .filter(b => (!eingabe.objekte?.length || eingabe.objekte.includes(b.objekt))
            && (!eingabe.unterobjekt || enthaelt(b.unterobjekt, eingabe.unterobjekt))
            && (!eingabe.text || enthaelt(b.text, eingabe.text))
            && (!eingabe.nur_markierung || b.marken.includes(eingabe.nur_markierung))
            && (eingabe.betrag_von === undefined || b.betrag >= Math.round(eingabe.betrag_von * 100))
            && (eingabe.betrag_bis === undefined || b.betrag <= Math.round(eingabe.betrag_bis * 100))
            && (!mitKonto || passt(b.soll) || passt(b.haben)))
        .map(b => ({ ...b, bewegungen: bewegungen(b) }));

    const typen = new Set(treffer.flatMap(b => b.bewegungen.map(x => x.konto.typ)));
    const wert = mitKonto && typen.size <= 1 ? (b) => summiere(b.bewegungen, 'betrag') : (b) => b.betrag;
    const sortiert = {
        neueste: (a, b) => b.datum.localeCompare(a.datum), aelteste: (a, b) => a.datum.localeCompare(b.datum), groesste: (a, b) => b.betrag - a.betrag
    }[eingabe.sortierung || 'neueste'];
    const zeilen = [...treffer].sort(sortiert).slice(0, auswahlZeilen(eingabe));
    const jeKonto = (b) => b.bewegungen.map(x => [x.konto.name, x]);

    return ohneLeere({
        anzahl: new Set(treffer.map(b => b.id)).size,
        summe_chf: chf(summiere(treffer, wert)),
        summe_bedeutet: mitKonto && typen.size <= 1
            ? 'Veränderung der passenden Konten (Aufwand und Aktiven: Soll minus Haben, Ertrag und Passiven: Haben minus Soll). Rückbuchungen sind abgezogen.'
            : 'Summe der Buchungsbeträge, ohne Rücksicht auf Soll und Haben. Kein Gewinn und kein Kontostand.',
        konten: mitKonto ? gruppiere(treffer, jeKonto, { summe_rappen: (x) => x.betrag }).gruppen : [],
        ...(eingabe.gruppieren === 'konto' ? gruppiere(treffer, jeKonto, { summe_rappen: (x) => x.betrag })
            : eingabe.gruppieren ? gruppiere(treffer, einfach(b => (['monat', 'jahr'].includes(eingabe.gruppieren) ? zeitraumGruppe(eingabe.gruppieren, b.datum) : b[eingabe.gruppieren])), { summe_rappen: wert }, ['monat', 'jahr'].includes(eingabe.gruppieren))
                : {}),
        buchungen: zeilen.map(b => ohneLeere({
            id: b.archiv ? '' : b.id, datum: b.datum, text: b.text, soll: b.soll.name, haben: b.haben.name, chf: chf(b.betrag), teil_von_chf: b.teilVon ? chf(b.teilVon) : '', objekt: b.objekt, unterobjekt: b.unterobjekt, markierung: b.marken.join(', ')
        })),
        hinweis: [
            treffer.length > zeilen.length && zeilen.length ? `Gezeigt sind ${zeilen.length} von ${treffer.length} Zeilen.` : '',
            eingabe.konto && ![...kontenListe].some(k => enthaelt(k, eingabe.konto)) ? `Kein Konto passt zu «${eingabe.konto}». Konten in diesem Zeitraum: ${[...kontenListe].join(', ')}.` : '',
            alle.length === 0 ? 'In diesem Zeitraum gibt es keine Buchungen.' : ''
        ].filter(Boolean).join(' ')
    });
}

// ---------- Verwaltung ----------

function debitoren(eingabe, daten, heute) {
    const offen = (d) => !istBezahlt(d);
    const name = (d) => `${text(d.vorname)} ${text(d.nachname)}`.trim();
    const treffer = daten.debitoren.filter(d => (eingabe.von || eingabe.bis ? inZeitraum(d.rechnungsdatum, eingabe.von, eingabe.bis) : true)
        && ({ alle: true, offen: offen(d), bezahlt: !offen(d), gemahnt: offen(d) && mahnstufeVon(d) > 0 })[eingabe.status]
        && (eingabe.betrag_von === undefined || d.betrag_rappen >= Math.round(eingabe.betrag_von * 100))
        && (eingabe.betrag_bis === undefined || d.betrag_rappen <= Math.round(eingabe.betrag_bis * 100))
        && (!eingabe.suche || enthaelt([name(d), d.ort, d.produkte, d.nummer].join(' '), eingabe.suche)));
    const schluessel = { kunde: name, ort: (d) => d.ort, status: (d) => d.bezahlt_status || 'Nein' }[eingabe.gruppieren] || ((d) => zeitraumGruppe(eingabe.gruppieren, text(d.rechnungsdatum)));
    const zeilen = [...treffer].sort((a, b) => text(b.rechnungsdatum).localeCompare(text(a.rechnungsdatum))).slice(0, auswahlZeilen(eingabe));
    return ohneLeere({
        anzahl: treffer.length, summe_chf: chf(summiere(treffer, 'betrag_rappen')), davon_offen_chf: chf(summiere(treffer.filter(offen), 'betrag_rappen')),
        ...(eingabe.gruppieren ? gruppiere(treffer, einfach(schluessel), { summe_rappen: (d) => d.betrag_rappen }, ['monat', 'jahr'].includes(eingabe.gruppieren)) : {}),
        rechnungen: zeilen.map(d => ohneLeere({
            id: d.id, nummer: text(d.nummer), datum: text(d.rechnungsdatum), kunde: name(d), ort: text(d.ort), produkte: text(d.produkte), chf: chf(d.betrag_rappen),
            bezahlt: d.bezahlt_status || 'Nein', bezahlt_am: text(d.bezahlt_am), mahnstufe: mahnstufeVon(d) || '', gemahnt_am: text(d.gemahnt_am),
            offen_seit_tagen: offen(d) && istTag(text(d.rechnungsdatum)) ? tageZwischen(d.rechnungsdatum, heute) : ''
        })),
        hinweis: treffer.length > zeilen.length && zeilen.length ? `Gezeigt sind ${zeilen.length} von ${treffer.length} Rechnungen.` : ''
    });
}

function verkaeufeEvents(eingabe, daten) {
    const bezeichnung = (v) => text(v.event_name || v.typ);
    const treffer = daten.verkaeufe_events.filter(v => inZeitraum(v.datum, eingabe.von, eingabe.bis) && (!eingabe.suche || enthaelt(`${bezeichnung(v)} ${text(v.ort)}`, eingabe.suche)));
    const stueck = (v) => summiere(v.produkte || [], 'anzahl'), betrag = (v) => summiere(v.produkte || [], 'betrag_rappen');
    const werte = { summe_rappen: betrag, stueck };
    const nachProdukt = (v) => (v.produkte || []).map(p => [text(p.name), { produkte: [p] }]);
    const zeilen = [...treffer].sort((a, b) => b.datum.localeCompare(a.datum)).slice(0, auswahlZeilen(eingabe));
    return ohneLeere({
        anzahl: treffer.length, summe_chf: chf(summiere(treffer, betrag)), stueck: summiere(treffer, stueck),
        ...(eingabe.gruppieren === 'produkt' ? gruppiere(treffer, nachProdukt, werte)
            : eingabe.gruppieren ? gruppiere(treffer, einfach(v => (eingabe.gruppieren === 'event' ? bezeichnung(v) : zeitraumGruppe(eingabe.gruppieren, v.datum))), werte, eingabe.gruppieren !== 'event') : {}),
        verkaeufe: zeilen.map(v => ohneLeere({
            id: v.id, datum: v.datum, art: v.typ === 'sonstige' ? 'Sonstige Verkäufe' : 'Markt / Ausstellung', bezeichnung: bezeichnung(v), ort: text(v.ort), chf: chf(betrag(v)),
            produkte: (v.produkte || []).map(p => ({ name: text(p.name), stueck: Number(p.anzahl) || 0, chf: chf(p.betrag_rappen) }))
        })),
        hinweis: treffer.length > zeilen.length && zeilen.length ? `Gezeigt sind ${zeilen.length} von ${treffer.length} Einträgen.` : ''
    });
}

function ferienwohnung(eingabe, daten) {
    const bezahlt = (f) => (f.bezahlt || 'Nein') !== 'Nein';
    const naechte = (f) => (istTag(text(f.datum_bis)) ? tageZwischen(f.datum_von, f.datum_bis) : 0);
    const treffer = daten.ferienwohnung_buchungen.filter(f => f.datum_von && (f.datum_bis || f.datum_von) >= eingabe.von && f.datum_von <= eingabe.bis
        && ({ alle: true, ja: bezahlt(f), nein: !bezahlt(f) })[eingabe.bezahlt || 'alle']
        && (!eingabe.suche || enthaelt([f.name, f.anbieter, f.objekt].join(' '), eingabe.suche)));
    const werte = { preis_rappen: (f) => f.preis_rappen, netto_rappen: (f) => f.netto_rappen, naechte };
    const zeitlich = ['monat', 'jahr'].includes(eingabe.gruppieren);
    const zeilen = [...treffer].sort((a, b) => a.datum_von.localeCompare(b.datum_von)).slice(0, auswahlZeilen(eingabe));
    return ohneLeere({
        anzahl: treffer.length, naechte: summiere(treffer, naechte), preis_chf: chf(summiere(treffer, 'preis_rappen')), netto_chf: chf(summiere(treffer, 'netto_rappen')),
        reinigung_chf: chf(summiere(treffer, 'reinigung_rappen')), kurtaxe_chf: chf(summiere(treffer, 'kurtaxe_rappen')), unbezahlt_preis_chf: chf(summiere(treffer.filter(f => !bezahlt(f)), 'preis_rappen')),
        ...(eingabe.gruppieren ? gruppiere(treffer, einfach(f => (zeitlich ? zeitraumGruppe(eingabe.gruppieren, f.datum_von) : eingabe.gruppieren === 'wohnung' ? f.objekt : f.anbieter)), werte, zeitlich) : {}),
        aufenthalte: zeilen.map(f => ohneLeere({
            id: f.id, wohnung: text(f.objekt), von: f.datum_von, bis: text(f.datum_bis), naechte: naechte(f), gast: text(f.name), erwachsene: Number(f.erwachsene) || '', kinder: Number(f.kinder) || '',
            anbieter: text(f.anbieter), preis_chf: chf(f.preis_rappen), netto_chf: chf(f.netto_rappen), reinigung_chf: chf(f.reinigung_rappen), kurtaxe_chf: chf(f.kurtaxe_rappen),
            anzahlung_chf: chf(f.anzahlung_rappen), bezahlt: f.bezahlt || 'Nein'
        })),
        hinweis: treffer.length > zeilen.length && zeilen.length ? `Gezeigt sind ${zeilen.length} von ${treffer.length} Aufenthalten.` : ''
    });
}

function kundenSuchen(eingabe, daten) {
    const treffer = daten.kunden_adressen.filter(k => enthaelt([k.kundennummer, k.vorname, k.nachname, k.ort].join(' '), eingabe.suche));
    const zeilen = [...treffer].sort((a, b) => kundenName(a).localeCompare(kundenName(b), 'de-CH')).slice(0, auswahlZeilen(eingabe));
    return ohneLeere({
        anzahl: treffer.length,
        kunden: zeilen.map(k => {
            const rechnungen = daten.debitoren.filter(d => d.kunde_id === k.id).map(d => text(d.rechnungsdatum)).sort();
            return ohneLeere({ id: k.id, kundennummer: text(k.kundennummer), name: kundenName(k), ort: text(k.ort), rechnungen: rechnungen.length || '', letzte_rechnung: rechnungen.at(-1) });
        }),
        hinweis: treffer.length > zeilen.length && zeilen.length ? `Gezeigt sind ${zeilen.length} von ${treffer.length} Kunden.` : ''
    });
}

// ---------- Schnittstelle für die Seite ----------

const BUCHHALTUNG = ['buchungen', 'eroeffnungsbilanz', ARCHIV];
const zeitraumText = (e) => (!e.von && !e.bis ? '' : e.von?.slice(0, 4) === e.bis?.slice(0, 4) ? ` ${e.von.slice(0, 4)}` : ` ${[e.von, e.bis].filter(Boolean).map(t => t.slice(0, 4)).join('–')}`);
const suchText = (...teile) => teile.filter(Boolean).map(t => ` «${t}»`).join('');
const AUSFUEHRUNG = {
    jahresabschluss: { sammlungen: BUCHHALTUNG, rechne: jahresabschluss, titel: (e) => `${e.umfang === 'alles' ? 'Erfolgsrechnung und Bilanz' : 'Erfolgsrechnung'} ${(e.jahre || []).join(', ')}` },
    buchungen_suchen: { sammlungen: BUCHHALTUNG, rechne: buchungenSuchen, titel: (e) => `Journal${zeitraumText(e)}${suchText(e.konto, e.text)}` },
    debitoren: { sammlungen: ['debitoren'], rechne: debitoren, titel: (e) => `Debitoren${zeitraumText(e)}${suchText(e.suche)}` },
    verkaeufe_events: { sammlungen: ['verkaeufe_events'], rechne: verkaeufeEvents, titel: (e) => `Verkäufe & Events${zeitraumText(e)}${suchText(e.suche)}` },
    ferienwohnung: { sammlungen: ['ferienwohnung_buchungen'], rechne: ferienwohnung, titel: (e) => `Ferienwohnung${zeitraumText(e)}${suchText(e.suche)}` },
    kunden_suchen: { sammlungen: ['kunden_adressen', 'debitoren'], rechne: kundenSuchen, titel: (e) => `Adressliste${suchText(e.suche)}` }
};

export const sammlungenFuer = (name) => AUSFUEHRUNG[name]?.sammlungen || [];
// Kurzer Name für die Anzeige, z.B. "Journal 2026 «Werbe»". Die Angaben können unvollständig sein.
export function beschreibeAufruf(name, eingabe) {
    try { return AUSFUEHRUNG[name].titel(eingabe || {}).trim(); } catch (e) { return 'Daten der App'; }
}

// Führt einen Aufruf der KI aus. Liefert { inhalt, fehler }: Einen Fehler liest die KI und versucht es anders.
export function fuehreAus(name, eingabe, daten, heute) {
    const beschreibung = WERKZEUGE.find(w => w.name === name);
    if (!beschreibung) return { inhalt: `Das Werkzeug «${name}» gibt es nicht.`, fehler: true };
    const ungueltig = pruefeEingabe(beschreibung.input_schema, eingabe);
    if (ungueltig) return { inhalt: `Ungültige Angaben: ${ungueltig}`, fehler: true };
    try {
        return { inhalt: JSON.stringify(AUSFUEHRUNG[name].rechne(eingabe, daten, heute)), fehler: false };
    } catch (e) {
        console.error(e);
        return { inhalt: `Das Werkzeug ist fehlgeschlagen: ${e.message}`, fehler: true };
    }
}

// Angaben, die zu jeder Frage gehören: Tag und vorhandene Jahre.
export function zusammenhang(heute, archivDokumente) {
    const wochentag = new Date(`${heute}T12:00:00`).toLocaleDateString('de-CH', { weekday: 'long' });
    const alte = archivJahre(archivDokumente).sort();
    return `Heute ist ${wochentag}, ${heute}. Jahre in der App: ab ${ERSTES_JAHR}${alte.length ? `, dazu aus dem Excel-Archiv ${alte.join(', ')}` : ''}.`;
}
