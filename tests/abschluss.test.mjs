import test from 'node:test';
import assert from 'node:assert/strict';
import { teileBuchungen, filtereMarkierte } from '../js/abschluss.js';

const buchung = (felder) => ({ id: 'x', datum_eingabe: '2026-05-01', soll: '1020', haben: '3200', betrag: 10000, intern_only: false, privat: false, anteil_intern: 0, anteil_privat: 0, ...felder });
const zeilen = (felder) => teileBuchungen([buchung(felder)], '2026');
const kurz = (liste) => liste.map(z => [z.betrag, z.intern_only ? 'I' : '', z.privat ? 'P' : ''].join(''));
const summe = (liste) => liste.reduce((s, z) => s + z.betrag, 0);

test('teilt Buchungen nach Intern und Privat auf', () => {
    assert.deepEqual(kurz(zeilen({})), ['10000']);
    assert.deepEqual(kurz(zeilen({ intern_only: true })), ['10000I']);
    assert.deepEqual(kurz(zeilen({ intern_only: true, anteil_intern: 3000 })), ['7000', '3000I']);
    assert.deepEqual(kurz(zeilen({ privat: true, anteil_privat: 2500 })), ['7500', '2500P']);
    assert.deepEqual(kurz(zeilen({ intern_only: true, anteil_intern: 3000, privat: true, anteil_privat: 2500 })), ['4500', '3000I', '2500P']);
    assert.deepEqual(kurz(zeilen({ intern_only: true, privat: true })), ['10000IP']);
});

test('Markierung ohne Anteil gilt für die ganze Buchung, auch neben einem Teilbetrag', () => {
    const ganzIntern = zeilen({ intern_only: true, privat: true, anteil_privat: 2500 });
    assert.deepEqual(kurz(ganzIntern), ['7500I', '2500IP']);
    assert.deepEqual(filtereMarkierte(ganzIntern, { intern: false }), []);
    assert.equal(summe(filtereMarkierte(ganzIntern, { privat: false })), 7500);

    const ganzPrivat = zeilen({ privat: true, intern_only: true, anteil_intern: 3000 });
    assert.deepEqual(kurz(ganzPrivat), ['7000P', '3000IP']);
    assert.deepEqual(filtereMarkierte(ganzPrivat, { privat: false }), []);
    assert.equal(summe(filtereMarkierte(ganzPrivat, { intern: false })), 7000);
});

test('die Aufteilung ändert die Summe nie', () => {
    for (const anteil_intern of [0, 1, 3000, 10000]) for (const anteil_privat of [0, 1, 2500, 10000]) for (const intern_only of [true, false]) for (const privat of [true, false]) {
        assert.equal(summe(zeilen({ intern_only, privat, anteil_intern, anteil_privat })), 10000);
    }
});
