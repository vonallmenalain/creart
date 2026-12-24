import test from 'node:test';
import assert from 'node:assert/strict';
import { erstelleAuszug, beschreibeAuswahl } from '../js/freigabe-daten.js';

const auswahl = {
    titel: 'Abschluss 2026', von: '2026-01-01', bis: '2026-12-31', objekte: ['Creart', 'Ferienwohnung'],
    bereiche: ['er', 'bilanz', 'journal'], intern: false, privat: true, nachverfolgung: true, markierungen: false, namen: false, hinweis: false
};
const buchung = (id, felder) => ({ id, datum_eingabe: '2026-05-01', objekt: 'Creart', unterobjekt: '', text: id, betrag: 10000, soll: '1020', haben: '3200', intern_only: false, privat: false, nachverfolgung: false, erstellt_am: 'x', geaendert_am: 'y', ...felder });
const daten = {
    buchungen: [
        buchung('normal'),
        buchung('geheim', { intern_only: true, betrag: 7777 }),
        buchung('teils', { intern_only: true, anteil_intern: 3333, betrag: 10000 }),
        buchung('privat', { privat: true, soll: '2000', haben: '1020', betrag: 500 }),
        buchung('foto', { objekt: 'Photographic', betrag: 4242 }),
        buchung('vorjahr', { datum_eingabe: '2025-12-31' })
    ],
    eroeffnungsbilanz: [{ id: '2026_1020_Creart', betrag: 100000 }, { id: '2026_2000_Creart', betrag: 100000 }, { id: '2026_1020_Photographic', betrag: 999 }],
    verkaeufe_events: [{ datum: '2026-06-01', event_name: 'Markt', ort: 'Bern', notiz: 'nur intern', produkte: [{ name: 'Schals', anzahl: 2, betrag_rappen: 5000 }] }],
    debitoren: [{ nummer: '12', rechnungsdatum: '2026-03-01', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Weg 1', ort: 'Bern', betrag_rappen: 8000, bezahlt_status: 'Nein', mahnung: 'ruft an' }],
    ferienwohnung_buchungen: [{ objekt: 'Studio', datum_von: '2025-12-30', datum_bis: '2026-01-03', name: 'Gast Muster', email: 'gast@example.com', preis_rappen: 40000, netto_rappen: 35000, bezahlt: 'Ja' }]
};

test('ausgeblendete Buchungen stehen nirgends im Auszug', () => {
    const auszug = erstelleAuszug(auswahl, daten);
    const roh = JSON.stringify(auszug);
    ['geheim', '7777', '3333', 'foto', '4242', 'vorjahr', 'Intern', 'Teilbuchung', 'erstellt_am'].forEach(wort => assert.ok(!roh.includes(wort), wort));
    assert.deepEqual(auszug.journal.map(b => [b.text, b.betrag]), [['normal', 10000], ['teils', 6667], ['privat', 500]]);
    assert.equal(auszug.er.totalErtrag, 16667);
    assert.equal(auszug.bilanz.differenz, 0);
    assert.equal('ausgeblendet' in auszug, false);
});

test('geteilte Buchung: eine Zeile ohne, einzelne Teile mit Markierungen', () => {
    const buchungen = [buchung('halb', { privat: true, anteil_privat: 2500 }), buchung('halb-intern', { intern_only: true, anteil_intern: 1000, privat: true, anteil_privat: 2000 })];
    const journal = (extra) => erstelleAuszug({ ...auswahl, ...extra }, { ...daten, buchungen }).journal.map(b => b.betrag);
    assert.deepEqual(journal({}), [10000, 9000]);
    assert.deepEqual(journal({ markierungen: true }), [7500, 2500, 7000, 2000]);
});

test('ganz intern und teils privat (oder umgekehrt): bleibt ganz weg', () => {
    const buchungen = [
        buchung('normal'),
        buchung('ganz-intern', { intern_only: true, anteil_intern: 0, privat: true, anteil_privat: 2500 }),
        buchung('ganz-privat', { intern_only: true, anteil_intern: 3000, privat: true, anteil_privat: 0 })
    ];
    const texte = (extra) => erstelleAuszug({ ...auswahl, ...extra }, { ...daten, buchungen }).journal.map(b => `${b.text} ${b.betrag}`);
    assert.deepEqual(texte({}), ['normal 10000', 'ganz-privat 7000']);
    assert.deepEqual(texte({ intern: true, privat: false }), ['normal 10000', 'ganz-intern 7500']);
    assert.deepEqual(texte({ privat: false }), ['normal 10000']);
    assert.deepEqual(texte({ intern: true }), ['normal 10000', 'ganz-intern 10000', 'ganz-privat 10000']);
    assert.equal(erstelleAuszug({ ...auswahl, privat: false, hinweis: true }, { ...daten, buchungen }).ausgeblendet, 2);
});

test('nicht gewählte Bereiche fehlen ganz', () => {
    const auszug = erstelleAuszug({ ...auswahl, bereiche: ['er'] }, daten);
    assert.deepEqual(Object.keys(auszug).sort(), ['bereiche', 'bis', 'er', 'objekte', 'stand', 'titel', 'von']);
});

test('auf Wunsch mit Intern, Markierungen und Hinweis', () => {
    const alles = erstelleAuszug({ ...auswahl, intern: true, markierungen: true, hinweis: true }, daten);
    assert.equal(alles.er.totalErtrag, 27777);
    assert.deepEqual(alles.journal.find(b => b.text === 'geheim').marken, ['Intern']);
    assert.equal(alles.ausgeblendet, 0);
    assert.equal(erstelleAuszug({ ...auswahl, hinweis: true }, daten).ausgeblendet, 2);
});

test('Verwaltung: Namen nur auf Wunsch, nie Adressen, Mails oder Bemerkungen', () => {
    const bereiche = ['verkaeufe', 'debitoren', 'ferienwohnung'];
    const ohne = JSON.stringify(erstelleAuszug({ ...auswahl, bereiche }, daten));
    ['Beispiel', 'Gast Muster', 'Weg 1', 'example.com', 'ruft an', 'nur intern'].forEach(w => assert.ok(!ohne.includes(w), w));
    const mit = erstelleAuszug({ ...auswahl, bereiche, namen: true }, daten);
    assert.equal(mit.debitoren[0].name, 'Anna Beispiel');
    assert.equal(mit.ferienwohnung[0].name, 'Gast Muster');
    ['Weg 1', 'example.com', 'ruft an'].forEach(w => assert.ok(!JSON.stringify(mit).includes(w), w));
    assert.equal(mit.verkaeufe[0].betrag, 5000);
});

test('Zeitraum über zwei Jahre wird abgelehnt', () => {
    assert.throws(() => erstelleAuszug({ ...auswahl, von: '2025-06-01' }, daten), /innerhalb eines Jahres/);
});

test('beschreibt die Auswahl', () => {
    assert.equal(beschreibeAuswahl(auswahl), 'Erfolgsrechnung, Bilanz, Journal · Creart, Ferienwohnung · ohne Intern');
    assert.equal(beschreibeAuswahl({ ...auswahl, bereiche: ['debitoren'] }), 'Debitoren');
});
