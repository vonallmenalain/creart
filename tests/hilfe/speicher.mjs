// Lokaler Netlify-Speicher für Tests.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';

export async function starteSpeicher() {
    const ordner = await mkdtemp(join(tmpdir(), 'creart-speicher-'));
    const server = new BlobsServer({ directory: ordner, token: 'test', logger: () => {} });
    const { port } = await server.start();
    // Bei Netlify ist "nur schreiben, wenn unverändert" ein einziger Schritt; der lokale Test-Speicher
    // prüft und schreibt nacheinander. Deshalb hier ein Schreibvorgang nach dem anderen.
    let schlange = Promise.resolve();
    const nacheinander = (url, opt) => (opt?.method?.toLowerCase() !== 'put' ? fetch(url, opt) : (schlange = schlange.then(() => fetch(url, opt))));
    const speicher = getStore({ fetch: nacheinander, name: 'test', siteID: 'seite', token: 'test', edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, consistency: 'strong' });
    return {
        speicher,
        async leere() { for (const { key } of (await speicher.list()).blobs) await speicher.delete(key); },
        async ende() { await server.stop(); await rm(ordner, { recursive: true }); }
    };
}
