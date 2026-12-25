// KI-Fragen: Server-Teil (Netlify Function netlify/functions/ki.mjs).
//
// Der Zugang zur KI steht nur hier, nie im Browser. Der Server legt fest, was die KI darf: Auftrag,
// Werkzeuge, Modell und Kosten. Der Browser schickt das Gespräch und führt die Werkzeuge aus, weil nur
// er die Daten der Buchhaltung hat (js/ki-werkzeuge.js). Eine Frage braucht deshalb mehrere Aufrufe:
// Jeder dauert höchstens so lange, wie Netlify erlaubt.
//
// Ablage im Speicher:  verbrauch/<Monat>  Kosten in Mikro-Dollar, gesamt und je Tag und Konto
//                      aus                Grund, weshalb die KI zuletzt nicht verfügbar war
// Gespräche speichert der Server nicht.
import { APIError } from '@anthropic-ai/sdk';
import { WERKZEUGE } from '../js/ki-werkzeuge.js';
import { ANLEITUNG } from './ki-anleitung.mjs';
import { Fehler, erstelleAendere, fehlerAntwort, jsonAntwort, leseAnfrage, verlangeKonto } from './gemeinsam.mjs';

export const MODELL = 'claude-opus-5-6';
// Preise in Dollar pro Million Tokens, also Mikro-Dollar pro Token. Muss zum Modell oben passen; springt
// ein anderes Modell ein, zählt der teurere Satz.
const PREIS = { eingabe: 4, ausgabe: 20, cacheSchreiben: 5, cacheLesen: 0.2 };
const PREIS_ERSATZ = { eingabe: 5, ausgabe: 25, cacheSchreiben: 6.25, cacheLesen: 0.5 };
const MAX_AUSGABE = 8000;

const MAX_BYTES = 400 * 1024;            // ganzes Gespräch mit allen Ergebnissen
const MAX_FRAGE = 4000;                  // Zeichen
const MAX_RUNDEN = 8;                    // Abfragen pro Frage, danach muss die KI antworten
const ZEITLIMIT_MS = 52 * 1000;          // Netlify bricht nach 60 Sekunden ab
const PULS_MS = 5000;
const NEU_PRUEFEN_MS = 60 * 60 * 1000;   // so lange gilt "deaktiviert", ohne nochmals nachzusehen

const GRUENDE = {
    schluessel: 'Es ist kein Zugang zum KI-Modell eingerichtet.',
    zugang: 'Der Zugang zum KI-Modell ist abgeschaltet oder abgelaufen.',
    guthaben: 'Es ist kein Guthaben für das KI-Modell vorhanden, zum Beispiel weil es aufgebraucht ist oder das Claude-Abo geändert wurde.',
    limit: 'Das Ausgabenlimit beim Anbieter der KI ist erreicht.',
    modell: 'Das eingestellte KI-Modell gibt es beim Anbieter nicht mehr.'
};

// Erkennt Fehler, die sich nicht von selbst lösen: Die KI gilt dann als deaktiviert. '' = vorübergehend.
export function deuteFehler(e) {
    if (!(e instanceof APIError)) return '';
    if (e.status === 401 || e.status === 403) return 'zugang';
    if (e.status === 402) return 'guthaben';
    if (e.status === 404) return 'modell';
    if (/spend_limit_reached/.test(e.details?.error_code || '')) return 'limit';
    // Für diese zwei Fälle gibt es keinen eigenen Fehlertyp, nur den dokumentierten Text.
    if (/credit balance is too low/i.test(e.message)) return 'guthaben';
    if (/specified (workspace )?API usage limits/i.test(e.message)) return 'limit';
    return '';
}

// Kosten eines Aufrufs in Mikro-Dollar. iterations nennt jeden Versuch einzeln, auch den eines Ersatzmodells.
export function kostenVon(usage) {
    return Math.ceil((usage.iterations?.length ? usage.iterations : [usage]).reduce((s, u) => {
        const p = u.model && u.model !== MODELL ? PREIS_ERSATZ : PREIS;
        return s + (u.input_tokens || 0) * p.eingabe + (u.output_tokens || 0) * p.ausgabe
            + (u.cache_creation_input_tokens || 0) * p.cacheSchreiben + (u.cache_read_input_tokens || 0) * p.cacheLesen;
    }, 0));
}

// Hat ein Ersatzmodell übernommen, dürfen angefangene Teile des ersten Modells nicht zurückgeschickt werden.
export function bereinige(inhalt) {
    const wechsel = inhalt.findLastIndex(b => b.type === 'fallback');
    return inhalt.filter((b, i) => i >= wechsel || !['thinking', 'redacted_thinking', 'connector_text', 'tool_use'].includes(b.type));
}

const istText = (wert, max) => typeof wert === 'string' && wert.trim() !== '' && wert.length <= max;

// Das Gespräch kommt aus dem Browser. Seine Teile werden neu aufgebaut, damit nur Text und Ergebnisse
// von Werkzeugen darin stehen. Antworten der KI bleiben unverändert, sonst lehnt der Anbieter sie ab.
export function pruefeGespraech(roh) {
    const ungueltig = () => new Fehler(400, 'Das Gespräch ist ungültig. Bitte ein neues beginnen.', 'neu');
    if (!Array.isArray(roh) || roh.length === 0 || roh.length > 400 || roh[0]?.role !== 'user' || roh.at(-1)?.role !== 'user') throw ungueltig();
    let runden = 0;
    const nachrichten = roh.map((n, i) => {
        if (!Array.isArray(n?.content) || n.content.length === 0 || n.role !== (i % 2 ? 'assistant' : 'user')) throw ungueltig();
        if (n.role === 'assistant') {
            if (n.content.some(b => !['text', 'thinking', 'redacted_thinking', 'tool_use', 'fallback'].includes(b?.type))) throw ungueltig();
            return { role: 'assistant', content: n.content };
        }
        const ergebnisse = n.content.every(b => b?.type === 'tool_result');
        runden = ergebnisse ? runden + 1 : 0;
        return {
            role: 'user',
            content: n.content.map(b => {
                if (ergebnisse && istText(b.tool_use_id, 200) && istText(b.content, MAX_BYTES)) {
                    return { type: 'tool_result', tool_use_id: b.tool_use_id, content: b.content, ...(b.is_error === true ? { is_error: true } : {}) };
                }
                if (!ergebnisse && b?.type === 'text' && istText(b.text, MAX_FRAGE)) return { type: 'text', text: b.text };
                throw ungueltig();
            })
        };
    });
    if (runden > MAX_RUNDEN) throw ungueltig();
    return { nachrichten, runden };
}

const anfrage = ({ nachrichten, runden }) => ({
    model: MODELL,
    max_tokens: MAX_AUSGABE,
    // Lehnt das Modell eine harmlose Frage aus Sicherheitsgründen ab, antwortet das empfohlene Ersatzmodell.
    betas: ['server-side-fallback-2026-07-01', 'thinking-binding-controls-2026-08-01'],
    fallbacks: 'default',
    // Ändert sich dieser Auftrag durch ein Update der App, läuft ein offenes Gespräch trotzdem weiter.
    thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: ANLEITUNG, cache_control: { type: 'ephemeral' } }],
    tools: WERKZEUGE.map(w => ({ ...w, eager_input_streaming: true })),
    ...(runden >= MAX_RUNDEN ? { tool_choice: { type: 'none' } } : {}),
    messages: nachrichten
});

const tagInZuerich = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(ms);

// Grenzen in Dollar aus den Netlify-Umgebungsvariablen KI_LIMIT_MONAT (ganze App) und KI_LIMIT_TAG (pro Konto).
export function leseGrenzen(env = process.env) {
    const zahl = (wert, ohne) => (/^\d+(\.\d+)?$/.test(String(wert ?? '').trim()) ? Number(wert) : ohne);
    return { monat: zahl(env.KI_LIMIT_MONAT, 50), tag: zahl(env.KI_LIMIT_TAG, 5) };
}

// client: Anthropic-Client oder null, wenn kein Schlüssel hinterlegt ist
export function erstelleKi({ speicher, pruefeBesitzer, client, grenzen, jetzt = () => Date.now(), zeitlimitMs = ZEITLIMIT_MS }) {
    const aendere = erstelleAendere(speicher);
    const mikro = { monat: grenzen.monat * 1e6, tag: grenzen.tag * 1e6 };

    // ---------- Verbrauch ----------

    const stelle = (uid) => { const tag = tagInZuerich(jetzt()); return { schluessel: `verbrauch/${tag.slice(0, 7)}`, tag, uid }; };
    const verbrauch = (stand, { tag, uid }) => ({ monat: stand?.monat || 0, tag: stand?.tage?.[tag]?.[uid] || 0 });
    const buche = (stand, { tag, uid }, betrag) => ({
        monat: Math.max(0, (stand?.monat || 0) + betrag),
        tage: { ...stand?.tage, [tag]: { ...stand?.tage?.[tag], [uid]: Math.max(0, (stand?.tage?.[tag]?.[uid] || 0) + betrag) } }
    });
    // Anteil an den Grenzen für die Anzeige.
    const anzeige = (v) => {
        const anteil = (wert, grenze) => (grenze > 0 ? Math.min(100, Math.round((wert / grenze) * 100)) : 100);
        return {
            monat: { dollar: v.monat / 1e6, grenze: grenzen.monat, prozent: anteil(v.monat, mikro.monat) },
            tag: { dollar: v.tag / 1e6, grenze: grenzen.tag, prozent: anteil(v.tag, mikro.tag) }
        };
    };

    // Reserviert vor dem Aufruf die höchstmöglichen Kosten und verrechnet nachher die wirklichen. Bricht ein
    // Aufruf ab, bleibt die Reservation stehen: Die Zählung ist dann eher zu hoch, die Grenze hält immer.
    async function reserviere(uid, betrag) {
        const wo = stelle(uid);
        await aendere(wo.schluessel, (stand) => {
            const v = verbrauch(stand, wo);
            if (v.monat + betrag > mikro.monat) throw new Fehler(429, 'Das Monatslimit für KI-Fragen ist erreicht. Im nächsten Monat geht es weiter.', 'grenze');
            if (v.tag + betrag > mikro.tag) throw new Fehler(429, 'Dein Tageslimit für KI-Fragen ist erreicht. Morgen geht es weiter.', 'grenze');
            return { neu: buche(stand, wo, betrag) };
        });
        return { wo, betrag };
    }
    const rechneAb = ({ wo, betrag }, kosten) => aendere(wo.schluessel, (stand) => {
        const neu = kosten === null ? stand : buche(stand, wo, kosten - betrag);
        return { neu, ergebnis: anzeige(verbrauch(neu, wo)) };
    });

    // ---------- Deaktiviert? ----------

    const ausAngaben = (aus) => ({ grund: aus.grund, text: GRUENDE[aus.grund], meldung: aus.meldung || '' });
    async function merkeAus(grund, e) {
        const aus = { grund, meldung: String(e.error?.error?.message || e.message || '').slice(0, 300), seit: jetzt() };
        await speicher.setJSON('aus', aus);
        return aus;
    }

    // Kleinstmögliche Anfrage: Ist die KI wieder verfügbar?
    async function pruefeZugang(uid) {
        const reservation = await reserviere(uid, 2000);
        try {
            const m = await client.beta.messages.create(
                { model: MODELL, max_tokens: 16, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Antworte nur mit OK.' }] },
                { signal: AbortSignal.timeout(15000) }
            );
            await rechneAb(reservation, kostenVon(m.usage));
            await speicher.delete('aus');
            return null;
        } catch (e) {
            await rechneAb(reservation, e instanceof APIError && e.status ? 0 : null);
            const grund = deuteFehler(e);
            if (!grund) throw new Fehler(503, 'Die KI ist gerade nicht erreichbar. Bitte in einem Moment nochmals versuchen.', 'spaeter');
            return merkeAus(grund, e);
        }
    }

    async function status(daten, konto) {
        const wo = stelle(konto.uid);
        const stand = anzeige(verbrauch(await speicher.get(wo.schluessel, { type: 'json' }), wo));
        if (!client) return { aus: ausAngaben({ grund: 'schluessel' }), verbrauch: stand };
        let aus = await speicher.get('aus', { type: 'json' });
        if (aus && (daten.nochmals === true || jetzt() - aus.seit > NEU_PRUEFEN_MS)) aus = await pruefeZugang(konto.uid);
        return { aus: aus ? ausAngaben(aus) : null, verbrauch: stand };
    }

    // ---------- Fragen ----------

    // Antwortet Zeile für Zeile (JSON), damit der Text erscheint, während die KI schreibt:
    //   { art: 'text', text }                              nächstes Stück der Antwort
    //   { art: 'puls' }                                    die KI denkt nach
    //   { art: 'fertig', inhalt, ende, verbrauch }         ganze Antwort und Grund des Endes
    //   { art: 'fehler', fehler, grund, aus? }             grund wie "art" bei den übrigen Fehlern
    async function fragen(daten, konto) {
        const gespraech = pruefeGespraech(daten.nachrichten);
        if (!client) return jsonAntwort({ fehler: GRUENDE.schluessel, art: 'aus', aus: ausAngaben({ grund: 'schluessel' }) }, 503);
        const auftrag = anfrage(gespraech);
        // Ein Token entspricht mindestens gut zwei Zeichen.
        const reservation = await reserviere(konto.uid, Math.ceil((JSON.stringify(auftrag).length / 2.2) * PREIS.cacheSchreiben + MAX_AUSGABE * PREIS.ausgabe));

        const abbruch = new AbortController();
        const zeitlimit = AbortSignal.timeout(zeitlimitMs);
        const encoder = new TextEncoder();
        const strom = new ReadableStream({
            async start(steuerung) {
                const sende = (zeile) => { try { steuerung.enqueue(encoder.encode(`${JSON.stringify(zeile)}\n`)); } catch (e) { /* Seite geschlossen */ } };
                const puls = setInterval(() => sende({ art: 'puls' }), PULS_MS);
                let kosten = null, schluss;
                try {
                    const lauf = client.beta.messages.stream(auftrag, { signal: AbortSignal.any([zeitlimit, abbruch.signal]) });
                    lauf.on('text', (text) => sende({ art: 'text', text }));
                    const m = await lauf.finalMessage();
                    kosten = kostenVon(m.usage);
                    schluss = { art: 'fertig', inhalt: bereinige(m.content), ende: m.stop_reason };
                    await speicher.delete('aus');
                } catch (e) {
                    if (e instanceof APIError && e.status) kosten = 0;   // abgelehnt, bevor etwas geschrieben wurde
                    const grund = deuteFehler(e);
                    if (!abbruch.signal.aborted) console.error('KI-Frage fehlgeschlagen:', e.message);
                    schluss = grund ? { art: 'fehler', grund: 'aus', fehler: GRUENDE[grund], aus: ausAngaben(await merkeAus(grund, e)) }
                        : zeitlimit.aborted ? { art: 'fehler', grund: 'spaeter', fehler: 'Die Antwort hat zu lange gedauert. Bitte die Frage einfacher stellen oder aufteilen.' }
                            : e instanceof APIError && e.status === 413 ? { art: 'fehler', grund: 'neu', fehler: 'Das Gespräch ist zu lang geworden. Bitte ein neues beginnen.' }
                                : { art: 'fehler', grund: 'spaeter', fehler: 'Die KI ist gerade nicht erreichbar oder überlastet. Bitte in einem Moment nochmals versuchen.' };
                }
                clearInterval(puls);
                try { schluss.verbrauch = await rechneAb(reservation, kosten); } catch (e) { console.error('Verbrauch nicht verrechnet:', e.message); }
                sende(schluss);
                try { steuerung.close(); } catch (e) { /* Seite geschlossen */ }
            },
            cancel() { abbruch.abort(); }
        });
        return new Response(strom, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }

    return async function bearbeite(req) {
        try {
            const daten = await leseAnfrage(req, MAX_BYTES, 'Das Gespräch ist zu lang geworden. Bitte ein neues beginnen.');
            const konto = await verlangeKonto(req, pruefeBesitzer);
            if (daten?.aktion === 'status') return jsonAntwort(await status(daten, konto));
            if (daten?.aktion === 'fragen') return await fragen(daten, konto);
            throw new Fehler(400, 'Unbekannte Aktion.');
        } catch (e) {
            return fehlerAntwort(e);
        }
    };
}
