// Suivi client : échéancier (mensuel / en N fois / mois offerts), fiche client en
// pleine page, alertes de fin de coaching et navigation avec le bouton retour.

// ── ÉCHÉANCIER ──────────────────────────────────────────────────────
const _idx = (annee, m) => annee * 12 + m;
const _idxCle = cle => { const [m, a] = cle.split('-'); return _idx(Number(a), MOIS.indexOf(m)); };
const _cleIdx = i => `${MOIS[i % 12]}-${Math.floor(i / 12)}`;
const _idxDate = d => { const x = new Date(d); return _idx(x.getFullYear(), x.getMonth()); };
const _idxAuj = () => _idxDate(new Date());
// Les colonnes nb_echeances / mois_gratuits peuvent ne pas encore exister en base.
const planDispo = c => !!c && 'mois_gratuits' in c;

function debutClient(c, paiements) {
  if (c.date_debut) return _idxDate(c.date_debut);
  const l = paiements.filter(p => p.client_id === c.id && !p.regularisation).map(p => _idx(p.annee, MOIS.indexOf(p.mois)));
  return l.length ? Math.min(...l) : null;
}

// États : paye, regle, gratuit, solde (plan en N fois terminé), retard, attente, avenir.
function echeancier(c, paiements, ignores) {
  const debut = debutClient(c, paiements);
  if (debut === null) return [];
  const payes = new Set();
  paiements.filter(p => p.client_id === c.id).forEach(p => {
    if (!p.regularisation) payes.add(`${p.mois}-${p.annee}`);
    (p.mois_regles || []).forEach(k => payes.add(k));
  });
  const regles = new Set(ignores.filter(i => i.client_id === c.id).map(i => `${i.mois}-${i.annee}`));
  const gratuits = new Set(c.mois_gratuits || []);
  const n = c.nb_echeances || 0;
  const auj = _idxAuj();
  const fin = c.date_fin ? _idxDate(c.date_fin) : null;
  const dernier = fin !== null ? fin : Math.max(auj + 6, debut + n - 1);
  const lignes = [];
  let comptees = 0;
  for (let i = debut; i <= dernier; i++) {
    const cle = _cleIdx(i);
    let etat, num = 0;
    if (!gratuits.has(cle)) num = ++comptees;
    if (payes.has(cle)) etat = 'paye';
    else if (gratuits.has(cle)) etat = 'gratuit';
    else if (n && num > n) etat = 'solde';
    else if (regles.has(cle)) etat = 'regle';
    else etat = i < auj ? 'retard' : i === auj ? 'attente' : 'avenir';
    lignes.push({ i, cle, mois: MOIS[i % 12], annee: Math.floor(i / 12), etat, num: n && num <= n ? num : 0 });
  }
  return lignes;
}

// Pourquoi ce client ne doit rien ce mois-là (null = un paiement est attendu).
function rienADevoir(c, i, paiements, ignores) {
  const l = echeancier(c, paiements, ignores).find(x => x.i === i);
  if (l) return l.etat === 'gratuit' ? 'Mois offert' : l.etat === 'solde' ? `Déjà payé (en ${c.nb_echeances} fois)` : l.etat === 'regle' ? 'Déjà réglé / pas dû' : null;
  if ((c.mois_gratuits || []).includes(_cleIdx(i))) return 'Mois offert';
  if (c.date_fin && i > _idxDate(c.date_fin)) return 'Coaching terminé';
  if (c.date_debut && i < _idxDate(c.date_debut)) return 'Coaching pas commencé';
  return null;
}

const libellePlan = c => !c.nb_echeances ? 'Mensuel' : c.nb_echeances === 1 ? 'En une fois' : `En ${c.nb_echeances} fois`;

// ── ALERTES FIN DE COACHING ─────────────────────────────────────────
function joursAvantFin(c) {
  if (!c.date_fin) return null;
  return Math.round((new Date(c.date_fin.slice(0, 10)) - new Date(new Date().toISOString().slice(0, 10))) / 86400000);
}
const texteFin = j => j < 0 ? `terminé depuis ${-j} j` : j === 0 ? "se termine aujourd'hui" : `se termine dans ${j} j`;

function blocAlertesFin() {
  const l = S.clients.filter(c => c.statut === 'actif' && c.date_fin && joursAvantFin(c) <= 30)
    .sort((a, b) => a.date_fin.localeCompare(b.date_fin));
  if (!l.length) return '';
  return `<div class="card" style="margin-bottom:22px;border-color:var(--gold);">
    <div style="font-weight:700;margin-bottom:8px;color:var(--gold);">⚠ Fins de coaching (${l.length})</div>
    ${l.map(c => `<div style="cursor:pointer;padding:6px 0;" onclick="ouvrirClient('${c.id}')"><b>${esc(c.prenom)} ${esc(c.nom)}</b> <span class="page-sub">${texteFin(joursAvantFin(c))} (${fmtDate(c.date_fin)}) →</span></div>`).join('')}
  </div>`;
}

// ── FICHE CLIENT ────────────────────────────────────────────────────
function ouvrirClient(id) { S.clientId = id; setPage('client'); }

let _fiche = { paiements: [], ignores: [] };

async function renderClient() {
  await loadClients();
  const c = S.clients.find(x => x.id === S.clientId);
  if (!c) { S.page = 'clients'; return renderClients(); }
  const [paiements, ignores] = await Promise.all([
    sbSelect('compta_paiements', `client_id=eq.${c.id}&order=annee.desc,date_paiement.desc`),
    sbSelect('compta_retards_ignores', `client_id=eq.${c.id}`).catch(() => []),
  ]);
  _fiche = { paiements, ignores };
  const somme = p => Number(p.mt_suivi || 0) + Number(p.mt_seance || 0);
  const montant = Number(c.tarif) || (paiements[0] ? somme(paiements[0]) : 0);
  const lignes = echeancier(c, paiements, ignores);
  const anneeAuj = new Date().getFullYear();
  const retards = lignes.filter(l => l.etat === 'retard' && l.annee === anneeAuj);
  const restantes = lignes.filter(l => ['attente', 'avenir'].includes(l.etat) || (l.etat === 'retard' && l.annee === anneeAuj));
  const borne = !!(c.date_fin || c.nb_echeances);
  const j = joursAvantFin(c);
  const badge = {
    paye: ['green', 'Payé'], regle: ['muted', 'Déjà réglé / pas dû'], gratuit: ['blue', 'Offert'], solde: ['muted', 'Déjà payé'],
    retard: ['red', 'En retard'], attente: ['gold', 'Attendu ce mois'], avenir: ['muted', 'À venir'],
  };
  const info = (label, v) => `<div><div class="page-sub">${label}</div><div style="font-weight:600;white-space:pre-line;">${v || '—'}</div></div>`;

  const action = l => {
    const b = [];
    if (l.etat === 'attente') b.push(`<button class="btn btn-primary btn-sm" onclick="ficheEncaisser('${l.cle}')">Marquer payé</button>`);
    if (l.etat === 'retard') b.push(`<button class="btn btn-primary btn-sm" onclick="ficheEncaisser('${l.cle}')">Régulariser</button>`);
    if (planDispo(c) && ['attente', 'avenir', 'retard'].includes(l.etat)) b.push(`<button class="btn btn-ghost btn-sm" onclick="ficheGratuit('${l.cle}', true)">Offrir</button>`);
    if (planDispo(c) && l.etat === 'gratuit') b.push(`<button class="btn btn-ghost btn-sm" onclick="ficheGratuit('${l.cle}', false)">Ne plus offrir</button>`);
    return b.join(' ');
  };

  document.getElementById('root').innerHTML = shell(`
    <div class="topbar">
      <div><div class="page-title">${esc(c.prenom)} ${esc(c.nom)}</div>
        <div class="page-sub">${c.statut === 'ancien' ? 'Ancien client' : 'Client actif'} · ${esc(c.pack) || 'sans pack'} · paiement ${libellePlan(c).toLowerCase()}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-ghost" onclick="history.back()">← Retour</button>
        <button class="btn btn-ghost" onclick="openClientModal('${c.id}')">Modifier</button>
        <button class="btn btn-ghost" onclick="toggleStatutClient('${c.id}')">${c.statut === 'ancien' ? 'Repasser en actif' : 'Passer en ancien'}</button>
      </div>
    </div>
    ${c.statut === 'actif' && j !== null && j <= 30 ? `<div class="card" style="margin-bottom:18px;border-color:var(--gold);color:var(--gold);font-weight:700;">⚠ Coaching ${texteFin(j)} — à renouveler (Modifier) ou passer en ancien</div>` : ''}
    <div class="grid cards4" style="margin-bottom:18px;">
      <div class="card kpi"><div class="label">Total payé</div><div class="value pos">${fmtEUR(paiements.reduce((s, p) => s + somme(p), 0))}</div></div>
      <div class="card kpi"><div class="label">${borne ? 'Reste à payer' : 'Chaque mois'}</div><div class="value">${fmtEUR(borne ? restantes.length * montant : montant)}</div><div class="sub">${borne ? `${restantes.length} échéance(s)` : 'sans date de fin'}</div></div>
      <div class="card kpi"><div class="label">En retard</div><div class="value ${retards.length ? 'neg' : ''}">${fmtEUR(retards.length * montant)}</div><div class="sub">${retards.length} mois</div></div>
      <div class="card kpi"><div class="label">Fin du coaching</div><div class="value">${fmtDate(c.date_fin) || '—'}</div><div class="sub">${j !== null ? texteFin(j) : 'à renseigner pour être alerté'}</div></div>
    </div>
    <div class="card" style="margin-bottom:18px;">
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
        ${info('Début du coaching', fmtDate(c.date_debut))}
        ${info('Plan de paiement', `${libellePlan(c)} · ${fmtEUR(montant)}${c.nb_echeances === 1 ? '' : c.nb_echeances ? ' par échéance' : ' par mois'}`)}
        ${info('Moyen de paiement', [c.mode_paiement, c.moy_paiement].filter(Boolean).map(esc).join(' · '))}
        ${info('Jour de paiement', c.jour_paiement ? `le ${c.jour_paiement}` : '')}
        ${info('Jour de bilan', esc(c.jour_bilan))}
        ${info('Salle de sport', esc(c.salle_sport))}
        ${info('Adresse', esc(c.adresse))}
        ${info('Objectifs', esc(c.objectifs))}
        ${info('Notes', esc(c.notes))}
      </div>
    </div>
    <div class="page-sub" style="font-weight:700;margin:0 0 10px;">Échéancier</div>
    <div class="table-wrap" style="margin-bottom:22px;max-height:460px;overflow-y:auto;">
      <table>
        <thead><tr><th>Mois</th><th>Attendu</th><th>État</th><th></th></tr></thead>
        <tbody>
          ${lignes.length ? lignes.map(l => `<tr>
            <td><b>${_paNomCle(l.cle)}</b>${l.num && c.nb_echeances > 1 ? `<div class="page-sub">échéance ${l.num}/${c.nb_echeances}</div>` : ''}</td>
            <td>${['gratuit', 'solde'].includes(l.etat) ? fmtEUR(0) : fmtEUR(montant)}</td>
            <td><span class="badge badge-${badge[l.etat][0]}">${badge[l.etat][1]}</span></td>
            <td style="white-space:nowrap;">${action(l)}</td>
          </tr>`).join('') : '<tr><td colspan="4"><div class="empty">Renseigne la date de début (Modifier) pour voir l\'échéancier</div></td></tr>'}
        </tbody>
      </table>
    </div>
    <div class="page-sub" style="font-weight:700;margin:0 0 10px;">Historique des paiements (${paiements.length})</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mois</th><th>Date</th><th>Montant</th><th>Banque</th></tr></thead>
        <tbody>
          ${paiements.length ? paiements.map(p => `<tr>
            <td>${_paNomCle(`${p.mois}-${p.annee}`)}${p.regularisation ? `<div class="page-sub">Régularise : ${(p.mois_regles || []).map(_paNomCle).join(', ')}</div>` : ''}</td>
            <td>${fmtDate(p.date_paiement) || '—'}</td>
            <td>${fmtEUR(somme(p))}</td>
            <td>${esc(p.banque) || '—'}</td>
          </tr>`).join('') : '<tr><td colspan="4"><div class="empty">Aucun paiement enregistré</div></td></tr>'}
        </tbody>
      </table>
    </div>
  `);
}

// Mois en cours : validation simple. Mois passé : encaissement aujourd'hui en régularisation.
function ficheEncaisser(cle) {
  _paMois = moisActuel(); _paAnnee = new Date().getFullYear();
  if (_idxCle(cle) === _idxAuj()) ouvrirValidationPaiementClient(S.clientId);
  else openPaiementModal({ clientId: S.clientId, cle });
}

async function ficheGratuit(cle, offrir) {
  const c = S.clients.find(x => x.id === S.clientId);
  const liste = (c.mois_gratuits || []).filter(k => k !== cle);
  if (offrir) liste.push(cle);
  try {
    await sbUpdate('compta_clients', c.id, { mois_gratuits: liste, updated_at: new Date().toISOString() });
    c.mois_gratuits = liste;
    await renderClient();
    toast(offrir ? `${_paNomCle(cle)} offert` : `${_paNomCle(cle)} n'est plus offert`, 'ok');
  } catch (e) { toast('Erreur : ' + e.message, 'err'); }
}

// Remplit la date de fin à partir du début et d'une durée en mois.
function appliquerDuree(n) {
  const debut = document.getElementById('cf-debut').value;
  if (!n || !debut) { if (n) toast("Renseigne d'abord le début du coaching", 'err'); return; }
  const [a, m, j] = debut.split('-').map(Number);
  const jours = new Date(a, m - 1 + Number(n) + 1, 0).getDate();
  const d = new Date(Date.UTC(a, m - 1 + Number(n), Math.min(j, jours)));
  document.getElementById('cf-fin').value = d.toISOString().slice(0, 10);
}

// ── NAVIGATION (bouton retour du navigateur) ────────────────────────
// Chaque affichage passe par shell(), qui appelle navSync() : si la page ou l'onglet
// a changé, on empile une entrée d'historique.
let _navRestauration = false;
const _navEtat = () => ({ page: S.page, clientId: S.page === 'client' ? S.clientId : null, paTab: _paTab, paMois: _paMois, buMois: _buMois, buType: _buType, chTab: _chTab, adTab: _adTab, facMois: _facMois });
function _navAppliquer(e) {
  S.page = e.page; S.clientId = e.clientId;
  _paTab = e.paTab; _paMois = e.paMois; _buMois = e.buMois; _buType = e.buType; _chTab = e.chTab; _adTab = e.adTab; _facMois = e.facMois;
}
const _navHash = e => '#' + e.page + (e.clientId ? '/' + e.clientId : '');

function navSync() {
  if (_navRestauration) return;
  const etat = _navEtat();
  if (!history.state) { history.replaceState({ etat, y: 0 }, '', _navHash(etat)); return; }
  // Seuls les réglages de la page affichée comptent : changer un onglet ailleurs ne crée rien.
  const cle = e => JSON.stringify([e.page, e.clientId, e.page === 'paiements' && [e.paTab, e.paMois], e.page === 'budget' && [e.buMois, e.buType],
    e.page === 'chimie' && e.chTab, e.page === 'addict' && e.adTab, e.page === 'factures' && e.facMois]);
  if (cle(history.state.etat) === cle(etat)) { history.replaceState({ etat, y: history.state.y }, ''); return; }
  const changeDePage = history.state.etat.page !== etat.page || history.state.etat.clientId !== etat.clientId;
  history.replaceState({ etat: history.state.etat, y: window.scrollY }, '');
  history.pushState({ etat, y: 0 }, '', _navHash(etat));
  if (changeDePage) setTimeout(() => window.scrollTo(0, 0));
}

function navInit() {
  history.scrollRestoration = 'manual';
  if (history.state) _navAppliquer(history.state.etat);
  else if (location.hash) {
    const [page, id] = location.hash.slice(1).split('/');
    if (page === 'client' || NAV.some(n => n.id === page)) { S.page = page; S.clientId = id || null; }
  }
  window.addEventListener('popstate', async ev => {
    if (!ev.state) return;
    document.querySelectorAll('.modal-bg').forEach(m => m.remove());
    const { etat, y } = ev.state;
    _navAppliquer(etat);
    _navRestauration = true;
    try { await render(); window.scrollTo(0, y || 0); }
    finally { _navRestauration = false; }
  });
}
