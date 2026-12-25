// Alle Namen und Zahlen hier sind erfunden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findeKunde, mahnstufeVon, mitNummer, naechsteRechnungsnummer, pruefeAufenthalt, pruefeBuchung, pruefeDebitor, pruefeVerkauf } from '../js/eintraege.js';

const buchung = (extra) => pruefeBuchung({ datum_eingabe: '2026-05-01', text: 'Stoff', betrag: 10000, soll: '4000', haben: '1020', intern_only: false, privat: false, anteil_intern: 0, anteil_privat: 0, ...extra });

test('Buchung: Pflichtfelder, Konten und Betrag', () => {
    assert.equal(buchung(), '');
    assert.equal(buchung({ betrag: -500 }), '', 'Rückbuchungen sind erlaubt');
    assert.match(buchung({ datum_eingabe: '' }), /ausfüllen/);
    assert.match(buchung({ text: '  ' }), /ausfüllen/);
    assert.match(buchung({ haben: '4000' }), /identisch/);
    assert.match(buchung({ betrag: 0 }), /ungleich 0/);
    assert.match(buchung({ betrag: NaN }), /ungleich 0/);
});

test('Buchung: Anteile Intern und Privat', () => {
    assert.equal(buchung({ intern_only: true, privat: true }), '');
    assert.equal(buchung({ intern_only: true, privat: true, anteil_intern: 4000, anteil_privat: 6000 }), '');
    assert.match(buchung({ intern_only: true, privat: true, anteil_intern: 4000 }), /bei beiden/);
    assert.match(buchung({ intern_only: true, anteil_intern: 10001 }), /nicht grösser/);
    assert.match(buchung({ intern_only: true, anteil_intern: -1 }), /positive/);
    assert.match(buchung({ intern_only: true, anteil_intern: 100, betrag: -500 }), /positiven Beträgen/);
});

test('Verkauf, Debitor und Aufenthalt', () => {
    assert.equal(pruefeVerkauf({ datum: '2026-05-01', event_name: 'Markt', produkte: [{}] }), '');
    assert.match(pruefeVerkauf({ datum: '2026-05-01', event_name: '', produkte: [{}] }), /Pflichtfelder/);
    assert.match(pruefeVerkauf({ datum: '2026-05-01', event_name: 'Markt', produkte: [] }), /Produkt/);
    assert.equal(pruefeDebitor({ nummer: '7', betrag_rappen: 0 }), '');
    assert.match(pruefeDebitor({ betrag_rappen: 0 }), /Kernfeld/);
    assert.match(pruefeDebitor({ nummer: '7', betrag_rappen: -1 }), /gültigen Betrag/);
    assert.equal(pruefeAufenthalt({ datum_von: '2026-05-01', datum_bis: '2026-05-01', name: 'Gast' }), '');
    assert.match(pruefeAufenthalt({ datum_von: '2026-05-02', datum_bis: '2026-05-01', name: 'Gast' }), /nicht vor/);
});

test('Kunde zu einer Rechnung: zuerst die ganze Adresse, sonst Name und Ort', () => {
    const kunden = [
        { id: 'a', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Weg 1', plz: '3000', ort: 'Bern' },
        { id: 'b', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Gasse 2', plz: '3000', ort: 'Bern' }
    ];
    assert.equal(findeKunde(kunden, { ...kunden[1], vorname: ' anna ' }).id, 'b');
    assert.equal(findeKunde(kunden, { vorname: 'Anna', nachname: 'Beispiel', ort: 'Bern' }).id, 'a');
    assert.equal(findeKunde(kunden, { vorname: 'Anna', nachname: 'Beispiel', ort: 'Thun' }), null);
});

test('Rechnungsnummer und Mahnstufe', () => {
    const liste = [{ id: '1', nummer: '2026-009' }, { id: '2', nummer: '2026-010 ' }, { id: '3', nummer: '2025-044' }, { id: '4', nummer: 'X1' }];
    assert.equal(naechsteRechnungsnummer(liste, '2026'), '2026-011');
    assert.equal(naechsteRechnungsnummer(liste, '2027'), '2027-001');
    assert.equal(mitNummer(liste, ' x1').id, '4');
    assert.equal(mitNummer(liste, 'X1', '4'), null);
    assert.deepEqual([{ mahnstufe: 2 }, { mahnung: '3. Mahnung gesendet' }, { mahnung: 'Mahnung' }, {}].map(mahnstufeVon), [2, 3, 1, 0]);
});
