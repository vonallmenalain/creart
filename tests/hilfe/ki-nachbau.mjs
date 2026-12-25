// Nachbau der KI-Schnittstelle für Tests: nimmt Anfragen des echten SDK an und spielt vorbereitete Antworten ab.
import { createServer } from 'node:http';

const VERBRAUCH = { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

// Eine Antwort: { inhalt: [Blöcke], ende, verbrauch }, { status, fehler: {…} }, { haengt: true } oder eine Funktion (anfrage) => Antwort
export async function starteNachbau() {
    const anfragen = [], antworten = [], zaehlungen = [];
    const nachbau = { anfragen, antworten, zaehlungen, tokens: 3000 };   // tokens: Zahl oder { status, fehler } für das Zählen
    const server = createServer(async (req, res) => {
        let text = '';
        for await (const teil of req) text += teil;
        const anfrage = { pfad: req.url, kopf: req.headers, ...JSON.parse(text) };
        if (req.url.includes('/count_tokens')) {
            zaehlungen.push(anfrage);
            const { status = 200, fehler } = nachbau.tokens;
            res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
            res.end(JSON.stringify(fehler ? { type: 'error', error: fehler } : { input_tokens: nachbau.tokens }));
            return;
        }
        anfragen.push(anfrage);
        const naechste = antworten.shift();
        const a = typeof naechste === 'function' ? naechste(anfrage) : naechste;
        if (!a || a.status) {
            res.writeHead(a?.status || 500, { 'content-type': 'application/json', 'x-should-retry': 'false' });
            res.end(JSON.stringify({ type: 'error', error: a?.fehler || { type: 'api_error', message: 'keine Antwort vorbereitet' } }));
            return;
        }
        const nachricht = {
            id: 'msg_test', type: 'message', role: 'assistant', model: anfrage.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...VERBRAUCH, output_tokens: 1 }
        };
        const usage = { ...VERBRAUCH, ...a.verbrauch };
        if (!anfrage.stream) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ...nachricht, content: a.inhalt, stop_reason: a.ende || 'end_turn', usage }));
            return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const sende = (type, daten) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...daten })}\n\n`);
        sende('message_start', { message: nachricht });
        if (a.haengt) return;
        for (const [index, block] of a.inhalt.entries()) {
            const leer = { text: { type: 'text', text: '' }, thinking: { type: 'thinking', thinking: '', signature: '' }, tool_use: { ...block, input: {} } }[block.type] || block;
            sende('content_block_start', { index, content_block: leer });
            const deltas = {
                text: () => block.text.match(/[\s\S]{1,12}/g).map(t => ({ type: 'text_delta', text: t })),
                thinking: () => [{ type: 'signature_delta', signature: block.signature }],
                tool_use: () => JSON.stringify(block.input).match(/[\s\S]{1,20}/g).map(t => ({ type: 'input_json_delta', partial_json: t }))
            }[block.type]?.() || [];
            for (const delta of deltas) {
                sende('content_block_delta', { index, delta });
                if (a.langsam) await new Promise(r => setTimeout(r, a.langsam));
            }
            sende('content_block_stop', { index });
        }
        sende('message_delta', { delta: { stop_reason: a.ende || 'end_turn', stop_sequence: null }, usage });
        sende('message_stop', {});
        res.end();
    });
    await new Promise(r => server.listen(0, r));
    return Object.assign(nachbau, {
        adresse: `http://localhost:${server.address().port}`,
        ende: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); }
    });
}

export const denken = { type: 'thinking', thinking: '', signature: 'unterschrift' };
export const schreiben = (text) => ({ type: 'text', text });
export const werkzeug = (name, input, id = 'toolu_1') => ({ type: 'tool_use', id, name, input });
