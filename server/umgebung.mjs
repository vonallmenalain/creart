// Verbindung nach aussen für die Netlify Functions: Anmeldung prüfen und E-Mails verschicken.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import nodemailer from 'nodemailer';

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

// Mailversand über SMTP, mit denselben Einstellungen wie in der Foto-App.
export function erstellePost(env = process.env) {
    const fehlend = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'].filter(name => !env[name]);
    const port = Number(env.SMTP_PORT || 587);
    return {
        fehlend,
        async sende({ an, antwortAn, subject, html, text }) {
            const transport = nodemailer.createTransport({
                host: env.SMTP_HOST, port, secure: env.SMTP_SECURE === 'true' || port === 465,
                auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
                connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 7000
            });
            // Als Objekt: nodemailer liest die Adresse dann nicht als Liste mehrerer Empfänger.
            await transport.sendMail({ from: env.MAIL_FROM, to: { name: '', address: an }, ...(antwortAn ? { replyTo: antwortAn } : {}), subject, html, text });
        }
    };
}
