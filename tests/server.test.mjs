import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { SignJWT, generateKeyPair } from 'jose';
import { erstelleDienst, maskiere, pruefeEmail } from '../server/freigabe.mjs';
import { BERECHTIGTE, pruefeBesitzer, erstellePost } from '../server/umgebung.mjs';

const TAG = 24 * 60 * 60 * 1000;
let ordner, server, speicher, zeit, post, dienst;

before(async () => {
    ordner = await mkdtemp(join(tmpdir(), 'freigaben-'));
    server = new BlobsServer({ directory: ordner, token: 'test', logger: () => {} });
    const { port } = await server.start();
    // Bei Netlify ist "nur schreiben, wenn unverändert" ein einziger Schritt; der lokale Test-Speicher
    // prüft und schreibt nacheinander. Deshalb hier ein Schreibvorgang nach dem anderen.
    let schlange = Promise.resolve();
    const nacheinander = (url, opt) => (opt?.method?.toLowerCase() !== 'put' ? fetch(url, opt) : (schlange = schlange.then(() => fetch(url, opt))));
    speicher = getStore({ fetch: nacheinander, name: 'test', siteID: 'seite', token: 'test', edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, consistency: 'strong' });
});
after(async () => { await server.stop(); await rm(ordner, { recursive: true }); });
beforeEach(async () => {
    for (const { key } of (await speicher.list()).blobs) await speicher.delete(key);
    zeit = Date.UTC(2026, 11, 24, 10);
    post = { fehlend: [], mails: [], async sende(m) { this.mails.push(m); } };
    dienst = erstelleDienst({
        speicher, post, basisUrl: 'https://app.example', jetzt: () => zeit,
        pruefeBesitzer: async (t) => { if (t !== 'gut') throw new Error('nein'); return { email: 'ich@example.com' }; }
    });
});

async function ruf(aktion, daten = {}, token = '') {
    const res = await dienst(new Request('https://app.example/api/freigabe', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ aktion, ...daten }) }));
    return { status: res.status, ...(await res.json()) };
}
const auszug = { titel: 'Abschluss', bereiche: ['er'], er: { gewinn: 5 } };
const neu = {
    titel: 'Abschluss 2026', email: 'treuhand@example.org', nachricht: 'Liebe Grüsse <b>', tage: 30, auszug,
    auswahl: { von: '2026-01-01', bis: '2026-12-31', bereiche: ['er', 'unsinn'], objekte: ['Creart'], intern: false, fremd: 1 }
};
const erstelle = async (extra = {}) => (await ruf('erstellen', { ...neu, ...extra }, 'gut')).freigabe;
const letzterCode = () => post.mails.at(-1).text.match(/: (\d{6})/)[1];
const falscherCode = () => (letzterCode() === '000000' ? '111111' : '000000');

test('ganzer Weg: freigeben, Code anfordern, bestätigen, ansehen', async () => {
    const f = await erstelle();
    assert.equal(f.status, 'aktiv');
    assert.deepEqual(f.auswahl.bereiche, ['er']);
    assert.equal('fremd' in f.auswahl, false);
    const mail = post.mails[0];
    assert.equal(mail.an, 'treuhand@example.org');
    assert.equal(mail.antwortAn, 'ich@example.com');
    assert.ok(mail.html.includes(f.link) && mail.text.includes(f.link));
    assert.ok(mail.html.includes('Liebe Grüsse &lt;b&gt;'), 'Nachricht ist entschärft');

    assert.equal((await ruf('info', { id: f.id })).email, 't•••@example.org');
    assert.equal((await ruf('bericht', { id: f.id, sitzung: 'x' })).status, 401);
    assert.equal((await ruf('code', { id: f.id })).status, 200);
    assert.equal(post.mails[1].an, 'treuhand@example.org');
    const { sitzung } = await ruf('anmelden', { id: f.id, code: letzterCode() });
    assert.deepEqual((await ruf('bericht', { id: f.id, sitzung })).auszug, auszug);
    const { freigaben } = await ruf('liste', {}, 'gut');
    assert.equal(freigaben[0].zugriffe, 1);

    zeit += 13 * 60 * 60 * 1000;
    assert.equal((await ruf('bericht', { id: f.id, sitzung })).status, 401, 'Sitzung läuft ab');
});

test('verwalten geht nur angemeldet', async () => {
    const f = await erstelle();
    for (const aktion of ['liste', 'erstellen', 'aendern', 'einladen', 'ansehen', 'widerrufen', 'entfernen']) {
        assert.equal((await ruf(aktion, { ...neu, id: f.id })).status, 401, aktion);
        assert.equal((await ruf(aktion, { ...neu, id: f.id }, 'falsch')).status, 401, aktion);
    }
    for (const aktion of ['constructor', 'toString', '__proto__', '']) assert.equal((await ruf(aktion, {}, 'gut')).status, 400);
});

test('ein Code gilt einmal, 15 Minuten und für fünf Versuche', async () => {
    const f = await erstelle();
    await ruf('code', { id: f.id });
    const code = letzterCode();
    assert.equal((await ruf('anmelden', { id: f.id, code })).status, 200);
    assert.equal((await ruf('anmelden', { id: f.id, code })).art, 'neuer-code');
    zeit += 60_000;
    await ruf('code', { id: f.id });
    zeit += 16 * 60_000;
    assert.equal((await ruf('anmelden', { id: f.id, code: letzterCode() })).art, 'neuer-code');
    await ruf('code', { id: f.id });
    for (let i = 0; i < 5; i++) assert.equal((await ruf('anmelden', { id: f.id, code: falscherCode() })).art, 'falsch');
    assert.equal((await ruf('anmelden', { id: f.id, code: letzterCode() })).art, 'neuer-code', 'auch der richtige Code gilt nicht mehr');
});

test('gleichzeitige Versuche umgehen die Grenze nicht', async () => {
    const f = await erstelle();
    await ruf('code', { id: f.id });
    const falsch = falscherCode();
    const antworten = await Promise.all(Array.from({ length: 25 }, () => ruf('anmelden', { id: f.id, code: falsch })));
    assert.ok(antworten.filter(a => a.art === 'falsch').length <= 5);
    assert.ok(antworten.every(a => !a.sitzung));
    assert.equal((await speicher.get(`zugang/${f.id}`, { type: 'json' })).fehlversuche, antworten.filter(a => a.art === 'falsch').length);
});

test('nach 20 Fehlversuchen gesperrt, bis erneut eingeladen wird', async () => {
    const f = await erstelle();
    for (let runde = 0; runde < 4; runde++) {
        assert.equal((await ruf('code', { id: f.id })).status, 200);
        for (let i = 0; i < 5; i++) await ruf('anmelden', { id: f.id, code: falscherCode() });
        zeit += 20 * 60_000;
    }
    assert.equal((await ruf('code', { id: f.id })).status, 423);
    assert.equal((await ruf('einladen', { id: f.id }, 'gut')).status, 200);
    assert.equal((await ruf('code', { id: f.id })).status, 200);
});

test('begrenzt die Anzahl Codes', async () => {
    const f = await erstelle();
    assert.equal((await ruf('code', { id: f.id })).status, 200);
    assert.equal((await ruf('code', { id: f.id })).status, 429);
    for (let i = 0; i < 4; i++) { zeit += 60_000; assert.equal((await ruf('code', { id: f.id })).status, 200); }
    zeit += 60_000;
    assert.equal((await ruf('code', { id: f.id })).status, 429);
});

test('widerrufen und abgelaufen: kein Zugriff, Bericht gelöscht', async () => {
    const a = await erstelle(), b = await erstelle({ tage: 7 });
    await ruf('code', { id: a.id });
    const { sitzung } = await ruf('anmelden', { id: a.id, code: letzterCode() });
    assert.equal((await ruf('entfernen', { id: a.id }, 'gut')).status, 400);
    assert.equal((await ruf('widerrufen', { id: a.id }, 'gut')).freigabe.status, 'widerrufen');
    assert.equal((await ruf('bericht', { id: a.id, sitzung })).status, 404);
    assert.equal(await speicher.get(`auszug/${a.id}`), null);
    assert.equal((await ruf('entfernen', { id: a.id }, 'gut')).status, 200);

    zeit += 8 * TAG;
    for (const aktion of ['info', 'code', 'anmelden', 'bericht']) assert.equal((await ruf(aktion, { id: b.id })).status, 404, aktion);
    assert.equal(await speicher.get(`auszug/${b.id}`), null);
    const { freigaben } = await ruf('liste', {}, 'gut');
    assert.deepEqual(freigaben.map(f => f.status), ['abgelaufen']);
});

test('neuer Stand ändert den Bericht, nicht die Adresse', async () => {
    const f = await erstelle();
    const neuerAuszug = { ...auszug, er: { gewinn: 9 } };
    const { freigabe } = await ruf('aendern', { ...neu, id: f.id, titel: 'Neu', email: 'andere@example.org', tage: 0, auszug: neuerAuszug }, 'gut');
    assert.equal(freigabe.titel, 'Neu');
    assert.equal(freigabe.email, 'treuhand@example.org');
    assert.equal(freigabe.gueltigBis, f.gueltigBis);
    assert.deepEqual((await ruf('ansehen', { id: f.id }, 'gut')).auszug, neuerAuszug);
});

test('Mailversand fehlt oder scheitert', async () => {
    post.fehlend = ['RESEND_API_KEY'];
    assert.equal((await ruf('erstellen', neu, 'gut')).art, 'einrichten');
    assert.deepEqual((await ruf('liste', {}, 'gut')).fehlend, ['RESEND_API_KEY']);
    post.fehlend = [];
    post.sende = async () => { throw new Error('Server nicht erreichbar'); };
    const f = await erstelle();
    assert.equal(f.mailFehler, 'Server nicht erreichbar');
    assert.equal(f.mailAm, undefined);
    assert.equal((await ruf('code', { id: f.id })).status, 502);
});

test('genau eine E-Mail-Adresse', () => {
    assert.equal(pruefeEmail(' anna.b+x@mail.example.ch '), 'anna.b+x@mail.example.ch');
    ['', 'a@b', 'a@b.ch,c@d.ch', 'a@b.ch;c@d.ch', 'a@b.ch c@d.ch', 'Anna <a@b.ch>', 'a@b.ch\nBcc: c@d.ch', 'a@@b.ch'].forEach(e => assert.throws(() => pruefeEmail(e), undefined, e));
    assert.equal(maskiere('anna@example.ch'), 'a•••@example.ch');
});

test('Login: nur die berechtigten Konten, nur dieses Projekt', async () => {
    const regeln = await readFile(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
    assert.deepEqual([...regeln.matchAll(/'(\w{28})'/g)].map(m => m[1]).sort(), [...BERECHTIGTE].sort(), 'gleiche Konten wie in firestore.rules');

    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const { privateKey: fremd } = await generateKeyPair('RS256');
    const token = ({ sub = BERECHTIGTE[0], projekt = 'buchhaltung-9c1c9', ablauf = '1h', key = privateKey } = {}) =>
        new SignJWT({ email: 'ich@example.com' }).setProtectedHeader({ alg: 'RS256' }).setSubject(sub).setAudience(projekt)
            .setIssuer(`https://securetoken.google.com/${projekt}`).setIssuedAt().setExpirationTime(ablauf).sign(key);
    assert.equal((await pruefeBesitzer(await token(), publicKey)).email, 'ich@example.com');
    for (const falsch of [{ sub: 'fremd' }, { projekt: 'anderes' }, { ablauf: '-1m' }, { key: fremd }]) {
        await assert.rejects(pruefeBesitzer(await token(falsch), publicKey), undefined, Object.keys(falsch)[0]);
    }
});

test('Mailversand über Resend', async () => {
    assert.deepEqual(erstellePost({}).fehlend, ['RESEND_API_KEY']);
    assert.deepEqual(erstellePost({ RESEND_API_KEY: ' ' }).fehlend, ['RESEND_API_KEY']);

    let anfrage, antwort = Response.json({ id: '1' });
    const versand = erstellePost({ RESEND_API_KEY: 're_test\n' }, async (url, opt) => { anfrage = { url, ...opt }; return antwort; });
    assert.deepEqual(versand.fehlend, []);
    const mail = { an: 'treuhand@example.org', antwortAn: 'ich@example.com', subject: 'Betreff', html: '<p>Hallo</p>', text: 'Hallo' };
    await versand.sende(mail);
    assert.equal(anfrage.url, 'https://api.resend.com/emails');
    assert.equal(anfrage.headers.authorization, 'Bearer re_test');
    assert.deepEqual(JSON.parse(anfrage.body), {
        from: 'CreArt Buchhaltung <buchhaltung@alae.app>', to: ['treuhand@example.org'], reply_to: 'ich@example.com', subject: 'Betreff', html: '<p>Hallo</p>', text: 'Hallo'
    });

    antwort = Response.json({ statusCode: 403, name: 'validation_error', message: 'The alae.app domain is not verified.' }, { status: 403 });
    await assert.rejects(versand.sende(mail), /^Error: Resend: The alae.app domain is not verified/);
    const offline = erstellePost({ RESEND_API_KEY: 'x' }, async () => { throw new TypeError('fetch failed'); });
    await assert.rejects(offline.sende(mail), /nicht erreichbar/);
});
