// Profilmenü oben rechts: angemeldetes Konto, weitere Bereiche (LINKS), Abmelden und die geladene Version.
import { auth, onAuthStateChanged, signOut } from './firebase.js';
import { escapeHtml } from './utils.js';
import { VERSION, PR, GEBAUT } from './version.js';

const LINKS = [
    { ziel: 'ki.html', icon: '✨', text: 'KI Assistent' },
    { ziel: 'teilen.html', icon: '🔗', text: 'Teilen' },
    { ziel: 'archiv.html', icon: '🗂️', text: 'Excel-Archiv' },
    { ziel: 'admin.html', icon: '🕘', text: 'Änderungsprotokoll' }
];

const bereich = document.getElementById('profil');
// Netlify zeigt die Seiten auch ohne Endung (/admin).
const istAktuell = (ziel) => location.pathname.split('/').pop().replace(/\.html$/, '') === ziel.replace(/\.html$/, '');

function versionsText() {
    if (VERSION === 'dev') return 'Version: lokal';
    const nummer = PR ? `#${PR}` : VERSION.slice(0, 7);
    const zeit = GEBAUT ? new Date(GEBAUT).toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' }) : '';
    return `Version ${nummer}${zeit ? ` · ${zeit}` : ''}`;
}

bereich.innerHTML = `
    <button type="button" class="profil-knopf" id="profilKnopf" aria-expanded="false" aria-controls="profilMenue" aria-label="Profil und Einstellungen" title="Profil">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.8 20c.9-3.7 3.7-5.6 7.2-5.6s6.3 1.9 7.2 5.6"/></svg>
    </button>
    <div class="profil-menue" id="profilMenue" hidden>
        <div class="profil-konto"><span class="profil-label">Angemeldet als</span><strong id="profilEmail">…</strong></div>
        ${LINKS.map(l => `<a class="profil-eintrag" href="${l.ziel}"${istAktuell(l.ziel) ? ' aria-current="page"' : ''}><span aria-hidden="true">${l.icon}</span>${l.text}</a>`).join('')}
        <button type="button" class="profil-eintrag danger" id="profilAbmelden"><span aria-hidden="true">🚪</span>Abmelden</button>
        <div class="profil-version" title="Commit ${escapeHtml(VERSION.slice(0, 7))}">${escapeHtml(versionsText())}</div>
    </div>`;

const knopf = document.getElementById('profilKnopf');
const menue = document.getElementById('profilMenue');

function oeffne(offen) {
    menue.hidden = !offen;
    knopf.setAttribute('aria-expanded', String(offen));
}

knopf.addEventListener('click', () => oeffne(menue.hidden));
document.addEventListener('pointerdown', (e) => { if (!menue.hidden && !bereich.contains(e.target)) oeffne(false); });
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menue.hidden) return;
    oeffne(false);
    knopf.focus();
});
// Mit der Tabulatortaste aus dem Menü heraus: schliessen.
bereich.addEventListener('focusout', (e) => { if (e.relatedTarget && !bereich.contains(e.relatedTarget)) oeffne(false); });

document.getElementById('profilAbmelden').addEventListener('click', () => signOut(auth));
// Zurück zur Anmeldung leiten die Seiten selbst, sobald niemand mehr angemeldet ist.
onAuthStateChanged(auth, (user) => { document.getElementById('profilEmail').textContent = user?.email || '…'; });
