// Plateforme de formation eRiparto — application cliente (sans framework, sans compilation)
const main = document.getElementById('contenu');
const nav = document.getElementById('nav');
const annonce = document.getElementById('annonce');
const state = { me: null };

// ------------------------------------------------------------ utilitaires
// replaceChildren ignore les valeurs vides et aplatit les listes (contenus conditionnels)
const nativeReplace = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) { return nativeReplace.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false)); };
function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v; // via CSSOM : compatible avec la politique CSP stricte
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'html') n.innerHTML = v; // réservé aux contenus statiques de l'application
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
async function api(url, body) {
  const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'formation-eriparto' }, body: JSON.stringify(body) };
  const r = await fetch(url, { credentials: 'same-origin', ...opts });
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text();
  if (!r.ok) { const e = new Error(data?.erreur || 'Erreur'); e.status = r.status; throw e; }
  return data;
}
function say(msg) { annonce.textContent = ''; setTimeout(() => { annonce.textContent = msg; }, 50); }
function render(title, ...nodes) {
  document.title = `${title} · Formation eRiparto`;
  main.replaceChildren(...nodes);
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
function alerte(type, txt) { return el('div', { class: `alerte ${type}`, role: type === 'erreur' ? 'alert' : 'status' }, txt); }
function fmtDate(iso, withTime = false) {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') || iso.includes(' ') ? iso.replace(' ', 'T') + (iso.endsWith('Z') || iso.includes('+') ? '' : 'Z') : iso + 'T00:00:00');
  return d.toLocaleDateString('fr-FR', withTime ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtMin(sec) { return `${Math.round(sec / 60)} min`; }
function progressBar(pct, label) { return el('div', { class: 'progress', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': label || 'Progression' }, el('span', { style: `width:${pct}%` })); }
function statusBadge(s) {
  if (s.complete) return el('span', { class: 'badge ok' }, 'Terminée');
  if (s.started) return el('span', { class: 'badge cours' }, 'En cours');
  return el('span', { class: 'badge' }, 'À venir');
}
function joursRestants(echeance) {
  if (!echeance) return null;
  const d = Math.ceil((new Date(echeance + 'T23:59:59') - new Date()) / 86400000);
  return Math.max(0, d);
}
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }

// ------------------------------------------------------------ navigation
function setNav() {
  const me = state.me?.user;
  const here = location.hash || '#/';
  const link = (href, txt) => el('a', { href, 'aria-current': here === href ? 'page' : null }, txt);
  const items = [];
  if (!me) items.push(link('#/connexion', 'Connexion'), link('#/inscription', 'Inscription'));
  else if (me.role === 'formateur') items.push(link('#/formateur', 'Suivi'), link('#/formateur/questions', 'Questions'), link('#/formateur/codes', 'Sessions et codes'), link('#/compte', 'Mon compte'));
  else items.push(link('#/', 'Mon parcours'), link('#/questions', 'Mes questions'), link('#/compte', 'Mon compte'));
  if (me) items.push(el('span', { class: 'who' }, me.nom), el('button', { type: 'button', onclick: logout }, 'Se déconnecter'));
  nav.replaceChildren(...items);
}
async function logout() { await api('/api/deconnexion', {}); state.me = null; location.hash = '#/connexion'; }
async function loadMe() { try { state.me = await api('/api/moi'); } catch (e) { if (e.status === 401) state.me = null; else throw e; } }

const routes = [
  [/^#\/connexion$/, viewLogin, 'public'],
  [/^#\/inscription$/, viewRegister, 'public'],
  [/^#\/compte$/, viewAccount, 'any'],
  [/^#\/?$/, viewHome, 'apprenant'],
  [/^#\/sequence\/([\w-]+)$/, viewSequence, 'apprenant'],
  [/^#\/evaluation\/(pretest|final)$/, viewEvaluation, 'apprenant'],
  [/^#\/questions$/, viewMyQuestions, 'apprenant'],
  [/^#\/satisfaction$/, viewSatisfaction, 'apprenant'],
  [/^#\/attestation$/, viewCertificate, 'apprenant'],
  [/^#\/formateur$/, viewTrainer, 'formateur'],
  [/^#\/formateur\/apprenant\/(\d+)$/, viewTrainerLearner, 'formateur'],
  [/^#\/formateur\/questions$/, viewTrainerQuestions, 'formateur'],
  [/^#\/formateur\/codes$/, viewTrainerCodes, 'formateur'],
];
let leaving = null;
async function router() {
  if (leaving) { try { await leaving(); } catch {} leaving = null; }
  const hash = location.hash || '#/';
  const me = state.me?.user;
  for (const [re, fn, who] of routes) {
    const m = re.exec(hash);
    if (!m) continue;
    if (who !== 'public' && !me) { location.hash = '#/connexion'; return; }
    if (who === 'public' && me) { location.hash = me.role === 'formateur' ? '#/formateur' : '#/'; return; }
    if (who === 'apprenant' && me.role === 'formateur') { location.hash = '#/formateur'; return; }
    if (who === 'formateur' && me.role !== 'formateur') { location.hash = '#/'; return; }
    setNav();
    try { await fn(...m.slice(1)); } catch (e) { render('Erreur', alerte('erreur', e.message)); }
    return;
  }
  render('Page introuvable', el('h1', {}, 'Page introuvable'), el('p', {}, el('a', { href: '#/' }, 'Retour à l’accueil')));
}
window.addEventListener('hashchange', router);

// ------------------------------------------------------------ connexion et inscription
function viewLogin() {
  const err = el('div');
  const form = el('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.replaceChildren();
    try { await api('/api/connexion', formData(form)); await loadMe(); location.hash = state.me.user.role === 'formateur' ? '#/formateur' : '#/'; }
    catch (x) { err.replaceChildren(alerte('erreur', x.message)); }
  } },
    el('h1', {}, 'Se connecter'),
    el('p', { class: 'muted' }, 'Formation à la borne SAIEGADCE1 et à la plateforme eRiparto.'),
    err,
    el('div', { class: 'field' }, el('label', { for: 'email' }, 'Adresse e-mail'), el('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'username', required: true })),
    el('div', { class: 'field' }, el('label', { for: 'pw' }, 'Mot de passe'), el('input', { id: 'pw', name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    el('button', { class: 'btn', type: 'submit' }, 'Se connecter'),
    el('p', { class: 'small muted', style: 'margin-top:14px' }, 'Première visite ? ', el('a', { href: '#/inscription' }, 'Inscrivez-vous avec le code remis par votre formateur.')));
  render('Connexion', el('div', { class: 'auth' }, form));
}

function viewRegister() {
  const err = el('div');
  const hab = el('div', { class: 'field' }, el('label', { for: 'hab' }, 'Numéro d’habilitation électrique ', el('span', { class: 'muted' }, '(techniciens : obligatoire)')), el('input', { id: 'hab', name: 'habilitation', type: 'text' }));
  const form = el('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.replaceChildren();
    const d = formData(form);
    if (d.password !== d.password2) { err.replaceChildren(alerte('erreur', 'Les deux mots de passe sont différents.')); return; }
    try { await api('/api/inscription', d); await loadMe(); location.hash = '#/'; say('Inscription réussie'); }
    catch (x) { err.replaceChildren(alerte('erreur', x.message)); }
  } },
    el('h1', {}, 'S’inscrire'),
    el('p', { class: 'muted' }, 'Le code d’inscription vous est remis par votre formateur. Il indique votre parcours et votre direction de distribution.'),
    err,
    el('div', { class: 'field' }, el('label', { for: 'code' }, 'Code d’inscription'), el('input', { id: 'code', name: 'code', type: 'text', autocomplete: 'off', required: true, placeholder: 'AG-XXXXXX', 'aria-describedby': 'code-h' }), el('div', { id: 'code-h', class: 'hint' }, 'AG : agents d’agence · AD : administrateurs DD · TE : techniciens')),
    el('div', { class: 'field' }, el('label', { for: 'nom' }, 'Nom et prénom'), el('input', { id: 'nom', name: 'nom', type: 'text', autocomplete: 'name', required: true })),
    el('div', { class: 'field' }, el('label', { for: 'email' }, 'Adresse e-mail professionnelle'), el('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true })),
    el('div', { class: 'field' }, el('label', { for: 'agence' }, 'Agence ou service'), el('input', { id: 'agence', name: 'agence', type: 'text', placeholder: 'Ex. Agence Hadjout (472)' })),
    hab,
    el('div', { class: 'field' }, el('label', { for: 'pw' }, 'Mot de passe'), el('input', { id: 'pw', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 10, 'aria-describedby': 'pw-h' }), el('div', { id: 'pw-h', class: 'hint' }, 'Au moins 10 caractères.')),
    el('div', { class: 'field' }, el('label', { for: 'pw2' }, 'Confirmer le mot de passe'), el('input', { id: 'pw2', name: 'password2', type: 'password', autocomplete: 'new-password', required: true })),
    el('button', { class: 'btn', type: 'submit' }, 'Créer mon compte'),
    el('p', { class: 'small muted', style: 'margin-top:14px' }, 'Vos données servent uniquement au suivi de la formation (loi n° 18-07 modifiée et complétée). ', el('a', { href: '#/connexion' }, 'J’ai déjà un compte')));
  render('Inscription', el('div', { class: 'auth' }, form));
}

function viewAccount() {
  const u = state.me.user;
  const err = el('div');
  const form = el('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { await api('/api/mot-de-passe', formData(form)); form.reset(); err.replaceChildren(alerte('succes', 'Mot de passe modifié.')); }
    catch (x) { err.replaceChildren(alerte('erreur', x.message)); }
  } },
    el('h2', {}, 'Changer de mot de passe'), err,
    el('div', { class: 'field' }, el('label', { for: 'a' }, 'Mot de passe actuel'), el('input', { id: 'a', name: 'actuel', type: 'password', autocomplete: 'current-password', required: true })),
    el('div', { class: 'field' }, el('label', { for: 'n' }, 'Nouveau mot de passe (10 caractères minimum)'), el('input', { id: 'n', name: 'nouveau', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 })),
    el('button', { class: 'btn', type: 'submit' }, 'Enregistrer'));
  const infos = el('div', { class: 'card' }, el('h1', {}, 'Mon compte'),
    el('p', {}, el('strong', {}, u.nom), el('br'), u.email),
    u.role === 'apprenant' ? el('p', { class: 'muted' }, `Parcours ${state.me.parcours.titre} · ${u.dd || ''}${u.agence ? ' · ' + u.agence : ''}`) : el('p', { class: 'muted' }, 'Formateur'));
  const nodes = [infos, form];
  if (u.role === 'formateur') {
    const err2 = el('div');
    const f2 = el('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try { await api('/api/formateur/formateurs', formData(f2)); f2.reset(); err2.replaceChildren(alerte('succes', 'Compte formateur créé.')); }
      catch (x) { err2.replaceChildren(alerte('erreur', x.message)); }
    } }, el('h2', {}, 'Ajouter un formateur'), err2,
      el('div', { class: 'field' }, el('label', { for: 'fn' }, 'Nom'), el('input', { id: 'fn', name: 'nom', type: 'text', required: true })),
      el('div', { class: 'field' }, el('label', { for: 'fe' }, 'E-mail'), el('input', { id: 'fe', name: 'email', type: 'email', required: true })),
      el('div', { class: 'field' }, el('label', { for: 'fp' }, 'Mot de passe provisoire (10 caractères minimum)'), el('input', { id: 'fp', name: 'password', type: 'text', required: true, minlength: 10 })),
      el('button', { class: 'btn', type: 'submit' }, 'Créer le compte'));
    nodes.push(f2);
  }
  render('Mon compte', el('div', { style: 'max-width:640px' }, ...nodes));
}

// ------------------------------------------------------------ apprenant : accueil
async function viewHome() {
  await loadMe();
  const { parcours: p, resume: r, user: u } = state.me;
  const jr = joursRestants(u.echeance);
  const seqItems = p.sequences.map((s, i) => {
    const st = r.sequences[i];
    const cls = st.complete ? 'termine' : st.started ? 'cours' : '';
    return el('li', { class: `seq-item ${cls}` },
      el('span', { class: 'seq-num', 'aria-hidden': 'true' }, st.complete ? '✓' : s.numero),
      el('div', {}, el('h3', {}, el('a', { href: `#/sequence/${s.id}` }, `${p.id === 'agent' ? `Séquence ${s.numero} · ` : ''}${s.titre}`)),
        el('div', { class: 'small muted' }, `${s.duree} · ${s.videos.length} vidéo${s.videos.length > 1 ? 's' : ''} · exercice · ${s.quiz.length} questions`),
        el('div', { style: 'margin-top:6px;max-width:320px' }, progressBar(st.pct, `Progression de la séquence ${s.numero}`))),
      statusBadge(st));
  });
  const ev = p.evaluation;
  const preCard = el('div', { class: 'card' }, el('span', { class: 'kicker' }, 'Avant de commencer'), el('h3', {}, 'Pré-test'),
    el('p', { class: 'small' }, `${ev.pretest.nombre} questions, non noté : il mesure votre niveau de départ.`),
    r.pretest ? el('p', {}, el('span', { class: 'badge info' }, `Fait · ${r.pretest.score} %`)) : el('a', { class: 'btn secondaire', href: '#/evaluation/pretest' }, 'Passer le pré-test'));
  const finalBtn = r.passedFinal ? el('span', { class: 'badge ok' }, `Réussi · ${r.meilleurScore} %`)
    : !r.finalOuvert ? el('span', { class: 'small muted' }, 'S’ouvre quand toutes les séquences sont terminées.')
    : r.tentativesRestantes <= 0 ? el('span', { class: 'small muted' }, 'Tentatives épuisées : contactez votre formateur.')
    : el('a', { class: 'btn jaune', href: '#/evaluation/final' }, r.finalEnCours ? 'Reprendre le QCM' : 'Passer le QCM final');
  const finalCard = el('div', { class: 'card' }, el('span', { class: 'kicker' }, 'Évaluation'), el('h3', {}, 'QCM final'),
    el('p', { class: 'small' }, `${ev.final.nombre} questions en ${ev.final.dureeMinutes} min, seuil de réussite ${ev.final.seuil} %, ${ev.final.tentatives} tentatives.`),
    r.finals.length && !r.passedFinal ? el('p', { class: 'small' }, `Meilleur score : ${r.meilleurScore} % · tentatives restantes : ${r.tentativesRestantes}`) : null, finalBtn);
  const cards = [preCard, finalCard];
  if (p.pratique) cards.push(el('div', { class: 'card' }, el('span', { class: 'kicker' }, 'En présentiel'), el('h3', {}, p.pratique.titre),
    el('p', { class: 'small' }, `Évaluée par le formateur sur la borne de démonstration, seuil ${p.pratique.seuil} %.`),
    r.pratique ? el('span', { class: `badge ${r.pratique.passed ? 'ok' : 'ko'}` }, `${r.pratique.passed ? 'Réussie' : 'Non validée'} · ${r.pratique.score} %`) : el('span', { class: 'badge' }, 'À venir')));
  cards.push(el('div', { class: 'card' }, el('span', { class: 'kicker' }, 'Fin de parcours'), el('h3', {}, 'Avis et attestation'),
    el('p', { class: 'small' }, 'Donnez votre avis sur la formation, puis imprimez votre attestation une fois le parcours réussi.'),
    el('div', { class: 'row' }, el('a', { class: 'btn secondaire petit', href: '#/satisfaction' }, r.satisfaction ? 'Avis donné ✓' : 'Donner mon avis'),
      r.termine ? el('a', { class: 'btn petit', href: '#/attestation' }, 'Mon attestation') : null)));
  const hero = el('section', { class: 'hero', 'aria-labelledby': 'h-parcours' },
    el('span', { class: 'kicker' }, `Mon parcours · ${u.agence || u.dd || ''}`),
    el('h1', { id: 'h-parcours' }, `${p.titre} : ${p.sousTitre.charAt(0).toLowerCase()}${p.sousTitre.slice(1)}`),
    el('p', {}, p.modalite + '.'),
    progressBar(r.pct, 'Progression du parcours'),
    el('div', { class: 'hero-stats' },
      el('div', {}, el('strong', {}, `${r.pct} %`), el('span', {}, 'progression')),
      el('div', {}, el('strong', {}, `${r.sequences.filter((s) => s.complete).length} / ${r.sequences.length}`), el('span', {}, p.id === 'agent' ? 'séquences terminées' : 'journées terminées')),
      jr != null ? el('div', {}, el('strong', {}, `${jr} j`), el('span', {}, `restants (échéance ${fmtDate(u.echeance)})`)) : null));
  const unanswered = state.me.messages.filter((m) => m.reponse && m.answered_at).length;
  render('Mon parcours', hero,
    r.termine ? alerte('succes', 'Félicitations : vous avez réussi votre parcours. Votre attestation est disponible.') : null,
    el('div', { class: 'layout' },
      el('section', { 'aria-labelledby': 'h-seq' }, el('h2', { id: 'h-seq' }, p.id === 'agent' ? 'Les cinq séquences' : 'Les trois journées'), el('ol', { class: 'seq-list', role: 'list' }, seqItems)),
      el('aside', { class: 'side grid eval-cards', 'aria-label': 'Évaluations' }, ...cards)),
    unanswered ? el('p', { class: 'small', style: 'margin-top:16px' }, el('a', { href: '#/questions' }, `Vous avez ${unanswered} réponse${unanswered > 1 ? 's' : ''} de votre formateur.`)) : null);
}

// ------------------------------------------------------------ apprenant : séquence
async function viewSequence(id) {
  await loadMe();
  const { parcours: p, videos, progression: prog, config } = state.me;
  const s = p.sequences.find((x) => x.id === id);
  if (!s) throw new Error('Séquence introuvable');
  const idx = p.sequences.indexOf(s);
  api('/api/sequence/ouvrir', { sequence: s.id }).catch(() => {});

  // --- lecteur vidéo
  let current = s.videos.find((v) => prog[`video:${s.id}:${v}`]?.status !== 'termine') || s.videos[0];
  const playerBox = el('div');
  const tabs = el('div', { class: 'video-tabs', role: 'group', 'aria-label': 'Vidéos de la séquence' });
  const vInfo = el('p', { class: 'small muted' });
  let tracker = null;
  function drawTabs() {
    tabs.replaceChildren(...s.videos.map((v, i) => {
      const done = state.me.progression[`video:${s.id}:${v}`]?.status === 'termine';
      return el('button', { type: 'button', 'aria-pressed': String(v === current), onclick: () => { current = v; loadVideo(); drawTabs(); } },
        done ? el('span', { class: 'tick', 'aria-label': 'vue' }, '✓') : null, `${i + 1}. ${videos[v].titre}`, el('span', { class: 'muted' }, ` · ${fmtMin(videos[v].duree)}`));
    }));
  }
  async function flush() { if (tracker) await tracker.flush(); }
  function loadVideo() {
    if (tracker) tracker.flush();
    const v = videos[current];
    vInfo.textContent = `${current} · ${v.titre} · ${fmtMin(v.duree)} · vidéo sous-titrée. Elle est comptée comme vue à 90 %.`;
    if (!v.disponible) { playerBox.replaceChildren(el('div', { class: 'video-missing' }, el('div', {}, el('p', {}, el('strong', {}, 'Vidéo non installée sur ce serveur.')), el('p', { class: 'small' }, 'L’administrateur de la plateforme doit copier les vidéos dans le dossier media (voir le guide d’installation).')))); tracker = null; return; }
    const video = el('video', { controls: true, preload: 'metadata', playsinline: true, 'aria-label': v.titre },
      el('source', { src: `/media/${v.fichier}.mp4?t=${v.jeton}`, type: 'video/mp4; codecs="avc1.640028, mp4a.40.2"' }),
      v.webm ? el('source', { src: `/media/${v.fichier}.webm?t=${v.jeton}`, type: 'video/webm; codecs="vp9, opus"' }) : null,
      el('track', { kind: 'captions', src: `/media/${v.fichier}.vtt?t=${v.jeton}`, srclang: 'fr', label: 'Français', default: true }));
    playerBox.replaceChildren(el('div', { class: 'video-wrap' }, video));
    // si la vidéo ne se charge pas, on cherche pourquoi et on l'affiche clairement
    let diagnosed = false;
    const diagnose = async () => {
      if (diagnosed || video.readyState > 0) return;
      diagnosed = true;
      const url = `/media/${v.fichier}.mp4?t=${v.jeton}`;
      let cause = '', detail = '';
      try {
        const r = await fetch(url, { credentials: 'same-origin', headers: { Range: 'bytes=0-11' }, cache: 'no-store' });
        const type = r.headers.get('content-type') || '?';
        const head = new Uint8Array(await r.arrayBuffer()).slice(0, 12);
        const sig = String.fromCharCode(...head.slice(4, 8));
        detail = `HTTP ${r.status} · ${type} · ${sig === 'ftyp' ? 'fichier vidéo reçu' : 'pas un fichier vidéo'}`;
        if (r.status === 401) cause = 'Votre session a expiré (le serveur a redémarré). Déconnectez-vous puis reconnectez-vous.';
        else if (r.status === 404) cause = 'La vidéo est absente du serveur. Prévenez l’administrateur de la plateforme.';
        else if (sig !== 'ftyp') cause = 'Le réseau de votre poste (pare-feu ou proxy de l’entreprise) bloque ou remplace les fichiers vidéo. Essayez depuis un autre réseau (par exemple le partage de connexion d’un téléphone) ou demandez au service informatique d’autoriser formation-eriparto.onrender.com.';
        else cause = 'Le serveur envoie bien la vidéo, mais votre navigateur ne sait pas la lire. Mettez le navigateur à jour ou essayez Chrome.';
      } catch (e) {
        cause = 'La vidéo n’a pas pu être téléchargée : le réseau de votre poste bloque probablement les fichiers vidéo. Essayez depuis un autre réseau.';
        detail = String(e && e.message || e);
      }
      playerBox.replaceChildren(el('div', { class: 'video-missing' }, el('div', {},
        el('p', {}, el('strong', {}, 'Cette vidéo ne peut pas être lue sur ce poste.')),
        el('p', {}, cause),
        el('p', { class: 'small' }, 'Vous pouvez aussi ', el('a', { href: url, download: '' }, 'télécharger la vidéo'), '. Diagnostic : ', detail))));
      tracker = null;
    };
    video.querySelector('source:last-of-type').addEventListener('error', diagnose);
    video.addEventListener('error', diagnose);
    setTimeout(() => { if (video.isConnected && video.readyState === 0) diagnose(); }, 20000);
    tracker = trackVideo(video, s.id, current, v.duree, state.me.progression[`video:${s.id}:${current}`]);
    tracker.onComplete = () => { state.me.progression[`video:${s.id}:${current}`] = { status: 'termine' }; drawTabs(); updateDone(); say('Vidéo terminée'); };
  }
  leaving = flush;

  // --- exercice
  const ex = s.exercice;
  const exProg = prog[`exercice:${s.id}`];
  const exMsg = el('div');
  const exForm = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    const etapes = ex.etapes.map((_, i) => exForm.querySelector(`#et-${i}`).checked);
    const preuve = exForm.querySelector('#preuve').value;
    try {
      const r = await api('/api/exercice', { sequence: s.id, etapes, preuve });
      state.me.progression[`exercice:${s.id}`] = { status: r.termine ? 'termine' : 'en_cours' };
      exMsg.replaceChildren(r.termine ? alerte('succes', 'Exercice validé.') : alerte('info', 'Progression enregistrée. Cochez toutes les étapes et complétez votre réponse pour valider l’exercice.'));
      updateDone();
    } catch (x) { exMsg.replaceChildren(alerte('erreur', x.message)); }
  } },
    el('p', {}, ex.contexte),
    ex.environnementTest ? (config.testEnvUrl
      ? el('p', {}, el('a', { class: 'btn secondaire petit', href: config.testEnvUrl, target: '_blank', rel: 'noopener' }, 'Ouvrir l’environnement de test eRiparto ↗'))
      : el('p', { class: 'small muted' }, 'L’adresse de l’environnement de test vous est communiquée par votre formateur.')) : null,
    el('ol', { class: 'etapes' }, ex.etapes.map((et, i) => el('li', {},
      el('input', { type: 'checkbox', id: `et-${i}`, checked: exProg?.data?.etapes?.[i] || null }),
      el('label', { for: `et-${i}` }, el('strong', {}, `${i + 1} · ${et.titre}`), et.detail)))),
    el('div', { class: 'field' }, el('label', { for: 'preuve' }, ex.preuve), el('textarea', { id: 'preuve', required: true }, exProg?.data?.preuve || '')),
    exMsg,
    el('button', { class: 'btn', type: 'submit' }, 'Enregistrer l’exercice'));

  // --- mini-quiz
  const quiz = state.me.quiz[s.id].map((qq, qi) => {
    const prev = prog[`quiz:${s.id}:${qq.id}`];
    const fb = el('div', { class: 'feedback', 'aria-live': 'polite' });
    const fs = el('fieldset', {}, el('legend', {}, `Question ${qi + 1} · ${qq.enonce}`),
      el('div', { class: 'choix' }, qq.choix.map((c, i) => el('label', {}, el('input', { type: 'radio', name: `q-${qq.id}`, value: i, checked: prev?.data?.choix === i || null, disabled: prev ? true : null }), c))),
      fb,
      prev ? null : el('button', { type: 'button', class: 'btn petit', style: 'margin-top:10px', onclick: async (e) => {
        const chosen = fs.querySelector('input:checked');
        if (!chosen) { fb.replaceChildren(alerte('erreur', 'Choisissez une réponse.')); return; }
        const r = await api('/api/quiz', { sequence: s.id, question: qq.id, choix: Number(chosen.value) });
        showCorrection(fs, r, Number(chosen.value), fb);
        e.target.remove();
        state.me.progression[`quiz:${s.id}:${qq.id}`] = { status: 'repondu', value: r.correct ? 1 : 0 };
        updateDone();
      } }, 'Valider ma réponse'));
    if (prev) fb.append(el('span', { class: `badge ${prev.value === 1 ? 'ok' : 'ko'}` }, prev.value === 1 ? 'Bonne réponse' : 'Réponse incorrecte'));
    return fs;
  });

  // --- question au formateur
  const askMsg = el('div');
  const ask = el('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('/api/messages', { sequence: s.id, texte: ask.querySelector('textarea').value }); ask.reset(); askMsg.replaceChildren(alerte('succes', 'Question envoyée. La réponse apparaîtra dans « Mes questions ».')); }
    catch (x) { askMsg.replaceChildren(alerte('erreur', x.message)); }
  } }, el('label', { for: 'ask' }, 'Une question sur cette séquence ?'), el('textarea', { id: 'ask', required: true, minlength: 5 }), askMsg, el('button', { class: 'btn secondaire petit', type: 'submit', style: 'margin-top:8px' }, 'Envoyer au formateur'));

  const doneBox = el('div');
  function updateDone() {
    const pr = state.me.progression;
    const vDone = s.videos.filter((v) => pr[`video:${s.id}:${v}`]?.status === 'termine').length;
    const eDone = pr[`exercice:${s.id}`]?.status === 'termine';
    const qDone = s.quiz.filter((x) => pr[`quiz:${s.id}:${x}`]).length;
    const all = vDone === s.videos.length && eDone && qDone === s.quiz.length;
    const next = p.sequences[idx + 1];
    doneBox.replaceChildren(el('h3', {}, 'Pour terminer la séquence'),
      el('ul', { class: 'small' },
        el('li', {}, `${vDone === s.videos.length ? '✓' : '○'} Vidéos vues : ${vDone} / ${s.videos.length}`),
        el('li', {}, `${eDone ? '✓' : '○'} Exercice validé`),
        el('li', {}, `${qDone === s.quiz.length ? '✓' : '○'} Questions de contrôle : ${qDone} / ${s.quiz.length}`)),
      all ? el('p', {}, el('span', { class: 'badge ok' }, 'Séquence terminée')) : null,
      all ? (next ? el('a', { class: 'btn petit', href: `#/sequence/${next.id}` }, 'Séquence suivante') : el('a', { class: 'btn jaune petit', href: '#/' }, 'Retour au parcours')) : null);
  }

  render(s.titre,
    el('nav', { 'aria-label': 'Fil d’Ariane', class: 'small', style: 'margin-bottom:8px' }, el('a', { href: '#/' }, 'Mon parcours'), ' › ', p.id === 'agent' ? `Séquence ${s.numero}` : `Jour ${s.numero}`),
    el('span', { class: 'kicker' }, `${p.titre} · ${p.id === 'agent' ? 'Séquence' : 'Jour'} ${s.numero} · ${s.duree}`),
    el('h1', {}, s.titre.replace(/^Jour \d · /, '')),
    el('div', { class: 'layout' },
      el('div', {},
        el('section', { 'aria-labelledby': 'h-vid' }, el('h2', { id: 'h-vid', class: 'sr-only' }, 'Vidéos'), playerBox, vInfo, tabs),
        el('section', { class: 'card', 'aria-labelledby': 'h-pts' }, el('h2', { id: 'h-pts' }, 'Points clés'), el('ul', { class: 'points' }, s.pointsCles.map((t) => el('li', {}, t)))),
        s.evolutions.length ? el('section', { class: 'card evolutions', 'aria-labelledby': 'h-evo' }, el('h3', { id: 'h-evo' }, 'Évolutions prévues (phase 1)'),
          el('p', { class: 'small muted' }, 'Ces fonctions sont en cours de développement. Elles ne sont pas encore disponibles et seront présentées en détail après la recette.'),
          el('ul', { class: 'points' }, s.evolutions.map((t) => el('li', {}, t)))) : null,
        el('section', { class: 'card', 'aria-labelledby': 'h-ex' }, el('span', { class: 'kicker' }, ex.environnementTest ? 'S’exercer sur l’environnement de test' : 'Exercice guidé'), el('h2', { id: 'h-ex' }, ex.titre), exForm),
        el('section', { class: 'card', 'aria-labelledby': 'h-q' }, el('span', { class: 'kicker' }, 'Vérifier ses acquis'), el('h2', { id: 'h-q' }, 'Questions de contrôle'), quiz)),
      el('aside', { class: 'side grid' },
        el('div', { class: 'card' }, el('h3', {}, 'Objectifs'), el('ul', {}, s.objectifs.map((o) => el('li', {}, o)))),
        el('div', { class: 'card' }, doneBox),
        el('div', { class: 'card' }, ask))));
  drawTabs(); loadVideo(); updateDone();
}

function showCorrection(fs, r, chosen, fb) {
  const labels = fs.querySelectorAll('.choix label');
  labels.forEach((l, i) => { l.querySelector('input').disabled = true; if (i === r.bonneReponse) l.classList.add('juste'); else if (i === chosen) l.classList.add('faux'); });
  fb.replaceChildren(el('span', { class: `badge ${r.correct ? 'ok' : 'ko'}` }, r.correct ? 'Bonne réponse' : 'Réponse incorrecte'), ' ', r.explication);
}

// suivi du visionnage : on compte les secondes réellement vues (avancer dans la vidéo ne suffit pas)
function trackVideo(video, sequence, code, duree, prev) {
  const seen = new Set();
  let last = 0, sent = 0, done = prev?.status === 'termine';
  const t = { onComplete: null };
  video.addEventListener('loadedmetadata', () => { const pos = prev?.data?.position; if (pos && pos < video.duration - 5) video.currentTime = pos; });
  video.addEventListener('timeupdate', () => {
    const s = Math.floor(video.currentTime);
    if (!video.seeking && !video.paused) seen.add(s);
    if (Date.now() - last > 15000) { last = Date.now(); t.flush(); }
  });
  video.addEventListener('pause', () => t.flush());
  video.addEventListener('ended', () => t.flush());
  t.flush = async () => {
    const total = video.duration || duree;
    const already = prev?.value || 0;
    const pct = Math.min(1, already + seen.size / total);
    if (seen.size === sent && !video.ended) return;
    sent = seen.size;
    try {
      const r = await api('/api/video', { sequence, video: code, pct, position: video.currentTime });
      if (r.termine && !done) { done = true; t.onComplete?.(); }
    } catch {}
  };
  return t;
}

// ------------------------------------------------------------ apprenant : évaluations
async function viewEvaluation(kind) {
  await loadMe();
  const p = state.me.parcours;
  const conf = p.evaluation[kind];
  const titre = kind === 'final' ? 'QCM final' : 'Pré-test';
  const start = el('button', { class: 'btn jaune', type: 'button' }, kind === 'final' ? 'Commencer le QCM' : 'Commencer le pré-test');
  const err = el('div');
  render(titre, el('div', { class: 'card', style: 'max-width:720px' },
    el('span', { class: 'kicker' }, p.titre), el('h1', {}, titre),
    kind === 'final'
      ? el('ul', {}, el('li', {}, `${conf.nombre} questions tirées au sort, ${conf.dureeMinutes} minutes.`), el('li', {}, `Seuil de réussite : ${conf.seuil} %. ${conf.tentatives} tentatives au total.`), el('li', {}, 'Vos réponses sont enregistrées au fil de l’eau : en cas de coupure, reprenez le QCM, le temps continue de courir.'), el('li', {}, 'À la fin du temps, le QCM est remis automatiquement.'))
      : el('p', {}, `${conf.nombre} questions pour mesurer votre niveau de départ. Ce test n’est pas noté ; la correction s’affiche à la fin.`),
    err, start));
  start.addEventListener('click', async () => {
    start.disabled = true;
    try { runAttempt(await api('/api/evaluation/demarrer', { type: kind }), titre, p); }
    catch (x) { err.replaceChildren(alerte('erreur', x.message)); start.disabled = false; }
  });
}

function runAttempt(att, titre, p) {
  const answers = { ...att.answers };
  const qnav = el('div', { class: 'qnav', 'aria-label': 'Questions' });
  const clock = el('strong', { 'aria-live': 'off' }, '');
  let timer = null, finished = false;
  const fieldsets = att.questions.map((qq, i) => el('fieldset', { id: `qq-${i + 1}` }, el('legend', {}, `Question ${i + 1} sur ${att.questions.length}`),
    el('p', { style: 'font-weight:700;color:var(--nuit)' }, qq.enonce),
    el('div', { class: 'choix' }, qq.choix.map((c, ci) => el('label', {},
      el('input', { type: 'radio', name: qq.id, value: ci, checked: answers[qq.id] === ci || null, onchange: () => { answers[qq.id] = ci; drawNav(); save(); } }), `${String.fromCharCode(65 + ci)} · ${c}`)))));
  function drawNav() { qnav.replaceChildren(...att.questions.map((qq, i) => el('a', { href: `#qq-${i + 1}`, class: answers[qq.id] != null ? 'fait' : null, onclick: (e) => { e.preventDefault(); document.getElementById(`qq-${i + 1}`).scrollIntoView({ behavior: 'smooth', block: 'start' }); document.querySelector(`#qq-${i + 1} input`)?.focus(); }, 'aria-label': `Question ${i + 1}${answers[qq.id] != null ? ', répondue' : ''}` }, i + 1))); }
  let saveT = null;
  function save() { clearTimeout(saveT); saveT = setTimeout(() => api('/api/evaluation/sauvegarder', { id: att.id, reponses: answers }).catch(() => {}), 600); }
  async function submit(auto) {
    if (finished) return;
    const missing = att.questions.filter((qq) => answers[qq.id] == null).length;
    if (!auto && missing && !confirmInline(missing)) return;
    finished = true; clearInterval(timer); leaving = null;
    try { showResult(await api('/api/evaluation/terminer', { id: att.id, reponses: answers }), att.type, titre, p); }
    catch (x) { render(titre, alerte('erreur', x.message)); }
  }
  let confirmArmed = false;
  const confirmBox = el('div');
  function confirmInline(missing) {
    if (confirmArmed) return true;
    confirmArmed = true;
    confirmBox.replaceChildren(alerte('info', `${missing} question${missing > 1 ? 's' : ''} sans réponse. Cliquez à nouveau sur « Terminer » pour remettre quand même.`));
    return false;
  }
  if (att.deadline) {
    const end = Date.parse(att.deadline);
    let warned = false;
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      clock.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      if (!warned && left < 5 * 60000) { warned = true; say('Il reste 5 minutes.'); }
      if (left <= 0) submit(true);
    };
    tick(); timer = setInterval(tick, 1000);
  }
  leaving = async () => { clearInterval(timer); await api('/api/evaluation/sauvegarder', { id: att.id, reponses: answers }).catch(() => {}); };
  drawNav();
  render(titre,
    el('div', { class: 'timer' }, el('div', {}, el('div', { class: 'small' }, titre + (att.reprise ? ' · reprise' : '')), att.deadline ? el('span', {}, 'Temps restant ', clock) : null), qnav),
    el('h1', { class: 'sr-only' }, titre),
    el('form', { onsubmit: (e) => { e.preventDefault(); submit(false); } }, fieldsets, confirmBox, el('button', { class: 'btn jaune', type: 'submit' }, 'Terminer et remettre')));
}

function showResult(r, kind, titre, p) {
  const nodes = [el('span', { class: 'kicker' }, p.titre), el('h1', {}, `${titre} : résultat`),
    el('p', {}, el('span', { class: 'score-big' }, `${r.score} %`), el('span', { class: 'muted' }, `  ${r.ok} bonnes réponses sur ${r.total}`))];
  if (kind === 'final') {
    nodes.push(r.passed ? alerte('succes', `Réussi : le seuil de ${r.seuil} % est atteint.`) : alerte('erreur', `Le seuil de ${r.seuil} % n’est pas atteint. Revoyez les thèmes ci-dessous avant une nouvelle tentative.`));
    nodes.push(el('div', { class: 'table-wrap' }, el('table', {}, el('caption', {}, 'Résultat par thème'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Thème'), el('th', { scope: 'col', class: 'num' }, 'Bonnes réponses'))),
      el('tbody', {}, Object.entries(r.parTheme).map(([t, v]) => el('tr', {}, el('td', {}, t), el('td', { class: 'num' }, `${v.ok} / ${v.total}`)))))));
  } else {
    nodes.push(el('h2', { style: 'margin-top:20px' }, 'Correction'));
    for (const c of r.corrections) {
      nodes.push(el('div', { class: 'message' }, el('p', { style: 'font-weight:700;color:var(--nuit)' }, c.enonce),
        el('p', {}, el('span', { class: `badge ${c.donnee === c.bonne ? 'ok' : 'ko'}` }, c.donnee === c.bonne ? 'Juste' : c.donnee == null ? 'Sans réponse' : 'Faux'), ' Bonne réponse : ', el('strong', {}, c.choix[c.bonne])),
        el('p', { class: 'small muted' }, c.explication)));
    }
  }
  nodes.push(el('p', { style: 'margin-top:16px' }, el('a', { class: 'btn', href: '#/' }, 'Retour au parcours')));
  render(`${titre} : résultat`, el('div', { class: 'card', style: 'max-width:820px' }, ...nodes));
  say(`Résultat : ${r.score} %`);
}

// ------------------------------------------------------------ apprenant : questions, satisfaction, attestation
async function viewMyQuestions() {
  await loadMe();
  const { messages, parcours: p } = state.me;
  const seqName = (id) => p.sequences.find((s) => s.id === id)?.titre || 'Parcours';
  render('Mes questions', el('h1', {}, 'Mes questions au formateur'),
    el('p', { class: 'muted' }, 'Posez vos questions depuis chaque séquence. Les réponses du formateur s’affichent ici.'),
    messages.length ? messages.map((m) => el('div', { class: 'message' },
      el('div', { class: 'small muted' }, `${seqName(m.sequence)} · ${fmtDate(m.created_at, true)}`), el('p', {}, m.texte),
      m.reponse ? el('div', { class: 'reponse' }, el('strong', {}, 'Réponse du formateur : '), m.reponse) : el('span', { class: 'badge cours' }, 'En attente de réponse'))) : el('p', {}, 'Aucune question pour l’instant.'));
}

function viewSatisfaction() {
  const items = state.me.satisfactionItems;
  const msg = el('div');
  const scale = ['Pas du tout d’accord', 'Plutôt pas d’accord', 'Sans avis', 'Plutôt d’accord', 'Tout à fait d’accord'];
  const form = el('form', { class: 'card', style: 'max-width:820px', onsubmit: async (e) => {
    e.preventDefault();
    const notes = {}; for (const it of items) notes[it.id] = Number(form.querySelector(`input[name="${it.id}"]:checked`)?.value);
    try { await api('/api/satisfaction', { notes, commentaire: form.querySelector('textarea').value }); msg.replaceChildren(alerte('succes', 'Merci pour votre avis.')); }
    catch (x) { msg.replaceChildren(alerte('erreur', x.message)); }
  } }, el('h1', {}, 'Votre avis sur la formation'),
    items.map((it) => el('fieldset', {}, el('legend', {}, it.libelle), el('div', { class: 'likert' }, scale.map((lab, i) => el('label', {}, el('input', { type: 'radio', name: it.id, value: i + 1, required: true }), lab))))),
    el('div', { class: 'field' }, el('label', { for: 'com' }, 'Commentaire (facultatif)'), el('textarea', { id: 'com' })), msg,
    el('button', { class: 'btn', type: 'submit' }, 'Envoyer mon avis'));
  render('Votre avis', form);
}

async function viewCertificate() {
  const a = await api('/api/attestation');
  render('Attestation', el('div', { class: 'no-print row', style: 'margin-bottom:14px' }, el('a', { href: '#/' }, '← Mon parcours'), el('span', { class: 'spacer' }), el('button', { class: 'btn', type: 'button', onclick: () => window.print() }, 'Imprimer ou enregistrer en PDF')),
    el('article', { class: 'attestation' },
      el('img', { src: '/assets/img/logo_saieg_web.png', alt: 'SAIEG' }),
      el('span', { class: 'kicker', style: 'margin-top:14px' }, 'UFMEEG · SAIEG'),
      el('h1', {}, 'Attestation de formation'),
      el('p', {}, 'La SAIEG atteste que'),
      el('p', { class: 'nom' }, a.nom),
      el('p', {}, `${a.agence ? a.agence + ' · ' : ''}${a.dd || ''}`),
      el('p', {}, 'a suivi et réussi le parcours ', el('strong', {}, a.parcours), ' de la formation à la borne SAIEGADCE1 et à la plateforme eRiparto', el('br'), `(${a.modalite}), avec un score de ${a.score} % au QCM final.`),
      el('p', { class: 'muted small', style: 'margin-top:28px' }, `Fait le ${fmtDate(a.date)} · référence ${a.reference}`)));
}

// ------------------------------------------------------------ formateur
function trainerTabs(active) {
  const t = (href, txt) => el('a', { href, 'aria-current': active === href ? 'page' : null }, txt);
  return el('nav', { class: 'tabs', 'aria-label': 'Espace formateur' }, t('#/formateur', 'Suivi par DD'), t('#/formateur/questions', 'Questions reçues'), t('#/formateur/codes', 'Sessions et codes'));
}

async function viewTrainer() {
  const params = new URLSearchParams(sessionStorage.getItem('filtres') || '');
  const data = await api('/api/formateur/tableau' + (params.get('parcours') ? `?parcours=${params.get('parcours')}` : ''));
  const ddFilter = params.get('dd') || '';
  const search = params.get('q') || '';
  const selP = el('select', { id: 'fp', onchange: () => { params.set('parcours', selP.value); sessionStorage.setItem('filtres', params); viewTrainer(); } },
    el('option', { value: '' }, 'Tous les parcours'), data.parcours.map((p) => el('option', { value: p.id, selected: params.get('parcours') === p.id || null }, p.titre)));
  const selD = el('select', { id: 'fd', onchange: () => { params.set('dd', selD.value); sessionStorage.setItem('filtres', params); drawLearners(); } },
    el('option', { value: '' }, 'Toutes les DD'), data.dds.map((d) => el('option', { value: d.dd, selected: ddFilter === d.dd || null }, d.dd)));
  const inQ = el('input', { id: 'fq', type: 'text', value: search, placeholder: 'Nom ou e-mail', oninput: () => { params.set('q', inQ.value); sessionStorage.setItem('filtres', params); drawLearners(); } });
  const tbody = el('tbody');
  function drawLearners() {
    const dd = selD.value, qv = inQ.value.trim().toLowerCase();
    const rows = data.apprenants.filter((a) => (!dd || a.dd === dd) && (!qv || a.nom.toLowerCase().includes(qv) || a.email.includes(qv)));
    tbody.replaceChildren(...rows.map((a) => el('tr', {},
      el('td', {}, el('a', { href: `#/formateur/apprenant/${a.id}` }, a.nom), el('div', { class: 'small muted' }, a.agence || a.email)),
      el('td', {}, a.dd || '—'),
      el('td', {}, { agent: 'Agent', admin: 'Admin. DD', technicien: 'Technicien' }[a.parcours]),
      el('td', { class: 'num' }, `${a.pct} %`),
      el('td', { class: 'num' }, `${a.sequencesTerminees}/${a.sequencesTotal}`),
      el('td', { class: 'num' }, a.pretest != null ? `${a.pretest} %` : '—'),
      el('td', { class: 'num' }, a.meilleurScore != null ? `${a.meilleurScore} %` : '—'),
      el('td', {}, a.termine ? el('span', { class: 'badge ok' }, 'Terminé') : a.enRetard ? el('span', { class: 'badge ko' }, 'En retard') : a.pct > 0 ? el('span', { class: 'badge cours' }, 'En cours') : el('span', { class: 'badge' }, 'Inscrit')),
      el('td', { class: 'small' }, fmtDate(a.last_seen, true)))));
    if (!rows.length) tbody.append(el('tr', {}, el('td', { colspan: 9 }, 'Aucun apprenant.')));
  }
  drawLearners();
  const t = data.totals;
  render('Suivi du formateur', el('span', { class: 'kicker' }, 'Espace formateur'), el('h1', {}, 'Suivi de la formation par DD'), trainerTabs('#/formateur'),
    el('div', { class: 'kpis' },
      el('div', { class: 'kpi' }, el('strong', {}, t.inscrits), el('span', {}, 'apprenants inscrits')),
      el('div', { class: 'kpi' }, el('strong', {}, t.termines), el('span', {}, 'parcours terminés')),
      el('div', { class: 'kpi' }, el('strong', {}, t.enRetard), el('span', {}, 'en retard sur l’échéance')),
      el('div', { class: 'kpi' }, el('strong', {}, t.questionsOuvertes), el('span', {}, el('a', { href: '#/formateur/questions' }, 'questions sans réponse')))),
    el('div', { class: 'filters' },
      el('div', { class: 'field' }, el('label', { for: 'fp' }, 'Parcours'), selP),
      el('span', { class: 'spacer' }),
      el('a', { class: 'btn secondaire', href: '/api/formateur/export.csv', download: true }, 'Exporter le suivi (CSV)')),
    el('div', { class: 'table-wrap', style: 'margin-bottom:22px' }, el('table', {}, el('caption', {}, 'Avancement par direction de distribution'),
      el('thead', {}, el('tr', {}, ['DD', 'Inscrits', 'Terminé', 'Réussite au QCM', 'Score moyen', 'En retard'].map((h, i) => el('th', { scope: 'col', class: i ? 'num' : null }, h)))),
      el('tbody', {}, data.dds.length ? data.dds.map((d) => el('tr', {}, el('td', {}, d.dd), el('td', { class: 'num' }, d.inscrits), el('td', { class: 'num' }, `${d.termines} / ${d.inscrits}`),
        el('td', { class: 'num' }, d.tauxReussite != null ? `${d.tauxReussite} %` : '—'), el('td', { class: 'num' }, d.scoreMoyen != null ? `${d.scoreMoyen} %` : '—'), el('td', { class: 'num' }, d.enRetard))) : el('tr', {}, el('td', { colspan: 6 }, 'Aucun inscrit pour l’instant. Créez un code d’inscription dans « Sessions et codes ».'))))),
    el('h2', {}, 'Apprenants'),
    el('div', { class: 'filters' }, el('div', { class: 'field' }, el('label', { for: 'fd' }, 'DD'), selD), el('div', { class: 'field' }, el('label', { for: 'fq' }, 'Rechercher'), inQ)),
    el('div', { class: 'table-wrap' }, el('table', {}, el('caption', { class: 'sr-only' }, 'Liste des apprenants'),
      el('thead', {}, el('tr', {}, ['Apprenant', 'DD', 'Parcours', 'Progression', 'Séquences', 'Pré-test', 'Meilleur QCM', 'Statut', 'Dernière activité'].map((h, i) => el('th', { scope: 'col', class: i >= 3 && i <= 6 ? 'num' : null }, h)))), tbody)));
}

async function viewTrainerLearner(id) {
  const d = await api(`/api/formateur/apprenant/${id}`);
  const u = d.user, r = d.resume, p = d.parcours;
  const msg = el('div');
  const actions = el('div', { class: 'row' });
  if (!r.finalOuvert) actions.append(el('button', { class: 'btn secondaire petit', type: 'button', onclick: async () => { await api(`/api/formateur/apprenant/${id}/debloquer`, {}); viewTrainerLearner(id); } }, 'Ouvrir le QCM final sans attendre la fin des séquences'));
  if (!r.passedFinal && r.tentativesRestantes === 0 && r.finals.length) actions.append(el('button', { class: 'btn secondaire petit', type: 'button', onclick: async () => { await api(`/api/formateur/apprenant/${id}/tentative`, {}); viewTrainerLearner(id); } }, 'Accorder une tentative supplémentaire'));
  let pratiqueForm = null;
  if (p.pratique) {
    const cur = r.pratique?.notes || {};
    pratiqueForm = el('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      const notes = {}; for (const c of p.pratique.criteres) notes[c.id] = Number(pratiqueForm.querySelector(`#c-${c.id}`).value);
      try {
        const res = await api(`/api/formateur/apprenant/${id}/pratique`, { notes, commentaire: pratiqueForm.querySelector('#pc').value, fauteSecurite: pratiqueForm.querySelector('#fs')?.checked || false });
        msg.replaceChildren(alerte(res.passed ? 'succes' : 'info', `Évaluation enregistrée : ${res.score} % · ${res.passed ? 'réussie' : 'non validée'}.`));
      } catch (x) { msg.replaceChildren(alerte('erreur', x.message)); }
    } }, el('h2', {}, `Évaluation pratique · ${p.pratique.titre}`), el('p', { class: 'small muted' }, `Seuil de réussite : ${p.pratique.seuil} %.`),
      el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Critère'), el('th', { scope: 'col', class: 'num' }, 'Note'))),
        el('tbody', {}, p.pratique.criteres.map((c) => el('tr', {}, el('td', {}, el('label', { for: `c-${c.id}`, style: 'font-weight:400' }, c.libelle)),
          el('td', { class: 'num', style: 'width:140px' }, el('div', { class: 'row', style: 'justify-content:flex-end' }, el('input', { id: `c-${c.id}`, type: 'number', min: 0, max: c.max, step: 0.5, value: cur[c.id] ?? '', required: true, style: 'width:80px' }), `/ ${c.max}`))))))),
      p.pratique.eliminatoire ? el('div', { class: 'field', style: 'margin-top:12px' }, el('label', { style: 'font-weight:400;display:flex;gap:8px' }, el('input', { id: 'fs', type: 'checkbox', checked: cur.fauteSecurite || null }), 'Faute de sécurité constatée (éliminatoire)')) : null,
      el('div', { class: 'field', style: 'margin-top:12px' }, el('label', { for: 'pc' }, 'Commentaire'), el('textarea', { id: 'pc' }, r.pratique?.commentaire || '')),
      msg, el('button', { class: 'btn', type: 'submit' }, 'Enregistrer l’évaluation'));
  }
  render(u.nom, el('nav', { class: 'small', 'aria-label': 'Fil d’Ariane' }, el('a', { href: '#/formateur' }, 'Suivi'), ' › ', u.nom),
    el('h1', {}, u.nom), el('p', { class: 'muted' }, `${p.titre} · ${u.dd || ''}${u.agence ? ' · ' + u.agence : ''} · ${u.email}${u.habilitation ? ' · habilitation ' + u.habilitation : ''}`),
    el('div', { class: 'kpis' },
      el('div', { class: 'kpi' }, el('strong', {}, `${r.pct} %`), el('span', {}, 'progression')),
      el('div', { class: 'kpi' }, el('strong', {}, r.pretest ? `${r.pretest.score} %` : '—'), el('span', {}, 'pré-test')),
      el('div', { class: 'kpi' }, el('strong', {}, r.meilleurScore != null ? `${r.meilleurScore} %` : '—'), el('span', {}, `meilleur QCM · ${r.finals.length} tentative(s)`)),
      el('div', { class: 'kpi' }, el('strong', {}, fmtDate(u.echeance)), el('span', {}, 'échéance'))),
    actions,
    el('div', { class: 'table-wrap', style: 'margin:16px 0' }, el('table', {}, el('caption', {}, 'Séquences et réponses aux exercices'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Séquence'), el('th', { scope: 'col', class: 'num' }, 'Avancement'), el('th', { scope: 'col', class: 'num' }, 'Contrôle'), el('th', { scope: 'col' }, 'Réponse à l’exercice'))),
      el('tbody', {}, p.sequences.map((s, i) => el('tr', {}, el('td', {}, s.titre), el('td', { class: 'num' }, `${r.sequences[i].pct} %`), el('td', { class: 'num' }, `${r.sequences[i].quizOk}/${r.sequences[i].quizTotal}`), el('td', { class: 'small' }, s.preuve || '—')))))),
    pratiqueForm,
    el('div', { class: 'grid grid-2', style: 'margin-top:16px' },
      el('div', { class: 'card' }, el('h2', {}, 'Activité récente (xAPI)'), d.activite.length ? el('ul', { class: 'small' }, d.activite.map((a) => el('li', {}, `${fmtDate(a.date, true)} · ${a.verbe} « ${a.objet} »${a.score != null ? ` · ${a.score} %` : ''}`))) : el('p', {}, 'Aucune activité.')),
      el('div', { class: 'card' }, el('h2', {}, 'Questions'), d.messages.length ? d.messages.map((m) => el('div', { class: 'message' }, el('p', {}, m.texte), m.reponse ? el('div', { class: 'reponse' }, m.reponse) : el('a', { href: '#/formateur/questions' }, 'Répondre'))) : el('p', {}, 'Aucune question.'))));
}

async function viewTrainerQuestions() {
  const list = await api('/api/formateur/messages');
  const items = list.map((m) => {
    const box = el('div', { class: 'message' }, el('div', { class: 'small muted' }, `${m.nom} · ${m.dd || ''}${m.agence ? ' · ' + m.agence : ''} · ${m.sequence || 'parcours'} · ${fmtDate(m.created_at, true)}`), el('p', {}, m.texte));
    if (m.reponse) box.append(el('div', { class: 'reponse' }, m.reponse));
    else {
      const f = el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api(`/api/formateur/messages/${m.id}`, { reponse: f.querySelector('textarea').value }); viewTrainerQuestions(); say('Réponse envoyée'); } catch (x) { f.append(alerte('erreur', x.message)); } } },
        el('label', { for: `r-${m.id}`, class: 'sr-only' }, 'Votre réponse'), el('textarea', { id: `r-${m.id}`, required: true, placeholder: 'Votre réponse' }), el('button', { class: 'btn petit', type: 'submit', style: 'margin-top:8px' }, 'Répondre'));
      box.append(f);
    }
    return box;
  });
  render('Questions reçues', el('span', { class: 'kicker' }, 'Espace formateur'), el('h1', {}, 'Questions des apprenants'), trainerTabs('#/formateur/questions'), items.length ? items : el('p', {}, 'Aucune question reçue.'));
}

async function viewTrainerCodes() {
  const codes = await api('/api/formateur/codes');
  const msg = el('div');
  const form = el('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    try { const r = await api('/api/formateur/codes', formData(form)); msg.replaceChildren(alerte('succes', `Code créé : ${r.code}. Transmettez-le aux participants de cette session.`)); setTimeout(viewTrainerCodes, 2500); }
    catch (x) { msg.replaceChildren(alerte('erreur', x.message)); }
  } }, el('h2', {}, 'Ouvrir une session'),
    el('p', { class: 'small muted' }, 'Chaque code rattache les inscrits à un parcours et à une DD. Créez un code par DD (agents et administrateurs) ou par région (techniciens).'),
    el('div', { class: 'grid grid-2' },
      el('div', { class: 'field' }, el('label', { for: 'cp' }, 'Parcours'), el('select', { id: 'cp', name: 'parcours', required: true }, el('option', { value: 'agent' }, 'Agents d’agence'), el('option', { value: 'admin' }, 'Administrateurs DD'), el('option', { value: 'technicien' }, 'Techniciens'))),
      el('div', { class: 'field' }, el('label', { for: 'cr' }, 'Région (pôle)'), el('input', { id: 'cr', name: 'region', type: 'text', placeholder: 'Ex. Blida' })),
      el('div', { class: 'field' }, el('label', { for: 'cd' }, 'DD (ou région pour les techniciens)'), el('input', { id: 'cd', name: 'dd', type: 'text', required: true, placeholder: 'Ex. DD Tipaza' })),
      el('div', { class: 'field' }, el('label', { for: 'cf' }, 'Fin de session (échéance)'), el('input', { id: 'cf', name: 'dateFin', type: 'date' }))),
    el('div', { class: 'field' }, el('label', { for: 'cl' }, 'Libellé (facultatif)'), el('input', { id: 'cl', name: 'libelle', type: 'text', placeholder: 'Ex. Session du 22/12/2026' })),
    msg, el('button', { class: 'btn', type: 'submit' }, 'Créer le code d’inscription'));
  render('Sessions et codes', el('span', { class: 'kicker' }, 'Espace formateur'), el('h1', {}, 'Sessions et codes d’inscription'), trainerTabs('#/formateur/codes'), form,
    el('div', { class: 'table-wrap', style: 'margin-top:18px' }, el('table', {}, el('caption', {}, 'Codes existants'),
      el('thead', {}, el('tr', {}, ['Code', 'Parcours', 'DD', 'Libellé', 'Échéance', 'Inscrits', 'État', ''].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, codes.length ? codes.map((c) => el('tr', {}, el('td', {}, el('strong', {}, c.code)), el('td', {}, { agent: 'Agents', admin: 'Admin. DD', technicien: 'Techniciens' }[c.parcours]), el('td', {}, c.dd), el('td', {}, c.libelle), el('td', {}, fmtDate(c.date_fin)), el('td', { class: 'num' }, c.inscrits),
        el('td', {}, c.actif ? el('span', { class: 'badge ok' }, 'Actif') : el('span', { class: 'badge' }, 'Fermé')),
        el('td', {}, el('button', { class: 'btn secondaire petit', type: 'button', onclick: async () => { await api(`/api/formateur/codes/${encodeURIComponent(c.code)}/basculer`, {}); viewTrainerCodes(); } }, c.actif ? 'Fermer' : 'Rouvrir')))) : el('tr', {}, el('td', { colspan: 8 }, 'Aucun code.'))))));
}

// ------------------------------------------------------------ démarrage
(async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  await loadMe();
  router();
})();
