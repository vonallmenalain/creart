// Texte und Gestaltung der E-Mails für Freigaben (gleicher Aufbau wie in der Foto-App).
import { BEREICHE } from '../js/freigabe-daten.js';

const SCHRIFT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const P = 'font-size:15px;line-height:1.6;margin:0 0 16px;';
const KLEIN = 'font-size:13px;color:#667085;line-height:1.6;margin:0 0 12px;';

const esc = (t) => String(t ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const datum = (tag) => tag.split('-').reverse().join('.');
const zeitpunkt = (ms) => new Date(ms).toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Zurich' });

const rahmen = (titel, inhalt) => `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
  @media only screen and (max-width: 560px) {
    .mail-aussen { padding: 12px 8px !important; }
    .mail-karte { padding: 24px 18px !important; border-radius: 12px !important; }
  }
</style></head>
<body style="margin:0;background:#f4f7f6;font-family:${SCHRIFT};color:#2d3748;">
  <div class="mail-aussen" style="max-width:540px;margin:0 auto;padding:32px 20px;">
    <p style="font-size:13px;font-weight:600;color:#667085;margin:0 0 12px;text-align:center;">CreArt Buchhaltung</p>
    <div class="mail-karte" style="background:#ffffff;border-radius:16px;padding:32px;box-shadow:0 1px 3px rgba(0,0,0,.08);">
      <h1 style="font-size:21px;line-height:1.35;margin:0 0 18px;color:#2c3e50;">${titel}</h1>
      ${inhalt}
    </div>
  </div>
</body></html>`;

// freigabe: { titel, nachricht, auswahl, gueltigBis, link }
export function einladung({ titel, nachricht, auswahl, gueltigBis, link }) {
    const bereiche = BEREICHE.filter(b => auswahl.bereiche.includes(b.id)).map(b => b.name).join(', ');
    const zeitraum = `${datum(auswahl.von)} bis ${datum(auswahl.bis)}`;
    const zeile = (name, wert) => `<tr><td style="padding:4px 14px 4px 0;font-size:13px;color:#667085;vertical-align:top;white-space:nowrap;">${name}</td><td style="padding:4px 0;font-size:14px;font-weight:600;">${esc(wert)}</td></tr>`;
    const html = rahmen(esc(titel), `
      <p style="${P}">Guten Tag</p>
      <p style="${P}">Für Sie wurde ein Bericht aus der CreArt Buchhaltung freigegeben.</p>
      ${nachricht ? `<div style="${P}border-left:3px solid #1e7e45;padding:2px 0 2px 14px;white-space:pre-line;">${esc(nachricht)}</div>` : ''}
      <div style="background:#f1f5f9;border-radius:12px;padding:14px 18px;margin:0 0 22px;">
        <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
          ${zeile('Inhalt', bereiche)}${zeile('Zeitraum', zeitraum)}${zeile('Verfügbar bis', zeitpunkt(gueltigBis))}
        </table>
      </div>
      <p style="text-align:center;margin:0 0 24px;">
        <a href="${esc(link)}" style="display:inline-block;background:#1e7e45;color:#ffffff;text-decoration:none;padding:14px 30px;border-radius:10px;font-weight:600;font-size:15px;">Bericht ansehen</a>
      </p>
      <p style="${KLEIN}">Beim Öffnen erhalten Sie einen sechsstelligen Code an diese E-Mail-Adresse. So kann nur diese Adresse den Bericht ansehen, auch wenn der Link weitergeleitet wird.</p>
      <p style="${KLEIN}">Falls der Button nicht funktioniert:<br><a href="${esc(link)}" style="color:#1f6fa8;word-break:break-all;">${esc(link)}</a></p>
      <p style="${KLEIN}border-top:1px solid #e6e9ee;padding-top:14px;margin:20px 0 0;">Fragen zum Bericht? Antworten Sie einfach auf diese E-Mail.</p>`);
    const text = `Guten Tag

Für Sie wurde ein Bericht aus der CreArt Buchhaltung freigegeben: ${titel}
${nachricht ? `\n${nachricht}\n` : ''}
Inhalt: ${bereiche}
Zeitraum: ${zeitraum}
Verfügbar bis: ${zeitpunkt(gueltigBis)}

Bericht ansehen: ${link}

Beim Öffnen erhalten Sie einen sechsstelligen Code an diese E-Mail-Adresse. So kann nur diese Adresse den Bericht ansehen, auch wenn der Link weitergeleitet wird.

Fragen zum Bericht? Antworten Sie einfach auf diese E-Mail.`;
    return { subject: `${titel} – für Sie freigegeben`, html, text };
}

export function codeMail({ code, titel, minuten }) {
    const html = rahmen('Ihr Zugangscode', `
      <p style="${P}">Mit diesem Code öffnen Sie den Bericht «${esc(titel)}»:</p>
      <p style="font-size:34px;letter-spacing:8px;font-weight:700;text-align:center;background:#f1f5f9;border-radius:12px;padding:18px 0;margin:0 0 20px;color:#2c3e50;">${code}</p>
      <p style="${KLEIN}margin:0;">Der Code gilt ${minuten} Minuten. Falls Sie ihn nicht angefordert haben, können Sie diese E-Mail ignorieren. Geben Sie den Code an niemanden weiter.</p>`);
    const text = `Ihr Zugangscode für «${titel}»: ${code}

Der Code gilt ${minuten} Minuten. Falls Sie ihn nicht angefordert haben, können Sie diese E-Mail ignorieren. Geben Sie den Code an niemanden weiter.`;
    return { subject: `${code} ist Ihr Zugangscode`, html, text };
}
