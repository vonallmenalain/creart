import test from 'node:test';
import assert from 'node:assert/strict';
import { diktiere, fuegeZusammen } from '../js/sprache.js';

// Nachbau der Spracherkennung im Browser: Der Test löst die Ereignisse selbst aus.
function nachbau() {
    const alle = [];
    class Klasse {
        start() { alle.push(this); this.gestartet = true; }
        abort() { this.abgebrochen = true; }
    }
    return { Klasse, alle, sagt: (...texte) => alle.at(-1).onresult({ results: texte.map(t => [{ transcript: t }]) }), ende: () => alle.at(-1).onend(), fehler: (error) => { alle.at(-1).onerror({ error }); alle.at(-1).onend(); } };
}
function starte(optionen = {}) {
    const n = nachbau(), texte = [], enden = [];
    const d = diktiere({ beiText: (t) => texte.push(t), beiEnde: (m) => enden.push(m) }, { Klasse: n.Klasse, satzweise: false, ...optionen });
    return { ...n, d, texte, enden };
}

test('Stücke zusammensetzen, wiederholter Text zählt nur einmal', () => {
    assert.equal(fuegeZusammen(['Buche 45 Franken', ' für Stoff ']), 'Buche 45 Franken für Stoff');
    assert.equal(fuegeZusammen(['Buche', 'Buche 45', 'buche 45 Franken']), 'buche 45 Franken');
    assert.equal(fuegeZusammen(['Buche 4', 'Buche 45']), 'Buche 4 Buche 45', 'nur ganze Wörter gelten als wiederholt');
    assert.equal(fuegeZusammen([]), '');
});

test('Computer: Text erscheint laufend, danach kommt nichts mehr an', () => {
    const s = starte();
    assert.equal(s.alle[0].lang, 'de-CH');
    assert.equal(s.alle[0].continuous, true);
    s.sagt('Buche');
    s.sagt('Buche 45 Franken', 'für Stoff');
    assert.deepEqual(s.texte, ['Buche', 'Buche 45 Franken für Stoff']);
    s.d.beende();
    s.sagt('zu spät');
    s.ende();
    assert.equal(s.texte.length, 2);
    assert.deepEqual(s.enden, ['']);
    assert.ok(s.alle[0].abgebrochen);
});

test('Android: hört satzweise zu und macht nach jedem Satz weiter', () => {
    const s = starte({ satzweise: true });
    assert.equal(s.alle[0].continuous, false);
    s.sagt('Buche 45 Franken');
    s.ende();
    assert.equal(s.alle.length, 2);
    s.sagt('für Stoff');
    assert.equal(s.texte.at(-1), 'Buche 45 Franken für Stoff');
    s.ende();
    s.fehler('no-speech');
    assert.equal(s.alle.length, 3);
    assert.deepEqual(s.enden, ['']);
});

test('Fehler werden verständlich gemeldet', (t) => {
    let s = starte();
    s.fehler('not-allowed');
    assert.match(s.enden[0], /nicht freigegeben/);
    s = starte();
    s.ende();
    assert.match(s.enden[0], /kein Text/);
    s = starte();
    s.fehler('language-not-supported');
    assert.equal(s.alle[1].lang, 'de-DE');
    s.fehler('language-not-supported');
    assert.match(s.enden[0], /fehlgeschlagen/);

    t.mock.method(console, 'error', () => {});
    const enden = [];
    diktiere({ beiText() {}, beiEnde: (m) => enden.push(m) }, { Klasse: class { start() { throw new Error('nein'); } abort() {} }, satzweise: false });
    assert.match(enden[0], /nicht verfügbar/);
});

test('bleibt die Erkennung stehen, ist nach einer Weile Schluss', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const s = starte({ stilleMs: 1000 });
    t.mock.timers.tick(900);
    s.sagt('Buche');
    t.mock.timers.tick(900);
    assert.deepEqual(s.enden, []);
    t.mock.timers.tick(200);
    assert.deepEqual(s.enden, ['']);
    const stumm = starte({ stilleMs: 1000 });
    t.mock.timers.tick(1100);
    assert.match(stumm.enden[0], /kein Text/);
});
