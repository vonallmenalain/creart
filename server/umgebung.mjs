// Verbindung nach aussen für die Netlify Functions: Anmeldung prüfen und E-Mails verschicken.
import { createRemoteJWKSet, jwtVerify } from 'jose';

const FIREBASE_PROJEKT = 'buchhaltung-9c1c9';
// Dieselben Konten wie in firebase/firestore.rules (tests/server.test.mjs vergleicht beide Listen).
export const BERECHTIGTE = ['SUfUFLsAwRWOjVvH7mZZaZhVkL82', '3pSUg80ZVbUZ9Rolzjxe0xbj2883'];

const schluessel = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

// Prüft das Firebase-Login des Browsers: Unterschrift von Google, Projekt, Ablauf und Konto.
export async function pruefeBesitzer(idToken, schluesselQuelle = schluessel) {
    const { payload } = await jwtVerify(idToken, schluesselQuelle, {
        issuer: `https://securetoken.google.com/${FIREBASE_PROJEKT}`, audience: FIREBASE_PROJEKT, algorithms: ['RS256']
    });
    if (!BERECHTIGTE.includes(payload.sub)) throw new Error('Konto nicht berechtigt');
    return { uid: payload.sub, email: payload.email };
}

// Mailversand über Resend. Der Schlüssel steht nur in den Netlify-Umgebungsvariablen.
const ABSENDER = 'CreArt Buchhaltung <buchhaltung@alae.app>';   // Domain ist bei Resend bestätigt; MAIL_FROM übersteuert

export function erstellePost(env = process.env, hole = fetch) {
    const schluesselResend = (env.RESEND_API_KEY || '').trim();
    return {
        fehlend: schluesselResend ? [] : ['RESEND_API_KEY'],
        async sende({ an, antwortAn, subject, html, text }) {
            let antwort;
            try {
                antwort = await hole('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: { authorization: `Bearer ${schluesselResend}`, 'content-type': 'application/json' },
                    body: JSON.stringify({ from: env.MAIL_FROM || ABSENDER, to: [an], ...(antwortAn ? { reply_to: antwortAn } : {}), subject, html, text }),
                    signal: AbortSignal.timeout(8000)
                });
            } catch (e) {
                throw new Error('Resend ist nicht erreichbar.');
            }
            if (!antwort.ok) {
                const fehler = await antwort.json().catch(() => null);
                throw new Error(`Resend: ${fehler?.message || `Fehler ${antwort.status}`}`);
            }
        }
    };
}
