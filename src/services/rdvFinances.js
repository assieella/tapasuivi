const pool = require('../db');
const { sendMail } = require('./email');
const CFG = require('../config/rdvFinances');

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fcfa = (n) => Number(n).toLocaleString('fr-FR').replace(/ | /g, ' ') + ' FCFA';

function fuseauValide(tz) {
  try { new Intl.DateTimeFormat('fr-FR', { timeZone: tz }); return tz; } catch { return null; }
}

function formater(date, timeZone) {
  return new Intl.DateTimeFormat('fr-FR', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(date));
}

// Texte de l'horaire : toujours l'heure d'Abidjan, et l'heure locale du client s'il est dans un autre fuseau.
function horaireHtml(date, fuseauClient) {
  const abidjan = formater(date, CFG.FUSEAU_ABIDJAN);
  const tz = fuseauValide(fuseauClient);
  let html = `<strong>${esc(abidjan)}</strong> (heure d'Abidjan)`;
  if (tz && tz !== CFG.FUSEAU_ABIDJAN) {
    const local = formater(date, tz);
    if (local !== abidjan) html += `<br>Soit <strong>${esc(local)}</strong> dans votre fuseau horaire (${esc(tz)})`;
  }
  return html;
}

const REGLES = `<p style="font-size:13px;color:#666;">Le rendez-vous est payé à l'avance et n'est pas remboursé en cas d'indisponibilité, mais vous pouvez le reprogrammer : écrivez-nous simplement sur WhatsApp.</p>`;

function gabarit(titre, corps) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#1C2733;line-height:1.6;">
    <h2 style="color:#0F2F59;">${titre}</h2>${corps}
    <hr style="border:none;border-top:1px solid #E3DCC9;margin:22px 0;">
    <p style="font-size:12px;color:#888;">TAPA CONSEIL — Parlons de vos finances · WhatsApp +225 05 04 77 57 74</p></div>`;
}

function lienPaiement(format) { return CFG.LIENS_PAIEMENT[format]; }

async function emailDemandeRecue(r) {
  await sendMail({ to: r.email, subject: 'Parlons de vos finances — votre demande est bien reçue',
    html: gabarit('Votre demande est bien reçue', `<p>Bonjour ${esc(r.prenom)},</p>
      <p>Vous avez demandé un rendez-vous d'une heure <strong>${esc(r.format.toLowerCase())}</strong> : ${fcfa(r.montant)}.</p>
      <p>Étape suivante : réglez en ligne. Dès que nous avons validé votre paiement, vous recevez par email le lien pour choisir votre créneau (le jeudi).</p>
      <p><a href="${lienPaiement(r.format)}" style="display:inline-block;background:#DAAA37;color:#081b36;font-weight:bold;padding:12px 26px;border-radius:30px;text-decoration:none;">Payer ${fcfa(r.montant)}</a></p>${REGLES}`) });
}

async function emailPaiementValide(r) {
  const lien = CFG.LIEN_CALENDLY ? `${CFG.LIEN_CALENDLY}${CFG.LIEN_CALENDLY.includes('?') ? '&' : '?'}name=${encodeURIComponent(r.prenom + ' ' + r.nom)}&email=${encodeURIComponent(r.email)}` : null;
  await sendMail({ to: r.email, subject: 'Parlons de vos finances — paiement reçu, choisissez votre créneau',
    html: gabarit('Paiement reçu, merci !', `<p>Bonjour ${esc(r.prenom)},</p>
      <p>Nous avons bien reçu votre paiement. Vous pouvez maintenant choisir votre créneau (les rendez-vous ont lieu le jeudi).</p>
      ${lien ? `<p><a href="${lien}" style="display:inline-block;background:#DAAA37;color:#081b36;font-weight:bold;padding:12px 26px;border-radius:30px;text-decoration:none;">Choisir mon créneau</a></p><p style="font-size:13px;color:#666;">Les horaires s'affichent automatiquement dans votre fuseau horaire.</p>` : `<p>Nous vous envoyons le lien de réservation très bientôt par WhatsApp.</p>`}${REGLES}`) });
}

async function emailConfirmation(r, modif) {
  const lieuOuLien = r.format === 'En ligne'
    ? (r.lien_meet ? `<p>Lien de la visioconférence : <a href="${esc(r.lien_meet)}">${esc(r.lien_meet)}</a></p>` : `<p>Le lien de la visioconférence vous sera envoyé avant le rendez-vous.</p>`)
    : (r.lieu ? `<p>Lieu : <strong>${esc(r.lieu)}</strong></p>` : `<p>Le lieu du rendez-vous vous sera communiqué avant la réunion.</p>`);
  await sendMail({ to: r.email, subject: modif ? 'Parlons de vos finances — votre rendez-vous a été reprogrammé' : 'Parlons de vos finances — votre rendez-vous est confirmé',
    html: gabarit(modif ? 'Votre rendez-vous a été reprogrammé' : 'Votre rendez-vous est confirmé', `<p>Bonjour ${esc(r.prenom)},</p>
      <p>Rendez-vous d'une heure (${esc(r.format.toLowerCase())}) :</p><p style="background:#FBF8F2;border-left:4px solid #DAAA37;padding:12px 16px;">${horaireHtml(r.date_rdv, r.fuseau)}</p>
      ${lieuOuLien}<p>Vous recevrez un rappel 2 jours, 2 heures et 1 heure avant.</p>${REGLES}`) });
}

const RAPPELS = [
  { cle: 'rappel_j2', avant: 48 * 3600e3, libelle: 'dans 2 jours' },
  { cle: 'rappel_h2', avant: 2 * 3600e3, libelle: 'dans 2 heures' },
  { cle: 'rappel_h1', avant: 1 * 3600e3, libelle: 'dans 1 heure' }
];

// Marque d'office comme « déjà envoyés » les rappels dont l'heure est dépassée au moment de programmer.
function drapeauxInitiaux(dateRdv) {
  const reste = new Date(dateRdv).getTime() - Date.now();
  const d = {}; for (const rp of RAPPELS) d[rp.cle] = reste <= rp.avant; return d;
}

async function envoyerRappelsRdvFinances() {
  try {
    const rows = await pool.query(`SELECT * FROM rdv_finances WHERE statut = 'confirme' AND date_rdv > NOW() AND date_rdv <= NOW() + INTERVAL '48 hours' AND (NOT rappel_j2 OR NOT rappel_h2 OR NOT rappel_h1)`);
    for (const r of rows.rows) {
      const reste = new Date(r.date_rdv).getTime() - Date.now();
      // On envoie le rappel le plus proche dont l'heure est atteinte, et on clôt les précédents.
      const dus = RAPPELS.filter(rp => !r[rp.cle] && reste <= rp.avant);
      if (!dus.length) continue;
      const plusProche = dus[dus.length - 1];
      try {
        const lien = r.format === 'En ligne' && r.lien_meet ? `<p>Lien : <a href="${esc(r.lien_meet)}">${esc(r.lien_meet)}</a></p>` : (r.format === 'En présentiel' ? `<p>${r.lieu ? 'Lieu : <strong>' + esc(r.lieu) + '</strong>' : 'Le lieu vous sera communiqué avant la réunion.'}</p>` : '');
        await sendMail({ to: r.email, subject: `Rappel — Parlons de vos finances ${plusProche.libelle}`,
          html: gabarit(`Votre rendez-vous a lieu ${plusProche.libelle}`, `<p>Bonjour ${esc(r.prenom)},</p><p>${horaireHtml(r.date_rdv, r.fuseau)}</p>${lien}${REGLES}`) });
        const sets = dus.map(rp => `${rp.cle} = true`).join(', ');
        await pool.query(`UPDATE rdv_finances SET ${sets} WHERE id = $1`, [r.id]);
      } catch (e) { console.error(`Échec du rappel rendez-vous #${r.id} :`, e.message); }
    }
  } catch (err) { console.error('Erreur lors des rappels de rendez-vous :', err.message); }
}

module.exports = { esc, fcfa, fuseauValide, lienPaiement, emailDemandeRecue, emailPaiementValide, emailConfirmation, drapeauxInitiaux, envoyerRappelsRdvFinances };
