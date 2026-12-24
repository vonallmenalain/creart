// Schnittstelle /api/freigabe. Die Logik steht in server/freigabe.mjs.
import { getStore } from '@netlify/blobs';
import { erstelleDienst } from '../../server/freigabe.mjs';
import { erstellePost, pruefeBesitzer } from '../../server/umgebung.mjs';

export default async (req, context) => {
    const produktion = context.deploy?.context === 'production';
    const dienst = erstelleDienst({
        // Vorschau-Versionen haben einen eigenen Speicher und sehen echte Freigaben nicht.
        speicher: getStore({ name: produktion ? 'freigaben' : 'freigaben-vorschau', consistency: 'strong' }),
        pruefeBesitzer,
        post: erstellePost(),
        basisUrl: produktion ? process.env.URL : new URL(req.url).origin
    });
    return dienst(req);
};

export const config = { path: '/api/freigabe' };
