// Enrichit les cours (page des cours, fraîche) avec les données de référence de brvm.org :
// secteur, nombre de titres et capitalisation (pages capitalisations et secteurs, plus lentes).
//
// La capitalisation est recalculée avec le dernier cours : nombre de titres × clôture. Elle suit
// donc le marché au lieu de rester figée sur la valeur de la dernière lecture de la page.

function createMarket({ capCache = null, sectorCache = null } = {}) {
  function capData() {
    return capCache?.peek?.()?.data ?? null;
  }

  function sectorBySymbol() {
    const data = sectorCache?.peek?.()?.data;
    const map = new Map();
    for (const secteur of data?.secteurs ?? []) {
      for (const symbole of secteur.symboles) map.set(symbole.toUpperCase(), secteur.nom);
    }
    return map;
  }

  function enrich(actions) {
    const caps = capData();
    const sectors = sectorBySymbol();
    if (!caps && sectors.size === 0) return actions;

    const societes = new Map((caps?.societes ?? []).map((societe) => [societe.symbole.toUpperCase(), societe]));

    const enriched = actions.map((action) => {
      const key = action.symbole.toUpperCase();
      const societe = societes.get(key);
      const titres = societe?.titres ?? null;
      const live = titres !== null && typeof action.cloture === 'number' ? titres * action.cloture : null;
      const capitalisation = live ?? societe?.cap_globale ?? null;

      // La part flottante change rarement : on garde son ratio et on l'applique à la capitalisation du jour.
      const ratio = societe?.cap_globale > 0 && societe.cap_flottante !== null ? societe.cap_flottante / societe.cap_globale : null;
      const flottante =
        capitalisation !== null && ratio !== null ? capitalisation * ratio : (societe?.cap_flottante ?? null);

      return {
        ...action,
        secteur: sectors.get(key) ?? null,
        nombre_titres: titres,
        capitalisation: capitalisation === null ? null : Math.round(capitalisation),
        capitalisation_flottante: flottante === null ? null : Math.round(flottante),
        poids_pct: null
      };
    });

    const total = enriched.reduce((sum, action) => sum + (action.capitalisation ?? 0), 0);
    if (total > 0) {
      for (const action of enriched) {
        if (action.capitalisation !== null) {
          action.poids_pct = Number(((action.capitalisation / total) * 100).toFixed(2));
        }
      }
    }
    return enriched;
  }

  // Résumé du marché : capitalisation totale (recalculée), obligations, transactions et indices.
  function summary(enrichedActions = null) {
    const caps = capData();
    if (!caps) return null;

    const live = enrichedActions
      ? enrichedActions.reduce((sum, action) => sum + (action.capitalisation ?? 0), 0)
      : 0;
    return {
      maj: caps.maj,
      capitalisation_actions: live > 0 ? Math.round(live) : caps.marche.capitalisation_actions,
      capitalisation_obligations: caps.marche.capitalisation_obligations,
      valeur_transactions: caps.marche.valeur_transactions,
      indices: caps.marche.indices
    };
  }

  return { enrich, summary };
}

module.exports = { createMarket };
