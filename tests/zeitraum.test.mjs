import test from 'node:test';
import assert from 'node:assert/strict';
import { zeitraumGrenzen, jahreUndMonate, tagesBeginn, tagesEnde } from '../js/zeitraum.js';

const heute = new Date(2026, 2, 3, 15, 0);   // 3. März 2026

test('rechnet die Auswahl in Von/Bis um', () => {
    assert.deepEqual(zeitraumGrenzen('alle', heute), { von: '', bis: '' });
    assert.deepEqual(zeitraumGrenzen('heute', heute), { von: '2026-03-03', bis: '2026-03-03' });
    assert.deepEqual(zeitraumGrenzen('tage-7', heute), { von: '2026-02-25', bis: '2026-03-03' });
    assert.deepEqual(zeitraumGrenzen('jahr-2026', heute), { von: '2026-01-01', bis: '2026-12-31' });
    assert.deepEqual(zeitraumGrenzen('monat-2026-02', heute), { von: '2026-02-01', bis: '2026-02-28' });
    assert.deepEqual(zeitraumGrenzen('monat-2028-02', heute), { von: '2028-02-01', bis: '2028-02-29' });
    assert.equal(zeitraumGrenzen('eigen', heute), null);
});

test('Jahre und Monate reichen vom ersten Eintrag bis heute', () => {
    const { jahre, monate } = jahreUndMonate(new Date(2025, 10, 20), heute);
    assert.deepEqual(jahre, [2026, 2025]);
    assert.deepEqual(monate.map(m => `${m.jahr}-${m.monat}`), ['2026-3', '2026-2', '2026-1', '2025-12', '2025-11']);
});

test('ein Tag gilt von Mitternacht bis Mitternacht in lokaler Zeit', () => {
    assert.equal(tagesBeginn('2026-03-01').getHours(), 0);
    assert.equal(tagesBeginn('2026-03-01').getDate(), 1);
    assert.equal(tagesEnde('2026-03-31').getHours(), 23);
    assert.equal(tagesEnde('2026-03-31').getDate(), 31);
});
