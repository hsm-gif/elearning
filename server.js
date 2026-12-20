'use strict';
/*
 * Plateforme de formation eRiparto — SAIEG
 * Serveur Node.js (>= 22.13) sans dépendance externe.
 * Lancement : node server.js   (voir README.md)
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

// ---------------------------------------------------------------- configuration
const ROOT = __dirname;
const CONFIG = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  mediaDir: path.resolve(process.env.MEDIA_DIR || path.join(ROOT, 'media')),
  contentDir: path.resolve(process.env.CONTENT_DIR || path.join(ROOT, 'content')),
  publicDir: path.join(ROOT, 'public'),
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminName: process.env.ADMIN_NAME || 'Formateur SAIEG',
  testEnvUrl: process.env.TEST_ENV_URL || '',
  xapiBase: (process.env.XAPI_BASE || 'https://formation.saieg.dz/xapi').replace(/\/$/, ''),
  lrsEndpoint: (process.env.LRS_ENDPOINT || '').replace(/\/$/, ''),
  lrsKey: process.env.LRS_KEY || '',
  lrsSecret: process.env.LRS_SECRET || '',
  cookieSecure: process.env.COOKIE_SECURE === '1',
  sessionDays: Number(process.env.SESSION_DAYS || 14),
};

// ---------------------------------------------------------------- contenus
function loadContent() {
  const parcoursFile = JSON.parse(fs.readFileSync(path.join(CONFIG.contentDir, 'parcours.json'), 'utf8'));
  const questions = JSON.parse(fs.readFileSync(path.join(CONFIG.contentDir, 'questions.json'), 'utf8'));
  const qById = new Map(questions.map((q) => [q.id, q]));
  for (const p of parcoursFile.parcours) {
    for (const s of p.sequences) {
      for (const qid of s.quiz) if (!qById.has(qid)) throw new Error(`Question inconnue ${qid} dans ${s.id}`);
      for (const v of s.videos) if (!parcoursFile.videos[v]) throw new Error(`Vidéo inconnue ${v} dans ${s.id}`);
    }
  }
  return { ...parcoursFile, questions, qById, pById: new Map(parcoursFile.parcours.map((p) => [p.id, p])) };
}
const CONTENT = loadContent();

// ---------------------------------------------------------------- base de données
fs.mkdirSync(CONFIG.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(CONFIG.dataDir, 'formation.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('apprenant','formateur')),
  parcours TEXT,
  region TEXT, dd TEXT, agence TEXT, habilitation TEXT,
  code TEXT,
  registration TEXT NOT NULL,
  echeance TEXT,
  final_debloque INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS codes (
  code TEXT PRIMARY KEY,
  parcours TEXT NOT NULL,
  libelle TEXT NOT NULL,
  region TEXT, dd TEXT NOT NULL,
  date_fin TEXT,
  actif INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS progress (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  status TEXT NOT NULL,
  value REAL,
  data TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, item)
);
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pretest','final')),
  parcours TEXT NOT NULL,
  questions TEXT NOT NULL,
  answers TEXT,
  score REAL,
  passed INTEGER,
  started_at TEXT NOT NULL,
  deadline TEXT,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sequence TEXT,
  texte TEXT NOT NULL,
  reponse TEXT,
  repondu_par INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  answered_at TEXT
);
CREATE TABLE IF NOT EXISTS pratique (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notes TEXT NOT NULL,
  score REAL NOT NULL,
  passed INTEGER NOT NULL,
  commentaire TEXT,
  evaluateur INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS satisfaction (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notes TEXT NOT NULL,
  commentaire TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS statements (
  id TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  verb TEXT NOT NULL,
  object TEXT NOT NULL,
  statement TEXT NOT NULL,
  stored TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_statements_stored ON statements(stored);
CREATE INDEX IF NOT EXISTS idx_users_dd ON users(dd);
`);

const q = (sql) => db.prepare(sql);
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------- mots de passe
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, got);
}

// compte formateur initial
(function seedTrainer() {
  const count = q("SELECT COUNT(*) AS n FROM users WHERE role='formateur'").get().n;
  if (CONFIG.adminEmail && CONFIG.adminPassword) {
    const existing = q('SELECT id FROM users WHERE email=?').get(CONFIG.adminEmail);
    if (!existing) {
      q("INSERT INTO users (email, nom, password, role, registration) VALUES (?,?,?,'formateur',?)")
        .run(CONFIG.adminEmail, CONFIG.adminName, hashPassword(CONFIG.adminPassword), crypto.randomUUID());
      console.log(`Compte formateur créé : ${CONFIG.adminEmail}`);
    }
  } else if (count === 0) {
    const pw = crypto.randomBytes(9).toString('base64url');
    const email = 'formateur@formation.local';
    q("INSERT INTO users (email, nom, password, role, registration) VALUES (?,?,?,'formateur',?)")
      .run(email, CONFIG.adminName, hashPassword(pw), crypto.randomUUID());
    const note = `Compte formateur créé automatiquement.\n  Identifiant : ${email}\n  Mot de passe : ${pw}\nChangez-le dans l'espace formateur, ou définissez ADMIN_EMAIL et ADMIN_PASSWORD.\n`;
    console.log('\n' + note);
    fs.writeFileSync(path.join(CONFIG.dataDir, 'compte-formateur.txt'), note, { mode: 0o600 });
  }
})();

// ---------------------------------------------------------------- xAPI
const VERBS = {
  launched: { id: 'http://adlnet.gov/expapi/verbs/launched', display: { 'fr-FR': 'a lancé' } },
  experienced: { id: 'http://adlnet.gov/expapi/verbs/experienced', display: { 'fr-FR': 'a visionné' } },
  completed: { id: 'http://adlnet.gov/expapi/verbs/completed', display: { 'fr-FR': 'a terminé' } },
  answered: { id: 'http://adlnet.gov/expapi/verbs/answered', display: { 'fr-FR': 'a répondu à' } },
  attempted: { id: 'http://adlnet.gov/expapi/verbs/attempted', display: { 'fr-FR': 'a commencé' } },
  passed: { id: 'http://adlnet.gov/expapi/verbs/passed', display: { 'fr-FR': 'a réussi' } },
  failed: { id: 'http://adlnet.gov/expapi/verbs/failed', display: { 'fr-FR': 'a échoué à' } },
  asked: { id: 'http://adlnet.gov/expapi/verbs/asked', display: { 'fr-FR': 'a posé une question sur' } },
  registered: { id: 'http://adlnet.gov/expapi/verbs/registered', display: { 'fr-FR': 's’est inscrit à' } },
  scored: { id: 'http://adlnet.gov/expapi/verbs/scored', display: { 'fr-FR': 'a été évalué sur' } },
};
const ACTIVITY_TYPES = {
  course: 'http://adlnet.gov/expapi/activities/course',
  module: 'http://adlnet.gov/expapi/activities/module',
  media: 'http://adlnet.gov/expapi/activities/media',
  assessment: 'http://adlnet.gov/expapi/activities/assessment',
  interaction: 'http://adlnet.gov/expapi/activities/cmi.interaction',
  performance: 'http://adlnet.gov/expapi/activities/performance',
};
function activity(id, name, type) {
  return { objectType: 'Activity', id: `${CONFIG.xapiBase}/activities/${id}`, definition: { name: { 'fr-FR': name }, type: ACTIVITY_TYPES[type] } };
}
function actorOf(user) {
  // identifiant de compte plutôt que l'e-mail : aucune donnée personnelle superflue n'est envoyée au LRS
  return { objectType: 'Agent', name: user.nom, account: { homePage: CONFIG.xapiBase, name: `u${user.id}` } };
}
function emit(user, verbKey, object, result, extraContext) {
  const p = user.parcours ? CONTENT.pById.get(user.parcours) : null;
  const stmt = {
    id: crypto.randomUUID(),
    actor: actorOf(user),
    verb: VERBS[verbKey],
    object,
    context: {
      registration: user.registration,
      platform: 'Formation eRiparto SAIEG',
      language: 'fr-FR',
      contextActivities: {
        parent: p ? [activity(`parcours/${p.id}`, `Parcours ${p.titre}`, 'course')] : [],
        grouping: user.dd ? [{ objectType: 'Activity', id: `${CONFIG.xapiBase}/activities/dd/${encodeURIComponent(user.dd)}` }] : [],
      },
      ...(extraContext || {}),
    },
    timestamp: nowIso(),
  };
  if (result) stmt.result = result;
  stmt.stored = stmt.timestamp;
  stmt.authority = { objectType: 'Agent', name: 'Plateforme de formation eRiparto', account: { homePage: CONFIG.xapiBase, name: 'plateforme' } };
  stmt.version = '1.0.3';
  q('INSERT INTO statements (id, user_id, verb, object, statement, stored) VALUES (?,?,?,?,?,?)')
    .run(stmt.id, user.id, stmt.verb.id, object.id, JSON.stringify(stmt), stmt.stored);
  forwardToLrs(stmt);
  return stmt;
}
function forwardToLrs(stmt) {
  if (!CONFIG.lrsEndpoint) return;
  const { stored, authority, version, ...clean } = stmt;
  fetch(`${CONFIG.lrsEndpoint}/statements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Experience-API-Version': '1.0.3',
      Authorization: 'Basic ' + Buffer.from(`${CONFIG.lrsKey}:${CONFIG.lrsSecret}`).toString('base64'),
    },
    body: JSON.stringify(clean),
  }).catch((e) => console.error('LRS : envoi impossible', e.message));
}
const isoDuration = (sec) => `PT${Math.max(0, Math.round(sec))}S`;

// ---------------------------------------------------------------- utilitaires HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4',
  '.vtt': 'text/vtt; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}
async function readJson(req) {
  const type = req.headers['content-type'] || '';
  if (!type.includes('application/json')) throw new HttpError(415, 'Format attendu : JSON');
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new HttpError(413, 'Requête trop volumineuse');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'JSON invalide'); }
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function str(v, max = 200) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

// ---------------------------------------------------------------- sessions
function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + CONFIG.sessionDays * 86400_000).toISOString();
  q('INSERT INTO sessions (token, user_id, expires) VALUES (?,?,?)').run(token, userId, expires);
  res.setHeader('Set-Cookie', `sid=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${CONFIG.sessionDays * 86400}${CONFIG.cookieSecure ? '; Secure' : ''}`);
}
function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = q('SELECT u.* , s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token=?').get(token);
  if (!row) return null;
  if (row.expires < nowIso()) { q('DELETE FROM sessions WHERE token=?').run(token); return null; }
  q("UPDATE users SET last_seen=datetime('now') WHERE id=?").run(row.id);
  return row;
}
function requireUser(req) { const u = currentUser(req); if (!u) throw new HttpError(401, 'Connexion requise'); return u; }
function requireTrainer(req) { const u = requireUser(req); if (u.role !== 'formateur') throw new HttpError(403, 'Accès réservé aux formateurs'); return u; }
function requireLearner(req) { const u = requireUser(req); if (u.role !== 'apprenant' || !CONTENT.pById.has(u.parcours)) throw new HttpError(403, 'Accès réservé aux apprenants'); return u; }

// limitation des tentatives de connexion : 5 échecs → blocage 5 minutes
const failures = new Map();
function checkThrottle(key) {
  const f = failures.get(key);
  if (f && f.count >= 5 && Date.now() - f.last < 5 * 60_000) throw new HttpError(429, 'Trop de tentatives : réessayez dans 5 minutes.');
}
function noteFailure(key) { const f = failures.get(key) || { count: 0, last: 0 }; if (Date.now() - f.last > 5 * 60_000) f.count = 0; f.count++; f.last = Date.now(); failures.set(key, f); }

// ---------------------------------------------------------------- logique pédagogique
function getProgress(userId) {
  const rows = q('SELECT item, status, value, data, updated_at FROM progress WHERE user_id=?').all(userId);
  const map = {};
  for (const r of rows) map[r.item] = { status: r.status, value: r.value, data: r.data ? JSON.parse(r.data) : null, updated_at: r.updated_at };
  return map;
}
function setProgress(userId, item, status, value = null, data = null) {
  q(`INSERT INTO progress (user_id, item, status, value, data, updated_at) VALUES (?,?,?,?,?,datetime('now'))
     ON CONFLICT(user_id, item) DO UPDATE SET status=excluded.status, value=excluded.value, data=excluded.data, updated_at=excluded.updated_at`)
    .run(userId, item, status, value, data == null ? null : JSON.stringify(data));
}
function sequenceState(seq, prog) {
  const videos = seq.videos.map((v) => (prog[`video:${seq.id}:${v}`]?.status === 'termine'));
  const exercice = prog[`exercice:${seq.id}`]?.status === 'termine';
  const quizDone = seq.quiz.filter((qid) => prog[`quiz:${seq.id}:${qid}`]).length;
  const quizOk = seq.quiz.filter((qid) => prog[`quiz:${seq.id}:${qid}`]?.value === 1).length;
  const parts = videos.length + 1 + seq.quiz.length;
  const done = videos.filter(Boolean).length + (exercice ? 1 : 0) + quizDone;
  const complete = done === parts;
  const started = done > 0 || !!prog[`ouvert:${seq.id}`];
  return { videos, exercice, quizDone, quizOk, quizTotal: seq.quiz.length, pct: Math.round((done / parts) * 100), complete, started };
}
function learnerSummary(user) {
  const p = CONTENT.pById.get(user.parcours);
  if (!p) return null;
  const prog = getProgress(user.id);
  const seqs = p.sequences.map((s) => ({ id: s.id, ...sequenceState(s, prog) }));
  const attempts = q('SELECT id, kind, score, passed, started_at, finished_at, deadline FROM attempts WHERE user_id=? ORDER BY started_at').all(user.id);
  const finals = attempts.filter((a) => a.kind === 'final' && a.finished_at);
  const best = finals.reduce((m, a) => Math.max(m, a.score ?? 0), finals.length ? 0 : null);
  const passedFinal = finals.some((a) => a.passed);
  const pretest = attempts.find((a) => a.kind === 'pretest' && a.finished_at) || null;
  const pratique = q('SELECT notes, score, passed, commentaire, updated_at FROM pratique WHERE user_id=?').get(user.id) || null;
  const satisfaction = !!q('SELECT 1 FROM satisfaction WHERE user_id=?').get(user.id);
  const seqPct = seqs.reduce((a, s) => a + s.pct, 0) / seqs.length;
  // progression globale : séquences 80 %, QCM final 20 %
  const pct = Math.round(seqPct * 0.8 + (finals.length ? 20 : 0));
  const allSeq = seqs.every((s) => s.complete);
  const termine = passedFinal && (!p.pratique || (pratique && pratique.passed));
  return {
    sequences: seqs, pct, allSeq, termine,
    pretest: pretest ? { score: pretest.score, date: pretest.finished_at } : null,
    finals: finals.map((a) => ({ score: a.score, passed: !!a.passed, date: a.finished_at })),
    finalEnCours: attempts.find((a) => a.kind === 'final' && !a.finished_at && a.deadline > nowIso()) ? true : false,
    meilleurScore: best, passedFinal,
    tentativesRestantes: Math.max(0, p.evaluation.final.tentatives - finals.length),
    finalOuvert: (allSeq || !!user.final_debloque),
    pratique: pratique ? { ...pratique, notes: JSON.parse(pratique.notes), passed: !!pratique.passed } : null,
    satisfaction,
  };
}
function publicUser(u) {
  return { id: u.id, email: u.email, nom: u.nom, role: u.role, parcours: u.parcours, region: u.region, dd: u.dd, agence: u.agence, habilitation: u.habilitation, echeance: u.echeance, created_at: u.created_at };
}
function shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function questionForClient(qq) { return { id: qq.id, theme: qq.theme, enonce: qq.enonce, choix: qq.choix }; }
function poolFor(parcoursId) { return CONTENT.questions.filter((x) => x.publics.includes(parcoursId)); }

// ---------------------------------------------------------------- routes API
const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
}

route('GET', '/api/sante', () => ({ ok: true, version: CONTENT.version }));

route('POST', '/api/inscription', async (req, _p, res) => {
  const b = await readJson(req);
  const code = str(b.code, 40).toUpperCase();
  const email = str(b.email, 120).toLowerCase();
  const nom = str(b.nom, 120);
  const password = typeof b.password === 'string' ? b.password : '';
  checkThrottle('inscription:' + (req.socket.remoteAddress || ''));
  const c = q('SELECT * FROM codes WHERE code=? AND actif=1').get(code);
  if (!c) { noteFailure('inscription:' + (req.socket.remoteAddress || '')); throw new HttpError(400, 'Code d’inscription inconnu ou désactivé.'); }
  if (c.date_fin && c.date_fin < new Date().toISOString().slice(0, 10)) throw new HttpError(400, 'Ce code d’inscription a expiré.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
  if (nom.length < 3) throw new HttpError(400, 'Indiquez votre nom et votre prénom.');
  if (password.length < 10) throw new HttpError(400, 'Le mot de passe doit compter au moins 10 caractères.');
  const p = CONTENT.pById.get(c.parcours);
  const habilitation = str(b.habilitation, 80);
  if (p.habilitationObligatoire && !habilitation) throw new HttpError(400, 'Le numéro d’habilitation électrique est obligatoire pour ce parcours.');
  if (q('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'Un compte existe déjà avec cette adresse : connectez-vous.');
  const echeance = c.date_fin || new Date(Date.now() + p.dureeJours * 86400_000).toISOString().slice(0, 10);
  const info = q(`INSERT INTO users (email, nom, password, role, parcours, region, dd, agence, habilitation, code, registration, echeance)
    VALUES (?,?,?,'apprenant',?,?,?,?,?,?,?,?)`).run(email, nom, hashPassword(password), c.parcours, c.region, c.dd, str(b.agence, 120), habilitation, code, crypto.randomUUID(), echeance);
  const user = q('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
  emit(user, 'registered', activity(`parcours/${p.id}`, `Parcours ${p.titre}`, 'course'));
  createSession(res, user.id);
  return { ok: true };
});

route('POST', '/api/connexion', async (req, _p, res) => {
  const b = await readJson(req);
  const email = str(b.email, 120).toLowerCase();
  const key = 'login:' + email;
  checkThrottle(key);
  const u = q('SELECT * FROM users WHERE email=?').get(email);
  if (!u || !verifyPassword(String(b.password || ''), u.password)) { noteFailure(key); throw new HttpError(401, 'Identifiant ou mot de passe incorrect.'); }
  failures.delete(key);
  createSession(res, u.id);
  return { ok: true, role: u.role };
});

route('POST', '/api/deconnexion', async (req, _p, res) => {
  const token = parseCookies(req).sid;
  if (token) q('DELETE FROM sessions WHERE token=?').run(token);
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
  return { ok: true };
});

route('POST', '/api/mot-de-passe', async (req) => {
  const u = requireUser(req);
  const b = await readJson(req);
  if (!verifyPassword(String(b.actuel || ''), u.password)) throw new HttpError(400, 'Mot de passe actuel incorrect.');
  if (typeof b.nouveau !== 'string' || b.nouveau.length < 10) throw new HttpError(400, 'Le nouveau mot de passe doit compter au moins 10 caractères.');
  q('UPDATE users SET password=? WHERE id=?').run(hashPassword(b.nouveau), u.id);
  return { ok: true };
});

route('GET', '/api/moi', (req) => {
  const u = requireUser(req);
  const out = { user: publicUser(u), config: { testEnvUrl: CONFIG.testEnvUrl } };
  if (u.role === 'apprenant') {
    const p = CONTENT.pById.get(u.parcours);
    out.parcours = p;
    out.videos = Object.fromEntries(Object.entries(CONTENT.videos).map(([k, v]) => [k, { ...v, disponible: fs.existsSync(path.join(CONFIG.mediaDir, v.fichier + '.mp4')), webm: fs.existsSync(path.join(CONFIG.mediaDir, v.fichier + '.webm')), jeton: mediaToken(u.id, v.fichier) }]));
    out.progression = getProgress(u.id);
    out.resume = learnerSummary(u);
    out.satisfactionItems = CONTENT.satisfaction;
    out.quiz = {};
    for (const s of p.sequences) out.quiz[s.id] = s.quiz.map((id) => questionForClient(CONTENT.qById.get(id)));
    out.messages = q('SELECT id, sequence, texte, reponse, created_at, answered_at FROM messages WHERE user_id=? ORDER BY created_at DESC').all(u.id);
  }
  return out;
});

function findSequence(user, seqId) {
  const p = CONTENT.pById.get(user.parcours);
  const s = p.sequences.find((x) => x.id === seqId);
  if (!s) throw new HttpError(404, 'Séquence inconnue');
  return { p, s };
}

route('POST', '/api/sequence/ouvrir', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const { s } = findSequence(u, str(b.sequence, 40));
  const prog = getProgress(u.id);
  if (!prog[`ouvert:${s.id}`]) {
    setProgress(u.id, `ouvert:${s.id}`, 'ouvert');
    emit(u, 'launched', activity(`sequence/${s.id}`, s.titre, 'module'));
  }
  return { ok: true };
});

route('POST', '/api/video', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const { s } = findSequence(u, str(b.sequence, 40));
  const vid = str(b.video, 10);
  if (!s.videos.includes(vid)) throw new HttpError(400, 'Vidéo hors séquence');
  const v = CONTENT.videos[vid];
  const key = `video:${s.id}:${vid}`;
  const prev = getProgress(u.id)[key];
  const pct = Math.max(0, Math.min(1, Number(b.pct) || 0));
  const position = Math.max(0, Number(b.position) || 0);
  if (prev?.status === 'termine') { setProgress(u.id, key, 'termine', Math.max(prev.value, pct), { position }); return { ok: true, termine: true }; }
  const best = Math.max(prev?.value || 0, pct);
  const termine = best >= 0.9;
  setProgress(u.id, key, termine ? 'termine' : 'en_cours', best, { position });
  if (termine) {
    emit(u, 'experienced', activity(`video/${vid}`, v.titre, 'media'), { completion: true, duration: isoDuration(v.duree), extensions: { 'https://w3id.org/xapi/video/extensions/progress': best } },
      { contextActivities: { parent: [activity(`sequence/${s.id}`, s.titre, 'module')] } });
    afterItem(u, s);
  }
  return { ok: true, termine };
});

route('POST', '/api/exercice', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const { s } = findSequence(u, str(b.sequence, 40));
  const etapes = Array.isArray(b.etapes) ? b.etapes.slice(0, s.exercice.etapes.length).map(Boolean) : [];
  const preuve = str(b.preuve, 2000);
  const complet = etapes.length === s.exercice.etapes.length && etapes.every(Boolean) && preuve.length >= 5;
  const key = `exercice:${s.id}`;
  const was = getProgress(u.id)[key]?.status === 'termine';
  setProgress(u.id, key, complet ? 'termine' : 'en_cours', etapes.filter(Boolean).length / s.exercice.etapes.length, { etapes, preuve });
  if (complet && !was) {
    emit(u, 'completed', activity(`exercice/${s.id}`, s.exercice.titre, 'performance'), { completion: true, response: preuve },
      { contextActivities: { parent: [activity(`sequence/${s.id}`, s.titre, 'module')] } });
    afterItem(u, s);
  }
  return { ok: true, termine: complet };
});

route('POST', '/api/quiz', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const { s } = findSequence(u, str(b.sequence, 40));
  const qid = str(b.question, 20);
  if (!s.quiz.includes(qid)) throw new HttpError(400, 'Question hors séquence');
  const qq = CONTENT.qById.get(qid);
  const choix = Number(b.choix);
  if (!Number.isInteger(choix) || choix < 0 || choix >= qq.choix.length) throw new HttpError(400, 'Réponse invalide');
  const correct = choix === qq.reponse;
  const key = `quiz:${s.id}:${qid}`;
  const prev = getProgress(u.id)[key];
  if (!prev) {
    setProgress(u.id, key, 'repondu', correct ? 1 : 0, { choix });
    emit(u, 'answered', { ...activity(`question/${qid}`, qq.enonce.slice(0, 120), 'interaction'), definition: { name: { 'fr-FR': qq.enonce }, type: ACTIVITY_TYPES.interaction, interactionType: 'choice', correctResponsesPattern: [String(qq.reponse)], choices: qq.choix.map((c, i) => ({ id: String(i), description: { 'fr-FR': c } })) } },
      { success: correct, response: String(choix) }, { contextActivities: { parent: [activity(`sequence/${s.id}`, s.titre, 'module')] } });
    afterItem(u, s);
  }
  return { correct, bonneReponse: qq.reponse, explication: qq.explication };
});

function afterItem(u, s) {
  const st = sequenceState(s, getProgress(u.id));
  const key = `sequence:${s.id}`;
  if (st.complete && getProgress(u.id)[key]?.status !== 'termine') {
    setProgress(u.id, key, 'termine', 1);
    emit(u, 'completed', activity(`sequence/${s.id}`, s.titre, 'module'), { completion: true, score: { raw: st.quizOk, min: 0, max: st.quizTotal, scaled: st.quizTotal ? st.quizOk / st.quizTotal : 1 } });
  }
}

route('POST', '/api/evaluation/demarrer', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const kind = b.type === 'final' ? 'final' : 'pretest';
  const p = CONTENT.pById.get(u.parcours);
  const conf = p.evaluation[kind];
  const sum = learnerSummary(u);
  // une tentative en cours non expirée est reprise
  const open = q('SELECT * FROM attempts WHERE user_id=? AND kind=? AND finished_at IS NULL ORDER BY started_at DESC').get(u.id, kind);
  if (open && (!open.deadline || open.deadline > nowIso())) {
    const ids = JSON.parse(open.questions);
    return { id: open.id, type: kind, questions: ids.map((id) => questionForClient(CONTENT.qById.get(id))), deadline: open.deadline, reprise: true, answers: open.answers ? JSON.parse(open.answers) : {} };
  }
  if (open) finishAttempt(u, open, open.answers ? JSON.parse(open.answers) : {});
  if (kind === 'pretest' && sum.pretest) throw new HttpError(409, 'Le pré-test a déjà été passé.');
  if (kind === 'final') {
    if (!sum.finalOuvert) throw new HttpError(403, 'Le QCM final s’ouvre quand toutes les séquences sont terminées.');
    if (sum.passedFinal) throw new HttpError(409, 'Vous avez déjà réussi le QCM final.');
    if (sum.tentativesRestantes <= 0) throw new HttpError(403, 'Vous avez utilisé toutes vos tentatives. Contactez votre formateur.');
  }
  const ids = shuffle(poolFor(p.id)).slice(0, conf.nombre).map((x) => x.id);
  const id = crypto.randomUUID();
  const deadline = conf.dureeMinutes ? new Date(Date.now() + conf.dureeMinutes * 60_000).toISOString() : null;
  q('INSERT INTO attempts (id, user_id, kind, parcours, questions, started_at, deadline) VALUES (?,?,?,?,?,?,?)').run(id, u.id, kind, p.id, JSON.stringify(ids), nowIso(), deadline);
  emit(u, 'attempted', activity(`evaluation/${p.id}/${kind}`, kind === 'final' ? `QCM final — ${p.titre}` : `Pré-test — ${p.titre}`, 'assessment'));
  return { id, type: kind, questions: ids.map((x) => questionForClient(CONTENT.qById.get(x))), deadline, reprise: false, answers: {} };
});

route('POST', '/api/evaluation/sauvegarder', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const a = q('SELECT * FROM attempts WHERE id=? AND user_id=? AND finished_at IS NULL').get(str(b.id, 60), u.id);
  if (!a) throw new HttpError(404, 'Tentative introuvable');
  q('UPDATE attempts SET answers=? WHERE id=?').run(JSON.stringify(cleanAnswers(a, b.reponses)), a.id);
  return { ok: true };
});

function cleanAnswers(a, reponses) {
  const ids = JSON.parse(a.questions);
  const out = {};
  if (reponses && typeof reponses === 'object') for (const id of ids) { const v = Number(reponses[id]); if (Number.isInteger(v) && v >= 0 && v < 6) out[id] = v; }
  return out;
}
function finishAttempt(u, a, answers) {
  const ids = JSON.parse(a.questions);
  const p = CONTENT.pById.get(a.parcours);
  let ok = 0;
  const details = ids.map((id) => { const qq = CONTENT.qById.get(id); const c = answers[id] === qq.reponse; if (c) ok++; return { id, theme: qq.theme, correct: c }; });
  const score = Math.round((ok / ids.length) * 1000) / 10;
  const passed = a.kind === 'final' ? (score >= p.evaluation.final.seuil ? 1 : 0) : null;
  q('UPDATE attempts SET answers=?, score=?, passed=?, finished_at=? WHERE id=?').run(JSON.stringify(answers), score, passed, nowIso(), a.id);
  const obj = activity(`evaluation/${p.id}/${a.kind}`, a.kind === 'final' ? `QCM final — ${p.titre}` : `Pré-test — ${p.titre}`, 'assessment');
  const result = { score: { raw: ok, min: 0, max: ids.length, scaled: ok / ids.length }, completion: true, duration: isoDuration((Date.now() - Date.parse(a.started_at)) / 1000) };
  if (a.kind === 'final') emit(u, passed ? 'passed' : 'failed', obj, { ...result, success: !!passed });
  else emit(u, 'completed', obj, result);
  return { ok, total: ids.length, score, passed, details };
}

route('POST', '/api/evaluation/terminer', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const a = q('SELECT * FROM attempts WHERE id=? AND user_id=? AND finished_at IS NULL').get(str(b.id, 60), u.id);
  if (!a) throw new HttpError(404, 'Tentative introuvable ou déjà terminée');
  // délai de grâce d'une minute pour les envois tardifs : au-delà, seules les réponses sauvegardées comptent
  const late = a.deadline && Date.now() > Date.parse(a.deadline) + 60_000;
  const answers = late ? (a.answers ? JSON.parse(a.answers) : {}) : cleanAnswers(a, b.reponses);
  const r = finishAttempt(u, a, answers);
  const p = CONTENT.pById.get(a.parcours);
  // au pré-test, la correction détaillée est montrée ; au QCM final, seulement le bilan par thème
  if (a.kind === 'pretest') {
    r.corrections = JSON.parse(a.questions).map((id) => { const qq = CONTENT.qById.get(id); return { id, enonce: qq.enonce, choix: qq.choix, bonne: qq.reponse, donnee: answers[id] ?? null, explication: qq.explication }; });
  } else {
    const parTheme = {};
    for (const d of r.details) { parTheme[d.theme] ??= { ok: 0, total: 0 }; parTheme[d.theme].total++; if (d.correct) parTheme[d.theme].ok++; }
    r.parTheme = parTheme;
    r.seuil = p.evaluation.final.seuil;
  }
  delete r.details;
  return r;
});

route('POST', '/api/messages', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const texte = str(b.texte, 2000);
  if (texte.length < 5) throw new HttpError(400, 'Votre question est trop courte.');
  const seq = str(b.sequence, 40) || null;
  q('INSERT INTO messages (user_id, sequence, texte) VALUES (?,?,?)').run(u.id, seq, texte);
  emit(u, 'asked', activity(seq ? `sequence/${seq}` : `parcours/${u.parcours}`, seq || u.parcours, seq ? 'module' : 'course'), { response: texte });
  return { ok: true };
});

route('POST', '/api/satisfaction', async (req) => {
  const u = requireLearner(req);
  const b = await readJson(req);
  const notes = {};
  for (const it of CONTENT.satisfaction) { const n = Number(b.notes?.[it.id]); if (!(n >= 1 && n <= 5)) throw new HttpError(400, 'Répondez à toutes les affirmations.'); notes[it.id] = n; }
  q(`INSERT INTO satisfaction (user_id, notes, commentaire) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET notes=excluded.notes, commentaire=excluded.commentaire`)
    .run(u.id, JSON.stringify(notes), str(b.commentaire, 2000));
  return { ok: true };
});

route('GET', '/api/attestation', (req) => {
  const u = requireLearner(req);
  const sum = learnerSummary(u);
  if (!sum.termine) throw new HttpError(403, 'L’attestation est disponible après la réussite du parcours.');
  const p = CONTENT.pById.get(u.parcours);
  const last = q('SELECT finished_at FROM attempts WHERE user_id=? AND kind=? AND passed=1 ORDER BY finished_at DESC').get(u.id, 'final');
  return { nom: u.nom, dd: u.dd, agence: u.agence, parcours: p.titre, modalite: p.modalite, score: sum.meilleurScore, date: last?.finished_at, reference: `SAIEG-FE-${u.registration.slice(0, 8).toUpperCase()}` };
});

// ---------------------------------------------------------------- espace formateur
function learnerRows(filter = {}) {
  const users = q("SELECT * FROM users WHERE role='apprenant' ORDER BY dd, nom").all();
  return users.filter((u) => (!filter.dd || u.dd === filter.dd) && (!filter.parcours || u.parcours === filter.parcours)).map((u) => {
    const s = learnerSummary(u);
    const today = new Date().toISOString().slice(0, 10);
    return {
      ...publicUser(u), last_seen: u.last_seen, final_debloque: !!u.final_debloque,
      pct: s?.pct ?? 0, sequencesTerminees: s ? s.sequences.filter((x) => x.complete).length : 0, sequencesTotal: s ? s.sequences.length : 0,
      pretest: s?.pretest?.score ?? null, meilleurScore: s?.meilleurScore ?? null, passedFinal: !!s?.passedFinal, tentatives: s?.finals.length ?? 0,
      pratique: s?.pratique ? { score: s.pratique.score, passed: s.pratique.passed } : null,
      termine: !!s?.termine, enRetard: !s?.termine && u.echeance && u.echeance < today,
    };
  });
}

route('GET', '/api/formateur/tableau', (req) => {
  requireTrainer(req);
  const url = new URL(req.url, 'http://x');
  const rows = learnerRows({ parcours: url.searchParams.get('parcours') || '' });
  const parDd = {};
  for (const r of rows) {
    const k = r.dd || '—';
    parDd[k] ??= { dd: k, region: r.region, inscrits: 0, termines: 0, qcmPasses: 0, qcmReussis: 0, sommeScores: 0, enRetard: 0 };
    const d = parDd[k];
    d.inscrits++; if (r.termine) d.termines++; if (r.enRetard) d.enRetard++;
    if (r.tentatives) { d.qcmPasses++; d.sommeScores += r.meilleurScore || 0; if (r.passedFinal) d.qcmReussis++; }
  }
  const dds = Object.values(parDd).map((d) => ({ ...d, tauxReussite: d.qcmPasses ? Math.round((d.qcmReussis / d.qcmPasses) * 100) : null, scoreMoyen: d.qcmPasses ? Math.round(d.sommeScores / d.qcmPasses) : null }));
  const questionsOuvertes = q('SELECT COUNT(*) AS n FROM messages WHERE reponse IS NULL').get().n;
  const totals = { inscrits: rows.length, termines: rows.filter((r) => r.termine).length, enRetard: rows.filter((r) => r.enRetard).length, questionsOuvertes };
  return { totals, dds, apprenants: rows, parcours: CONTENT.parcours.map((p) => ({ id: p.id, titre: p.titre })) };
});

route('GET', '/api/formateur/apprenant/:id', (req, params) => {
  requireTrainer(req);
  const u = q("SELECT * FROM users WHERE id=? AND role='apprenant'").get(Number(params.id));
  if (!u) throw new HttpError(404, 'Apprenant introuvable');
  const p = CONTENT.pById.get(u.parcours);
  const prog = getProgress(u.id);
  return {
    user: { ...publicUser(u), last_seen: u.last_seen, final_debloque: !!u.final_debloque },
    parcours: { id: p.id, titre: p.titre, pratique: p.pratique || null, sequences: p.sequences.map((s) => ({ id: s.id, titre: s.titre, exercice: s.exercice.titre, preuve: prog[`exercice:${s.id}`]?.data?.preuve || null })) },
    resume: learnerSummary(u),
    messages: q('SELECT * FROM messages WHERE user_id=? ORDER BY created_at DESC').all(u.id),
    activite: q('SELECT statement FROM statements WHERE user_id=? ORDER BY stored DESC LIMIT 30').all(u.id).map((r) => { const s = JSON.parse(r.statement); return { date: s.timestamp, verbe: s.verb.display['fr-FR'], objet: s.object.definition?.name?.['fr-FR'] || s.object.id, score: s.result?.score?.scaled != null ? Math.round(s.result.score.scaled * 100) : null }; }),
  };
});

route('POST', '/api/formateur/apprenant/:id/debloquer', async (req, params) => {
  requireTrainer(req);
  await readJson(req);
  q("UPDATE users SET final_debloque=1 WHERE id=? AND role='apprenant'").run(Number(params.id));
  return { ok: true };
});

route('POST', '/api/formateur/apprenant/:id/tentative', async (req, params) => {
  requireTrainer(req);
  await readJson(req);
  // tentative supplémentaire : la dernière tentative échouée est archivée (score conservé dans les traces xAPI)
  const last = q("SELECT id FROM attempts WHERE user_id=? AND kind='final' AND finished_at IS NOT NULL AND passed=0 ORDER BY finished_at DESC").get(Number(params.id));
  if (!last) throw new HttpError(400, 'Aucune tentative échouée à annuler.');
  q("UPDATE attempts SET kind='pretest', parcours=parcours || ':archive' WHERE id=?").run(last.id);
  return { ok: true };
});

route('POST', '/api/formateur/apprenant/:id/pratique', async (req, params) => {
  const t = requireTrainer(req);
  const b = await readJson(req);
  const u = q("SELECT * FROM users WHERE id=? AND role='apprenant'").get(Number(params.id));
  if (!u) throw new HttpError(404, 'Apprenant introuvable');
  const p = CONTENT.pById.get(u.parcours);
  if (!p.pratique) throw new HttpError(400, 'Ce parcours n’a pas d’évaluation pratique.');
  const notes = {}; let total = 0; let max = 0;
  for (const c of p.pratique.criteres) {
    const n = Number(b.notes?.[c.id]);
    if (!(n >= 0 && n <= c.max)) throw new HttpError(400, `Note invalide pour « ${c.libelle} »`);
    notes[c.id] = n; total += n; max += c.max;
  }
  const score = Math.round((total / max) * 1000) / 10;
  const eliminatoire = p.pratique.eliminatoire && b.fauteSecurite === true;
  const passed = !eliminatoire && score >= p.pratique.seuil ? 1 : 0;
  q(`INSERT INTO pratique (user_id, notes, score, passed, commentaire, evaluateur, updated_at) VALUES (?,?,?,?,?,?,datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET notes=excluded.notes, score=excluded.score, passed=excluded.passed, commentaire=excluded.commentaire, evaluateur=excluded.evaluateur, updated_at=excluded.updated_at`)
    .run(u.id, JSON.stringify({ ...notes, fauteSecurite: !!eliminatoire }), score, passed, str(b.commentaire, 2000), t.id);
  emit(u, 'scored', activity(`pratique/${p.id}`, p.pratique.titre, 'performance'), { score: { raw: total, min: 0, max, scaled: total / max }, success: !!passed, completion: true });
  return { ok: true, score, passed: !!passed };
});

route('GET', '/api/formateur/messages', (req) => {
  requireTrainer(req);
  return q(`SELECT m.*, u.nom, u.dd, u.agence, u.parcours FROM messages m JOIN users u ON u.id=m.user_id ORDER BY (m.reponse IS NOT NULL), m.created_at DESC LIMIT 300`).all();
});

route('POST', '/api/formateur/messages/:id', async (req, params) => {
  const t = requireTrainer(req);
  const b = await readJson(req);
  const rep = str(b.reponse, 4000);
  if (rep.length < 2) throw new HttpError(400, 'Réponse vide');
  q("UPDATE messages SET reponse=?, repondu_par=?, answered_at=datetime('now') WHERE id=?").run(rep, t.id, Number(params.id));
  return { ok: true };
});

route('GET', '/api/formateur/codes', (req) => {
  requireTrainer(req);
  return q('SELECT c.*, (SELECT COUNT(*) FROM users u WHERE u.code=c.code) AS inscrits FROM codes c ORDER BY created_at DESC').all();
});

route('POST', '/api/formateur/codes', async (req) => {
  const t = requireTrainer(req);
  const b = await readJson(req);
  const parcours = str(b.parcours, 20);
  if (!CONTENT.pById.has(parcours)) throw new HttpError(400, 'Parcours inconnu');
  const dd = str(b.dd, 80);
  if (!dd) throw new HttpError(400, 'Indiquez la DD (ou la région pour les techniciens).');
  const dateFin = str(b.dateFin, 10);
  if (dateFin && !/^\d{4}-\d{2}-\d{2}$/.test(dateFin)) throw new HttpError(400, 'Date de fin invalide');
  const prefix = { agent: 'AG', admin: 'AD', technicien: 'TE' }[parcours];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = `${prefix}-` + Array.from({ length: 6 }, () => alphabet[crypto.randomInt(alphabet.length)]).join(''); } while (q('SELECT 1 FROM codes WHERE code=?').get(code));
  q('INSERT INTO codes (code, parcours, libelle, region, dd, date_fin, created_by) VALUES (?,?,?,?,?,?,?)')
    .run(code, parcours, str(b.libelle, 120) || `${CONTENT.pById.get(parcours).titre} — ${dd}`, str(b.region, 80), dd, dateFin || null, t.id);
  return { code };
});

route('POST', '/api/formateur/codes/:code/basculer', async (req, params) => {
  requireTrainer(req);
  await readJson(req);
  q('UPDATE codes SET actif = 1 - actif WHERE code=?').run(params.code);
  return { ok: true };
});

route('POST', '/api/formateur/formateurs', async (req) => {
  requireTrainer(req);
  const b = await readJson(req);
  const email = str(b.email, 120).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Adresse e-mail invalide.');
  if (typeof b.password !== 'string' || b.password.length < 10) throw new HttpError(400, 'Mot de passe d’au moins 10 caractères.');
  if (q('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'Ce compte existe déjà.');
  q("INSERT INTO users (email, nom, password, role, registration) VALUES (?,?,?,'formateur',?)").run(email, str(b.nom, 120) || email, hashPassword(b.password), crypto.randomUUID());
  return { ok: true };
});

function csvCell(v) { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
route('GET', '/api/formateur/export.csv', (req, _p, res) => {
  requireTrainer(req);
  const rows = learnerRows();
  const head = ['Nom', 'E-mail', 'Parcours', 'Région', 'DD', 'Agence', 'Habilitation', 'Inscription', 'Échéance', 'Dernière activité', 'Progression %', 'Séquences terminées', 'Pré-test %', 'Meilleur QCM %', 'QCM réussi', 'Tentatives', 'Pratique %', 'Pratique réussie', 'Parcours terminé'];
  const lines = [head.join(';')];
  for (const r of rows) {
    lines.push([r.nom, r.email, CONTENT.pById.get(r.parcours)?.titre, r.region, r.dd, r.agence, r.habilitation, r.created_at, r.echeance, r.last_seen, r.pct, `${r.sequencesTerminees}/${r.sequencesTotal}`, r.pretest, r.meilleurScore, r.passedFinal ? 'oui' : 'non', r.tentatives, r.pratique?.score, r.pratique ? (r.pratique.passed ? 'oui' : 'non') : '', r.termine ? 'oui' : 'non'].map(csvCell).join(';'));
  }
  send(res, 200, '\uFEFF' + lines.join('\r\n'), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="suivi-formation-eriparto-${new Date().toISOString().slice(0, 10)}.csv"` });
  return undefined;
});

// ---------------------------------------------------------------- xAPI (lecture et dépôt, sous-ensemble d'un LRS)
route('GET', '/xapi/statements', (req, _p, res) => {
  requireTrainer(req);
  const url = new URL(req.url, 'http://x');
  const limit = Math.min(500, Number(url.searchParams.get('limit')) || 100);
  const since = url.searchParams.get('since') || '';
  const verb = url.searchParams.get('verb') || '';
  let rows = q('SELECT statement FROM statements WHERE stored > ? ORDER BY stored DESC LIMIT ?').all(since, limit * 4);
  if (verb) rows = rows.filter((r) => JSON.parse(r.statement).verb.id === verb);
  send(res, 200, { statements: rows.slice(0, limit).map((r) => JSON.parse(r.statement)), more: '' }, { 'X-Experience-API-Version': '1.0.3' });
  return undefined;
});
route('POST', '/xapi/statements', async (req, _p, res) => {
  const u = requireUser(req);
  const b = await readJson(req);
  const list = Array.isArray(b) ? b : [b];
  const ids = [];
  for (const s of list.slice(0, 50)) {
    const verbKey = Object.keys(VERBS).find((k) => VERBS[k].id === s?.verb?.id);
    const objId = str(s?.object?.id, 500);
    if (!verbKey || !objId.startsWith(CONFIG.xapiBase)) throw new HttpError(400, 'Déclaration xAPI non acceptée (verbe ou activité inconnus).');
    const obj = { objectType: 'Activity', id: objId, definition: { name: { 'fr-FR': str(s.object.definition?.name?.['fr-FR'], 200) || objId } } };
    ids.push(emit(u, verbKey, obj, s.result && typeof s.result === 'object' ? s.result : undefined).id);
  }
  send(res, 200, ids, { 'X-Experience-API-Version': '1.0.3' });
  return undefined;
});
route('GET', '/xapi/about', () => ({ version: ['1.0.3'] }));

// ---------------------------------------------------------------- vidéos et sous-titres
// Jeton signé dans l'adresse des vidéos : certains lecteurs (iPhone/iPad, Firefox selon les réglages)
// chargent les vidéos sans envoyer le cookie de session. Le jeton suffit alors à prouver l'accès.
const MEDIA_SECRET = process.env.MEDIA_SECRET || crypto.randomBytes(32).toString('hex');
const MEDIA_TTL_S = 12 * 3600;
function mediaToken(userId, fichier) {
  const exp = Math.floor(Date.now() / 1000) + MEDIA_TTL_S;
  const sig = crypto.createHmac('sha256', MEDIA_SECRET).update(`${userId}.${exp}.${fichier}`).digest('base64url');
  return `${userId}.${exp}.${sig}`;
}
function checkMediaToken(token, fichier) {
  const m = /^(\d+)\.(\d+)\.([A-Za-z0-9_-]{43})$/.exec(token || '');
  if (!m || Number(m[2]) < Date.now() / 1000) return false;
  const good = crypto.createHmac('sha256', MEDIA_SECRET).update(`${m[1]}.${m[2]}.${fichier}`).digest();
  const given = Buffer.from(m[3], 'base64url');
  return given.length === good.length && crypto.timingSafeEqual(given, good) && !!q('SELECT 1 FROM users WHERE id=?').get(Number(m[1]));
}
function srtToVtt(srt) {
  return 'WEBVTT\n\n' + srt.replace(/\r/g, '').replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2').trim() + '\n';
}
function serveMedia(req, res, name, token) {
  const m = /^([A-Za-z0-9_-]+)\.(mp4|webm|vtt)$/.exec(name);
  if (!m) throw new HttpError(404, 'Introuvable');
  if (!checkMediaToken(token, m[1])) requireUser(req);
  const known = Object.values(CONTENT.videos).some((v) => v.fichier === m[1]);
  if (!known) throw new HttpError(404, 'Introuvable');
  if (m[2] === 'vtt') {
    const srt = path.join(CONFIG.mediaDir, m[1] + '.srt');
    const vtt = path.join(CONFIG.mediaDir, m[1] + '.vtt');
    let body;
    if (fs.existsSync(vtt)) body = fs.readFileSync(vtt, 'utf8');
    else if (fs.existsSync(srt)) body = srtToVtt(fs.readFileSync(srt, 'utf8'));
    else throw new HttpError(404, 'Sous-titres absents');
    send(res, 200, body, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
    return;
  }
  const file = path.join(CONFIG.mediaDir, m[1] + '.' + m[2]);
  let stat;
  try { stat = fs.statSync(file); } catch { throw new HttpError(404, 'Vidéo non installée sur ce serveur'); }
  const range = req.headers.range;
  const base = { ...SECURITY_HEADERS, 'Content-Type': m[2] === 'webm' ? 'video/webm' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' };
  if (range) {
    const r = /bytes=(\d*)-(\d*)/.exec(range);
    let start = r && r[1] ? Number(r[1]) : 0;
    let end = r && r[2] ? Number(r[2]) : stat.size - 1;
    if (r && !r[1] && r[2]) { start = stat.size - Number(r[2]); end = stat.size - 1; }
    if (start >= stat.size || end >= stat.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...base, 'Content-Length': stat.size });
    fs.createReadStream(file).pipe(res);
  }
}

// ---------------------------------------------------------------- fichiers statiques
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(CONFIG.publicDir, rel));
  if (!file.startsWith(CONFIG.publicDir + path.sep)) return send(res, 403, 'Interdit');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Introuvable');
    const ext = path.extname(file);
    const etag = `"${st.size.toString(16)}-${st.mtimeMs.toString(16)}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, SECURITY_HEADERS); return res.end(); }
    const cache = ['.html', '.js', '.css', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache, ETag: etag });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

// ---------------------------------------------------------------- serveur
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  try {
    if (req.method === 'POST') {
      // protection CSRF : en plus du cookie SameSite=Strict, chaque écriture doit porter l'en-tête X-Requested-With
      if (req.headers['x-requested-with'] !== 'formation-eriparto' && !pathname.startsWith('/xapi/')) throw new HttpError(403, 'Requête refusée');
    }
    if (pathname.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) return serveMedia(req, res, pathname.slice(7), url.searchParams.get('t'));
    if (pathname.startsWith('/api/') || pathname.startsWith('/xapi/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        const out = await r.handler(req, params, res);
        if (out !== undefined && !res.headersSent) send(res, 200, out);
        return;
      }
      throw new HttpError(404, 'Route inconnue');
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
    throw new HttpError(405, 'Méthode non autorisée');
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { erreur: e.status ? e.message : 'Erreur interne du serveur' });
  }
});

if (require.main === module) {
  server.listen(CONFIG.port, CONFIG.host, () => {
    const vids = Object.values(CONTENT.videos).filter((v) => fs.existsSync(path.join(CONFIG.mediaDir, v.fichier + '.mp4'))).length;
    console.log(`Plateforme de formation eRiparto : http://localhost:${CONFIG.port}  (${vids}/${Object.keys(CONTENT.videos).length} vidéos installées)`);
  });
  // nettoyage des sessions expirées
  setInterval(() => q('DELETE FROM sessions WHERE expires < ?').run(nowIso()), 3600_000).unref();
}

module.exports = { server, db, CONTENT, CONFIG, hashPassword, srtToVtt };
