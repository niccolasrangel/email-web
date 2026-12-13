import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';

const app = express();
app.use(express.json({ limit: '10mb' }));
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
      html: m.html || null, text: m.text || '',
      attachments: (m.attachments || []).filter((a) => a.contentDisposition !== 'inline').map((a) => a.filename),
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

app.get('/api/messages', auth, wrap(async (req) => {
  const folder = req.query.folder || 'INBOX';
  const s = req.s;
  const out = await inFolder(s, folder, async (c) => {
    const total = c.mailbox.exists;
    if (!total) return [];
    const res = [];
    for await (const m of c.fetch(`${Math.max(1, total - 49)}:*`, {
      uid: true, envelope: true, flags: true, bodyStructure: true,
      bodyParts: ['1'], headers: ['list-unsubscribe', 'list-id', 'precedence'],
    })) {
      let preview = '';
      const raw = m.bodyParts?.get('1');
      if (raw) preview = raw.toString('utf8', 0, 1500);
      const hasAtt = JSON.stringify(m.bodyStructure || {}).includes('"attachment"');
      res.push({
        uid: m.uid, subject: m.envelope.subject || '(sem assunto)',
        from: m.envelope.from?.[0]?.name || m.envelope.from?.[0]?.address || '',
        fromAddr: m.envelope.from?.[0]?.address || '', hash: ghash(m.envelope.from?.[0]?.address),
        date: m.envelope.date, seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'),
        hasAtt, rawPreview: preview,
        cat: categorize(m.envelope.from?.[0]?.address, m.envelope.subject, m.headers?.toString() || ''),
      });
    }
    return res.reverse();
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
  const m = await parseFull(req.s, folder, req.params.uid);
  inFolder(req.s, folder, (c) => c.messageFlagsAdd(req.params.uid, ['\\Seen'], { uid: true })).catch(() => {});
  return m;
}));

app.post('/api/action', auth, wrap(async (req) => {
  const { folder, uid, action } = req.body;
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
    else if (target) {
      const dest = s.special?.[target];
      if (!dest) throw new Error('Pasta não encontrada');
      await c.messageMove(uid, dest, { uid: true });
      s.cache.delete(folder + ':' + uid);
    }
    return { ok: true };
  });
}));

app.post('/api/send', auth, wrap(async (req) => {
  const { to, cc, subject, text, name } = req.body;
  const s = req.s;
  const mail = { from: name ? { name, address: s.user } : s.user, to, cc: cc || undefined, subject, text };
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
  return { ok: true };
}));

export default app;
if (!process.env.VERCEL) {
  const PORT = 3000;
  app.listen(PORT, '127.0.0.1', () => console.log(`Mail rodando em http://localhost:${PORT}`));
}
