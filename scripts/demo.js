'use strict';
// Remplit la base avec des données FICTIVES pour une démonstration du suivi formateur.
// Usage : DATA_DIR=./data-demo node scripts/demo.js   (ne pas lancer sur la base de production)
const crypto = require('node:crypto');
const { db, CONTENT, hashPassword } = require('../server.js');

const q = (sql) => db.prepare(sql);
if (q("SELECT COUNT(*) n FROM users WHERE role='apprenant'").get().n > 0) {
  console.log('La base contient déjà des apprenants : démonstration non ajoutée.');
  process.exit(0);
}
const sessions = [
  { code: 'AG-DEMO01', parcours: 'agent', region: 'Blida', dd: 'DD Tipaza', n: 18, done: 12 },
  { code: 'AG-DEMO02', parcours: 'agent', region: 'Blida', dd: 'DD Blida', n: 15, done: 9 },
  { code: 'AG-DEMO03', parcours: 'agent', region: 'Oran', dd: 'DD Oran', n: 20, done: 6 },
  { code: 'AD-DEMO01', parcours: 'admin', region: 'Sétif', dd: 'DD Sétif', n: 2, done: 1 },
  { code: 'TE-DEMO01', parcours: 'technicien', region: 'Blida', dd: 'Région Blida', n: 8, done: 3 },
];
const prenoms = ['Amel', 'Karim', 'Yacine', 'Samia', 'Nadia', 'Mourad', 'Lynda', 'Sofiane', 'Imene', 'Walid', 'Rym', 'Bilal', 'Asma', 'Hichem', 'Sarah', 'Nassim', 'Feriel', 'Rachid', 'Meriem', 'Adel'];
const pw = hashPassword('demo-demo-demo');
const ins = q(`INSERT INTO users (email, nom, password, role, parcours, region, dd, agence, habilitation, code, registration, echeance, last_seen)
  VALUES (?,?,?,'apprenant',?,?,?,?,?,?,?,?,datetime('now', ?))`);
const prog = q(`INSERT OR REPLACE INTO progress (user_id, item, status, value, data) VALUES (?,?,?,?,?)`);
const att = q(`INSERT INTO attempts (id, user_id, kind, parcours, questions, answers, score, passed, started_at, deadline, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
let k = 0;
for (const s of sessions) {
  q('INSERT INTO codes (code, parcours, libelle, region, dd, date_fin) VALUES (?,?,?,?,?,?)').run(s.code, s.parcours, `Démonstration — ${s.dd}`, s.region, s.dd, '2027-01-05');
  const p = CONTENT.pById.get(s.parcours);
  for (let i = 0; i < s.n; i++, k++) {
    const nom = `${prenoms[k % prenoms.length]} Exemple${k + 1}`;
    const id = ins.run(`demo${k + 1}@exemple.dz`, nom, pw, s.parcours, s.region, s.dd, s.parcours === 'agent' ? `Agence ${s.dd.replace('DD ', '')} ${(i % 3) + 1}` : 'Service exploitation',
      s.parcours === 'technicien' ? `BR-${1000 + k}` : '', s.code, crypto.randomUUID(), '2027-01-05', `-${(k * 7) % 72} hours`).lastInsertRowid;
    const finished = i < s.done;
    const nSeq = finished ? p.sequences.length : (i % (p.sequences.length + 1));
    p.sequences.forEach((seq, si) => {
      if (si >= nSeq) return;
      seq.videos.forEach((v) => prog.run(id, `video:${seq.id}:${v}`, 'termine', 1, null));
      prog.run(id, `exercice:${seq.id}`, 'termine', 1, JSON.stringify({ etapes: seq.exercice.etapes.map(() => true), preuve: 'Réponse de démonstration.' }));
      seq.quiz.forEach((qid, qi) => prog.run(id, `quiz:${seq.id}:${qid}`, 'repondu', (qi + k) % 5 ? 1 : 0, JSON.stringify({ choix: 0 })));
      prog.run(id, `ouvert:${seq.id}`, 'ouvert', null, null);
      prog.run(id, `sequence:${seq.id}`, 'termine', 1, null);
    });
    const ids = CONTENT.questions.filter((x) => x.publics.includes(p.id)).slice(0, 10).map((x) => x.id);
    att.run(crypto.randomUUID(), id, 'pretest', p.id, JSON.stringify(ids), '{}', 40 + (k * 7) % 40, null, '2026-12-22T08:00:00Z', null, '2026-12-22T08:10:00Z');
    if (finished) {
      const score = 80 + (k * 3) % 21;
      att.run(crypto.randomUUID(), id, 'final', p.id, JSON.stringify(ids), '{}', score, 1, '2026-12-28T09:00:00Z', '2026-12-28T09:30:00Z', '2026-12-28T09:24:00Z');
      if (p.pratique) q('INSERT INTO pratique (user_id, notes, score, passed) VALUES (?,?,?,1)').run(id, JSON.stringify(Object.fromEntries(p.pratique.criteres.map((c) => [c.id, c.max]))), 90);
    }
  }
}
const firsts = q("SELECT id FROM users WHERE role='apprenant' AND parcours='agent' ORDER BY id LIMIT 2").all();
q('INSERT INTO messages (user_id, sequence, texte) VALUES (?,?,?)').run(firsts[0].id, 'agent-s3', 'Pour un compte flotte, faut-il une carte principale dès la création ?');
q('INSERT INTO messages (user_id, sequence, texte) VALUES (?,?,?)').run(firsts[1].id, 'agent-s4', 'Un client peut-il recevoir l’état de ses charges par e-mail ?');
console.log(`Démonstration : ${k} apprenants fictifs créés (mot de passe : demo-demo-demo).`);
