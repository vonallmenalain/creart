import test from 'node:test';
import assert from 'node:assert/strict';
import { sortiere } from '../js/freigabe-ansicht.js';

const zeilen = [
    { id: 'a', werte: ['2026-01-04', '4000 Waren und Material', 7742, ''] },
    { id: 'b', werte: ['2026-01-09', '1020 Bankkonto', 119700, '2026-08-01'] },
    { id: 'c', werte: ['2026-01-11', '4000 Waren und Material', -200, '2026-02-01'] },
    { id: 'd', werte: ['2026-02-01', '200 Alt', 1000, ''] },
    { id: 'e', werte: ['2026-10-01', '1020 Bankkonto', 1000, '2026-10-02'] }
];
const reihenfolge = (...arg) => sortiere(zeilen, ...arg).map(z => z.id).join('');

test('Konten nach Nummer, bei gleichem Konto nach Datum', () => {
    assert.equal(reihenfolge(1), 'dbeac');
    assert.equal(reihenfolge(1, true), 'acbed');
});
test('Datum und Betrag', () => {
    assert.equal(reihenfolge(0), 'abcde');
    assert.equal(reihenfolge(0, true), 'edcba');
    assert.equal(reihenfolge(2), 'cdeab');
    assert.equal(reihenfolge(2, true), 'badec');
});
test('leere Werte stehen immer am Schluss', () => {
    assert.equal(reihenfolge(3), 'cbead');
    assert.equal(reihenfolge(3, true), 'ebcad');
});
