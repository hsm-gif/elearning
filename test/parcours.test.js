'use strict';
// Test de bout en bout : formateur, code d'inscription, apprenant, séquence, QCM, suivi, xAPI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'formation-test-'));
process.env.MEDIA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'formation-media-'));
process.env.ADMIN_EMAIL = 'formateur@test.dz';
process.env.ADMIN_PASSWORD = 'motdepasse-formateur';
fs.writeFileSync(path.join(process.env.MEDIA_DIR, 'V02_fondamentaux_recharge.srt'), '1\n00:00:01,000 --> 00:00:02,500\nBonjour\n');
fs.writeFileSync(path.join(process.env.MEDIA_DIR, 'V02_fondamentaux_recharge.mp4'), Buffer.alloc(1000, 1));

const { server, CONTENT } = require('../server.js');
let base;

function client() {
  let cookie = '';
  return async function call(method, url, body) {
    const r = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json', 'X-Requested-With': 'formation-eriparto' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const type = r.headers.get('content-type') || '';
    return { status: r.status, body: type.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  };
}

test.before(() => new Promise((res) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; res(); })));
test.after(() => server.close());

test('contenus : 3 parcours, 62 questions, chaque question a une bonne réponse valide', () => {
  assert.equal(CONTENT.parcours.length, 3);
  assert.equal(CONTENT.questions.length, 62);
  for (const q of CONTENT.questions) assert.ok(q.reponse >= 0 && q.reponse < q.choix.length, q.id);
  const agent = CONTENT.pById.get('agent');
  assert.equal(agent.sequences.length, 5);
  for (const p of CONTENT.parcours) assert.ok(CONTENT.questions.filter((q) => q.publics.includes(p.id)).length >= p.evaluation.final.nombre, p.id);
});

test('parcours complet d’un agent d’agence', async () => {
  const f = client();
  const a = client();
  assert.equal((await f('POST', '/api/connexion', { email: 'formateur@test.dz', password: 'faux' })).status, 401);
  assert.equal((await f('POST', '/api/connexion', { email: 'formateur@test.dz', password: 'motdepasse-formateur' })).status, 200);
  const code = (await f('POST', '/api/formateur/codes', { parcours: 'agent', dd: 'DD Tipaza', region: 'Blida' })).body.code;
  assert.match(code, /^AG-[A-Z0-9]{6}$/);

  // protections : pas d'écriture sans en-tête, pas d'accès formateur pour un apprenant
  const raw = await fetch(base + '/api/inscription', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(raw.status, 403);
  assert.equal((await a('POST', '/api/inscription', { code: 'AG-XXXXXX', nom: 'Test', email: 't@t.dz', password: '1234567890' })).status, 400);
  assert.equal((await a('POST', '/api/inscription', { code, nom: 'Amel Test', email: 'amel@test.dz', password: 'mot-de-passe-1', agence: 'Agence Hadjout' })).status, 200);
  assert.equal((await a('GET', '/api/formateur/tableau')).status, 403);

  const me = (await a('GET', '/api/moi')).body;
  assert.equal(me.user.dd, 'DD Tipaza');
  assert.equal(me.parcours.id, 'agent');
  assert.ok(!JSON.stringify(me.quiz).includes('"reponse"'), 'les bonnes réponses ne sont pas envoyées au navigateur');

  // le QCM final est fermé tant que les séquences ne sont pas terminées
  assert.equal((await a('POST', '/api/evaluation/demarrer', { type: 'final' })).status, 403);

  // pré-test
  const pre = (await a('POST', '/api/evaluation/demarrer', { type: 'pretest' })).body;
  assert.equal(pre.questions.length, 10);
  const preRes = (await a('POST', '/api/evaluation/terminer', { id: pre.id, reponses: {} })).body;
  assert.equal(preRes.score, 0);
  assert.equal(preRes.corrections.length, 10);

  // toutes les séquences
  for (const s of me.parcours.sequences) {
    await a('POST', '/api/sequence/ouvrir', { sequence: s.id });
    for (const v of s.videos) {
      const r1 = (await a('POST', '/api/video', { sequence: s.id, video: v, pct: 0.5, position: 100 })).body;
      assert.equal(r1.termine, false);
      assert.equal((await a('POST', '/api/video', { sequence: s.id, video: v, pct: 0.95 })).body.termine, true);
    }
    assert.equal((await a('POST', '/api/exercice', { sequence: s.id, etapes: s.exercice.etapes.map(() => true), preuve: '' })).body.termine, false);
    assert.equal((await a('POST', '/api/exercice', { sequence: s.id, etapes: s.exercice.etapes.map(() => true), preuve: 'UID 04:1A:2B, solde 2000 DA' })).body.termine, true);
    for (const qid of s.quiz) {
      const r = (await a('POST', '/api/quiz', { sequence: s.id, question: qid, choix: CONTENT.qById.get(qid).reponse })).body;
      assert.equal(r.correct, true);
    }
  }
  let resume = (await a('GET', '/api/moi')).body.resume;
  assert.ok(resume.allSeq && resume.finalOuvert);
  assert.equal(resume.pct, 80);

  // QCM final : un premier échec puis une réussite
  const f1 = (await a('POST', '/api/evaluation/demarrer', { type: 'final' })).body;
  assert.equal(f1.questions.length, 20);
  assert.ok(Date.parse(f1.deadline) - Date.now() > 29 * 60_000);
  const r1 = (await a('POST', '/api/evaluation/terminer', { id: f1.id, reponses: {} })).body;
  assert.equal(r1.passed, 0);
  assert.ok(!r1.corrections, 'pas de correction détaillée au QCM final');
  const f2 = (await a('POST', '/api/evaluation/demarrer', { type: 'final' })).body;
  const good = Object.fromEntries(f2.questions.map((x) => [x.id, CONTENT.qById.get(x.id).reponse]));
  await a('POST', '/api/evaluation/sauvegarder', { id: f2.id, reponses: good });
  const again = (await a('POST', '/api/evaluation/demarrer', { type: 'final' })).body;
  assert.equal(again.id, f2.id, 'une tentative en cours est reprise');
  assert.deepEqual(again.answers, good);
  const r2 = (await a('POST', '/api/evaluation/terminer', { id: f2.id, reponses: good })).body;
  assert.equal(r2.score, 100);
  assert.equal(r2.passed, 1);

  resume = (await a('GET', '/api/moi')).body.resume;
  assert.equal(resume.termine, true);
  assert.equal((await a('GET', '/api/attestation')).body.nom, 'Amel Test');

  // question au formateur et réponse
  await a('POST', '/api/messages', { sequence: 'agent-s3', texte: 'Question de test sur les flottes' });
  const msgs = (await f('GET', '/api/formateur/messages')).body;
  assert.equal(msgs.length, 1);
  await f('POST', `/api/formateur/messages/${msgs[0].id}`, { reponse: 'Réponse du formateur' });
  assert.equal((await a('GET', '/api/moi')).body.messages[0].reponse, 'Réponse du formateur');

  // suivi formateur
  const tab = (await f('GET', '/api/formateur/tableau')).body;
  assert.equal(tab.totals.inscrits, 1);
  assert.equal(tab.dds[0].dd, 'DD Tipaza');
  assert.equal(tab.dds[0].tauxReussite, 100);
  const csv = await f('GET', '/api/formateur/export.csv');
  assert.match(csv.body, /Amel Test/);

  // traces xAPI
  const x = (await f('GET', '/xapi/statements?limit=200')).body.statements;
  const verbs = new Set(x.map((s) => s.verb.id.split('/').pop()));
  for (const v of ['registered', 'launched', 'experienced', 'answered', 'completed', 'failed', 'passed', 'asked']) assert.ok(verbs.has(v), v);
  assert.ok(x.every((s) => !JSON.stringify(s.actor).includes('@')), 'aucune adresse e-mail dans les traces');
});

test('technicien : habilitation obligatoire et évaluation pratique', async () => {
  const f = client();
  await f('POST', '/api/connexion', { email: 'formateur@test.dz', password: 'motdepasse-formateur' });
  const code = (await f('POST', '/api/formateur/codes', { parcours: 'technicien', dd: 'Région Blida' })).body.code;
  const t = client();
  assert.equal((await t('POST', '/api/inscription', { code, nom: 'Karim Test', email: 'karim@test.dz', password: 'mot-de-passe-2' })).status, 400);
  assert.equal((await t('POST', '/api/inscription', { code, nom: 'Karim Test', email: 'karim@test.dz', password: 'mot-de-passe-2', habilitation: 'BR-1234' })).status, 200);
  const id = (await f('GET', '/api/formateur/tableau')).body.apprenants.find((x) => x.nom === 'Karim Test').id;
  const notes = { S: 4, M: 4, D: 4, A: 4, T: 4 };
  assert.equal((await f('POST', `/api/formateur/apprenant/${id}/pratique`, { notes, fauteSecurite: true })).body.passed, false, 'faute de sécurité éliminatoire');
  assert.equal((await f('POST', `/api/formateur/apprenant/${id}/pratique`, { notes })).body.passed, true);
  await f('POST', `/api/formateur/apprenant/${id}/debloquer`, {});
  assert.equal((await t('POST', '/api/evaluation/demarrer', { type: 'final' })).status, 200);
});

test('vidéos : accès réservé, lecture par plages, sous-titres WebVTT', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/media/V02_fondamentaux_recharge.mp4')).status, 401);
  const f = client();
  await f('POST', '/api/connexion', { email: 'formateur@test.dz', password: 'motdepasse-formateur' });
  const vtt = await f('GET', '/media/V02_fondamentaux_recharge.vtt');
  assert.match(vtt.body, /^WEBVTT/);
  assert.match(vtt.body, /00:00:01\.000 --> 00:00:02\.500/);
  const r = await fetch(base + '/media/V02_fondamentaux_recharge.mp4', { headers: { Range: 'bytes=0-99', Cookie: (await (async () => { const res = await fetch(base + '/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'formation-eriparto' }, body: JSON.stringify({ email: 'formateur@test.dz', password: 'motdepasse-formateur' }) }); return res.headers.get('set-cookie').split(';')[0]; })()) } });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 100);
  assert.equal((await f('GET', '/media/../server.js')).status, 404);
});

test('sécurité : en-têtes et fichiers hors du dossier public', async () => {
  const r = await fetch(base + '/');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const bad = await fetch(base + '/%2e%2e/server.js');
  assert.notEqual(bad.status, 200);
});
