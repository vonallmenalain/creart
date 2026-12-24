// Alle Zahlen und Texte hier sind erfunden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leseBuchhaltung, leseObjekt, leseVersion } from '../js/archiv-lesen.js';
import { packe, baueArchivJahr, beschreibeQuelle, archivJahre, istArchivJahr, ueberschneidet } from '../js/archiv.js';
import { berechneAbschluss } from '../js/abschluss.js';
import { erstelleAuszug, beschreibeAuswahl } from '../js/freigabe-daten.js';

const spalte = (i) => String.fromCharCode(65 + i);   // reicht bis Z
const serie = (iso) => Date.parse(`${iso}T00:00:00Z`) / 86400000 + 25569;

// Baut Blätter wie SheetJS. Text mit "=" ist eine Formel, [formel, wert] eine Formel mit Ergebnis.
function blatt(zeilen) {
    const b = { '!ref': `A1:Z${zeilen.length}` };
    zeilen.forEach((zeile, z) => zeile.forEach((w, s) => {
        if (w === null || w === undefined || w === '') return;
        b[spalte(s) + (z + 1)] = Array.isArray(w) ? { f: w[0], v: w[1], t: 'n' } : { v: w, t: typeof w === 'number' ? 'n' : 's' };
    }));
    return b;
}

const KONTEN = ['Kasse Creart', 'Bankkonto Creart', 'Transitorische Passiven', 'Verkaufserlöse', 'Material, Waren, Dienstleistungen', 'Miete'];
const TYP = ['Aktiv', 'Aktiv', 'Passiv', 'Ertrag', 'Aufwand', 'Aufwand'];
// buchungen: [datum, text, soll, haben, betrag, objekt]. gewinn, aktiven: Zahlen, die im Excel stehen.
function mappe({ pfad = 'Buchhaltung 2024 Creart.xlsx', titel = 'Buchhaltung 2024', konten = KONTEN, eroeffnung = [100, 1000], buchungen, gewinn, aktiven, passiven = aktiven, mitObjekt = true, imBericht = konten.map((_, i) => i), unten = [] }) {
    const ab = mitObjekt ? 9 : 8, leer = Array(ab).fill('');
    const ende = 7 + buchungen.length;
    const zeilen = [
        ['', titel], [...leer, ...konten], [...leer, ...konten.map((_, i) => [`SUM(${spalte(ab + i)}4:${spalte(ab + i)}${ende})`, 0])], [...leer, ...eroeffnung], [], [],
        ['', 'Buchungs Nr.', 'Datum', 'Beschreibung', 'Konto +', 'Konto -', 'Betrag', ...(mitObjekt ? ['Objekt'] : []), '-'],
        ...buchungen.map(([datum, text, soll, haben, betrag, objekt], i) => ['', i + 1, /^\d{4}-/.test(datum) ? serie(datum) : datum, text, soll, haben, betrag, ...(mitObjekt ? [objekt] : [])]),
        ...unten
    ];
    const zeile = (i) => ['', konten[i], '', [`Eingabe!${spalte(ab + i)}$3`, 0]];
    const von = (typ) => imBericht.filter(i => TYP[i] === typ).map(zeile);
    return {
        pfad, blaetter: {
            Eingabe: blatt(zeilen),
            ER: blatt([['', 'Ertrag'], ...von('Ertrag'), ['', 'Aufwand'], ...von('Aufwand'), ['', 'Gewinn', '', gewinn]]),
            Bilanz: blatt([['', 'Umlaufsvermögen'], ...von('Aktiv'), ['', 'Total Umlaufsvermögen', '', aktiven], ['', 'Fremd- und Eigenkapital'], ...von('Passiv'), ['', 'Total Fremd- und Eigenkapital', '', passiven]])
        }
    };
}
const NORMAL = [
    ['2024-01-10', 'Markt', 'Kasse Creart', 'Verkaufserlöse', 500, 'Creart'],
    ['2024-02-10', 'Stoff', 'Material, Waren, Dienstleistungen', 'Bankkonto Creart', 120.35, 'Creart'],
    ['2024-03-10', 'Privater Verkauf', 'Kasse Creart', 'Verkaufserlöse', 200, 'X Creart']
];
const dokument = (buch) => { const { id, daten } = packe(buch); return { id, ...daten }; };
const rechne = (a, zeilen = a.zeilen, objekte = a.objekte) => berechneAbschluss(zeilen, objekte, a.startsaldo, a.konten);

test('erkennt Objekt, X und Version', () => {
    assert.deepEqual(leseObjekt('X Creart'), { objekt: 'Creart', x: true });
    assert.deepEqual(leseObjekt('xCouture'), { objekt: 'Couture', x: true });
    assert.deepEqual(leseObjekt('CreArt'), { objekt: 'Creart', x: false });
    assert.equal(leseObjekt('').objekt, '');
    assert.equal(leseVersion('Abschluss/2024/Buchhaltung 2024 Creart.xlsx'), 'abschluss');
    assert.equal(leseVersion('CreArt/2024/Buchhaltung 2024 Creart.xlsx'), 'buchhaltung');
});

test('liest eine Buchhaltung und vergleicht sie mit dem Excel', () => {
    const b = leseBuchhaltung(mappe({ buchungen: NORMAL, gewinn: 579.65, aktiven: 1679.65 }));
    assert.equal(b.jahr, '2024');
    assert.deepEqual(b.objekte, ['Creart']);
    assert.deepEqual(b.buchungen.map(x => [x.datum, x.betrag, x.x, x.nr]), [['2024-01-10', 50000, false, '1'], ['2024-02-10', 12035, false, '2'], ['2024-03-10', 20000, true, '3']]);
    assert.deepEqual(b.konten.map(k => [k.name, k.typ, k.eroeffnung]), [['Kasse Creart', 'Aktiv', 10000], ['Bankkonto Creart', 'Aktiv', 100000], ['Verkaufserlöse', 'Ertrag', 0], ['Material, Waren, Dienstleistungen', 'Aufwand', 0]]);
    assert.ok(b.pruefung.gewinnOk && b.pruefung.bilanzOk);
    assert.equal(b.pruefung.gewinn, 57965);
    assert.deepEqual(b.pruefung.hinweise, []);
});

test('meldet Abweichungen und Dateien, die keine Buchhaltung sind', () => {
    assert.equal(leseBuchhaltung(mappe({ buchungen: NORMAL, gewinn: 600, aktiven: 1679.65 })).pruefung.gewinnOk, false);
    assert.throws(() => leseBuchhaltung({ pfad: 'Liste.xlsx', blaetter: { Tabelle1: blatt([['a']]) } }), /Eingabe/);
    assert.throws(() => leseBuchhaltung(mappe({ pfad: 'Daten 2024.xlsx', buchungen: NORMAL.map(b => [...b.slice(0, 5), '']), gewinn: 0, aktiven: 0 })), /Objekt/);
});

test('falsche Daten kommen ins Jahr der Datei, das Original bleibt sichtbar', () => {
    const daten = ['2024-01-10', '2023-02-05', '3020-03-07', 'f31.08.202', 'siehe Beleg', '2024-09-01'];
    const b = leseBuchhaltung(mappe({ buchungen: daten.map(d => [d, 'Markt', 'Kasse Creart', 'Verkaufserlöse', 1, 'Creart']), gewinn: 6, aktiven: 1106 }));
    assert.deepEqual(b.buchungen.map(x => [x.datum, x.hinweis]), [
        ['2024-01-10', ''], ['2024-02-05', 'Datum im Excel: 05.02.2023'], ['2024-03-07', 'Datum im Excel: 07.03.3020'],
        ['2024-08-31', 'Datum im Excel: f31.08.202'], ['2024-08-31', 'Datum im Excel: siehe Beleg'], ['2024-09-01', '']
    ]);
    assert.match(b.pruefung.hinweise[0], /4 Daten/);
});

test('Notizen unterhalb des Bereichs, den Excel summiert, zählen nicht', () => {
    const notiz = ['', 99, serie('2024-12-31'), 'Notiz', 'Miete', 'Kasse Creart', 999, 'Creart'];
    const b = leseBuchhaltung(mappe({ buchungen: NORMAL, gewinn: 579.65, aktiven: 1679.65, unten: [[], [], notiz] }));
    assert.equal(b.buchungen.length, 3);
});

test('gleiches Konto in Soll und Haben hebt sich auf und wird gemeldet', () => {
    const b = leseBuchhaltung(mappe({ buchungen: [...NORMAL, ['2024-04-01', 'Übertrag', 'Bankkonto Creart', 'Bankkonto creart', 50, 'Creart']], gewinn: 579.65, aktiven: 1729.65, passiven: 1679.65 }));
    assert.ok(b.pruefung.gewinnOk);
    assert.equal(b.pruefung.aktiven, 167965);
    assert.match(b.pruefung.hinweise.join(' '), /Soll und Haben sind beide «Bankkonto Creart»/);
});

test('ein Konto, das in keinem Bericht steht, ändert den Gewinn nicht', () => {
    const buchungen = [...NORMAL, ['2024-04-01', 'Miete Atelier', 'Miete', 'Bankkonto Creart', 80, 'Creart']];
    const b = leseBuchhaltung(mappe({ buchungen, gewinn: 579.65, aktiven: 1599.65, passiven: 1679.65, imBericht: [0, 1, 2, 3, 4] }));
    assert.ok(b.pruefung.gewinnOk);
    assert.equal(b.konten.find(k => k.name === 'Miete').typ, 'Aktiv');
    assert.match(b.pruefung.hinweise.join(' '), /Im Excel-Blatt fehlt: Miete/);
});

test('Konto ohne Spalte: Der Gewinn im Excel entscheidet, wo es zählt', () => {
    // Der Name steht nur als Beschriftung in der Erfolgsrechnung.
    const m = (gewinn) => {
        const x = mappe({ buchungen: [...NORMAL, ['2024-04-01', 'Anteil', 'Privat', 'Verkaufserlöse', 0, 'Creart'], ['2024-04-02', 'Anteil', 'Privatanteil', 'Kasse Creart', 100, 'Creart']], gewinn, aktiven: 0 });
        x.blaetter.ER = blatt([['', 'Ertrag'], ['', 'Verkaufserlöse', '', ['Eingabe!M3', 0]], ['', 'Aufwand'], ['', 'Material', '', ['Eingabe!N3', 0]], ['', 'Privatanteil', '', ['Eingabe!O3-D9', 0]], ['', 'Gewinn', '', gewinn]]);
        return leseBuchhaltung(x);
    };
    assert.equal(m(479.65).konten.find(k => k.name === 'Privatanteil').typ, 'Aufwand');
    assert.equal(m(579.65).konten.find(k => k.name === 'Privatanteil').typ, 'Aktiv');
    assert.ok(m(479.65).pruefung.gewinnOk && m(579.65).pruefung.gewinnOk);
});

test('Dateien ohne Objektspalte: Das Objekt steht im Namen', () => {
    const b = leseBuchhaltung(mappe({ pfad: 'Buchhaltung Ferienwohnung 2024.xlsx', mitObjekt: false, buchungen: NORMAL, gewinn: 579.65, aktiven: 1679.65 }));
    assert.deepEqual(b.objekte, ['Ferienwohnung']);
    assert.ok(b.pruefung.gewinnOk);
});

const haupt = () => leseBuchhaltung(mappe({ buchungen: NORMAL, gewinn: 579.65, aktiven: 1679.65 }));
const abschluss = () => leseBuchhaltung(mappe({ pfad: 'Abschluss 2024/Buchhaltung 2024 Creart.xlsx', buchungen: [NORMAL[0], [...NORMAL[1].slice(0, 5), 'X Creart']], gewinn: 379.65, aktiven: 1479.65 }));

test('setzt das Archivjahr zusammen: Buchhaltung mit und ohne X, Abschluss', () => {
    const foto = leseBuchhaltung(mappe({
        pfad: 'Buchhaltung 2024 Photographic.xlsx', konten: ['Kasse Photographic', ...KONTEN.slice(1)], eroeffnung: [30],
        buchungen: [['2024-05-01', 'Bild', 'Kasse Photographic', 'Verkaufserlöse', 70, 'Photographic'], ['2024-05-02', 'Bild', 'Kasse Photographic', 'Verkaufserlöse', 5, 'X Photographic']], gewinn: 75, aktiven: 105
    }));
    const dokumente = [haupt(), foto, abschluss()].map(dokument);
    assert.deepEqual(dokumente.map(d => d.id), ['2024_buchhaltung_Creart', '2024_buchhaltung_Photographic', '2024_abschluss_Creart']);
    assert.deepEqual(archivJahre(dokumente), ['2024']);

    const a = baueArchivJahr(dokumente, '2024');
    assert.deepEqual(a.objekte, ['Creart', 'Photographic']);
    assert.equal(rechne(a).gewinn, 57965 + 7500);
    assert.equal(rechne(a, a.zeilen.filter(b => !b.intern_only)).gewinn, 37965 + 7000);
    assert.equal(rechne(a).differenz, 0);
    assert.equal(rechne(a, a.zeilen.filter(b => b.objekt === 'Photographic'), ['Photographic']).totalAktiven, 10500);
    assert.deepEqual(a.ersatz, []);

    // Im Abschluss zählt alles mit, auch was dort noch X heisst. Photographic stammt aus der Buchhaltung.
    const s = baueArchivJahr(dokumente, '2024', true);
    assert.equal(rechne(s, s.zeilen.filter(b => !b.intern_only)).gewinn, 37965 + 7000);
    assert.deepEqual(s.ersatz, ['Photographic']);
    assert.match(beschreibeQuelle(s), /Für Photographic gibt es keine Abschlussversion/);
    assert.equal(baueArchivJahr(dokumente, '2023'), null);
});

test('eine für ein zweites Objekt kopierte Eröffnung zählt nur einmal', () => {
    const konten = ['Kasse Creart', 'Bankkonto Couture', ...KONTEN.slice(2)];
    const datei = (objekt) => dokument(leseBuchhaltung(mappe({ pfad: `Buchhaltung 2024 ${objekt}.xlsx`, konten, buchungen: [['2024-01-10', 'Markt', 'Bankkonto Couture', 'Verkaufserlöse', 10, objekt]], gewinn: 10, aktiven: 1110 })));
    const a = baueArchivJahr([datei('Creart'), datei('Couture')], '2024');
    assert.equal(rechne(a).eroeffnungssaldo, 110000);
    assert.equal(rechne(a, [], ['Couture']).eroeffnungssaldo, 100000);
    assert.equal(rechne(a, [], ['Creart']).eroeffnungssaldo, 10000);
});

test('Hilfen für Auswahl und Ersetzen', () => {
    assert.ok(istArchivJahr('2025') && !istArchivJahr('2026') && !istArchivJahr(''));
    const a = { jahr: '2024', version: 'buchhaltung', objekte: ['Creart', 'Couture'] };
    assert.ok(ueberschneidet(a, { ...a, objekte: ['Couture'] }));
    assert.ok(!ueberschneidet(a, { ...a, version: 'abschluss' }));
    assert.ok(!ueberschneidet(a, { ...a, objekte: ['Photographic'] }));
});

test('geteilter Bericht aus dem Archiv enthält ausgeblendete X-Buchungen nicht', () => {
    const daten = { archiv: [haupt(), abschluss()].map(dokument) };
    const auswahl = { titel: 'Test', von: '2024-01-01', bis: '2024-12-31', objekte: ['Creart'], bereiche: ['er', 'bilanz', 'journal', 'kontenplan'], intern: false, privat: true, nachverfolgung: true, markierungen: false, hinweis: true, namen: false, abschluss: false };
    const ohne = erstelleAuszug(auswahl, daten);
    assert.equal(ohne.quelle, 'Excel-Buchhaltung 2024');
    assert.equal(ohne.er.gewinn, 37965);
    assert.equal(ohne.ausgeblendet, 1);
    assert.equal(ohne.bilanz.differenz, 0);
    assert.ok(!JSON.stringify(ohne).includes('Privater Verkauf'));
    assert.deepEqual([ohne.journal[0].soll, ohne.journal[0].haben], ['Kasse Creart', 'Verkaufserlöse']);

    const mit = erstelleAuszug({ ...auswahl, intern: true, markierungen: true }, daten);
    assert.equal(mit.er.gewinn, 57965);
    assert.equal(mit.ausgeblendet, 0);
    assert.deepEqual(mit.journal.map(b => b.marken), [[], [], ['X']]);

    const schluss = erstelleAuszug({ ...auswahl, abschluss: true }, daten);
    assert.equal(schluss.quelle, 'Excel-Abschluss 2024');
    assert.equal(schluss.er.gewinn, 37965);
    assert.equal(schluss.journal.length, 2);
    assert.throws(() => erstelleAuszug({ ...auswahl, von: '2020-01-01', bis: '2020-12-31' }, daten), /keine Excel-Dateien/);

    assert.match(beschreibeAuswahl(auswahl), /Excel-Buchhaltung ohne X 2024/);
    assert.match(beschreibeAuswahl({ ...auswahl, abschluss: true }), /Excel-Abschluss 2024/);
});
