// Schnittstelle /api/ki. Die Logik steht in server/ki.mjs.
import Anthropic from '@anthropic-ai/sdk';
import { getStore } from '@netlify/blobs';
import { erstelleKi, leseGrenzen } from '../../server/ki.mjs';
import { pruefeBesitzer } from '../../server/umgebung.mjs';

// Eigener Name und feste Adresse: Netlify setzt ANTHROPIC_API_KEY und ANTHROPIC_BASE_URL selbst ("AI Gateway").
// Damit liefe die KI über das Netlify-Konto statt über das eigene Guthaben und wäre nie deaktiviert.
const schluessel = (process.env.KI_API_KEY || '').trim();
const client = schluessel ? new Anthropic({ apiKey: schluessel, authToken: null, baseURL: 'https://api.anthropic.com', maxRetries: 1 }) : null;

export default async (req, context) => erstelleKi({
    speicher: getStore({ name: context.deploy?.context === 'production' ? 'ki' : 'ki-vorschau', consistency: 'strong' }),
    pruefeBesitzer, client, grenzen: leseGrenzen()
})(req);

export const config = { path: '/api/ki' };
