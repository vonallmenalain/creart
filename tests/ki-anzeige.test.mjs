import test from 'node:test';
import assert from 'node:assert/strict';
import { zuHtml } from '../js/ki-anzeige.js';

test('Absätze, Fett, Kursiv und Überschriften', () => {
    assert.equal(zuHtml('Der Gewinn beträgt **CHF 1.50**.\nZweite Zeile\n\nNeuer *Absatz*'), '<p>Der Gewinn beträgt <strong>CHF 1.50</strong>.<br>Zweite Zeile</p><p>Neuer <em>Absatz</em></p>');
    assert.equal(zuHtml('## Titel\nText'), '<h3>Titel</h3><p>Text</p>');
    assert.equal(zuHtml('3 * 4 * 5 und 2*3*4'), '<p>3 * 4 * 5 und 2*3*4</p>');
    assert.equal(zuHtml(''), '');
});

test('Listen mit Unterpunkten und Nummern', () => {
    assert.equal(zuHtml('Liste:\n- eins\n  - unter\n- zwei\n  weiter\n\n3. drei'), '<p>Liste:</p><ul><li>eins<ul><li>unter</li></ul></li><li>zwei weiter</li></ul><ol start="3"><li>drei</li></ol>');
    assert.equal(zuHtml('- eins\nText danach'), '<ul><li>eins</li></ul><p>Text danach</p>');
});

test('Tabellen: Zahlen rechts, Jahre und Daten nicht', () => {
    const html = zuHtml('| Jahr | Gewinn | Notiz |\n|---|---:|---|\n| 2025 | CHF 1\'234.50 | gut |\n| 2026 | **-20** | a|');
    assert.match(html, /<th class="right">Gewinn<\/th>/);
    assert.match(html, /<td class="right">CHF 1&#039;234\.50<\/td>/);
    assert.match(html, /<td class="right"><strong>-20<\/strong><\/td>/);
    assert.match(html, /<td>gut<\/td>/);
    assert.match(html, /<td>2025<\/td>/);
    assert.match(zuHtml('| Datum | Stück |\n|---|---|\n| 05.01.2026 | 12 |'), /<td class="datum">05\.01\.2026<\/td><td class="right">12<\/td>/);
    assert.equal(zuHtml('| noch | keine Tabelle |'), '<p>| noch | keine Tabelle |</p>');
});

test('fremdes HTML, Links und Bilder kommen nie durch', () => {
    const html = zuHtml('<img src=x onerror=alert(1)> **<script>x</script>** [hier](javascript:alert(1)) ![b](https://boese.example/?d=1)\n\n| <b>a</b> |\n|---|\n| <i>b</i> |\n\n- <u>c</u>\n\n# <s>d</s>');
    assert.equal(/<(img|script|a|b|i|u|s)[\s>]/.test(html), false, html);
    assert.equal(/href|src=(?!x)|boese|javascript/.test(html), false, html);
    assert.match(html, /hier/);
});
