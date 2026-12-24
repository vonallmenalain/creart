import test from 'node:test';
import assert from 'node:assert/strict';
import { darfNeuLaden, kennungAus, istNeuer, RUHE_MS } from '../js/aktualisierung.js';

const ruhig = { online: true, sichtbar: true, fensterOffen: false, inArbeit: false, speichert: false, seitLetzterEingabeMs: RUHE_MS };

test('lädt erst nach einer Minute Ruhe', () => {
    assert.equal(darfNeuLaden(ruhig), true);
    assert.equal(darfNeuLaden({ ...ruhig, seitLetzterEingabeMs: RUHE_MS - 1 }), false);
});

test('lädt im Hintergrund sofort', () => {
    assert.equal(darfNeuLaden({ ...ruhig, sichtbar: false, seitLetzterEingabeMs: 0 }), true);
});

test('lädt nie, wenn etwas verloren gehen könnte', () => {
    for (const lage of [{ online: false }, { fensterOffen: true }, { inArbeit: true }, { speichert: true }]) {
        assert.equal(darfNeuLaden({ ...ruhig, ...lage }), false, JSON.stringify(lage));
        assert.equal(darfNeuLaden({ ...ruhig, sichtbar: false, ...lage }), false, `im Hintergrund: ${JSON.stringify(lage)}`);
    }
});

test('liest die Kennung und vergleicht sie', () => {
    assert.equal(kennungAus("// Kommentar\nexport const VERSION = 'abc123';"), 'abc123');
    assert.equal(kennungAus('<!DOCTYPE html>'), null);
    assert.equal(istNeuer('abc', 'def'), true);
    assert.equal(istNeuer('abc', 'abc'), false);
    assert.equal(istNeuer('abc', null), false);
    assert.equal(istNeuer('dev', 'abc'), false);
});
