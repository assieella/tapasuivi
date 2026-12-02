const express = require('express');
const pool = require('../db');
const { requireAdminAuth } = require('../middleware/auth');
const CFG = require('../config/rdvFinances');
const S = require('../services/rdvFinances');
const { sendMail } = require('../services/email');
const router = express.Router();

// ---- Publique : demande de rendez-vous « Parlons de vos finances » ----
router.post('/', async (req, res) => {
  const nom = String(req.body.nom || '').trim().slice(0, 80);
  const prenom = String(req.body.prenom || '').trim().slice(0, 80);
  const email = String(req.body.email || '').trim().toLowerCase().slice(0, 120);
  const whatsapp = String(req.body.whatsapp || '').trim().slice(0, 40);
  const format = Object.keys(CFG.PRIX).includes(req.body.format) ? req.body.format : null;
  const sujet = String(req.body.sujet || '').trim().slice(0, 400) || null;
  const fuseau = S.fuseauValide(String(req.body.fuseau || '')) || null;
  if (!nom || !prenom || !whatsapp) return res.status(400).json({ error: 'Nom, prénom et numéro WhatsApp sont obligatoires.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Adresse email invalide.' });
  if (!format) return res.status(400).json({ error: 'Choisissez le format du rendez-vous.' });
  const montant = CFG.PRIX[format];
  const r = (await pool.query(
    `INSERT INTO rdv_finances (nom, prenom, email, whatsapp, format, sujet, fuseau, montant) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [nom, prenom, email, whatsapp, format, sujet, fuseau, montant])).rows[0];
  // Emails jamais bloquants : la demande reste enregistrée même si l'envoi échoue.
  try { await S.emailDemandeRecue(r); } catch (e) { console.error('Email demande rendez-vous :', e.message); }
  try {
    await sendMail({ to: CFG.EMAIL_ADMIN, subject: `Parlons de vos finances — nouvelle demande (${format})`,
      html: `<p><strong>${S.esc(prenom)} ${S.esc(nom)}</strong> demande un rendez-vous <strong>${S.esc(format)}</strong> (${S.fcfa(montant)}).</p><p>WhatsApp : ${S.esc(whatsapp)}<br>Email : ${S.esc(email)}<br>Fuseau : ${S.esc(fuseau || '—')}<br>Sujet : ${S.esc(sujet || '—')}</p><p>Paiement à valider dans le back-office, section « Parlons de vos finances ».</p>` });
  } catch (e) { console.error('Notification admin rendez-vous :', e.message); }
  res.json({ ok: true, montant, lien_paiement: S.lienPaiement(format) });
});

// ---- Admin ----
router.get('/admin', requireAdminAuth, async (req, res) => {
  const r = await pool.query('SELECT * FROM rdv_finances ORDER BY created_at DESC');
  res.json({ demandes: r.rows, calendly_configure: !!CFG.LIEN_CALENDLY });
});

router.post('/admin/:id/valider-paiement', requireAdminAuth, async (req, res) => {
  const r = (await pool.query(`UPDATE rdv_finances SET statut = 'paye', paiement_valide_le = NOW() WHERE id = $1 AND statut = 'en_attente_paiement' RETURNING *`, [req.params.id])).rows[0];
  if (!r) return res.status(404).json({ error: 'Demande introuvable ou paiement déjà validé.' });
  let emailEnvoye = true;
  try { await S.emailPaiementValide(r); } catch (e) { emailEnvoye = false; console.error('Email paiement validé :', e.message); }
  res.json({ demande: r, email_envoye: emailEnvoye, calendly_configure: !!CFG.LIEN_CALENDLY });
});

// Fixe (ou modifie) la date du rendez-vous : date_rdv est saisie en heure d'Abidjan (UTC+0).
router.post('/admin/:id/programmer', requireAdminAuth, async (req, res) => {
  const date = new Date(String(req.body.date_rdv || '').replace(' ', 'T') + 'Z');
  if (isNaN(date.getTime())) return res.status(400).json({ error: 'Date invalide.' });
  if (date.getTime() < Date.now()) return res.status(400).json({ error: 'Cette date est déjà passée.' });
  const lienMeet = String(req.body.lien_meet || '').trim().slice(0, 300) || null;
  const lieu = String(req.body.lieu || '').trim().slice(0, 300) || null;
  const avant = (await pool.query('SELECT * FROM rdv_finances WHERE id = $1', [req.params.id])).rows[0];
  if (!avant) return res.status(404).json({ error: 'Demande introuvable.' });
  if (avant.statut === 'en_attente_paiement' || avant.statut === 'annule') return res.status(409).json({ error: 'Le paiement doit être validé avant de fixer le rendez-vous.' });
  const d = S.drapeauxInitiaux(date);
  const r = (await pool.query(
    `UPDATE rdv_finances SET statut = 'confirme', date_rdv = $1, lien_meet = $2, lieu = $3, rappel_j2 = $4, rappel_h2 = $5, rappel_h1 = $6 WHERE id = $7 RETURNING *`,
    [date.toISOString(), lienMeet, lieu, d.rappel_j2, d.rappel_h2, d.rappel_h1, req.params.id])).rows[0];
  let emailEnvoye = true;
  try { await S.emailConfirmation(r, avant.statut === 'confirme'); } catch (e) { emailEnvoye = false; console.error('Email confirmation rendez-vous :', e.message); }
  res.json({ demande: r, email_envoye: emailEnvoye });
});

router.post('/admin/:id/annuler', requireAdminAuth, async (req, res) => {
  const r = (await pool.query(`UPDATE rdv_finances SET statut = 'annule' WHERE id = $1 RETURNING *`, [req.params.id])).rows[0];
  if (!r) return res.status(404).json({ error: 'Demande introuvable.' });
  res.json({ demande: r });
});

module.exports = router;
