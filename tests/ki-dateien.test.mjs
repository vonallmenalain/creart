import test from 'node:test';
import assert from 'node:assert/strict';
import { GRENZEN, artVon, belegung, beschreibeDateien, dekodiere, leseDatei, ohneDateien, passeEin, pruefePlatz, schneide, wordText } from '../js/ki-dateien.js';

const datei = (name, inhalt, type = '') => new File([inhalt], name, { type });
const bild = (zeichen = 4) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'A'.repeat(zeichen) } });

test('Art einer Datei: Endung vor Typ', () => {
    assert.deepEqual(['a.PNG', 'IMG.HEIC', 'x.pdf', 'x.xlsx', 'x.xls', 'x.docx', 'camt053.xml', 'x.csv', 'x.exe', 'ohne'].map(n => artVon(n)), ['bild', 'bild', 'pdf', 'tabelle', 'tabelle', 'word', 'text', 'text', '', '']);
    assert.equal(artVon('Bild', 'image/png'), 'bild');
    assert.equal(artVon('auszug.csv', 'application/vnd.ms-excel'), 'text');
});

test('Bilder: Grösse, wie das Modell sie sieht', () => {
    const passt = ({ breite: b, hoehe: h }) => Math.max(b, h) <= 2576 && Math.ceil(b / 28) * Math.ceil(h / 28) <= 4784;
    assert.deepEqual(passeEin(1179, 2556), { breite: 1179, hoehe: 2556 });   // Handy-Screenshot bleibt, wie er ist
    [[3840, 2160], [4032, 3024], [3024, 4032], [8000, 500], [20000, 2000]].forEach(([b, h]) => {
        const neu = passeEin(b, h);
        assert.ok(passt(neu), `${b}x${h}`);
        assert.ok(!passt({ breite: neu.breite * 1.05, hoehe: neu.hoehe * 1.05 }), 'nicht kleiner als nötig');
        assert.ok(Math.abs(neu.breite / neu.hoehe - b / h) / (b / h) < 0.05, 'Seitenverhältnis bleibt');
    });
});

test('lange Screenshots werden lesbar geteilt und überlappen sich', () => {
    assert.equal(schneide(1290, 2796).length, 1);
    assert.equal(schneide(1920, 1080).length, 1);
    const teile = schneide(1179, 9000);
    assert.equal(teile.length, 4);
    assert.equal(teile[0].oben, 0);
    assert.equal(teile.at(-1).oben + teile.at(-1).hoehe, 9000);
    teile.slice(1).forEach((t, i) => assert.ok(t.oben < teile[i].oben + teile[i].hoehe - 100));
    teile.forEach(t => assert.ok(t.ziel.breite >= 1100 && t.ziel.hoehe <= 2576));
    assert.throws(() => schneide(1179, 40000), /zu lang/);
});

test('Text: Kodierungen der Banken, Word ohne Formatierung', async () => {
    const latin = Uint8Array.from([0x5a, 0xfc, 0x72, 0x69, 0x63, 0x68]);
    assert.equal(dekodiere(latin), 'Zürich');
    assert.equal(dekodiere(new TextEncoder().encode('Zürich')), 'Zürich');
    assert.equal(dekodiere(Uint8Array.from([0xff, 0xfe, 0x5a, 0, 0xfc, 0])), 'Zü');
    assert.equal(wordText('<w:body><w:p><w:r><w:t>M&#252;ller &amp; Co &lt;x&gt;</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>A</w:t></w:p></w:tc><w:tc><w:p><w:t>45.00</w:t></w:p></w:tc></w:tr></w:tbl><w:p><w:instrText>PAGE</w:instrText><w:t>Ende</w:t></w:p></w:body>'), 'Müller & Co <x>\nA\t45.00\t\nEnde\n');
    const { name, bloecke } = await leseDatei(datei('Konto  2026.csv', 'Datum;Betrag\n01.12.2026;45.00\n'));
    assert.equal(name, 'Konto 2026.csv');
    assert.deepEqual(bloecke, [{ type: 'document', source: { type: 'text', media_type: 'text/plain', data: 'Datum;Betrag\n01.12.2026;45.00' }, title: 'Konto 2026.csv' }]);
});

test('unbrauchbare Dateien werden mit Grund abgelehnt', async () => {
    await assert.rejects(leseDatei(datei('virus.exe', 'x')), /Format/);
    await assert.rejects(leseDatei(datei('leer.csv', '')), /leer/);
    await assert.rejects(leseDatei(datei('leer.txt', '  \n ')), /keinen Text/);
    await assert.rejects(leseDatei(datei('lang.csv', 'x'.repeat(GRENZEN.text + 1))), /zu lang/);
    await assert.rejects(leseDatei(datei('falsch.pdf', 'kein PDF')), /keine gültige PDF/);
    await assert.rejects(leseDatei(datei('gross.pdf', 'x'.repeat(4e6))), /zu gross/);
});

test('Platz im Gespräch und Angaben zu den Dateien', () => {
    const d = (name, ...bloecke) => ({ name, bloecke });
    const alt = [{ role: 'user', content: [{ type: 'text', text: 'a' }, bild(4e6), { type: 'text', text: 'b' }] }];
    assert.deepEqual(belegung([bild(8), bild(4), { type: 'text', text: 'x' }]), { daten: 12, bilder: 2 });
    assert.equal(pruefePlatz(alt, [d('x', bild())]), '');
    assert.match(pruefePlatz(alt, [d('x', bild(1e6))]), /neues Gespräch/);
    assert.match(pruefePlatz([], [d('x', bild(3e6)), d('y', bild(3e6))]), /mehrere/);
    assert.match(pruefePlatz([], [d('x', ...Array(21).fill(bild()))]), /mehrere/);
    assert.equal(beschreibeDateien([]), '');
    const text = beschreibeDateien([d('bank.png', bild(), bild()), d('liste.csv', bild())]);
    assert.match(text, /diese 2 Dateien: 1\. «bank\.png» \(.*2 Stücken.*nur einmal\), 2\. «liste\.csv»\.$/);
});

test('ohne Platz im Speicher bleibt das Gespräch ohne Dateien erhalten', () => {
    const antwort = { role: 'assistant', content: [{ type: 'text', text: 'ok' }] };
    const gespraech = [{ role: 'user', content: [{ type: 'text', text: 'a' }, bild(), { type: 'document', source: { type: 'text', data: 'x' }, title: 'a.csv' }, { type: 'text', text: 'b' }] }, antwort];
    const ohne = ohneDateien(gespraech);
    assert.deepEqual(ohne[0].content.map(b => b.text), ['a', 'Datei nicht mehr vorhanden: Bild', 'Datei nicht mehr vorhanden: a.csv', 'b']);
    assert.equal(ohne[1], antwort);
    assert.equal(gespraech[0].content[1].type, 'image');
});
