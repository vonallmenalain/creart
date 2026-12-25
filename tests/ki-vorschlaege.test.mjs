// Alle Namen, Adressen und Zahlen hier sind erfunden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VORSCHLAG_WERKZEUGE, bereiteVor, beschreibeKnopf, beschreibeStand, beschreibeVorschlag, istVorschlag, pruefeStand, sammlungenZumSpeichern, vorschlagSammlungen } from '../js/ki-vorschlaege.js';
import { formatCHF } from '../js/utils.js';

const basis = () => ({
    buchungen: [
        { id: 'b1', datum_eingabe: '2026-05-01', objekt: 'Creart', unterobjekt: '', text: 'Stoff', betrag: 10000, soll: '4000', haben: '1020', intern_only: false, privat: true, nachverfolgung: false, anteil_intern: 0, anteil_privat: 3000 },
        { id: 'b2', datum_eingabe: '2026-06-01', objekt: 'Ferienwohnung', unterobjekt: 'Studio', text: 'Miete', betrag: 50000, soll: '1020', haben: '3000', intern_only: false, privat: false, nachverfolgung: false }
    ],
    kunden_adressen: [
        { id: 'k1', kundennummer: 'K0001', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Geheimweg 1', plz: '3999', ort: 'Bern', produkte: 'Geheime Notiz' },
        { id: 'k2', kundennummer: 'K0002', vorname: 'Anna', nachname: 'Beispiel', strasse: '', plz: '', ort: 'Thun', produkte: 'Zweite Geheimnotiz' }
    ],
    debitoren: [
        { id: 'd1', debitor_id: 'D-2026-001', nummer: '2026-004', rechnungsdatum: '2026-04-01', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Geheimweg 1', plz: '3999', ort: 'Bern', betrag_rappen: 9000, bezahlt_status: 'Nein', bezahlt_am: '', mahnung: '1. Mahnung gesendet', online: 'Mail', kunde_id: 'k1', kunde_nummer: 'K0001', produkte: 'Schal' },
        { id: 'd2', nummer: '2026-005', rechnungsdatum: '2026-04-02', vorname: 'Anna', nachname: 'Beispiel', ort: 'Bern', betrag_rappen: 100, bezahlt_status: 'Nein', kunde_id: 'k2', kunde_nummer: 'K0002' }
    ],
    verkaeufe_events: [{ id: 'v1', typ: 'markt', datum: '2026-03-01', event_name: 'Markt Thun', ort: 'Regen', produkte: [{ betrag_rappen: 4500, name: 'Schals', anzahl: 1 }] }],
    ferienwohnung_buchungen: [{ id: 'f1', objekt: 'Studio', datum_von: '2026-07-01', datum_bis: '2026-07-08', name: 'Gast Eins', email: 'geheim@example.com', telefon: '0790000000', adresse: 'Geheimgasse 2', bemerkungen: 'Geheim', preis_rappen: 80000, bezahlt: 'Nein' }],
    eroeffnungsbilanz: [{ id: '2026_1020_Creart', year: '2026', accountId: '1020', objekt: 'Creart', betrag: 100000 }]
});

// Ein Gespräch: Jeder Aufruf baut auf den Vorschlägen der vorherigen auf.
function gespraech(daten = basis()) {
    let id = 0;
    const g = {
        daten, vorschlaege: [],
        ruf(name, ...eintraege) {
            const r = bereiteVor(name, { eintraege }, { daten, heute: '2026-12-24', neueId: () => `neu${++id}`, vorschlaege: g.vorschlaege, frage: 0 });
            g.vorschlaege = r.vorschlaege;
            return r;
        },
        gut(name, ...eintraege) { const r = g.ruf(name, ...eintraege); assert.equal(r.fehler, false, r.inhalt); return JSON.parse(r.inhalt); },
        schlecht(name, ...eintraege) { const vorher = g.vorschlaege, r = g.ruf(name, ...eintraege); assert.equal(r.fehler, true, r.inhalt); assert.equal(g.vorschlaege, vorher, 'Bei einem Fehler ändert sich nichts'); return r.inhalt; },
        status(nr, status) { g.vorschlaege = g.vorschlaege.map(v => (v.nr === nr ? { ...v, status } : v)); },
        nr: (nr) => g.vorschlaege.find(v => v.nr === nr)
    };
    return g;
}
const buchung = (extra) => ({ aktion: 'neu', datum: '2026-12-20', text: 'Inserat', betrag_chf: 120.5, soll: '6300', haben: '1020', objekt: 'Creart', ...extra });
const angaben = (v) => Object.fromEntries(beschreibeVorschlag(v).angaben.map(a => [a.name, a.alt === undefined ? a.wert : `${a.alt} → ${a.wert}`]));

test('Beschreibungen sind vollständig und in sich stimmig', () => {
    assert.equal(VORSCHLAG_WERKZEUGE.length, 6);
    VORSCHLAG_WERKZEUGE.forEach(w => {
        assert.ok(istVorschlag(w.name));
        assert.ok(vorschlagSammlungen(w.name).length > 0);
        assert.match(w.description, /Speichert nichts/);
        const eintrag = w.input_schema.properties.eintraege.items;
        eintrag.required.forEach(f => assert.ok(eintrag.properties[f], `${w.name}: ${f}`));
    });
    assert.equal(istVorschlag('debitoren'), false);
});

test('neue Buchungen: gleiche Felder wie das Formular, Beträge in Rappen', () => {
    const g = gespraech();
    const r = g.gut('buchungen_vorbereiten', buchung(), buchung({ betrag_chf: 1000.05, text: ' Miete ', soll: '1020', haben: '3000', objekt: 'Ferienwohnung', unterobjekt: 'Studio', anteil_privat_chf: 200 }));
    assert.deepEqual(r.vorbereitet.map(v => v.nr), ['V1', 'V2']);
    assert.match(r.vorbereitet[0].eintrag, /Buchung neu: 20\.12\.2026 · Inserat, CHF 120\.50/);
    assert.deepEqual(g.nr('V1').daten, {
        datum_eingabe: '2026-12-20', text: 'Inserat', betrag: 12050, soll: '6300', haben: '1020', objekt: 'Creart', unterobjekt: '',
        intern_only: false, anteil_intern: 0, privat: false, anteil_privat: 0, nachverfolgung: false
    });
    const zweite = g.nr('V2').daten;
    assert.deepEqual([zweite.betrag, zweite.text, zweite.unterobjekt, zweite.privat, zweite.anteil_privat], [100005, 'Miete', 'Studio', true, 20000]);
    assert.notEqual(g.nr('V1').id, g.nr('V2').id);
});

test('Buchungen: Ungültiges wird erklärt und nichts davon vorbereitet', () => {
    const g = gespraech();
    assert.match(g.schlecht('buchungen_vorbereiten', buchung(), buchung({ haben: '6300' })), /Eintrag 2: .*identisch/);
    const { betrag_chf, ...ohneBetrag } = buchung();
    assert.match(g.schlecht('buchungen_vorbereiten', ohneBetrag), /«betrag_chf» fehlt/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ betrag_chf: 1.005 })), /Nachkommastellen/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ datum: '2025-12-31' })), /Excel-Archiv/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ datum: '2028-01-01' })), /zwischen 2026 und 2027/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ datum: '2026-02-30' })), /Datum/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ soll: '9999' })), /«soll»/);
    assert.match(g.schlecht('buchungen_vorbereiten', buchung({ unterobjekt: 'Studio' })), /Unterobjekt/);
    assert.match(g.schlecht('buchungen_vorbereiten', { aktion: 'aendern', betrag_chf: 5 }), /«id» fehlt/);
    assert.match(g.schlecht('buchungen_vorbereiten', { aktion: 'aendern', id: 'weg', betrag_chf: 5 }), /gibt es nicht/);
    assert.match(g.schlecht('buchungen_vorbereiten', { aktion: 'aendern', id: 'b1', text: 'Stoff' }), /ändert sich nichts/);
    assert.match(g.schlecht('buchungen_vorbereiten', { ...buchung(), geheim: 1 }), /Unbekannte Angabe/);
});

test('Buchung ändern: nur geänderte Felder, mit dem bisherigen Wert', () => {
    const g = gespraech();
    g.gut('buchungen_vorbereiten', { aktion: 'aendern', id: 'b1', betrag_chf: 110, privat: false });
    assert.deepEqual(g.nr('V1').daten, { betrag: 11000, privat: false, anteil_privat: 0 });
    assert.deepEqual(angaben(g.nr('V1')), { Betrag: '100.00 → 110.00', Privat: 'Ja → Nein', 'Anteil privat': '30.00 → 0.00' });
    // Eine zweite Änderung am gleichen Eintrag ergänzt die offene.
    g.gut('buchungen_vorbereiten', { aktion: 'aendern', id: 'V1', text: 'Stoffe' });
    assert.equal(g.nr('V1').status, 'ersetzt');
    assert.deepEqual(g.nr('V2').daten, { text: 'Stoffe', betrag: 11000, privat: false, anteil_privat: 0 });
    g.gut('buchungen_vorbereiten', { aktion: 'aendern', id: 'b2', objekt: 'Creart' });
    assert.deepEqual(g.nr('V3').daten, { objekt: 'Creart', unterobjekt: '' });
    assert.match(g.schlecht('buchungen_vorbereiten', { aktion: 'aendern', id: 'b1', betrag_chf: 20, anteil_privat_chf: 30, privat: true }), /nicht grösser/);
});

test('offene Vorschläge korrigieren und zurückziehen, der gespeicherte Eintrag bleibt', () => {
    const g = gespraech();
    g.gut('buchungen_vorbereiten', buchung());
    const { id } = g.nr('V1');
    g.gut('buchungen_vorbereiten', { aktion: 'aendern', id: 'V1', betrag_chf: 130 });
    assert.deepEqual([g.nr('V1').status, g.nr('V2').id, g.nr('V2').aktion, g.nr('V2').daten.betrag, g.nr('V2').daten.text], ['ersetzt', id, 'neu', 13000, 'Inserat']);
    assert.match(g.schlecht('buchungen_vorbereiten', { aktion: 'aendern', id: 'V1', betrag_chf: 1 }), /gilt nicht mehr/);
    assert.deepEqual(g.gut('buchungen_vorbereiten', { aktion: 'loeschen', id: 'V2' }).zurueckgezogen, ['V2']);
    // Auch bei einer offenen Änderung heisst «loeschen»: Vorschlag zurückziehen, nicht den Eintrag löschen.
    g.gut('buchungen_vorbereiten', { aktion: 'aendern', id: 'b1', betrag_chf: 130 });
    g.gut('buchungen_vorbereiten', { aktion: 'loeschen', id: 'V3' });
    assert.equal(g.vorschlaege.some(v => v.status === 'offen'), false);
    assert.match(g.schlecht('debitoren_vorbereiten', { aktion: 'loeschen', id: 'V3' }), /kein Vorschlag aus diesem Bereich/);
});

test('ein gespeicherter Vorschlag lässt sich über seine Nummer ändern und löschen', () => {
    const g = gespraech();
    g.gut('buchungen_vorbereiten', buchung());
    const { id, daten } = g.nr('V1');
    g.daten.buchungen.push({ id, ...daten });
    g.status('V1', 'gespeichert');
    g.gut('buchungen_vorbereiten', { aktion: 'loeschen', id: 'V1' });
    assert.deepEqual([g.nr('V1').status, g.nr('V2').aktion, g.nr('V2').id], ['gespeichert', 'loeschen', id]);
    assert.match(g.gut('buchungen_vorbereiten', buchung()).vorbereitet[0].hinweise[0], /gibt es schon/);
});

test('Debitor für einen bestehenden Kunden: Adresse kommt aus der App, nicht an die KI', () => {
    const g = gespraech();
    const r = g.gut('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', kunde_id: 'k1', betrag_chf: 90, produkte: 'Schal' });
    assert.match(r.vorbereitet[0].eintrag, /2026-006 · Anna Beispiel, CHF 90\.00/);
    assert.equal(r.vorbereitet[0].hinweise, undefined);
    const { daten } = g.nr('V1');
    assert.deepEqual([daten.strasse, daten.plz, daten.ort, daten.kunde_id, daten.kunde_nummer, daten.bezahlt_status, daten.mahnstufe, daten.betrag_rappen], ['Geheimweg 1', '3999', 'Bern', 'k1', 'K0001', 'Nein', 0, 9000]);
    assert.equal(angaben(g.nr('V1')).Strasse, 'Geheimweg 1', 'Die Person sieht die Adresse');
    // Die nächste Nummer berücksichtigt auch offene Vorschläge.
    assert.match(g.gut('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', kunde_id: 'k1', betrag_chf: 5 }).vorbereitet[0].eintrag, /2026-007/);
    assert.match(g.schlecht('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', kunde_id: 'k9', betrag_chf: 5 }), /kunden_suchen/);
    assert.match(g.schlecht('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', betrag_chf: 5 }), /Name .* fehlt/);
});

test('Debitor für eine neue Person und Wechsel der Person', () => {
    const g = gespraech();
    const neu = (extra) => ({ aktion: 'neu', datum: '2026-12-24', betrag_chf: 5, ...extra });
    assert.match(g.gut('debitoren_vorbereiten', neu({ vorname: 'Beat', nachname: 'Muster', ort: 'Thun' })).vorbereitet[0].hinweise.join(), /Neuer Kunde: Beat Muster/);
    assert.equal(g.nr('V1').daten.kunde_id, '');
    // Gleicher Name und Ort wie in der Adressliste: Der bestehende Kunde wird verwendet.
    g.gut('debitoren_vorbereiten', neu({ vorname: 'anna', nachname: 'beispiel', ort: 'bern' }));
    assert.equal(g.nr('V2').daten.kunde_id, 'k1');
    assert.match(g.gut('debitoren_vorbereiten', neu({ vorname: 'Anna', nachname: 'Beispiel', ort: 'Chur' })).vorbereitet[0].hinweise.join(), /Namen gibt es schon .*K0001/);
    // Andere Person im gleichen Vorschlag: Die Adresse der ersten darf nicht stehen bleiben.
    g.gut('debitoren_vorbereiten', { aktion: 'aendern', id: 'V2', vorname: 'Berta' });
    const { daten } = g.nr('V4');
    assert.deepEqual([daten.vorname, daten.nachname, daten.strasse, daten.ort, daten.kunde_id], ['Berta', 'beispiel', '', '', '']);
    assert.match(g.gut('debitoren_vorbereiten', neu({ rechnungsnummer: '2026-004', kunde_id: 'k1' })).vorbereitet[0].hinweise.join(), /2026-004 gibt es schon/);
});

test('Debitor bezahlt und gemahnt: Datum von heute, passend zum Status', () => {
    const g = gespraech();
    g.gut('debitoren_vorbereiten', { aktion: 'aendern', id: 'd1', bezahlt: 'Ja Twint' });
    assert.deepEqual(g.nr('V1').daten, { bezahlt_status: 'Ja Twint', bezahlt_am: '2026-12-24' });
    g.gut('debitoren_vorbereiten', { aktion: 'aendern', id: 'd2', mahnstufe: 1, gemahnt_am: '2026-12-01', bemerkungen_ergaenzen: 'Telefon' });
    assert.deepEqual(g.nr('V2').daten, { mahnstufe: 1, gemahnt_am: '2026-12-01', mahnung: 'Telefon' });
    assert.match(g.schlecht('debitoren_vorbereiten', { aktion: 'aendern', id: 'd2', bezahlt_am: '2026-12-01' }), /bezahlt/);
    g.gut('debitoren_vorbereiten', { aktion: 'aendern', id: 'd1', bezahlt: 'Nein', bemerkungen_ergaenzen: 'Nachtrag' });
    assert.deepEqual(g.nr('V3').daten, { mahnung: '1. Mahnung gesendet\nNachtrag' });
});

test('Zahlung zu einer Rechnung: Karte zeigt den Betrag und warnt bei einem unwahrscheinlichen Tag', () => {
    const g = gespraech();
    const zahlung = (bezahlt_am) => { g.ruf('debitoren_vorbereiten', { aktion: 'aendern', id: 'd1', bezahlt: 'Ja', bezahlt_am }); return beschreibeVorschlag(g.vorschlaege.at(-1)); };
    const gut = zahlung('2026-04-20');
    assert.equal(gut.betrag, '90.00');
    assert.deepEqual(gut.hinweise, []);
    assert.match(zahlung('2026-03-01').hinweise.join(), /vor dem Rechnungsdatum/);
    assert.match(zahlung('2027-04-20').hinweise.join(), /in der Zukunft/);
    // Ein anderer Betrag steht bei den Angaben, nicht im Kopf.
    g.ruf('debitoren_vorbereiten', { aktion: 'aendern', id: 'd1', betrag_chf: 95 });
    const anders = beschreibeVorschlag(g.vorschlaege.at(-1));
    assert.equal(anders.betrag, '');
    assert.ok(anders.angaben.some(a => a.name === 'Betrag' && a.alt === '90.00' && a.wert === '95.00'));
});

test('Kunden: neu, ergänzen, löschen und zusammenführen', () => {
    const g = gespraech();
    assert.match(g.gut('kunden_vorbereiten', { aktion: 'neu', vorname: 'Anna', nachname: 'Beispiel', ort: 'Bern' }).vorbereitet[0].hinweise[0], /K0001/);
    assert.match(g.schlecht('kunden_vorbereiten', { aktion: 'neu', ort: 'Bern' }), /Name fehlt/);
    g.gut('kunden_vorbereiten', { aktion: 'aendern', id: 'k1', bemerkungen_ergaenzen: 'Mag Blau' });
    assert.deepEqual(g.nr('V2').daten, { produkte: 'Geheime Notiz\nMag Blau' });
    assert.match(g.gut('kunden_vorbereiten', { aktion: 'loeschen', id: 'k1' }).vorbereitet[0].hinweise[0], /ist 1 Rechnung verknüpft/);
    g.gut('kunden_vorbereiten', { aktion: 'zusammenfuehren', id: 'k2', doppelte_ids: ['k1'] });
    const v = g.nr('V4');
    assert.deepEqual(v.daten, { vorname: 'Anna', nachname: 'Beispiel', strasse: 'Geheimweg 1', plz: '3999', ort: 'Thun', produkte: 'Zweite Geheimnotiz\n---\nGeheime Notiz' });
    assert.deepEqual(v.doppelte.map(k => k.id), ['k1']);
    assert.match(v.hinweise[0], /gelöscht.*1 Rechnung wird umgehängt/);
    assert.match(g.schlecht('kunden_vorbereiten', { aktion: 'zusammenfuehren', id: 'k2', doppelte_ids: ['k2'] }), /doppelte_ids/);
});

test('Verkäufe, Ferienwohnung und Startsaldi', () => {
    const g = gespraech();
    g.gut('verkaeufe_vorbereiten', { aktion: 'neu', art: 'sonstige', datum: '2026-12-01', bezeichnung: 'Laden', bemerkungen: 'x', produkte: [{ name: 'Mittli', stueck: 0, betrag_chf: 0 }, { name: 'Schals', stueck: 2, betrag_chf: 90 }] });
    assert.deepEqual(g.nr('V1').daten, { typ: 'sonstige', datum: '2026-12-01', event_name: 'Laden', ort: '', produkte: [{ name: 'Schals', anzahl: 2, betrag_rappen: 9000 }] });
    assert.match(g.schlecht('verkaeufe_vorbereiten', { aktion: 'neu', art: 'markt', datum: '2026-12-01', bezeichnung: 'M', produkte: [{ name: 'Schals', stueck: 1, betrag_chf: 1 }, { name: 'Schals', stueck: 1, betrag_chf: 1 }] }), /nur einmal/);
    assert.match(g.schlecht('verkaeufe_vorbereiten', { aktion: 'aendern', id: 'v1', produkte: [{ name: 'Schals', stueck: 1, betrag_chf: 45 }] }), /ändert sich nichts/);

    const fw = { aktion: 'neu', wohnung: 'Studio', von: '2026-07-07', bis: '2026-07-10', gast: 'Gast Zwei' };
    assert.match(g.gut('ferienwohnung_vorbereiten', fw).vorbereitet[0].hinweise[0], /Überschneidet sich mit Gast Eins/);
    assert.equal(g.gut('ferienwohnung_vorbereiten', { ...fw, von: '2026-07-08' }).vorbereitet[0].hinweise, undefined, 'Abreise und Anreise am gleichen Tag');
    assert.deepEqual([g.nr('V2').daten.erwachsene, g.nr('V2').daten.bezahlt, g.nr('V2').daten.preis_rappen], [1, 'Nein', 0]);
    assert.match(g.schlecht('ferienwohnung_vorbereiten', { ...fw, email: 'kein mail' }), /E-Mail/);
    assert.match(g.schlecht('ferienwohnung_vorbereiten', { ...fw, preis_chf: -1 }), /negativ/);

    g.gut('eroeffnungsbilanz_vorbereiten', { jahr: '2026', konto: '1020', objekt: 'Creart', betrag_chf: 1500 }, { jahr: '2027', konto: '1020', objekt: 'Creart', betrag_chf: 5 });
    assert.deepEqual([g.nr('V4').id, g.nr('V4').daten], ['2026_1020_Creart', { year: '2026', accountId: '1020', objekt: 'Creart', betrag: 150000 }]);
    assert.deepEqual(angaben(g.nr('V4')), { Startsaldo: `${formatCHF(100000)} → ${formatCHF(150000)}` });
    assert.match(g.schlecht('eroeffnungsbilanz_vorbereiten', { jahr: '2025', konto: '1020', objekt: 'Creart', betrag_chf: 5 }), /Jahr/);
    assert.match(g.schlecht('eroeffnungsbilanz_vorbereiten', { jahr: '2026', konto: '1020', objekt: 'Creart', betrag_chf: 1000 }), /schon so/);
});

test('gespeicherte Adressen, Mails und Bemerkungen gehen nie an die KI', () => {
    const g = gespraech(), antworten = [];
    const ruf = (name, ...e) => antworten.push(g.ruf(name, ...e).inhalt);
    for (const [name, id] of [['kunden_vorbereiten', 'k1'], ['debitoren_vorbereiten', 'd1'], ['ferienwohnung_vorbereiten', 'f1']]) {
        ruf(name, { aktion: 'loeschen', id });
        ruf(name, { aktion: 'aendern', id, bemerkungen_ergaenzen: 'neu' });
    }
    ruf('kunden_vorbereiten', { aktion: 'zusammenfuehren', id: 'k1', doppelte_ids: ['k2'] });
    ruf('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', betrag_chf: 1, kunde_id: 'k1' });
    ruf('ferienwohnung_vorbereiten', { aktion: 'neu', wohnung: 'Studio', von: '2026-07-01', bis: '2026-07-02', gast: 'Gast Drei' });
    assert.ok(antworten.every(a => a.includes('vorbereitet')));
    assert.doesNotMatch(antworten.join() + beschreibeStand(g.vorschlaege), /geheim|3999|079|example\.com|1\. Mahnung/i);
});

test('vor dem Speichern: schon gespeichert, inzwischen geändert oder gelöscht', () => {
    const g = gespraech();
    g.gut('buchungen_vorbereiten', buchung(), { aktion: 'aendern', id: 'b1', betrag_chf: 110 }, { aktion: 'loeschen', id: 'b2' });
    g.gut('debitoren_vorbereiten', { aktion: 'neu', datum: '2026-12-24', betrag_chf: 1, kunde_id: 'k1' }, { aktion: 'aendern', id: 'd1', bezahlt: 'Ja' });
    g.gut('kunden_vorbereiten', { aktion: 'zusammenfuehren', id: 'k1', doppelte_ids: ['k2'] });
    g.gut('verkaeufe_vorbereiten', { aktion: 'loeschen', id: 'v1' });
    // So kommen die Vorschläge nach einem Neuladen der Seite zurück.
    const v = (nr) => JSON.parse(JSON.stringify(g.nr(nr)));
    assert.deepEqual(sammlungenZumSpeichern(g.vorschlaege).sort(), ['buchungen', 'debitoren', 'kunden_adressen', 'verkaeufe_events']);
    g.vorschlaege.forEach(x => assert.deepEqual(pruefeStand(v(x.nr), g.daten), {}, x.nr));

    const d = basis();
    d.buchungen[0].betrag = 11000;
    d.buchungen.splice(1, 1);
    d.buchungen.push({ id: g.nr('V1').id });
    assert.deepEqual(['V1', 'V2', 'V3'].map(nr => pruefeStand(v(nr), d)), [{ schon: true }, { schon: true }, { schon: true }]);
    d.buchungen[0].betrag = 12000;
    d.debitoren[1].nummer = g.nr('V4').daten.nummer;
    d.debitoren[0].betrag_rappen = 1;
    d.kunden_adressen[1].ort = 'Chur';
    d.verkaeufe_events[0].event_name = 'Anders';
    assert.match(pruefeStand(v('V2'), d).fehler, /inzwischen geändert/);
    assert.match(pruefeStand(v('V4'), d).fehler, /inzwischen vergeben/);
    ['V5', 'V6', 'V7'].forEach(nr => assert.match(pruefeStand(v(nr), d).fehler, /inzwischen geändert/, nr));
    d.kunden_adressen.shift();
    assert.match(pruefeStand(v('V4'), d).fehler, /Kunden gibt es nicht mehr/);
    assert.match(pruefeStand(v('V6'), d).fehler, /gibt es nicht mehr/);
});

test('Stand für die KI und Beschriftung des Knopfs', () => {
    const g = gespraech();
    assert.equal(beschreibeStand([]), '');
    g.gut('buchungen_vorbereiten', buchung(), buchung({ text: 'Zwei' }), buchung({ text: 'Drei' }), { aktion: 'loeschen', id: 'b1' });
    g.gut('debitoren_vorbereiten', { aktion: 'loeschen', id: 'd1' });
    const [a, b, , loeschen, zweite] = g.vorschlaege;
    assert.equal(beschreibeKnopf([a]), 'Buchen');
    assert.equal(beschreibeKnopf([a, b]), 'Alle 2 buchen');
    assert.equal(beschreibeKnopf([loeschen]), 'Löschen');
    assert.equal(beschreibeKnopf([loeschen, zweite]), 'Alle 2 löschen');
    assert.equal(beschreibeKnopf([a, loeschen]), 'Alle 2 ausführen');
    g.status('V1', 'gespeichert'); g.status('V2', 'verworfen'); g.status('V3', 'ersetzt');
    assert.equal(beschreibeStand(g.vorschlaege), ' Stand deiner Vorschläge: gespeichert: V1; noch nicht bestätigt: V4, V5; verworfen: V2.');
});
