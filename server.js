import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

const app = express();
app.use(express.json({ limit: '30mb' }));
const DIR = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(DIR, 'public')));
app.get('/', (req, res) => res.sendFile(path.join(DIR, 'public', 'index.html')));

// Login em token criptografado (AES-256-GCM): funciona em servidores sem memória fixa, como a Vercel
const KEY = crypto.createHash('sha256').update(process.env.SESSION_SECRET || 'mail-web-chave-padrao').digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
}
function unseal(tok) {
  try {
    const b = Buffer.from(tok, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
  } catch { return null; }
}

// Sessões só na memória (nada gravado em disco)
const sessions = new Map();

// Converte imagens coladas (data:) em anexos embutidos (cid), que todos os clientes de e-mail mostram
function inlineImages(html) {
  if (!html) return { html: undefined, att: [] };
  const att = [];
  html = html.replace(/src="data:(image\/[\w.+-]+);base64,([^"]+)"/g, (_, type, data) => {
    const cid = crypto.randomBytes(8).toString('hex') + '@mail-web';
    att.push({ filename: 'imagem' + (att.length + 1) + '.' + (type.split('/')[1].replace('jpeg', 'jpg').replace(/\+.*/, '')), content: data, encoding: 'base64', contentType: type, cid });
    return `src="cid:${cid}"`;
  });
  return { html, att };
}

// Uma conexão IMAP persistente por sessão: evita refazer login a cada clique
async function client(s) {
  if (s.c?.usable) return s.c;
  if (s.connecting) return s.connecting;
  const c = new ImapFlow({
    host: 'imap.mail.me.com', port: 993, secure: true,
    auth: { user: s.user, pass: s.pass }, logger: false,
  });
  c.on('error', (e) => console.error('IMAP:', e.code || e.message));
  c.on('close', () => { if (s.c === c) s.c = null; });
  s.connecting = c.connect().then(() => { s.c = c; return c; }).finally(() => { s.connecting = null; });
  return s.connecting;
}

// Na Vercel o servidor "congela" entre pedidos e a conexão IMAP morre:
// se falhar por conexão, descarta e tenta de novo com uma nova
async function inFolder(s, folder, fn, retry = true) {
  try {
    const c = await client(s);
    const lock = await c.getMailboxLock(folder);
    try { return await fn(c); } finally { lock.release(); }
  } catch (e) {
    const dead = /connection|socket|ECONNRESET|ETIMEOUT|EPIPE|closed/i.test(e.message + (e.code || ''));
    if (!retry || !dead) throw e;
    try { s.c?.close(); } catch {}
    s.c = null;
    return inFolder(s, folder, fn, false);
  }
}

function auth(req, res, next) {
  const tok = req.get('x-session') || '';
  let s = sessions.get(tok);
  if (!s) {
    const d = unseal(tok);
    if (d) { s = { user: d.user, pass: d.pass, cache: new Map() }; sessions.set(tok, s); }
  }
  if (!s) return res.status(401).json({ error: 'Sessão expirada' });
  req.s = s; next();
}

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); } catch (e) { console.error(req.path, e.message); res.status(500).json({ error: e.message }); }
};

const ghash = (a) => crypto.createHash('sha256').update((a || '').trim().toLowerCase()).digest('hex');
// Categorias no estilo do Mail do macOS (aproximação por regras)
function categorize(addr = '', subject = '', headers = '') {
  const a = addr.toLowerCase(), s = (subject || '').toLowerCase(), h = headers.toLowerCase();
  const T = /(pedido|compra|recibo|fatura|nota fiscal|pagamento|boleto|pix|entrega|enviado|rastreio|reserva|ingresso|order|receipt|invoice|payment|shipped|shipping|delivery|booking|confirma[cç][aã]o|confirmation|transa[cç][aã]o|transaction|statement|extrato)/;
  const P = /(promo|oferta|desconto|cupom|% ?off|liquida|black friday|sale|deal|frete gr[aá]tis|newsletter|imperd[ií]vel|[uú]ltimas horas|exclusiv|save \d|economize)/;
  const bulk = /list-unsubscribe|list-id|precedence: *(bulk|list)/.test(h);
  const robot = /(no-?reply|nao-?responda|notifica|notification|alert|update|news|info@|mailer|marketing|support@|hello@|team@)/.test(a);
  if (T.test(s)) return 'transacoes';
  if (P.test(s) || (bulk && /(marketing|promo|offers|deals|news)/.test(a))) return 'promocoes';
  if (bulk || robot) return 'atualizacoes';
  return 'principal';
}
const clean = (t) => (t || '').replace(/\s+/g, ' ').trim().slice(0, 180);

async function parseFull(s, folder, uid) {
  const key = folder + ':' + uid;
  if (s.cache.has(key)) return s.cache.get(key);
  const p = (async () => {
    const m = await inFolder(s, folder, async (c) => {
      const { content } = await c.download(String(uid), undefined, { uid: true });
      return simpleParser(content);
    });
    return {
      subject: m.subject || '(sem assunto)', from: m.from?.text || '', fromName: m.from?.value?.[0]?.name || m.from?.value?.[0]?.address || '',
      fromAddr: m.from?.value?.[0]?.address || '', hash: ghash(m.from?.value?.[0]?.address), to: m.to?.text || '', cc: m.cc?.text || '', date: m.date,
      html: m.html || null, text: m.text || '', messageId: m.messageId || null, bcc: m.bcc?.text || '',
      attachments: (m.attachments || []).map((a, i) => ({ i, name: a.filename || 'anexo', size: a.size, type: a.contentType, inline: a.contentDisposition === 'inline' && !!a.cid })).filter((a) => !a.inline),
      _att: m.attachments || [],
    };
  })();
  s.cache.set(key, p);
  p.catch(() => s.cache.delete(key));
  return p;
}

app.post('/api/login', async (req, res) => {
  const { user, pass } = req.body;
  const s = { user, pass, cache: new Map() };
  try {
    await client(s);
    const id = seal({ user, pass });
    sessions.set(id, s);
    res.json({ session: id, user, hash: ghash(user) });
  } catch {
    res.status(401).json({ error: 'Falha no login. Use uma senha de app de account.apple.com.' });
  }
});

app.post('/api/logout', (req, res) => {
  const s = sessions.get(req.get('x-session'));
  s?.c?.logout().catch(() => {});
  sessions.delete(req.get('x-session'));
  res.json({ ok: true });
});

app.get('/api/folders', auth, wrap(async (req) => {
  let list;
  try { list = await (await client(req.s)).list({ statusQuery: { unseen: true, messages: true } }); }
  catch { try { req.s.c?.close(); } catch {} req.s.c = null; list = await (await client(req.s)).list({ statusQuery: { unseen: true, messages: true } }); }
  req.s.special = Object.fromEntries(list.filter((f) => f.specialUse).map((f) => [f.specialUse, f.path]));
  return list.map((f) => ({ path: f.path, name: f.name, special: f.specialUse || null, unseen: f.status?.unseen || 0, total: f.status?.messages || 0 }));
}));

// Caixas inteligentes (procuram na Entrada)
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const SMART = {
  unread: () => ({ seen: false }),
  flagged: () => ({ flagged: true }),
  att: () => ({ header: { 'content-type': 'multipart/mixed' } }),
  today: () => ({ since: today() }),
};
app.get('/api/smart', auth, wrap(async (req) => inFolder(req.s, 'INBOX', async (c) => {
  const out = {};
  for (const k of Object.keys(SMART)) out[k] = ((await c.search(SMART[k](), { uid: true })) || []).length;
  return out;
})));

app.get('/api/messages', auth, wrap(async (req) => {
  const folder = req.query.folder || 'INBOX';
  const s = req.s;
  const limit = Math.min(+req.query.limit || 50, 500);
  const q = (req.query.q || '').trim();
  const smart = SMART[req.query.smart]?.();
  const out = await inFolder(s, folder, async (c) => {
    const total = c.mailbox.exists;
    if (!total) return [];
    let range;
    if (q || smart) {
      const crit = { ...(smart || {}) };
      if (q) crit.or = [{ subject: q }, { from: q }, { to: q }, { body: q }];
      const uids = await c.search(crit, { uid: true });
      if (!uids?.length) return [];
      range = uids.slice(-limit).join(',');
    } else range = `${Math.max(1, total - limit + 1)}:*`;
    const res = [];
    for await (const m of c.fetch(range, { 
      uid: true, envelope: true, flags: true, bodyStructure: true,
      bodyParts: ['1'], headers: ['list-unsubscribe', 'list-id', 'precedence'],
    }, { uid: !!(q || smart) })) {
      let preview = '';
      const raw = m.bodyParts?.get('1');
      if (raw) preview = raw.toString('utf8', 0, 1500);
      const hasAtt = JSON.stringify(m.bodyStructure || {}).includes('"attachment"');
      res.push({
        uid: m.uid, subject: m.envelope.subject || '(sem assunto)',
        from: m.envelope.from?.[0]?.name || m.envelope.from?.[0]?.address || '',
        fromAddr: m.envelope.from?.[0]?.address || '', hash: ghash(m.envelope.from?.[0]?.address),
        date: m.envelope.date, answered: m.flags.has('\\Answered'), seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'),
        hasAtt, rawPreview: preview,
        cat: categorize(m.envelope.from?.[0]?.address, m.envelope.subject, m.headers?.toString() || ''),
      });
    }
    return res.sort((a, b) => b.uid - a.uid);
  });
  // Limpa a prévia (remove HTML/quoted-printable básico)
  for (const m of out) {
    m.preview = clean(m.rawPreview.replace(/^--\S+$/gm, '').replace(/^Content-[\w-]+:.*$/gim, '').replace(/^\s+\w+=.*$/gm, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ')
      .replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, ''));
    if (/^[A-Za-z0-9+/=\s]{200,}$/.test(m.preview)) m.preview = '';
    delete m.rawPreview;
  }
  // Pré-carrega os 8 primeiros em segundo plano para abrir instantâneo
  (async () => { for (const m of out.slice(0, 8)) await parseFull(s, folder, m.uid).catch(() => {}); })();
  return out;
}));

app.get('/api/message/:uid', auth, wrap(async (req) => {
  const folder = req.query.folder || 'INBOX';
  const { _att, ...m } = await parseFull(req.s, folder, req.params.uid);
  if (req.query.peek !== '1') inFolder(req.s, folder, (c) => c.messageFlagsAdd(req.params.uid, ['\\Seen'], { uid: true })).catch(() => {});
  return m;
}));

// Baixar anexo (token vai na URL para funcionar em <a href>)
app.get('/api/attachment/:uid/:i', (req, res, next) => { req.headers['x-session'] ||= req.query.s; next(); }, auth, async (req, res) => {
  try {
    const m = await parseFull(req.s, req.query.folder || 'INBOX', req.params.uid);
    const a = m._att[+req.params.i];
    if (!a) return res.status(404).end();
    res.set('content-type', a.contentType || 'application/octet-stream');
    res.set('content-disposition', `${req.query.dl ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.filename || 'anexo')}`);
    res.send(a.content);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== Pastas (criadas/alteradas direto no iCloud via IMAP) =====
const invalidateFolders = (s) => { s.special = null; };
app.post('/api/folder', auth, wrap(async (req) => {
  const { name, parent } = req.body;
  if (!name?.trim()) throw new Error('Informe um nome');
  const c = await client(req.s);
  let full = name.trim();
  if (parent) {
    const l = await c.list();
    const d = l.find((f) => f.path === parent)?.delimiter || '/';
    full = parent + d + full;
  }
  const r = await c.mailboxCreate(full);
  try { await c.mailboxSubscribe(r.path); } catch {}
  invalidateFolders(req.s);
  return { path: r.path };
}));
app.patch('/api/folder', auth, wrap(async (req) => {
  const { path: from, name } = req.body;
  if (!name?.trim()) throw new Error('Informe um nome');
  const c = await client(req.s);
  const l = await c.list();
  const f = l.find((x) => x.path === from);
  if (!f || f.specialUse || from === 'INBOX') throw new Error('Esta pasta não pode ser renomeada');
  const d = f.delimiter || '/';
  const parts = from.split(d); parts[parts.length - 1] = name.trim();
  const r = await c.mailboxRename(from, parts.join(d));
  invalidateFolders(req.s);
  return { path: r.newPath };
}));
app.delete('/api/folder', auth, wrap(async (req) => {
  const p = req.body.path;
  const c = await client(req.s);
  const f = (await c.list()).find((x) => x.path === p);
  if (!f || f.specialUse || p === 'INBOX') throw new Error('Esta pasta não pode ser apagada');
  await c.mailboxDelete(p);
  invalidateFolders(req.s);
  return { ok: true };
}));
// Apagar definitivamente tudo de uma pasta (Lixo / Lixo Eletrônico)
app.post('/api/empty', auth, wrap(async (req) => inFolder(req.s, req.body.folder, async (c) => {
  if (c.mailbox.exists) await c.messageDelete('1:*');
  return { ok: true };
})));

// ===== Rascunhos =====
app.post('/api/draft', auth, wrap(async (req) => {
  const { to, cc, bcc, subject, text, name, replace, attachments } = req.body;
  const s = req.s;
  const c = await client(s);
  if (!s.special) { const l = await c.list(); s.special = Object.fromEntries(l.filter((f) => f.specialUse).map((f) => [f.specialUse, f.path])); }
  const dir = s.special['\\Drafts'] || 'Drafts';
  const ih = inlineImages(req.body.html);
  const raw = await new MailComposer({ from: name ? { name, address: s.user } : s.user, to, cc, bcc, subject, text, html: ih.html, date: new Date(),
    attachments: [...ih.att, ...(attachments || [])].map((a) => a.cid ? a : ({ filename: a.name, content: a.data, encoding: 'base64', contentType: a.type })) }).compile().build();
  const r = await c.append(dir, raw, ['\\Seen', '\\Draft']);
  if (replace) await inFolder(s, dir, (cc2) => cc2.messageDelete(String(replace), { uid: true })).catch(() => {});
  return { uid: r?.uid || null, folder: dir };
}));

app.post('/api/action', auth, wrap(async (req) => {
  const { folder, action, dest: moveTo } = req.body;
  const uid = Array.isArray(req.body.uid) ? req.body.uid.join(',') : String(req.body.uid);
  const s = req.s;
  const target = { trash: '\\Trash', archive: '\\Archive', junk: '\\Junk' }[action];
  if (target && !s.special) {
    const l = await (await client(s)).list();
    s.special = Object.fromEntries(l.filter((f) => f.specialUse).map((f) => [f.specialUse, f.path]));
  }
  return inFolder(s, folder, async (c) => {
    if (action === 'flag') await c.messageFlagsAdd(uid, ['\\Flagged'], { uid: true });
    else if (action === 'unflag') await c.messageFlagsRemove(uid, ['\\Flagged'], { uid: true });
    else if (action === 'unread') await c.messageFlagsRemove(uid, ['\\Seen'], { uid: true });
    else if (action === 'read') await c.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
    else if (action === 'answered') await c.messageFlagsAdd(uid, ['\\Answered'], { uid: true });
    else if (action === 'delete') { await c.messageDelete(uid, { uid: true }); }
    else if (action === 'move') {
      if (!moveTo) throw new Error('Escolha a pasta');
      await c.messageMove(uid, moveTo, { uid: true });
      uid.split(',').forEach((u) => s.cache.delete(folder + ':' + u));
    }
    else if (target) {
      const dest = s.special?.[target];
      if (!dest) throw new Error('Pasta não encontrada');
      await c.messageMove(uid, dest, { uid: true });
      uid.split(',').forEach((u) => s.cache.delete(folder + ':' + u));
    }
    return { ok: true };
  });
}));

async function doSend(s, body) {
  const { to, cc, bcc, subject, text, name, attachments, inReplyTo, draftUid } = body;
  const ih = inlineImages(body.html);
  const mail = { from: name ? { name, address: s.user } : s.user, to, cc: cc || undefined, bcc: bcc || undefined, subject, text, html: ih.html,
    inReplyTo: inReplyTo || undefined, references: inReplyTo || undefined,
    attachments: [...ih.att, ...(attachments || []).map((a) => ({ filename: a.name, content: a.data, encoding: 'base64', contentType: a.type }))] };
  const opts = [
    { host: 'smtp.mail.me.com', port: 587, secure: false, requireTLS: true },
    { host: 'smtp.mail.me.com', port: 465, secure: true },
  ];
  let lastErr;
  for (const o of opts) {
    try {
      const t = nodemailer.createTransport({ ...o, name: 'localhost', auth: { user: s.user, pass: s.pass }, connectionTimeout: 15000 });
      await t.sendMail(mail);
      lastErr = null; break;
    } catch (e) { lastErr = e; console.error(`SMTP ${o.port}:`, e.code, e.response || e.message); }
  }
  if (lastErr) throw new Error('Falha ao enviar: ' + (lastErr.response || lastErr.message));
  // iCloud não salva automaticamente via SMTP: copia para Enviados
  try {
    const raw = await new MailComposer({ ...mail, date: new Date() }).compile().build();
    const sent = s.special?.['\\Sent'] || 'Sent Messages';
    const c = await client(s);
    await c.append(sent, raw, ['\\Seen']);
  } catch (e) { console.error('Append Enviados:', e.message); }
  if (draftUid) { const d = s.special?.['\\Drafts'] || 'Drafts'; await inFolder(s, d, (c) => c.messageDelete(String(draftUid), { uid: true })).catch(() => {}); }
  return { ok: true };
}
app.post('/api/send', auth, wrap((req) => doSend(req.s, req.body)));

// ===== Envio programado =====
// Fica salvo em scheduled.json (credenciais criptografadas) e é enviado pelo servidor na hora marcada,
// mesmo com o navegador fechado — desde que o servidor esteja rodando.
const SCHED = path.join(DIR, 'scheduled.json');
let jobs = [];
try { jobs = JSON.parse(fs.readFileSync(SCHED, 'utf8')); } catch {}
const saveJobs = () => { try { fs.writeFileSync(SCHED, JSON.stringify(jobs)); } catch (e) { console.error('Agendados:', e.message); } };
const sealedUser = (s) => seal({ user: s.user, pass: s.pass });
app.post('/api/schedule', auth, wrap(async (req) => {
  const at = new Date(req.body.at);
  if (isNaN(at) || at < Date.now() - 60000) throw new Error('Escolha um horário no futuro');
  const { at: _, ...mail } = req.body;
  const job = { id: crypto.randomUUID(), at: at.toISOString(), user: req.s.user, cred: sealedUser(req.s), mail };
  jobs.push(job); saveJobs();
  return { id: job.id, at: job.at };
}));
app.get('/api/scheduled', auth, wrap(async (req) => jobs.filter((j) => j.user === req.s.user)
  .map((j) => ({ id: j.id, at: j.at, to: j.mail.to, subject: j.mail.subject || '(sem assunto)', error: j.error || null }))
  .sort((a, b) => a.at.localeCompare(b.at))));
app.delete('/api/scheduled/:id', auth, wrap(async (req) => {
  const j = jobs.find((x) => x.id === req.params.id && x.user === req.s.user);
  if (!j) throw new Error('Envio não encontrado');
  jobs = jobs.filter((x) => x !== j); saveJobs();
  return { mail: j.mail };
}));
let ticking = false;
setInterval(async () => {
  if (ticking) return; ticking = true;
  try {
    for (const j of jobs.filter((x) => !x.error && new Date(x.at) <= new Date())) {
      const d = unseal(j.cred);
      try {
        if (!d) throw new Error('Credenciais inválidas');
        const tok = j.cred;
        let s = sessions.get(tok);
        if (!s) { s = { user: d.user, pass: d.pass, cache: new Map() }; sessions.set(tok, s); }
        await doSend(s, j.mail);
        jobs = jobs.filter((x) => x !== j);
        console.log('Envio programado enviado:', j.mail.subject);
      } catch (e) { j.error = e.message; console.error('Envio programado:', e.message); }
      saveJobs();
    }
  } finally { ticking = false; }
}, 20000).unref?.();

export default app;
if (!process.env.VERCEL) {
  const PORT = 3000;
  app.listen(PORT, '127.0.0.1', () => console.log(`Mail rodando em http://localhost:${PORT}`));
}
