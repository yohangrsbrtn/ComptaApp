// Rapprochement d'un relevé Crédit Agricole (PDF) avec les lignes du Budget.
// Tout se passe dans le navigateur : le PDF n'est jamais envoyé nulle part.

const _RV_MOIS = { JANVIER: 0, FEVRIER: 1, MARS: 2, AVRIL: 3, MAI: 4, JUIN: 5, JUILLET: 6, AOUT: 7, SEPTEMBRE: 8, OCTOBRE: 9, NOVEMBRE: 10, DECEMBRE: 11 };
const _rvNorm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const _RV_MONTANT = /^\d{1,3}(?: \d{3})*,\d{2}$/;

// pages : [{ items: [{ s, x, y }] }] — positions issues de pdf.js
function parseReleveCA(pages) {
  let arreteMois = null, arreteAnnee = null, section = 'compte';
  const ops = [];
  let courante = null;

  for (const page of pages) {
    const rows = {};
    page.items.filter(i => i.s.trim()).forEach(i => { (rows[i.y] = rows[i.y] || []).push(i); });
    const ys = Object.keys(rows).map(Number).sort((a, b) => b - a);
    for (const y of ys) {
      const items = rows[y].sort((a, b) => a.x - b.x);
      const texte = items.map(i => i.s).join(' ').replace(/\s+/g, ' ').trim();

      const arr = texte.match(/Date d'arrêté\s*:\s*(\d+)\s+(\S+)\s+(\d{4})/i);
      if (arr) { arreteMois = _RV_MOIS[_rvNorm(arr[2]).toUpperCase()]; arreteAnnee = Number(arr[3]); continue; }
      if (/Mastercard|Mastercar/i.test(texte) && /n°/.test(texte)) { section = 'carte'; courante = null; continue; }
      if (/^(Solde au|Total des op|Nouveau solde|Ancien solde|Montant pr)/i.test(texte) || /Solde au/.test(texte)) { if (/^Solde au|Nouveau solde|Total des op/i.test(texte)) courante = null; continue; }
      if (/Vos réserves financières|Pour information/i.test(texte)) { courante = null; continue; }

      const premier = items[0];
      const montantsItems = items.filter(i => i.x > 400 && _RV_MONTANT.test(i.s.replace(/[+¨]/g, '').trim()));
      const debutOp = /^\d\d\.\d\d$/.test(premier.s) && premier.x < 30;

      if (debutOp) {
        const [jj, mm] = premier.s.split('.').map(Number);
        const labelItems = items.filter(i => i.x >= (section === 'carte' ? 60 : 110) && i.x < 400 && !/^\d\d\.\d\d$/.test(i.s));
        const type = section === 'compte' ? (items.find(i => i.x >= 70 && i.x < 110)?.s || '') : 'Carte';
        let annee = arreteAnnee || new Date().getFullYear();
        if (arreteMois != null && mm - 1 > arreteMois) annee -= 1;
        courante = { section, type, jour: jj, mois: mm, annee, label: labelItems.map(i => i.s).join(' ').trim(), details: [], montant: null, sens: null };
        ops.push(courante);
        if (montantsItems.length) _rvAffecterMontant(courante, montantsItems[0]);
        continue;
      }
      if (courante) {
        if (montantsItems.length && courante.montant == null && items.every(i => i.x > 400 || /[¨+]/.test(i.s))) {
          _rvAffecterMontant(courante, montantsItems[0]);
        } else if (montantsItems.length === 0 && courante.details.length < 3 && premier.x < 110) {
          courante.details.push(texte);
        }
      }
    }
  }
  return {
    banque: 'Crédit Agricole', mois: arreteMois, annee: arreteAnnee,
    ops: ops.filter(o => o.montant != null && o.montant > 0).map(o => ({ ...o, date: `${o.annee}-${String(o.mois).padStart(2, '0')}-${String(o.jour).padStart(2, '0')}` })),
  };
}

function _rvAffecterMontant(op, item) {
  op.montant = Number(item.s.replace(/[+¨]/g, '').trim().replace(/ /g, '').replace(',', '.'));
  op.sens = item.x < 480 ? 'debit' : 'credit';
}



// ── Qonto : le PDF découpe le texte caractère par caractère, on le recolle via la largeur ──
function _rvCellules(items) {
  const tries = items.filter(i => i.s.trim()).sort((a, b) => a.x - b.x);
  const cellules = [];
  tries.forEach(i => {
    const der = cellules[cellules.length - 1];
    const finDer = der ? der.fin : null;
    if (der && i.x - finDer <= 12) {
      der.text += (i.x - finDer > 1.2 ? ' ' : '') + i.s;
      der.fin = i.x + (i.w || 0);
    } else cellules.push({ text: i.s, x: i.x, fin: i.x + (i.w || 0) });
  });
  return cellules;
}

function parseReleveQonto(pages) {
  const ops = [];
  let periodeMois = null, periodeAnnee = null, courante = null;
  for (const page of pages) {
    const rows = {};
    page.items.filter(i => i.s.trim()).forEach(i => { (rows[i.y] = rows[i.y] || []).push(i); });
    for (const y of Object.keys(rows).map(Number).sort((a, b) => b - a)) {
      const cells = _rvCellules(rows[y]);
      const texte = cells.map(c => c.text).join(' ');
      const per = texte.match(/Du\s*(\d\d)\/(\d\d)\/(\d{4})\s*au/);
      if (per) { periodeMois = Number(per[2]) - 1; periodeAnnee = Number(per[3]); continue; }
      const premier = cells[0];
      if (/^\d\d\/\d\d$/.test(premier.text) && premier.x < 100) {
        const [jj, mm] = premier.text.split('/').map(Number);
        const montantCell = cells.find(c => c.x > 380 && /^[+-]\s*[\d\s]+\.\d{2}\s*(EUR|USD)$/.test(c.text));
        const label = cells.filter(c => c.x >= 100 && c.x < 380).map(c => c.text).join(' ').trim();
        courante = { section: 'compte', type: '', jour: jj, mois: mm, annee: periodeAnnee || new Date().getFullYear(), label, details: [], montant: null, sens: null };
        ops.push(courante);
        if (montantCell) _rvMontantQonto(courante, montantCell.text);
      } else if (courante) {
        const montantCell = cells.find(c => c.x > 380 && /^[+-]\s*[\d\s]+\.\d{2}\s*(EUR|USD)$/.test(c.text));
        if (montantCell && courante.montant == null) _rvMontantQonto(courante, montantCell.text);
        else if (!montantCell && cells[0].x >= 100 && cells[0].x < 380 && courante.details.length < 3) courante.details.push(cells.map(c => c.text).join(' '));
      }
    }
  }
  return {
    banque: 'Qonto', mois: periodeMois, annee: periodeAnnee,
    ops: ops.filter(o => o.montant != null && o.montant > 0).map(o => ({ ...o, date: `${o.annee}-${String(o.mois).padStart(2, '0')}-${String(o.jour).padStart(2, '0')}` })),
  };
}

function _rvMontantQonto(op, texte) {
  const m = texte.match(/^([+-])\s*([\d\s]+\.\d{2})\s*(EUR|USD)$/);
  if (!m || m[3] !== 'EUR') return;
  op.montant = Number(m[2].replace(/\s/g, ''));
  op.sens = m[1] === '-' ? 'debit' : 'credit';
}

function parseReleve(pages) {
  const texte = pages.flatMap(p => p.items.map(i => i.s)).join('');
  // Qonto d'abord : un relevé Qonto peut citer le Crédit Agricole dans un libellé de virement.
  if (/Qonto/i.test(texte) && /Datedevaleur/i.test(texte.replace(/\s/g, ''))) return parseReleveQonto(pages);
  if (/CREDITAGRICOLE|CRÉDITAGRICOLE/i.test(texte.replace(/\s/g, ''))) return parseReleveCA(pages);
  return null;
}

// ── CSV (Sumeria) ────────────────────────────────────────────────────
function _rvLireCsv(texte) {
  const lignes = [];
  let champ = '', ligne = [], guillemets = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guillemets) {
      if (c === '"' && texte[i + 1] === '"') { champ += '"'; i++; }
      else if (c === '"') guillemets = false;
      else champ += c;
    } else if (c === '"') guillemets = true;
    else if (c === ',') { ligne.push(champ); champ = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texte[i + 1] === '\n') i++;
      ligne.push(champ); champ = ''; lignes.push(ligne); ligne = [];
    } else champ += c;
  }
  if (champ || ligne.length) { ligne.push(champ); lignes.push(ligne); }
  return lignes;
}

function _rvCsvSumeria(lignes) {
  const per = lignes.map(l => (l[1] || '').match(/Du\s*(\d\d)\/(\d\d)\/(\d{4})/)).find(Boolean);
  const mois = per ? Number(per[2]) - 1 : null, annee = per ? Number(per[3]) : new Date().getFullYear();
  const idxEntete = lignes.findIndex(l => /Description et identifiant/i.test(l.join(',')));
  const ops = [];
  lignes.slice(idxEntete + 1).forEach(l => {
    const dateOp = (l[1] || '').match(/^(\d\d)\/(\d\d)$/);
    if (!dateOp) return;
    const debit = parseFloat((l[3] || '').replace(',', '.')), credit = parseFloat((l[4] || '').replace(',', '.'));
    const montant = !isNaN(debit) ? debit : credit;
    if (isNaN(montant) || montant <= 0) return;
    const mm = Number(dateOp[2]), jj = Number(dateOp[1]);
    const desc = (l[2] || '').split('\n').map(x => x.trim()).filter(Boolean);
    ops.push({
      section: 'compte', type: '', jour: jj, mois: mm, annee: mm - 1 > mois ? annee - 1 : annee,
      label: desc[0] || '', details: desc.slice(1).filter(x => !/^Réf\./.test(x)), montant, sens: !isNaN(debit) ? 'debit' : 'credit',
      date: `${mm - 1 > mois ? annee - 1 : annee}-${String(mm).padStart(2, '0')}-${String(jj).padStart(2, '0')}`,
    });
  });
  return { banque: 'Sumeria', mois, annee, ops };
}

function _rvCsvRevolut(lignes) {
  const entete = lignes[0].map(x => x.trim());
  const col = nom => entete.findIndex(x => x === nom);
  const iDate = col('Date de début'), iDesc = col('Description'), iMt = col('Montant'), iFrais = col('Frais'), iDev = col('Devise'), iEtat = col('État');
  const ops = [];
  lignes.slice(1).forEach(l => {
    const d = (l[iDate] || '').match(/^(\d{4})-(\d\d)-(\d\d)/);
    if (!d || (iDev >= 0 && l[iDev] !== 'EUR') || (iEtat >= 0 && !/TERMIN/i.test(l[iEtat] || ''))) return;
    const net = parseFloat(l[iMt]) - (parseFloat(l[iFrais]) || 0);
    if (isNaN(net) || net === 0) return;
    ops.push({
      section: 'compte', type: l[0], jour: Number(d[3]), mois: Number(d[2]), annee: Number(d[1]),
      label: (l[iDesc] || '').replace(/\s+/g, ' ').trim(), details: [], montant: Math.abs(net), sens: net < 0 ? 'debit' : 'credit',
      date: `${d[1]}-${d[2]}-${d[3]}`,
    });
  });
  const compte = {};
  ops.forEach(o => { const k = `${o.annee}-${o.mois}`; compte[k] = (compte[k] || 0) + 1; });
  const dominant = Object.keys(compte).sort((a, b) => compte[b] - compte[a])[0];
  const [annee, moisNum] = dominant ? dominant.split('-').map(Number) : [new Date().getFullYear(), 1];
  return { banque: 'Revolut', mois: moisNum - 1, annee, ops };
}

function parseReleveCsv(texte) {
  const lignes = _rvLireCsv(texte.replace(/^\uFEFF/, '')).filter(l => l.length > 1 || l[0]);
  const tete = lignes.map(l => l.join(',')).join('\n');
  if (/Description et identifiant/i.test(tete)) return _rvCsvSumeria(lignes);
  if (lignes[0] && /Date de début/i.test(lignes[0].join(',')) && /Produit/i.test(lignes[0].join(','))) return _rvCsvRevolut(lignes);
  return null;
}

// ── Rapprochement avec les lignes du Budget ──────────────────────────
const _RV_GENERIQUES = ['autre', 'perso', 'fixe', 'frais', 'paiement', 'virement'];
const _RV_ALIAS = [
  [/france travail|pole emploi/, 'are chomage'],
  [/aksport|fitness/, 'sport fitness salle'],
  [/bitstack|payward|kraken|digital assets/, 'bitstack crypto bitcoin epargne'],
  [/carrefour|leclerc|auchan|lidl|intermarche|monoprix|casino|franprix|eroski/, 'alimentation courses carrefour'],
  [/paypal/, 'paypal'],
  [/mutuelle/, 'mutuelle sante'],
  [/gmf/, 'gmf assurance'],
  [/assur-connect|assur connect/, 'assurance assur'],
  [/urssaf/, 'urssaf cotisation'],
  [/bouygues/, 'bouygues telephone forfait mobile internet'],
  [/totalenergies|total energies/, 'total elec electricite energie'],
  [/cotisation carte|offre compte/, 'banque carte compte'],
  [/allianz/, 'assurance allianz'],
  [/amazon/, 'amazon achat'],
  [/supabase|openai|chatgpt|google one|github|vercel/, 'abonnement logiciel outil pro'],
  [/^qonto|abonnement \/ frais/, 'banque qonto frais'],
  [/amazon prime/, 'amazon prime abonnement'],
];

function _rvTokens(texte) {
  return _rvNorm(texte).split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !_RV_GENERIQUES.includes(t));
}

function _rvTexteOp(op) {
  let t = _rvNorm(op.label + ' ' + op.details.join(' '));
  _RV_ALIAS.forEach(([re, extra]) => { if (re.test(t)) t += ' ' + extra; });
  return t;
}

function _rvProposer(ops, lignes, banque) {
  const typesDebit = ['depense_fixe', 'depense_variable', 'credit', 'epargne'];
  const ok = l => !l.banque || l.banque === banque;
  const paires = [];
  ops.forEach((op, oi) => {
    const texte = _rvTexteOp(op);
    const types = op.sens === 'debit' ? typesDebit : ['revenu'];
    lignes.filter(l => types.includes(l.type) && ok(l)).forEach(l => {
      const toks = _rvTokens((l.categorie || '') + ' ' + (l.detail || ''));
      const kw = toks.some(t => texte.includes(t));
      const ecart = Math.abs(Number(l.montant || 0) - op.montant);
      const exact = ecart < 0.01;
      const proche = !exact && Number(l.montant) > 0 && ecart / Number(l.montant) <= 0.25;
      const scoreMontant = exact ? 4 : proche ? 2 : 0;
      const score = (kw ? 3 : 0) + scoreMontant;
      if (score > 0) paires.push({ oi, lid: l.id, kw, exact, proche, score });
    });
  });
  const nbMemeMontant = m => ops.filter(o => Math.abs(o.montant - m) < 0.01).length;
  paires.sort((a, b) => b.score - a.score);
  const opPris = new Set(), lignePris = new Set(), res = [];
  paires.forEach(p => {
    if (opPris.has(p.oi) || lignePris.has(p.lid)) return;
    const op = ops[p.oi];
    let confiance = null;
    if (p.kw && p.exact) confiance = 'haute';
    else if (p.kw && p.proche) confiance = 'moyenne';
    else if (p.kw) confiance = 'faible';
    else if (p.exact && nbMemeMontant(op.montant) === 1) confiance = 'moyenne';
    if (!confiance) return;
    opPris.add(p.oi); lignePris.add(p.lid);
    res.push({ op, ligne: lignes.find(l => l.id === p.lid), confiance });
  });
  return { rapprochements: res, opsLibres: ops.filter((o, i) => !opPris.has(i)), lignesLibres: lignes.filter(l => !lignePris.has(l.id)) };
}

function _rvDevinerCategorie(op) {
  const t = _rvNorm(op.label);
  if (/bitstack|payward|kraken|digital assets/.test(t)) return { type: 'epargne', cat: 'Epargne crypto' };
  if (/carrefour|leclerc|auchan|lidl|intermarche|monoprix|casino|franprix|eroski/.test(t)) return { type: 'depense_variable', cat: 'Alimentation' };
  return { type: 'depense_variable', cat: 'Perso' };
}

let _rv = null;
let _rvRegles = [];

async function _rvChargerRegles() {
  try { _rvRegles = (await sbSelect('compta_releve_ignores', 'select=motif')).map(r => r.motif); }
  catch (e) { _rvRegles = []; }
}

function ouvrirRapprochementReleve() {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal">
    <h3>Rapprocher un relevé bancaire</h3>
    <div class="page-sub" style="margin-bottom:12px;">Choisis le relevé (PDF Crédit Agricole ou Qonto, CSV Sumeria ou Revolut). Il est lu dans ton navigateur, il n'est envoyé nulle part. Rien n'est modifié avant que tu valides la liste.</div>
    <div class="field"><input id="rv-file" type="file" accept=".pdf,.csv,application/pdf,text/csv" onchange="_rvAnalyser(this.files[0])"></div>
    <div id="rv-statut" class="page-sub"></div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="this.closest('.modal-bg').remove()">Fermer</button></div>
  </div>`;
  bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
  document.body.appendChild(bg);
}

function _rvChargerPdfJs() {
  if (window.pdfjsLib) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'; resolve(); };
    s.onerror = () => reject(new Error('Impossible de charger le lecteur PDF'));
    document.head.appendChild(s);
  });
}

async function _rvAnalyser(file) {
  if (!file) return;
  const statut = document.getElementById('rv-statut');
  statut.textContent = 'Lecture du relevé…';
  try {
    if (/\.csv$/i.test(file.name)) {
      const releveCsv = parseReleveCsv(await file.text());
      if (!releveCsv || !releveCsv.ops.length) { statut.textContent = 'Aucune opération trouvée dans ce CSV.'; return; }
      await _rvChargerRegles();
      _rvAfficherRevue(releveCsv);
      return;
    }
    await _rvChargerPdfJs();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      pages.push({ items: tc.items.map(i => ({ s: i.str, x: Math.round(i.transform[4] * 10) / 10, y: Math.round(i.transform[5]), w: i.width })) });
    }
    const releve = parseReleve(pages);
    if (!releve) { statut.textContent = "Banque non reconnue pour l'instant (Crédit Agricole, Qonto, Sumeria et Revolut sont gérés)."; return; }
    if (!releve.ops.length) { statut.textContent = 'Aucune opération trouvée dans ce PDF.'; return; }
    await _rvChargerRegles();
    _rvAfficherRevue(releve);
  } catch (e) { statut.textContent = 'Erreur : ' + e.message; }
}

function _rvAfficherRevue(releve) {
  const moisReleve = MOIS[releve.mois];
  const horsMois = [], ops = [], ignorees = [];
  releve.ops.forEach(o => {
    if (o.section === 'compte' && /^D[ée]penses Carte/i.test(o.label)) return;
    if (o.mois - 1 !== releve.mois) horsMois.push(o);
    else if (_rvRegles.some(m => _rvNorm(o.label).includes(m))) ignorees.push(o);
    else ops.push(o);
  });
  const prop = _rvProposer(ops, _buLignes, releve.banque);
  _rv = { releve, ops, prop, moisReleve };

  const libresDebit = prop.opsLibres.filter(o => o.sens === 'debit');
  const libresCredit = prop.opsLibres.filter(o => o.sens === 'credit');
  const lignesNonVues = prop.lignesLibres.filter(l => ['depense_fixe', 'depense_variable', 'credit', 'epargne'].includes(l.type) && (!l.banque || l.banque === releve.banque));
  const mauvaisMois = moisReleve !== _buMois;
  const badge = c => `<span class="badge ${c === 'haute' ? 'badge-green' : c === 'moyenne' ? 'badge-gold' : 'badge-red'}">${c}</span>`;

  const html = `
    ${mauvaisMois ? `<div class="card" style="border-color:var(--red);margin-bottom:12px;">Ce relevé est celui de <b>${moisReleve}</b> mais le Budget affiché est <b>${_buMois}</b>. Change de mois en haut de la page avant d'appliquer.</div>` : ''}
    <div class="page-sub" style="margin-bottom:10px;">Relevé ${releve.banque} de ${moisReleve} ${releve.annee} · ${ops.length} opérations${horsMois.length ? ` · ${horsMois.length} hors du mois (ignorée${horsMois.length > 1 ? 's' : ''})` : ''}${ignorees.length ? ` · ${ignorees.length} masquée${ignorees.length > 1 ? 's' : ''} par tes règles « ignorer »` : ''}</div>

    <div style="font-weight:700;margin:12px 0 6px;">1. Lignes du budget retrouvées sur le relevé (${prop.rapprochements.length})</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Pointer</th><th>Date</th><th>Opération</th><th>Ligne du budget</th><th>Montant</th><th>Fiabilité</th></tr></thead>
      <tbody>${prop.rapprochements.map((r, i) => {
        const diff = Math.abs(Number(r.ligne.montant || 0) - r.op.montant) >= 0.01;
        return `<tr>
          <td><input type="checkbox" id="rv-m-${i}" ${r.confiance !== 'faible' ? 'checked' : ''} style="width:18px;height:18px;"></td>
          <td>${fmtDate(r.op.date)}</td>
          <td>${esc(r.op.label)}</td>
          <td>${esc(TYPE_LABELS[r.ligne.type])} · <b>${esc(r.ligne.categorie)}</b>${r.ligne.detail ? ' · ' + esc(r.ligne.detail) : ''}</td>
          <td>${diff ? `${fmtEUR(r.ligne.montant)} → <b>${fmtEUR(r.op.montant)}</b><br><label class="page-sub"><input type="checkbox" id="rv-mt-${i}" checked> corriger le montant</label>` : fmtEUR(r.op.montant)}</td>
          <td>${badge(r.confiance)}</td></tr>`;
      }).join('') || `<tr><td colspan="6"><div class="empty">Aucun rapprochement</div></td></tr>`}</tbody>
    </table></div>

    <div style="font-weight:700;margin:16px 0 6px;">2. Dépenses du relevé absentes du budget (${libresDebit.length})</div>
    <div class="page-sub" style="margin-bottom:6px;">Coche celles à ajouter. Les virements sortants sont décochés par défaut (à toi de voir si c'est une dépense).</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Ajouter</th><th>Date</th><th>Opération</th><th>Montant</th><th>Type</th><th>Catégorie</th><th>Ignorer à l'avenir</th></tr></thead>
      <tbody>${libresDebit.map((o, i) => {
        const g = _rvDevinerCategorie(o);
        return `<tr>
          <td><input type="checkbox" id="rv-n-${i}" ${/^vir/i.test(o.label) ? '' : 'checked'} style="width:18px;height:18px;"></td>
          <td>${fmtDate(o.date)}</td><td>${esc(o.label)}</td><td>${fmtEUR(o.montant)}</td>
          <td><select id="rv-nt-${i}">${['depense_variable', 'depense_fixe', 'epargne', 'credit'].map(t => `<option value="${t}" ${t === g.type ? 'selected' : ''}>${TYPE_LABELS[t]}</option>`).join('')}</select></td>
          <td><input id="rv-nc-${i}" value="${esc(g.cat)}" style="width:130px;"></td>
          <td><input type="checkbox" id="rv-ig-${i}" style="width:18px;height:18px;" onchange="if(this.checked)document.getElementById('rv-n-${i}').checked=false"></td></tr>`;
      }).join('') || `<tr><td colspan="7"><div class="empty">Tout est déjà dans ton budget</div></td></tr>`}</tbody>
    </table></div>

    ${lignesNonVues.length ? `
    <div style="font-weight:700;margin:16px 0 6px;">3. Lignes du budget non retrouvées sur le relevé (${lignesNonVues.length})</div>
    <div class="page-sub">Pas forcément une erreur (autre compte, paiement en espèces, prélèvement pas encore passé…).</div>
    <div class="page-sub" style="margin-top:4px;">${lignesNonVues.map(l => `${esc(l.categorie)}${l.detail ? ' (' + esc(l.detail) + ')' : ''} ${fmtEUR(l.montant)}`).join(' · ')}</div>` : ''}

    ${libresCredit.length ? `
    <div style="font-weight:700;margin:16px 0 6px;">4. Entrées non rattachées (${libresCredit.length}) — rien n'est modifié</div>
    <div class="page-sub">${libresCredit.map(o => `${fmtDate(o.date)} ${esc(o.label)} ${fmtEUR(o.montant)}`).join(' · ')}</div>` : ''}

    <div class="modal-actions" style="margin-top:16px;">
      <button class="btn btn-ghost" onclick="this.closest('.modal-bg').remove()">Annuler</button>
      <button class="btn btn-primary" ${mauvaisMois ? 'disabled' : ''} onclick="_rvAppliquer()">Appliquer</button>
    </div>`;
  const modal = document.querySelector('.modal-bg .modal');
  modal.style.maxWidth = '1000px';
  modal.innerHTML = `<h3>Rapprochement — ${releve.banque}, ${moisReleve}</h3>` + html;
  _rv.libresDebit = libresDebit;
}

async function _rvAppliquer() {
  const { prop, libresDebit } = _rv;
  let pointes = 0, montants = 0, crees = 0, regles = 0;
  try {
    for (let i = 0; i < prop.rapprochements.length; i++) {
      if (!document.getElementById(`rv-m-${i}`)?.checked) continue;
      const { op, ligne } = prop.rapprochements[i];
      const maj = { coche: true, date: op.date };
      if (document.getElementById(`rv-mt-${i}`)?.checked) { maj.montant = op.montant; montants++; }
      await sbUpdate('compta_budget_lignes', ligne.id, maj);
      if (ligne.type === 'depense_fixe' && ligne.modele_id) await sbUpdate('compta_depenses_fixes_modeles', ligne.modele_id, { jour: Number(op.date.slice(8, 10)) });
      pointes++;
    }
    for (let i = 0; i < libresDebit.length; i++) {
      const o = libresDebit[i];
      if (document.getElementById(`rv-ig-${i}`)?.checked) {
        try { await sbInsert('compta_releve_ignores', { motif: _rvNorm(o.label).trim() }); regles++; } catch (e) { /* déjà présente */ }
        continue;
      }
      if (!document.getElementById(`rv-n-${i}`)?.checked) continue;
      await sbInsert('compta_budget_lignes', {
        mois: _buMois, annee: 2026, type: document.getElementById(`rv-nt-${i}`).value,
        categorie: document.getElementById(`rv-nc-${i}`).value.trim() || 'Perso',
        banque: _rv.releve.banque, detail: o.label, montant: o.montant, date: o.date, coche: true,
      });
      crees++;
    }
    document.querySelector('.modal-bg')?.remove();
    toast(`${pointes} ligne(s) pointée(s), ${montants} montant(s) corrigé(s), ${crees} ajoutée(s)${regles ? `, ${regles} opération(s) ignorée(s) à l'avenir` : ''}`, 'ok');
    await renderBudget();
  } catch (e) { toast('Erreur : ' + e.message, 'err'); }
}

if (typeof module !== 'undefined') module.exports = { parseReleveCA, parseReleveQonto, parseReleve, parseReleveCsv, _rvProposer };
