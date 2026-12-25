// Alle Zahlen, Namen und Texte hier sind erfunden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE, beschreibeAufruf, fuehreAus, pruefeEingabe, sammlungenFuer, zusammenhang } from '../js/ki-werkzeuge.js';
import { packe } from '../js/archiv.js';
import { teileBuchungen, berechneAbschluss } from '../js/abschluss.js';
import { objekte } from '../js/config.js';

const dokument = (buch) => { const { id, daten } = packe(buch); return { id, ...daten }; };
const konten = [['bank', 'Bankkonto', 'Aktiv', 100000], ['erloes', 'Verkaufserlöse', 'Ertrag', 0], ['werbung', 'Werbung', 'Aufwand', 0]].map(([id, name, typ, eroeffnung]) => ({ id, name, typ, eroeffnung }));
const b = (datum, text, soll, haben, betrag, x = false) => ({ datum, text, soll, haben, betrag, objekt: 'Creart', x, nr: 1, hinweis: '' });
const archiv = [
    dokument({ jahr: '2024', version: 'buchhaltung', objekte: ['Creart'], datei: 'a.xlsx', konten, pruefung: { gewinn: 0 }, buchungen: [
        b('2024-03-01', 'Markt Thun', 'bank', 'erloes', 50000), b('2024-04-01', 'Inserat Müller', 'werbung', 'bank', 20000), b('2024-05-01', 'Bar verkauft', 'bank', 'erloes', 7000, true)
    ] }),
    dokument({ jahr: '2024', version: 'abschluss', objekte: ['Creart'], datei: 'b.xlsx', konten, pruefung: { gewinn: 0 }, buchungen: [
        b('2024-03-01', 'Markt Thun', 'bank', 'erloes', 50000), b('2024-04-01', 'Inserat Müller', 'werbung', 'bank', 20000)
    ] })
];
const buchung = (id, datum_eingabe, text, soll, haben, betrag, extra = {}) => ({ id, datum_eingabe, text, soll, haben, betrag, objekt: 'Creart', unterobjekt: '', ...extra });
const daten = {
    archiv,
    buchungen: [
        buchung('1', '2026-01-10', 'Markt Bern', '1020', '3200', 80000),
        buchung('2', '2026-02-05', 'Inserat MÜLLER', '6300', '1020', 12050),
        buchung('3', '2026-02-20', 'Gutschrift Inserat', '1020', '6300', 2050),
        buchung('4', '2026-03-03', 'Stoffe', '4000', '1020', 30000, { privat: true, anteil_privat: 10000 }),
        buchung('5', '2026-11-03', 'Miete', '1020', '3000', 60000, { objekt: 'Ferienwohnung', unterobjekt: 'Studio', intern_only: true })
    ],
    eroeffnungsbilanz: [{ id: '2026_1020_Creart', betrag: 100000 }],
    debitoren: [
        { id: 'd1', kunde_id: 'k1', nummer: '7', rechnungsdatum: '2026-05-01', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Geheimweg 1', plz: '3000', ort: 'Bern', produkte: 'Schal', betrag_rappen: 9000, bezahlt_status: 'Nein', mahnstufe: 1, gemahnt_am: '2026-07-01', mahnung: 'Bemerkung geheim' },
        { id: 'd2', nummer: '8', rechnungsdatum: '2026-06-01', vorname: 'Beat', nachname: 'Muster', ort: 'Thun', betrag_rappen: 4000, bezahlt_status: 'Ja Twint', bezahlt_am: '2026-06-10' }
    ],
    verkaeufe_events: [
        { id: 'v1', typ: 'markt', datum: '2026-03-15', event_name: 'Markt Thun', ort: 'Thun', produkte: [{ name: 'Schals', anzahl: 2, betrag_rappen: 9000 }, { name: 'Mittli', anzahl: 1, betrag_rappen: 3000 }] },
        { id: 'v2', typ: 'sonstige', datum: '2026-04-15', event_name: 'Laden', produkte: [{ name: 'Schals', anzahl: 1, betrag_rappen: 4500 }] }
    ],
    kunden_adressen: [
        { id: 'k1', kundennummer: 'K0001', vorname: 'Anna', nachname: 'Beispiel', strasse: 'Geheimweg 1', plz: '3000', ort: 'Bern', produkte: 'Notiz geheim' },
        { id: 'k2', kundennummer: 'K0002', vorname: 'Beat', nachname: 'Muster', ort: 'Thun' }
    ],
    ferienwohnung_buchungen: [
        { id: 'f1', objekt: 'Studio', datum_von: '2025-12-30', datum_bis: '2026-01-03', name: 'Gast Eins', email: 'gast@example.com', telefon: '079 000 00 00', adresse: 'Geheimgasse 2', bemerkungen: 'geheim', anbieter: 'Direkt', preis_rappen: 60000, netto_rappen: 55000, kurtaxe_rappen: 1000, bezahlt: 'Ja', erwachsene: 2 },
        { id: 'f2', objekt: '2-Zimmer', datum_von: '2026-07-01', datum_bis: '2026-07-08', name: 'Gast Zwei', anbieter: 'Portal', preis_rappen: 90000, netto_rappen: 80000, bezahlt: 'Nein' }
    ]
};
const rechne = (name, eingabe) => {
    const { inhalt, fehler } = fuehreAus(name, eingabe, daten, '2026-12-24');
    assert.equal(fehler, false, inhalt);
    return JSON.parse(inhalt);
};
const jahr2026 = { von: '2026-01-01', bis: '2026-12-31' };

test('Jahresabschluss: gleiche Zahlen wie die Berichte der App', () => {
    const { jahre: [j] } = rechne('jahresabschluss', { jahre: ['2026'], umfang: 'alles' });
    const soll = berechneAbschluss(teileBuchungen(daten.buchungen, '2026'), objekte, (k, o) => (k === '1020' && o === 'Creart' ? 100000 : 0));
    assert.equal(j.gewinn_chf, soll.gewinn / 100);
    assert.equal(j.ertrag_chf, 1400);
    assert.equal(j.aufwand_chf, 400);
    assert.deepEqual(j.aufwand, [{ konto: 'Waren und Material', chf: 300 }, { konto: 'Werbeaufwand', chf: 100 }]);
    assert.equal(j.bilanz.total_aktiven_chf, soll.totalAktiven / 100);
    assert.equal(j.bilanz.total_aktiven_chf, j.bilanz.total_passiven_mit_gewinn_chf);
});

test('Jahresabschluss: Objekte, Markierungen, Monate und Umfang', () => {
    const lies = (extra) => rechne('jahresabschluss', { jahre: ['2026'], umfang: 'totale', ...extra }).jahre[0];
    assert.equal(lies({}).bilanz, undefined);
    assert.equal(lies({}).ertrag, undefined);
    assert.equal(lies({ objekte: ['Creart'] }).ertrag_chf, 800);
    assert.equal(lies({ ausblenden: ['intern'] }).ertrag_chf, 800);
    assert.equal(lies({ ausblenden: ['privat'] }).aufwand_chf, 300);
    const bisFebruar = lies({ bis_monat: 2 });
    assert.deepEqual([bisFebruar.bis, bisFebruar.ertrag_chf, bisFebruar.aufwand_chf], ['2026-02-28', 800, 100]);
});

test('Jahresabschluss: frühere Jahre in beiden Versionen, fehlende Jahre mit Hinweis', () => {
    const { jahre } = rechne('jahresabschluss', { jahre: ['2023', '2024', '2027'], umfang: 'totale' });
    assert.match(jahre[0].hinweis, /keine Daten/);
    assert.deepEqual([jahre[1].ertrag_chf, jahre[1].gewinn_chf], [500, 300]);
    assert.match(jahre[1].quelle, /Abschlussversion/);
    assert.match(jahre[2].hinweis, /noch keine Buchung/);
    const normal = (extra) => rechne('jahresabschluss', { jahre: ['2024'], umfang: 'totale', archiv_version: 'normal', ...extra }).jahre[0];
    assert.equal(normal({}).ertrag_chf, 570);
    assert.equal(normal({ ausblenden: ['intern'] }).ertrag_chf, 500);
    assert.match(normal({ objekte: ['Photographic'] }).hinweis, /Vorhanden: Creart/);
});

test('Buchungen: Konto rechnet Rückbuchungen ab, über Jahre und Quellen hinweg', () => {
    const e = rechne('buchungen_suchen', { von: '2024-01-01', bis: '2026-12-31', konto: 'werb', gruppieren: 'jahr' });
    assert.equal(e.anzahl, 3);
    assert.equal(e.summe_chf, 300);
    assert.deepEqual(e.gruppen, [{ gruppe: '2024', anzahl: 1, summe_chf: 200 }, { gruppe: '2026', anzahl: 2, summe_chf: 100 }]);
    assert.deepEqual(e.konten.map(k => [k.gruppe, k.summe_chf]), [['Werbung', 200], ['6300 Werbeaufwand', 100]]);
    assert.equal(e.buchungen, undefined, 'mit Gruppierung keine einzelnen Buchungen');
});

test('Buchungen: Text ohne Rücksicht auf Gross, Klein und Umlaute, neueste zuerst', () => {
    const e = rechne('buchungen_suchen', { von: '2020-01-01', bis: '2026-12-31', text: 'muller inserat' });
    assert.deepEqual(e.buchungen.map(x => x.datum), ['2026-02-05', '2024-04-01']);
    assert.deepEqual(e.buchungen[0], { id: '2', datum: '2026-02-05', text: 'Inserat MÜLLER', soll: '6300 Werbeaufwand', haben: '1020 Bankkonto', chf: 120.5, objekt: 'Creart' });
    assert.match(e.summe_bedeutet, /Kein Gewinn/);
});

test('Buchungen: übrige Filter', () => {
    const texte = (extra) => rechne('buchungen_suchen', { ...jahr2026, sortierung: 'aelteste', ...extra }).buchungen?.map(x => x.text) || [];
    assert.deepEqual(texte({ unterobjekt: 'studio' }), ['Miete']);
    assert.deepEqual(texte({ objekte: ['Ferienwohnung'] }), ['Miete']);
    assert.deepEqual(texte({ nur_markierung: 'privat' }), ['Stoffe']);
    assert.deepEqual(texte({ betrag_von: 600, betrag_bis: 800 }), ['Markt Bern', 'Miete']);
    assert.deepEqual(texte({ ausblenden: ['intern', 'privat'], betrag_von: 200 }), ['Markt Bern', 'Stoffe']);
    assert.deepEqual(texte({ kontotyp: 'Aufwand', sortierung: 'groesste', zeilen: 2 }), ['Stoffe', 'Inserat MÜLLER']);
    assert.equal(rechne('buchungen_suchen', { ...jahr2026, text: 'stoffe' }).anzahl, 1, 'aufgeteilte Buchung zählt einmal');
    assert.equal(rechne('buchungen_suchen', { ...jahr2026, text: 'stoffe' }).summe_chf, 300);
    const x = (extra) => rechne('buchungen_suchen', { von: '2024-01-01', bis: '2024-12-31', nur_markierung: 'x', ...extra }).anzahl;
    assert.deepEqual([x({}), x({ archiv_version: 'normal' }), x({ archiv_version: 'normal', ausblenden: ['intern'] })], [0, 1, 0]);
});

test('Buchungen: nach Konto zusammengezählt, unbekanntes Konto nennt die vorhandenen', () => {
    const e = rechne('buchungen_suchen', { ...jahr2026, kontotyp: 'Aufwand', gruppieren: 'konto' });
    assert.deepEqual(e.gruppen.map(g => [g.gruppe, g.summe_chf]), [['4000 Waren und Material', 300], ['6300 Werbeaufwand', 100]]);
    const nichts = rechne('buchungen_suchen', { ...jahr2026, konto: 'Marketing' });
    assert.equal(nichts.anzahl, 0);
    assert.match(nichts.hinweis, /Kein Konto passt.*6300 Werbeaufwand/);
});

test('Debitoren, Verkäufe und Ferienwohnung', () => {
    const offen = rechne('debitoren', { status: 'offen' });
    assert.deepEqual([offen.anzahl, offen.summe_chf, offen.rechnungen[0].kunde, offen.rechnungen[0].offen_seit_tagen, offen.rechnungen[0].mahnstufe], [1, 90, 'Anna Beispiel', 237, 1]);
    assert.equal(rechne('debitoren', { status: 'alle' }).davon_offen_chf, 90);
    assert.equal(rechne('debitoren', { status: 'bezahlt', suche: 'thun' }).anzahl, 1);
    assert.equal(rechne('debitoren', { status: 'offen', betrag_von: 90, betrag_bis: 90 }).anzahl, 1);
    assert.equal(rechne('debitoren', { status: 'offen', betrag_von: 90.05 }).anzahl, 0);
    assert.deepEqual(rechne('debitoren', { status: 'alle', gruppieren: 'kunde' }).gruppen.map(g => g.gruppe), ['Anna Beispiel', 'Beat Muster']);

    const v = rechne('verkaeufe_events', { ...jahr2026, gruppieren: 'produkt' });
    assert.deepEqual(v.gruppen, [{ gruppe: 'Schals', anzahl: 2, summe_chf: 135, stueck: 3 }, { gruppe: 'Mittli', anzahl: 1, summe_chf: 30, stueck: 1 }]);
    assert.deepEqual([v.summe_chf, v.stueck], [165, 4]);

    const f = rechne('ferienwohnung', jahr2026);
    assert.deepEqual([f.anzahl, f.naechte, f.preis_chf, f.unbezahlt_preis_chf], [2, 11, 1500, 900]);
    assert.equal(rechne('ferienwohnung', { ...jahr2026, bezahlt: 'nein' }).aufenthalte[0].gast, 'Gast Zwei');
    assert.deepEqual(rechne('ferienwohnung', { ...jahr2026, gruppieren: 'anbieter' }).gruppen.map(g => g.preis_chf), [900, 600]);
});

test('Adressliste: Suche nach Name, Ort und Nummer', () => {
    assert.deepEqual(rechne('kunden_suchen', { suche: 'beispiel anna' }).kunden, [{ id: 'k1', kundennummer: 'K0001', name: 'Anna Beispiel', ort: 'Bern', rechnungen: 1, letzte_rechnung: '2026-05-01' }]);
    assert.deepEqual(rechne('kunden_suchen', { suche: '' }).kunden.map(k => k.id), ['k1', 'k2']);
    assert.equal(rechne('kunden_suchen', { suche: 'k0002' }).kunden[0].ort, 'Thun');
    assert.deepEqual(rechne('kunden_suchen', { suche: 'niemand' }), { anzahl: 0 });
});

test('Einträge der App haben eine id zum Ändern, das Archiv nicht', () => {
    const { buchungen } = rechne('buchungen_suchen', { von: '2024-01-01', bis: '2026-12-31' });
    assert.ok(buchungen.every(z => (z.datum < '2026' ? z.id === undefined : !!z.id)));
    assert.deepEqual(buchungen.filter(z => z.id === '4').map(z => [z.chf, z.teil_von_chf, z.markierung || '']).sort(), [[100, 300, 'privat'], [200, 300, '']]);
    assert.equal(rechne('debitoren', { status: 'alle' }).rechnungen[0].id, 'd2');
    assert.equal(rechne('verkaeufe_events', jahr2026).verkaeufe[0].id, 'v2');
    assert.equal(rechne('ferienwohnung', jahr2026).aufenthalte[0].id, 'f1');
});

test('Adressen, Telefon, E-Mail und Bemerkungen verlassen das Gerät nie', () => {
    const alles = [
        rechne('debitoren', { status: 'alle' }), rechne('ferienwohnung', jahr2026), rechne('verkaeufe_events', jahr2026),
        rechne('buchungen_suchen', { von: '2020-01-01', bis: '2026-12-31' }), rechne('jahresabschluss', { jahre: ['2024', '2026'], umfang: 'alles' }), rechne('kunden_suchen', { suche: '' })
    ].map(e => JSON.stringify(e)).join('');
    assert.equal(/geheim|example\.com|079|3000"/i.test(alles), false);
});

test('höchstens 100 Einträge, die Summe gilt für alle', () => {
    const viele = { ...daten, buchungen: Array.from({ length: 250 }, (_, i) => buchung(`n${i}`, '2026-05-01', `Verkauf ${i}`, '1000', '3200', 100)) };
    const lies = (extra) => JSON.parse(fuehreAus('buchungen_suchen', { ...jahr2026, ...extra }, viele, '2026-12-24').inhalt);
    assert.deepEqual([lies({}).buchungen.length, lies({}).summe_chf], [30, 250]);
    assert.equal(lies({ zeilen: 100 }).buchungen.length, 100);
    assert.match(lies({}).hinweis, /30 von 250/);
    assert.equal(lies({ gruppieren: 'text' }).weitere_gruppen, 150);
});

test('ungültige Angaben der KI werden zurückgewiesen', () => {
    const falsch = [
        ['jahresabschluss', {}, /«jahre» fehlt/], ['jahresabschluss', { jahre: ['26'], umfang: 'totale' }, /ungültig/], ['jahresabschluss', { jahre: [], umfang: 'totale' }, /Einträge/],
        ['jahresabschluss', { jahre: ['2026'], umfang: 'viel' }, /einer dieser Werte/], ['jahresabschluss', { jahre: ['2026'], umfang: 'totale', bis_monat: 13 }, /ausserhalb/],
        ['buchungen_suchen', { von: '2026-02-30', bis: '2026-12-31' }, /Datum/], ['buchungen_suchen', { ...jahr2026, zeilen: 5000 }, /ausserhalb/], ['buchungen_suchen', { ...jahr2026, sql: 'x' }, /Unbekannte Angabe/],
        ['buchungen_suchen', 'text', /Objekt/], ['loeschen', {}, /gibt es nicht/]
    ];
    falsch.forEach(([name, eingabe, muster]) => {
        const { inhalt, fehler } = fuehreAus(name, eingabe, daten, '2026-12-24');
        assert.equal(fehler, true);
        assert.match(inhalt, muster);
    });
});

test('jedes Werkzeug ist vollständig beschrieben', () => {
    WERKZEUGE.forEach(w => {
        assert.ok(w.description.length > 40);
        assert.ok(sammlungenFuer(w.name).length > 0);
        w.input_schema.required.forEach(k => assert.ok(w.input_schema.properties[k]));
        assert.notEqual(pruefeEingabe(w.input_schema, { fremd: 1 }), '');
    });
    assert.equal(beschreibeAufruf('jahresabschluss', { jahre: ['2025', '2026'], umfang: 'alles' }), 'Erfolgsrechnung und Bilanz 2025, 2026');
    assert.equal(beschreibeAufruf('buchungen_suchen', { von: '2024-01-01', bis: '2026-12-31', konto: 'Werbe' }), 'Journal 2024–2026 «Werbe»');
    assert.equal(beschreibeAufruf('debitoren', { status: 'offen' }), 'Debitoren');
    assert.equal(beschreibeAufruf('fremd', null), 'Daten der App');
});

test('Zusammenhang nennt Tag und Jahre', () => {
    assert.equal(zusammenhang('2026-12-24', archiv), 'Heute ist Donnerstag, 2026-12-24. Jahre in der App: ab 2026, dazu aus dem Excel-Archiv 2024.');
    assert.equal(zusammenhang('2026-12-24', []), 'Heute ist Donnerstag, 2026-12-24. Jahre in der App: ab 2026.');
});
