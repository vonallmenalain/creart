// Freigaben: Server-Teil (Netlify Function netlify/functions/freigabe.mjs).
//
// Wer angemeldet ist, legt einen fertigen Auszug ab (js/freigabe-daten.js). Der Server kennt nur
// diesen Auszug und hat keinen Zugriff auf die Buchhaltung selbst. Wer eine Freigabe erhält, öffnet
// den Link und bestätigt sich mit einem Code, der an genau eine E-Mail-Adresse geht: Ein
// weitergeleiteter Link nützt niemandem etwas.
//
// Ablage im Speicher:  meta/<id>    Angaben zur Freigabe (Liste)
//                      auszug/<id>  der Bericht; wird beim Widerrufen und nach Ablauf gelöscht
//                      zugang/<id>  Code und Sitzungen, nur als Prüfsummen
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { BEREICHE } from '../js/freigabe-daten.js';
import { einladung, codeMail } from './freigabe-mail.mjs';

const MINUTE = 60 * 1000, STUNDE = 60 * MINUTE, TAG = 24 * STUNDE;
const CODE_GUELTIG = 15 * MINUTE;
const VERSUCHE_PRO_CODE = 5;
const FEHLVERSUCHE_GESAMT = 20;          // danach gesperrt, bis die Einladung erneut verschickt wird
const CODE_ABSTAND = 45 * 1000;
const CODES_PRO_STUNDE = 5, CODES_PRO_TAG = 12;
const SITZUNG_GUELTIG = 12 * STUNDE;
const LAUFZEITEN_TAGE = [7, 30, 90, 365];
const MAX_BYTES = 5 * 1024 * 1024;       // Netlify nimmt höchstens 6 MB pro Anfrage an

class Fehler extends Error {
    constructor(status, text, art = '') { super(text); this.status = status; this.art = art; }
}

const pruefsumme = (text) => createHash('sha256').update(text).digest('hex');
const gleich = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const einzeilig = (wert, max) => String(wert ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Genau eine Adresse: Trennzeichen, Leerraum und Klammern sind nicht erlaubt.
export function pruefeEmail(wert) {
    const email = String(wert ?? '').trim();
    if (email.length > 254 || !/^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\.]{2,}$/.test(email)) {
        throw new Fehler(400, 'Bitte genau eine gültige E-Mail-Adresse angeben.');
    }
    return email;
}
export function maskiere(email) {
    const [name, domain] = email.split('@');
    return `${name.slice(0, 1)}•••@${domain}`;
}

function pruefeAuswahl(roh) {
    const datum = /^\d{4}-\d{2}-\d{2}$/;
    const bereiche = BEREICHE.map(b => b.id).filter(id => roh?.bereiche?.includes(id));
    if (bereiche.length === 0) throw new Fehler(400, 'Bitte mindestens einen Bereich auswählen.');
    if (!datum.test(roh.von) || !datum.test(roh.bis) || roh.von > roh.bis) throw new Fehler(400, 'Der Zeitraum ist ungültig.');
    const auswahl = { von: roh.von, bis: roh.bis, bereiche, objekte: (roh.objekte || []).map(o => einzeilig(o, 60)).slice(0, 20) };
    ['intern', 'privat', 'nachverfolgung', 'markierungen', 'namen', 'hinweis', 'abschluss'].forEach(k => { auswahl[k] = roh[k] === true; });
    return auswahl;
}

// speicher:       Netlify Blobs Store (oder gleichwertig) mit sofort gültigen Schreibvorgängen
// pruefeBesitzer: (idToken) => { email } oder wirft einen Fehler
// post:           { fehlend: [Namen fehlender Einstellungen], sende({ an, antwortAn, subject, html, text }) }
export function erstelleDienst({ speicher, pruefeBesitzer, post, basisUrl, jetzt = () => Date.now() }) {
    const lies = (schluessel) => speicher.get(schluessel, { type: 'json' });
    const link = (id) => `${basisUrl}/freigabe#${id}`;

    // Ändert einen Eintrag nur, wenn ihn inzwischen niemand sonst geändert hat, sonst nochmals von vorn.
    // So zählt jeder Codeversuch, auch wenn viele gleichzeitig eintreffen.
    async function aendere(schluessel, fn) {
        for (let versuch = 0; versuch < 8; versuch++) {
            const bisher = await speicher.getWithMetadata(schluessel, { type: 'json' });
            // Ohne ETag würde das SDK ohne Bedingung schreiben und gleichzeitige Änderungen überschreiben.
            if (bisher && !bisher.etag) throw new Error(`Speicher liefert keinen ETag für ${schluessel}`);
            const { neu, ergebnis } = fn(bisher?.data ?? null);
            const { modified } = await speicher.setJSON(schluessel, neu, bisher ? { onlyIfMatch: bisher.etag } : { onlyIfNew: true });
            if (modified) return ergebnis;
        }
        throw new Fehler(409, 'Bitte in einem Moment erneut versuchen.');
    }

    const status = (meta) => (meta.widerrufenAm ? 'widerrufen' : meta.gueltigBis < jetzt() ? 'abgelaufen' : 'aktiv');
    const eintrag = (meta) => ({ ...meta, status: status(meta), link: link(meta.id) });

    async function holeMeta(id) {
        const meta = /^[\w-]{32}$/.test(String(id)) ? await lies(`meta/${id}`) : null;
        if (!meta) throw new Fehler(404, 'Diese Freigabe gibt es nicht (mehr).', 'weg');
        return meta;
    }
    async function holeAktive(id) {
        const meta = await holeMeta(id);
        if (status(meta) === 'abgelaufen') await loescheInhalt(id);
        if (status(meta) !== 'aktiv') throw new Fehler(404, 'Diese Freigabe ist nicht mehr verfügbar.', 'weg');
        return meta;
    }
    async function loescheInhalt(id) {
        await Promise.all([speicher.delete(`auszug/${id}`), speicher.delete(`zugang/${id}`)]);
    }
    function brauchtPost() {
        if (post.fehlend.length) throw new Fehler(503, 'Der Mailversand ist noch nicht eingerichtet.', 'einrichten');
    }

    // Verschickt die Einladung und hält das Ergebnis fest. Ein Mailfehler macht die Freigabe nicht ungültig.
    async function ladeEin(meta, antwortAn) {
        let mailFehler = '';
        try {
            await post.sende({ an: meta.email, antwortAn, ...einladung({ ...meta, link: link(meta.id) }) });
        } catch (e) {
            console.error('Einladung nicht verschickt:', e.message);
            mailFehler = einzeilig(e.message, 200) || 'Unbekannter Fehler';
        }
        return aendere(`meta/${meta.id}`, (m) => {
            const neu = { ...(m || meta), mailFehler, ...(mailFehler ? {} : { mailAm: jetzt() }) };
            return { neu, ergebnis: neu };
        });
    }

    const besitzer = {
        async liste() {
            const { blobs } = await speicher.list({ prefix: 'meta/' });
            const metas = (await Promise.all(blobs.map(b => lies(b.key)))).filter(Boolean);
            await Promise.all(metas.filter(m => status(m) === 'abgelaufen' && !m.aufgeraeumt).map(async m => {
                await loescheInhalt(m.id);
                await speicher.setJSON(`meta/${m.id}`, { ...m, aufgeraeumt: true });
            }));
            return { freigaben: metas.sort((a, b) => b.erstellt - a.erstellt).map(eintrag), fehlend: post.fehlend };
        },
        async erstellen(d, konto) {
            brauchtPost();
            const email = pruefeEmail(d.email);
            const auswahl = pruefeAuswahl(d.auswahl);
            if (!LAUFZEITEN_TAGE.includes(d.tage)) throw new Fehler(400, 'Die Gültigkeit ist ungültig.');
            const titel = einzeilig(d.titel, 120);
            if (!titel || !d.auszug?.bereiche) throw new Fehler(400, 'Titel oder Bericht fehlt.');
            const id = randomBytes(24).toString('base64url');
            const meta = {
                id, titel, email, auswahl, nachricht: String(d.nachricht ?? '').trim().slice(0, 2000),
                erstellt: jetzt(), stand: jetzt(), gueltigBis: jetzt() + d.tage * TAG, zugriffe: 0
            };
            await speicher.setJSON(`auszug/${id}`, d.auszug);
            await speicher.setJSON(`meta/${id}`, meta);
            return { freigabe: eintrag(await ladeEin(meta, konto.email)) };
        },
        // Neuer Stand mit gleicher oder geänderter Auswahl. Die E-Mail-Adresse bleibt fest.
        async aendern(d) {
            await holeAktive(d.id);
            const auswahl = pruefeAuswahl(d.auswahl);
            const titel = einzeilig(d.titel, 120);
            if (!titel || !d.auszug?.bereiche) throw new Fehler(400, 'Titel oder Bericht fehlt.');
            if (d.tage && !LAUFZEITEN_TAGE.includes(d.tage)) throw new Fehler(400, 'Die Gültigkeit ist ungültig.');
            await speicher.setJSON(`auszug/${d.id}`, d.auszug);
            const meta = await aendere(`meta/${d.id}`, (m) => {
                const neu = { ...m, titel, auswahl, stand: jetzt(), ...(d.tage ? { gueltigBis: jetzt() + d.tage * TAG } : {}) };
                return { neu, ergebnis: neu };
            });
            return { freigabe: eintrag(meta) };
        },
        async einladen(d, konto) {
            brauchtPost();
            const meta = await holeAktive(d.id);
            await aendere(`zugang/${d.id}`, (z) => ({ neu: { ...(z || {}), fehlversuche: 0 } }));
            return { freigabe: eintrag(await ladeEin(meta, konto.email)) };
        },
        async ansehen(d) {
            await holeAktive(d.id);
            return { auszug: await lies(`auszug/${d.id}`) };
        },
        async widerrufen(d) {
            await holeMeta(d.id);
            const meta = await aendere(`meta/${d.id}`, (m) => { const neu = { ...m, widerrufenAm: jetzt() }; return { neu, ergebnis: neu }; });
            await loescheInhalt(d.id);
            return { freigabe: eintrag(meta) };
        },
        async entfernen(d) {
            if (status(await holeMeta(d.id)) === 'aktiv') throw new Fehler(400, 'Bitte die Freigabe zuerst widerrufen.');
            await loescheInhalt(d.id);
            await speicher.delete(`meta/${d.id}`);
            return {};
        }
    };

    const empfaenger = {
        async info(d) {
            const meta = await holeAktive(d.id);
            return { email: maskiere(meta.email) };
        },
        async code(d) {
            const meta = await holeAktive(d.id);
            brauchtPost();
            const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
            await aendere(`zugang/${d.id}`, (bisher) => {
                const z = bisher || {};
                if ((z.fehlversuche || 0) >= FEHLVERSUCHE_GESAMT) throw new Fehler(423, 'Der Zugang ist nach zu vielen falschen Codes gesperrt. Bitte melden Sie sich bei der Person, die den Bericht geteilt hat.');
                const sendungen = (z.sendungen || []).filter(t => t > jetzt() - TAG);
                if (sendungen.some(t => t > jetzt() - CODE_ABSTAND)) throw new Fehler(429, 'Der Code wurde gerade verschickt. Bitte sehen Sie im Posteingang und im Spam-Ordner nach.', 'unterwegs');
                if (sendungen.length >= CODES_PRO_TAG || sendungen.filter(t => t > jetzt() - STUNDE).length >= CODES_PRO_STUNDE) {
                    throw new Fehler(429, 'Es wurden zu viele Codes angefordert. Bitte versuchen Sie es später erneut.');
                }
                return { neu: { ...z, codeHash: pruefsumme(`${d.id}:${code}`), codeBis: jetzt() + CODE_GUELTIG, versuche: 0, sendungen: [...sendungen, jetzt()] } };
            });
            try {
                await post.sende({ an: meta.email, ...codeMail({ code, titel: meta.titel, minuten: CODE_GUELTIG / MINUTE }) });
            } catch (e) {
                console.error('Code nicht verschickt:', e.message);
                throw new Fehler(502, 'Der Code konnte nicht verschickt werden. Bitte versuchen Sie es später erneut.');
            }
            return { email: maskiere(meta.email) };
        },
        async anmelden(d) {
            await holeAktive(d.id);
            const code = String(d.code ?? '').replace(/\D/g, '');
            const sitzung = randomBytes(32).toString('base64url');
            const ergebnis = await aendere(`zugang/${d.id}`, (z) => {
                if (!z?.codeHash || z.codeBis < jetzt() || z.versuche >= VERSUCHE_PRO_CODE || (z.fehlversuche || 0) >= FEHLVERSUCHE_GESAMT) {
                    throw new Fehler(400, 'Dieser Code gilt nicht mehr. Bitte fordern Sie einen neuen an.', 'neuer-code');
                }
                if (!gleich(z.codeHash, pruefsumme(`${d.id}:${code}`))) {
                    return { neu: { ...z, versuche: z.versuche + 1, fehlversuche: (z.fehlversuche || 0) + 1 }, ergebnis: false };
                }
                const sitzungen = (z.sitzungen || []).filter(s => s.bis > jetzt()).slice(-9);
                return {
                    neu: { ...z, codeHash: '', versuche: 0, fehlversuche: 0, sitzungen: [...sitzungen, { hash: pruefsumme(sitzung), bis: jetzt() + SITZUNG_GUELTIG }] },
                    ergebnis: true
                };
            });
            if (!ergebnis) throw new Fehler(400, 'Der Code stimmt nicht. Bitte prüfen Sie ihn.', 'falsch');
            return { sitzung };
        },
        async bericht(d) {
            await holeAktive(d.id);
            const hash = pruefsumme(String(d.sitzung ?? ''));
            const zugang = await lies(`zugang/${d.id}`);
            if (!(zugang?.sitzungen || []).some(s => s.bis > jetzt() && gleich(s.hash, hash))) {
                throw new Fehler(401, 'Bitte bestätigen Sie Ihre E-Mail-Adresse erneut.', 'anmelden');
            }
            const auszug = await lies(`auszug/${d.id}`);
            if (!auszug) throw new Fehler(404, 'Diese Freigabe ist nicht mehr verfügbar.', 'weg');
            await aendere(`meta/${d.id}`, (m) => ({ neu: { ...m, zugriffe: (m.zugriffe || 0) + 1, letzterZugriff: jetzt() } }));
            return { auszug };
        }
    };

    const antwort = (inhalt, code = 200) => new Response(JSON.stringify(inhalt), {
        status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
    });

    return async function bearbeite(req) {
        try {
            if (req.method !== 'POST') throw new Fehler(405, 'Nur POST.');
            const text = await req.text();
            if (Buffer.byteLength(text) > MAX_BYTES) throw new Fehler(413, 'Der Bericht ist zu gross. Bitte einen kürzeren Zeitraum oder weniger Bereiche wählen.');
            let daten;
            try { daten = JSON.parse(text); } catch (e) { throw new Fehler(400, 'Ungültige Anfrage.'); }
            const aktion = String(daten?.aktion ?? '');

            if (Object.hasOwn(empfaenger, aktion)) return antwort(await empfaenger[aktion](daten));
            if (!Object.hasOwn(besitzer, aktion)) throw new Fehler(400, 'Unbekannte Aktion.');
            const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '')?.[1];
            let konto = null;
            try { konto = token ? await pruefeBesitzer(token) : null; } catch (e) { console.warn('Anmeldung abgelehnt:', e.message); }
            if (!konto) throw new Fehler(401, 'Bitte neu anmelden.', 'anmelden');
            return antwort(await besitzer[aktion](daten, konto));
        } catch (e) {
            if (e instanceof Fehler) return antwort({ fehler: e.message, art: e.art }, e.status);
            console.error(e);
            return antwort({ fehler: 'Das hat nicht geklappt. Bitte später erneut versuchen.' }, 500);
        }
    };
}
