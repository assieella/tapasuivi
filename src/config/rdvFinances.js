// Réglages du service « Parlons de vos finances » (rendez-vous conseil d'une heure).
module.exports = {
  PRIX: { 'En ligne': 10000, 'En présentiel': 15000 },
  // Liens de paiement (formulaire de paiement en ligne), un par format.
  LIENS_PAIEMENT: {
    'En ligne': 'https://formulaire-pro.xpaye.africa/formulaire/7838',
    'En présentiel': 'https://formulaire-pro.xpaye.africa/formulaire/7839',
  },
  // Lien Calendly (page de réservation du jeudi). À renseigner : https://calendly.com/...
  LIEN_CALENDLY: process.env.LIEN_CALENDLY_RDV || 'https://calendly.com/tapaconseil/parlons-de-vos-finances',
  EMAIL_ADMIN: 'contact@tapaconseilagence.com',
  FUSEAU_ABIDJAN: 'Africa/Abidjan'
};
