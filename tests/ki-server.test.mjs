import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { bereinige, erstelleKi, kostenVon, leseGrenze, pruefeGespraech } from '../server/ki.mjs';
import { ANLEITUNG } from '../server/ki-anleitung.mjs';
import { kontenplan } from '../js/config.js';
import { VORSCHLAG_WERKZEUGE } from '../js/ki-vorschlaege.js';
import { WERKZEUGE } from '../js/ki-werkzeuge.js';
import { starteSpeicher } from './hilfe/speicher.mjs';
import { starteNachbau, denken, schreiben, werkzeug } from './hilfe/ki-nachbau.mjs';

let ablage, api, zeit, ki;
const baue = (extra = {}) => erstelleKi({
    speicher: ablage.speicher, jetzt: () => zeit, grenze: 10,
    client: new Anthropic({ apiKey: 'test', authToken: null, baseURL: api.adresse, maxRetries: 0 }),
    pruefeBesitzer: async (t) => { if (!['a', 'b'].includes(t)) throw new Error('nein'); return { uid: `konto-${t}`, email: 'ich@example.com' }; }, ...extra
});
before(async () => { ablage = await starteSpeicher(); api = await starteNachbau(); });
after(async () => { await ablage.ende(); await api.ende(); });
beforeEach(async () => {
    await ablage.leere();
    api.anfragen.length = 0; api.antworten.length = 0;
    zeit = Date.UTC(2026, 11, 24, 10);
    ki = baue();
});

const post = (daten, token = 'a', dienst = ki) => dienst(new Request('https://app.example/api/ki', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(daten) }));
const status = async (extra = {}, token = 'a', dienst = ki) => (await post({ aktion: 'status', ...extra }, token, dienst)).json();
const frage = (text) => ({ role: 'user', content: [{ type: 'text', text: 'Heute ist Donnerstag.' }, { type: 'text', text }] });
async function frag(nachrichten = [frage('Gewinn?')], token = 'a', dienst = ki) {
    const res = await post({ aktion: 'fragen', nachrichten }, token, dienst);
    const text = await res.text();
    if (!res.ok) return { status: res.status, ...JSON.parse(text) };
    const zeilen = text.trim().split('\n').map(z => JSON.parse(z));
    return { status: res.status, text: zeilen.filter(z => z.art === 'text').map(z => z.text).join(''), ...zeilen.at(-1) };
}
const ohneMeldungen = (t) => { t.mock.method(console, 'error', () => {}); t.mock.method(console, 'warn', () => {}); };

test('Antwort kommt stückweise und vollständig; der Server bestimmt Auftrag, Werkzeuge und Modell', async () => {
    api.antworten.push({ inhalt: [denken, schreiben('Der Gewinn beträgt CHF 1’234.50.')] });
    const res = await post({ aktion: 'fragen', nachrichten: [frage('Gewinn?')], system: 'fremd', model: 'fremd', tools: [] });
    assert.match(res.headers.get('content-type'), /ndjson/);
    const zeilen = (await res.text()).trim().split('\n').map(z => JSON.parse(z));
    assert.ok(zeilen.filter(z => z.art === 'text').length > 1);
    const ende = zeilen.at(-1);
    assert.equal(ende.art, 'fertig');
    assert.equal(ende.ende, 'end_turn');
    assert.deepEqual(ende.inhalt.map(b => b.type), ['thinking', 'text']);
    assert.equal(ende.inhalt[0].signature, 'unterschrift');

    const [a] = api.anfragen;
    assert.equal(a.system[0].text, ANLEITUNG);
    assert.deepEqual(a.tools.map(w => w.name), [...WERKZEUGE, ...VORSCHLAG_WERKZEUGE].map(w => w.name));
    assert.equal(new Set(a.tools.map(w => w.name)).size, 12);
    assert.notEqual(a.model, 'fremd');
    assert.equal(a.tool_choice, undefined);
    assert.equal(a.kopf.authorization, 'Bearer test');
    assert.match(a.kopf['anthropic-beta'], /server-side-fallback/);
    assert.deepEqual(a.messages, [frage('Gewinn?')]);
});

test('ohne Anmeldung geht nichts', async (t) => {
    ohneMeldungen(t);
    assert.equal((await post({ aktion: 'status' }, '')).status, 401);
    assert.equal((await post({ aktion: 'fragen', nachrichten: [frage('x')] }, 'fremd')).status, 401);
    assert.equal(api.anfragen.length, 0);
});

test('Abfragen: Ergebnisse gehen unverändert weiter, nach acht Runden muss die KI antworten', async () => {
    const runde = [{ role: 'assistant', content: [denken, werkzeug('debitoren', { status: 'offen' })] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{}' }] }];
    api.antworten.push({ inhalt: [werkzeug('debitoren', { status: 'offen' })], ende: 'tool_use' }, { inhalt: [schreiben('ok')] }, { inhalt: [schreiben('ok')] });
    const erste = await frag();
    assert.equal(erste.ende, 'tool_use');
    assert.deepEqual(erste.inhalt[0].input, { status: 'offen' });
    const mit = (n) => [frage('Gewinn?'), ...Array(n).fill(runde).flat()];
    await frag(mit(7));
    assert.equal(api.anfragen[1].tool_choice, undefined);
    assert.deepEqual(api.anfragen[1].messages, mit(7));
    await frag(mit(8));
    assert.deepEqual(api.anfragen[2].tool_choice, { type: 'none' });
    assert.equal((await frag(mit(9))).status, 400);
    assert.equal(api.anfragen.length, 3);
});

test('nur ein gültiges Gespräch wird weitergegeben', () => {
    const gut = [frage('a'), { role: 'assistant', content: [schreiben('b')] }, frage('c')];
    assert.deepEqual(pruefeGespraech(gut), { nachrichten: gut, runden: 0 });
    const mitZusatz = pruefeGespraech([{ role: 'user', content: [{ type: 'text', text: 'a', cache_control: { type: 'ephemeral' } }] }]);
    assert.deepEqual(mitZusatz.nachrichten[0].content[0], { type: 'text', text: 'a' });
    [
        null, [], [{ role: 'system', content: [schreiben('x')] }], [{ role: 'user', content: 'Text' }], [frage('a'), frage('b')], gut.slice(0, 2),
        [{ role: 'user', content: [{ type: 'image', source: {} }] }], [{ role: 'user', content: [schreiben('x'.repeat(5000))] }],
        [frage('a'), { role: 'assistant', content: [{ type: 'server_tool_use' }] }, frage('b')]
    ].forEach(roh => assert.throws(() => pruefeGespraech(roh), { status: 400 }));
});

test('Kosten: jeder Versuch zählt, Zwischenspeicher ist günstiger', () => {
    assert.equal(kostenVon({ input_tokens: 1000, output_tokens: 100 }), 6000);
    assert.equal(kostenVon({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 10000, cache_creation_input_tokens: 1000 }), 7000);
    assert.equal(kostenVon({ input_tokens: 1, output_tokens: 1, iterations: [{ type: 'message', input_tokens: 1000, output_tokens: 0 }, { type: 'fallback_message', model: 'anderes', input_tokens: 1000, output_tokens: 100 }] }), 11500);
});

test('nach einem Wechsel zum Ersatzmodell fallen angefangene Teile weg', () => {
    const wechsel = { type: 'fallback' };
    assert.deepEqual(bereinige([denken, schreiben('a'), werkzeug('x', {}), wechsel, denken, werkzeug('y', {})]).map(b => b.name || b.type), ['text', 'fallback', 'thinking', 'y']);
    assert.equal(bereinige([denken, werkzeug('x', {})]).length, 2);
});

const verbraucht = async () => (await ablage.speicher.get('verbrauch/2026-12', { type: 'json' }))?.monat ?? 0;

test('Verbrauch: wirkliche Kosten beider Konten, Anzeige in Prozent, Grenze pro Monat', async () => {
    const teuer = { inhalt: [schreiben('ok')], verbrauch: { input_tokens: 0, output_tokens: 245000 } };   // 4.90 Dollar
    api.antworten.push({ inhalt: [schreiben('ok')] }, teuer, teuer);
    assert.deepEqual((await status()).verbrauch, { prozent: 0 });
    assert.deepEqual((await frag()).verbrauch, { prozent: 0.1 });
    assert.equal(await verbraucht(), 6000);
    assert.deepEqual((await frag()).verbrauch, { prozent: 49.1 });
    assert.deepEqual((await frag([frage('x')], 'b')).verbrauch, { prozent: 98.1 });
    assert.deepEqual((await status()).verbrauch, { prozent: 98.1 });

    const gesperrt = await frag();
    assert.deepEqual([gesperrt.status, gesperrt.art], [429, 'grenze']);
    assert.match(gesperrt.fehler, /Monatslimit/);
    zeit = Date.UTC(2026, 11, 31, 22, 30);
    assert.equal((await frag()).status, 429, 'in Zürich noch Dezember');
    zeit = Date.UTC(2026, 11, 31, 23, 30);
    api.antworten.push({ inhalt: [schreiben('ok')] });
    assert.equal((await frag()).art, 'fertig', 'in Zürich schon Januar');
});

test('Verbrauch: der bisherige Stand mit Tagen und Konten zählt weiter', async () => {
    await ablage.speicher.setJSON('verbrauch/2026-12', { monat: 2e6, tage: { '2026-12-24': { 'konto-a': 2e6 } } });
    api.antworten.push({ inhalt: [schreiben('ok')] });
    assert.deepEqual((await status()).verbrauch, { prozent: 20 });
    assert.deepEqual((await frag()).verbrauch, { prozent: 20.1 });
    assert.deepEqual(await ablage.speicher.get('verbrauch/2026-12', { type: 'json' }), { monat: 2006000 });
});

test('gleichzeitige Fragen kommen nicht über die Grenze', async () => {
    ki = baue({ grenze: 0.5 });
    for (let i = 0; i < 6; i++) api.antworten.push({ inhalt: [schreiben('ok')] });
    const antworten = await Promise.all(Array.from({ length: 6 }, () => frag()));
    const gesperrt = antworten.filter(a => a.art === 'grenze').length;
    assert.ok(gesperrt >= 3, `${gesperrt} gesperrt`);
    assert.equal(api.anfragen.length, 6 - gesperrt);
});

test('deaktiviert: ohne Schlüssel', async () => {
    ki = baue({ client: null });
    assert.equal((await status()).aus.grund, 'schluessel');
    const a = await frag();
    assert.equal(a.status, 503);
    assert.equal(a.aus.grund, 'schluessel');
});

test('deaktiviert: gesperrter Schlüssel, kein Guthaben, Limit beim Anbieter', async (t) => {
    ohneMeldungen(t);
    const faelle = [
        [401, { type: 'authentication_error', message: 'invalid x-api-key' }, 'zugang'],
        [403, { type: 'permission_error', message: 'no' }, 'zugang'],
        [402, { type: 'billing_error', message: 'billing' }, 'guthaben'],
        [400, { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' }, 'guthaben'],
        [400, { type: 'invalid_request_error', message: 'You have reached your specified workspace API usage limits. You will regain access on 2027-01-01.' }, 'limit'],
        [429, { type: 'rate_limit_error', message: 'You have reached your API usage limits: …', details: { error_code: 'enforced_spend_limit_reached' } }, 'limit'],
        [404, { type: 'not_found_error', message: 'model' }, 'modell']
    ];
    for (const [code, fehler, grund] of faelle) {
        api.antworten.push({ status: code, fehler });
        const a = await frag();
        assert.deepEqual([a.art, a.grund, a.aus?.grund], ['fehler', 'aus', grund], fehler.message);
        const s = await status();
        assert.equal(s.aus.grund, grund);
        assert.equal(s.aus.meldung, fehler.message);
        assert.equal(await verbraucht(), 0, 'abgelehnte Fragen kosten nichts');
    }
});

test('wieder da: von Hand, nach einer Stunde von selbst oder mit der nächsten Antwort', async (t) => {
    ohneMeldungen(t);
    const leer = { status: 400, fehler: { type: 'invalid_request_error', message: 'Your credit balance is too low' } };
    const ok = { inhalt: [schreiben('OK')] };
    api.antworten.push(leer);
    await frag();
    assert.ok((await status()).aus);
    assert.equal(api.anfragen.length, 1, 'innerhalb der Stunde wird nicht nachgesehen');

    api.antworten.push(leer);
    assert.equal((await status({ nochmals: true })).aus.grund, 'guthaben');
    api.antworten.push(ok);
    assert.equal((await status({ nochmals: true })).aus, null);
    assert.equal((await status()).aus, null);

    api.antworten.push(leer, ok);
    await frag();
    zeit += 61 * 60 * 1000;
    assert.equal((await status()).aus, null);

    api.antworten.push(leer, ok);
    await frag();
    await frag();
    assert.equal((await status()).aus, null);
});

test('vorübergehende Fehler deaktivieren nichts', async (t) => {
    ohneMeldungen(t);
    api.antworten.push({ status: 529, fehler: { type: 'overloaded_error', message: 'Overloaded' } }, { status: 429, fehler: { type: 'rate_limit_error', message: 'too fast' } });
    assert.equal((await frag()).grund, 'spaeter');
    assert.equal((await frag()).grund, 'spaeter');
    assert.equal((await status()).aus, null);
});

test('zu langsam oder abgebrochen: klare Meldung, die Reservation zählt', async (t) => {
    ohneMeldungen(t);
    ki = baue({ zeitlimitMs: 150 });
    api.antworten.push({ haengt: true });
    const a = await frag();
    assert.equal(a.grund, 'spaeter');
    assert.match(a.fehler, /zu lange/);
    const danach = await verbraucht();
    assert.ok(danach > 160000, String(danach));

    ki = baue();
    api.antworten.push({ haengt: true });
    const res = await post({ aktion: 'fragen', nachrichten: [frage('x')] });
    await res.body.cancel();
    assert.ok(await verbraucht() > danach);
});

test('Monatslimit aus der Umgebungsvariable, sonst 100 Dollar', () => {
    assert.deepEqual([{}, { KI_LIMIT_MONAT: ' 20.5 ' }, { KI_LIMIT_MONAT: '0' }, { KI_LIMIT_MONAT: 'viel' }, { KI_LIMIT_MONAT: '-1' }].map(leseGrenze), [100, 20.5, 0, 100, 100]);
});

test('Anleitung: ganzer Kontenplan, Schweizer Schreibweise', () => {
    kontenplan.forEach(k => assert.ok(ANLEITUNG.includes(`${k.id} ${k.name}`)));
    assert.equal(ANLEITUNG.replace('«ss» statt «ß»', '').includes('ß'), false);
});
