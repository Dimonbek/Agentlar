import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const DB_PATH = process.env.DB_PATH || resolve('data/agentlar.db');
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS seen_items (
    id        TEXT PRIMARY KEY,
    url       TEXT NOT NULL,
    title     TEXT,
    source    TEXT,
    kind      TEXT NOT NULL DEFAULT 'news',
    seen_at   INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_seen_kind_at ON seen_items(kind, seen_at);

  CREATE TABLE IF NOT EXISTS runs (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    job       TEXT NOT NULL,
    ok        INTEGER NOT NULL,
    note      TEXT,
    ran_at    INTEGER NOT NULL
  );

  -- Business (lichka) xabarlar — o'chirilganini ko'rsatish uchun saqlanadi
  CREATE TABLE IF NOT EXISTS biz_messages (
    chat_id     INTEGER NOT NULL,
    message_id  INTEGER NOT NULL,
    sender      TEXT,
    text        TEXT,
    at          INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  );

  -- Avto-javob spam bo'lmasligi uchun: mijozga oxirgi javob vaqti
  CREATE TABLE IF NOT EXISTS biz_contacts (
    chat_id INTEGER PRIMARY KEY,
    sender TEXT NOT NULL,
    username TEXT,
    conn_id TEXT NOT NULL,
    last_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS biz_autoreply (
    chat_id     INTEGER PRIMARY KEY,
    last_at     INTEGER NOT NULL
  );

  -- Guruhga uzatilgan lichka xabarlari: guruhdagi xabar id'si -> qaysi
  -- lichka va qaysi tilda. Egasi guruhda shu xabarga reply qilib javob
  -- yozsa, javob mijozning tiliga o'giriladi.
  CREATE TABLE IF NOT EXISTS biz_relay (
    group_message_id INTEGER PRIMARY KEY,
    chat_id          INTEGER NOT NULL,
    conn_id          TEXT,
    sender           TEXT,
    lang             TEXT,
    lang_name        TEXT,
    at               INTEGER NOT NULL
  );

  -- Xuddi shu bog'lanish, lekin qaysi chatda ko'rsatilgani bilan: lichka
  -- xabari ham jamoa guruhiga, ham egasining Debra bilan shaxsiy chatiga
  -- tushadi, xabar id'lari esa har chatda o'z hisobidan ketadi.
  CREATE TABLE IF NOT EXISTS biz_office (
    office_chat_id TEXT NOT NULL,
    message_id     INTEGER NOT NULL,
    chat_id        INTEGER NOT NULL,
    conn_id        TEXT,
    sender         TEXT,
    lang           TEXT,
    lang_name      TEXT,
    at             INTEGER NOT NULL,
    PRIMARY KEY (office_chat_id, message_id)
  );

  -- Egasi qo'lda kiritgan shaxsiy ro'yxat. Bu odamlarning lichka xabari
  -- guruhga emas, Debra bilan shaxsiy chatga tushadi; javob ham o'sha
  -- yerdan, ruxsat bir marta so'ralgandan keyin avtomatik ketadi.
  CREATE TABLE IF NOT EXISTS biz_royxat (
    kalit   TEXT PRIMARY KEY,
    chat_id INTEGER,
    nom     TEXT,
    avto    INTEGER NOT NULL DEFAULT 0,
    at      INTEGER NOT NULL
  );

  -- Hozir kim bilan gaplashilyapti: reply qilinmagan xabar shu odamga ketadi
  CREATE TABLE IF NOT EXISTS biz_faol (
    id      INTEGER PRIMARY KEY CHECK (id = 1),
    chat_id INTEGER,
    at      INTEGER
  );

  -- Kimga yuborish tanlanmagan (yoki ruxsat kutayotgan) xabar. Bazada
  -- turadi: servis qayta ishga tushsa ham tugma ishlayveradi.
  CREATE TABLE IF NOT EXISTS biz_qoralama (
    id      TEXT PRIMARY KEY,
    chat_id INTEGER,
    src_id  INTEGER,
    xabar   TEXT NOT NULL,
    at      INTEGER NOT NULL
  );

  -- Business ulanish egasi (Dexter user id) va connection id
  CREATE TABLE IF NOT EXISTS biz_conn (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    owner_id    INTEGER,
    conn_id     TEXT
  );

  -- Suhbat xotirasi: har agent o'z suhbatini eslab qoladi
  CREATE TABLE IF NOT EXISTS chat_history (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    agent     TEXT NOT NULL,
    chat_id   TEXT NOT NULL,
    role      TEXT NOT NULL,
    content   TEXT NOT NULL,
    at        INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_hist ON chat_history(agent, chat_id, id);

  -- Rita: ping tarixi (dashboard grafigi uchun)
  CREATE TABLE IF NOT EXISTS checks (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    pkey    TEXT NOT NULL,
    status  TEXT NOT NULL,
    http    INTEGER,
    ms      INTEGER,
    note    TEXT,
    at      INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_checks ON checks(pkey, at);
`);

// Rita: kuzatiladigan loyihalar. Ustunlar ro'yxati migratsiyada ham
// ishlatilgani uchun alohida turadi.
const PROJECT_COLS = `
  key         TEXT PRIMARY KEY,                -- barqaror identifikator: 'kgf-web'
  name        TEXT NOT NULL,                   -- ko'rinadigan nom: 'KGF Web'
  grp         TEXT NOT NULL DEFAULT 'boshqa',  -- guruh: 'kgf', 'botlar', ...
  kind        TEXT NOT NULL DEFAULT 'http',    -- http | docker | systemd
  target      TEXT NOT NULL,                   -- URL, konteyner nomi yoki systemd unit
  expect      TEXT,                            -- sog'lom kodlar: '200-399,401'
  enabled     INTEGER NOT NULL DEFAULT 1,
  status      TEXT NOT NULL DEFAULT 'unknown', -- ok | warn | err | unknown
  http        INTEGER,                         -- oxirgi HTTP kodi
  ms          INTEGER,                         -- oxirgi javob vaqti
  note        TEXT,                            -- oxirgi xato matni
  fail_streak INTEGER NOT NULL DEFAULT 0,
  last_check  INTEGER,
  last_ok     INTEGER,
  created_at  INTEGER NOT NULL
`;

db.exec(`CREATE TABLE IF NOT EXISTS projects (${PROJECT_COLS});`);

// Migratsiya: eski `url` ustuni → `kind` + `target` + `expect`.
// SQLite ustun qo'shishni cheklaydi, shuning uchun jadvalni qayta quramiz.
const projectCols = db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name);
if (!projectCols.includes('target') && projectCols.includes('url')) {
  db.exec(`
    PRAGMA foreign_keys = OFF;
    BEGIN;
    ALTER TABLE projects RENAME TO projects_eski;
    CREATE TABLE projects (${PROJECT_COLS});
    INSERT INTO projects
      (key, name, grp, kind, target, expect, enabled, status, http, ms, note,
       fail_streak, last_check, last_ok, created_at)
    SELECT
       key, name, grp, 'http', url, NULL, enabled, status, http, ms, note,
       fail_streak, last_check, last_ok, created_at
    FROM projects_eski;
    DROP TABLE projects_eski;
    COMMIT;
    PRAGMA foreign_keys = ON;
  `);
}

/** URL'ni normallashtirib hash qiladi (utm_* va shunga o'xshash chiqindilarni tashlaydi). */
export function itemId(url) {
  let clean = url;
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_|ref$|ref_src|fbclid|gclid|source$)/i.test(k)) u.searchParams.delete(k);
    }
    u.hash = '';
    clean = u.toString().replace(/\/$/, '');
  } catch {
    /* xato URL bo'lsa xom holida hash qilamiz */
  }
  return createHash('sha1').update(clean).digest('hex').slice(0, 20);
}

const hasStmt = db.prepare('SELECT 1 FROM seen_items WHERE id = ?');
const insertStmt = db.prepare(
  `INSERT OR IGNORE INTO seen_items (id, url, title, source, kind, seen_at)
   VALUES (@id, @url, @title, @source, @kind, @seen_at)`,
);

export function isSeen(url) {
  return !!hasStmt.get(itemId(url));
}

/** Ko'rilgan deb belgilaydi. items: [{url, title, source}] */
export const markSeen = db.transaction((items, kind = 'news') => {
  const now = Date.now();
  for (const it of items) {
    insertStmt.run({
      id: itemId(it.url),
      url: it.url,
      title: it.title ?? null,
      source: it.source ?? null,
      kind,
      seen_at: now,
    });
  }
});

const runStmt = db.prepare(
  'INSERT INTO runs (job, ok, note, ran_at) VALUES (?, ?, ?, ?)',
);

export function logRun(job, ok, note = null) {
  runStmt.run(job, ok ? 1 : 0, note, Date.now());
}

/**
 * Bitta agentning oxirgi ishi. Job nomi "rita:ping" ko'rinishida, shuning
 * uchun prefiks bo'yicha qidiramiz: agentning qaysi vazifasi bo'lishidan
 * qat'i nazar, eng oxirgi ishlagan vaqti kerak.
 */
const oxirgiIshStmt = db.prepare(
  `SELECT job, ok, note, ran_at FROM runs
     WHERE job LIKE ? ORDER BY ran_at DESC LIMIT 1`,
);

export function oxirgiIsh(prefiks) {
  return oxirgiIshStmt.get(prefiks + '%') ?? null;
}

/** 90 kundan eski yozuvlarni tozalaydi — DB cheksiz o'smasin. */
export function prune(days = 90) {
  const cutoff = Date.now() - days * 86400_000;
  db.prepare('DELETE FROM seen_items WHERE seen_at < ?').run(cutoff);
  db.prepare('DELETE FROM runs WHERE ran_at < ?').run(cutoff);
  db.prepare('DELETE FROM biz_messages WHERE at < ?').run(cutoff);
  db.prepare('DELETE FROM biz_relay WHERE at < ?').run(cutoff);
  db.prepare('DELETE FROM biz_office WHERE at < ?').run(cutoff);
}

/** Eski bazaga yangi ustun qo'shadi (bor bo'lsa tegmaydi). */
function ustunQosh(jadval, ustun, turi) {
  const bor = db.prepare(`PRAGMA table_info(${jadval})`).all().some((c) => c.name === ustun);
  if (!bor) db.exec(`ALTER TABLE ${jadval} ADD COLUMN ${ustun} ${turi}`);
}
// Lichkadagi asl xabar id'si — javobni o'sha xabarga reply qilib yuborish uchun
ustunQosh('biz_office', 'src_message_id', 'INTEGER');
// Mijoz qaysi tilda yozadi — reply qilinmagan javobni ham to'g'ri tilga o'girish uchun
ustunQosh('biz_contacts', 'lang', 'TEXT');
ustunQosh('biz_contacts', 'lang_name', 'TEXT');

// ---- Business (lichka) yordamchilari ----

const _saveBiz = db.prepare(
  `INSERT OR REPLACE INTO biz_messages (chat_id, message_id, sender, text, at)
   VALUES (?, ?, ?, ?, ?)`,
);
const _getBiz = db.prepare(
  'SELECT sender, text FROM biz_messages WHERE chat_id = ? AND message_id = ?',
);

export function saveBizMessage(chatId, messageId, sender, text) {
  _saveBiz.run(chatId, messageId, sender, text, Date.now());
}
export function getBizMessage(chatId, messageId) {
  return _getBiz.get(chatId, messageId);
}

const _saveOfis = db.prepare(
  `INSERT OR REPLACE INTO biz_office
     (office_chat_id, message_id, chat_id, conn_id, sender, lang, lang_name, src_message_id, at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const _getOfis = db.prepare(
  `SELECT chat_id, conn_id, sender, lang, lang_name, src_message_id, at
     FROM biz_office WHERE office_chat_id = ? AND message_id = ?`,
);
// Tarjima birinchi marta chiqqanda yozuvlar faqat guruh uchun saqlangan edi
const _getEski = db.prepare(
  `SELECT chat_id, conn_id, sender, lang, lang_name, at
     FROM biz_relay WHERE group_message_id = ?`,
);

/**
 * Ofisdagi (guruh yoki egasining bot chati) xabarni lichkaga bog'laydi:
 * header, uzatilgan xabar va tarjima — uchalasi ham yoziladi, egasi qaysi
 * biriga reply qilsa ham javob to'g'ri odamga ketsin.
 */
export function saveBizRelay({ ofisChatId, messageId, chatId, connId = null, sender = null, lang = null, langName = null, srcMessageId = null }) {
  if (!ofisChatId || !messageId || !chatId) return;
  _saveOfis.run(String(ofisChatId), messageId, chatId, connId, sender, lang, langName, srcMessageId, Date.now());
}

/**
 * Shu chatdagi xabar qaysi lichkaga tegishli (bo'lmasa null).
 * eski=true — guruh uchun eski jadvaldan ham qidiriladi.
 */
export function getBizRelay(ofisChatId, messageId, { eski = false } = {}) {
  if (!ofisChatId || !messageId) return null;
  return _getOfis.get(String(ofisChatId), messageId) ?? (eski ? _getEski.get(messageId) ?? null : null);
}

const _bizSince = db.prepare(
  `SELECT chat_id, sender, text, at FROM biz_messages
   WHERE at >= ? AND at <= ? ORDER BY at ASC`,
);

/** Berilgan davrda kelgan lichka xabarlari (Debra hisobot berishi uchun). */
export function getBizMessagesBetween(fromMs, toMs = Date.now()) {
  return _bizSince.all(fromMs, toMs);
}

// Preserve contacts from databases created before usernames were stored.
db.exec(`INSERT OR IGNORE INTO biz_contacts (chat_id, sender, username, conn_id, last_at)
  SELECT m.chat_id, COALESCE(m.sender, 'Noma’lum'), NULL, c.conn_id, MAX(m.at)
  FROM biz_messages m CROSS JOIN biz_conn c
  WHERE c.id = 1 AND c.conn_id IS NOT NULL GROUP BY m.chat_id`);

/** Lichkada yozishgan odamlar ro'yxati (kimga javob yuborish mumkinligi). */
export function getBizContacts() {
  return db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM biz_messages m WHERE m.chat_id = c.chat_id) AS cnt
    FROM biz_contacts c ORDER BY last_at DESC`).all();
}

export function saveBizContact(m, sender) {
  db.prepare(`INSERT INTO biz_contacts (chat_id, sender, username, conn_id, last_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET
    sender=excluded.sender, username=excluded.username, conn_id=excluded.conn_id,
    last_at=excluded.last_at`).run(m.chat.id, sender, m.from?.username ?? null,
      m.business_connection_id, m.date * 1000 || Date.now());
}

// ---- Shaxsiy ro'yxat va faol suhbat ----

/** Ro'yxat kaliti: @username kichik harfda yoki raqamli id. */
export function royxatKalit(qiymat) {
  const t = String(qiymat ?? '').trim().replace(/^@/, '').toLowerCase();
  if (!t) return null;
  return /^\d+$/.test(t) ? t : `@${t}`;
}

export function royxatQosh({ kalit, chatId = null, nom = null }) {
  const k = royxatKalit(kalit);
  if (!k) return null;
  db.prepare(`INSERT INTO biz_royxat (kalit, chat_id, nom, avto, at) VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(kalit) DO UPDATE SET chat_id = COALESCE(excluded.chat_id, biz_royxat.chat_id),
    nom = COALESCE(excluded.nom, biz_royxat.nom)`).run(k, chatId, nom, Date.now());
  return k;
}

export function royxatOchir(kalit) {
  const k = royxatKalit(kalit);
  return k ? db.prepare('DELETE FROM biz_royxat WHERE kalit = ?').run(k).changes > 0 : false;
}

export function royxat() {
  return db.prepare('SELECT * FROM biz_royxat ORDER BY at DESC').all();
}

/** Xabar egasi ro'yxatdami: chat_id, user id yoki username bo'yicha. */
export function royxatTop({ chatId = null, userId = null, username = null } = {}) {
  for (const k of [chatId, userId].filter((v) => v !== null && v !== undefined)) {
    const r = db.prepare('SELECT * FROM biz_royxat WHERE chat_id = ? OR kalit = ?').get(k, String(k));
    if (r) return r;
  }
  const k = username ? royxatKalit(username) : null;
  return k ? db.prepare('SELECT * FROM biz_royxat WHERE kalit = ?').get(k) ?? null : null;
}

/** Ro'yxatdagi odamga yuborishga ruxsat berildi — keyin so'ralmaydi. */
export function royxatAvto(kalit, avto = 1) {
  const k = royxatKalit(kalit);
  if (k) db.prepare('UPDATE biz_royxat SET avto = ? WHERE kalit = ?').run(avto ? 1 : 0, k);
}

/** Ro'yxatdagi yozuvga lichka chat_id sini biriktiradi (xabar kelganda). */
export function royxatChat(kalit, chatId, nom = null) {
  const k = royxatKalit(kalit);
  if (k) db.prepare('UPDATE biz_royxat SET chat_id = ?, nom = COALESCE(?, nom) WHERE kalit = ?').run(chatId, nom, k);
}

export function faolQoy(chatId) {
  db.prepare('INSERT OR REPLACE INTO biz_faol (id, chat_id, at) VALUES (1, ?, ?)').run(chatId, Date.now());
}

export function faolOl() {
  return db.prepare('SELECT chat_id, at FROM biz_faol WHERE id = 1').get() ?? { chat_id: null, at: 0 };
}

/** Tugma bosilgunicha saqlanadigan qoralama (xabarning o'zi JSON bo'lib yotadi). */
export function qoralamaQosh({ id, chatId = null, srcId = null, xabar }) {
  db.prepare('DELETE FROM biz_qoralama WHERE at < ?').run(Date.now() - 24 * 3600_000);
  db.prepare('INSERT OR REPLACE INTO biz_qoralama (id, chat_id, src_id, xabar, at) VALUES (?, ?, ?, ?, ?)')
    .run(id, chatId, srcId, JSON.stringify(xabar), Date.now());
  return id;
}

export function qoralamaOl(id) {
  const r = db.prepare('SELECT * FROM biz_qoralama WHERE id = ?').get(id);
  if (!r) return null;
  try {
    return { id: r.id, chatId: r.chat_id, srcId: r.src_id, m: JSON.parse(r.xabar), at: r.at };
  } catch {
    return null;
  }
}

export function qoralamaOchir(id) {
  db.prepare('DELETE FROM biz_qoralama WHERE id = ?').run(id);
}

/** Mijozning tili — keyingi javoblarni reply'siz ham to'g'ri tilga o'girish uchun. */
export function kontaktTil(chatId, lang, langName) {
  db.prepare('UPDATE biz_contacts SET lang = ?, lang_name = ? WHERE chat_id = ?').run(lang, langName, chatId);
}

export function getBizContact(chatId) {
  return db.prepare('SELECT * FROM biz_contacts WHERE chat_id = ?').get(chatId) ?? null;
}

const _getAr = db.prepare('SELECT last_at FROM biz_autoreply WHERE chat_id = ?');
const _setAr = db.prepare(
  'INSERT OR REPLACE INTO biz_autoreply (chat_id, last_at) VALUES (?, ?)',
);

/*
 * Mijozga N soatda bir martadan ko'p avto-javob yubormaslik uchun.
 *
 * Tekshirish va belgilash ataylab ajratilgan: ilgari tekshiruvning o'zi
 * vaqtni yozib qo'yardi, shuning uchun yuborish xato bersa ham mijoz
 * olti soatga "javob berilgan" deb hisoblanib qolardi.
 */
export function canAutoReply(chatId, everyHours = 6) {
  const row = _getAr.get(chatId);
  return !(row && Date.now() - row.last_at < everyHours * 3600_000);
}

/** Avto-javob haqiqatan ketgandan keyin chaqiriladi. */
export function markAutoReply(chatId) {
  _setAr.run(chatId, Date.now());
}

const _getConn = db.prepare('SELECT owner_id, conn_id FROM biz_conn WHERE id = 1');
const _setConn = db.prepare(
  'INSERT OR REPLACE INTO biz_conn (id, owner_id, conn_id) VALUES (1, ?, ?)',
);

export function saveBizConn(ownerId, connId) {
  _setConn.run(ownerId, connId);
}
export function getBizConn() {
  return _getConn.get() ?? {};
}

// ---- Suhbat xotirasi ----

const _addHist = db.prepare(
  'INSERT INTO chat_history (agent, chat_id, role, content, at) VALUES (?, ?, ?, ?, ?)',
);
const _getHist = db.prepare(
  `SELECT role, content FROM chat_history
   WHERE agent = ? AND chat_id = ?
   ORDER BY id DESC LIMIT ?`,
);
const _trimHist = db.prepare(
  `DELETE FROM chat_history
   WHERE agent = ? AND chat_id = ? AND id NOT IN (
     SELECT id FROM chat_history WHERE agent = ? AND chat_id = ? ORDER BY id DESC LIMIT ?
   )`,
);

const KEEP = 300; // DB'da saqlanadigan oxirgi xabarlar soni (agent+chat uchun)

export function addHistory(agent, chatId, role, content) {
  _addHist.run(agent, String(chatId), role, content, Date.now());
  _trimHist.run(agent, String(chatId), agent, String(chatId), KEEP);
}

/** Oxirgi N xabarni (eskidan yangiga) qaytaradi — LLM'ga kontekst sifatida beriladi. */
export function getHistory(agent, chatId, limit = 30) {
  return _getHist.all(agent, String(chatId), limit).reverse();
}

export function clearHistory(agent, chatId) {
  db.prepare('DELETE FROM chat_history WHERE agent = ? AND chat_id = ?').run(agent, String(chatId));
}

// ---- Layla: obunalar va to'lovlar ----

db.exec(`
  CREATE TABLE IF NOT EXISTS obunalar (
    kalit      TEXT PRIMARY KEY,                -- 'claude-pro'
    nom        TEXT NOT NULL,                   -- 'Claude Pro'
    summa      REAL NOT NULL,
    valyuta    TEXT NOT NULL DEFAULT '$',
    sana       TEXT NOT NULL,                   -- keyingi to'lov, YYYY-MM-DD
    davr       TEXT NOT NULL DEFAULT 'oylik',   -- oylik | yillik | bir marta
    grp        TEXT,                            -- qaysi bo'limga tegishli
    izoh       TEXT,
    enabled    INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
`);

const _obunaQoy = db.prepare(`
  INSERT INTO obunalar (kalit, nom, summa, valyuta, sana, davr, grp, izoh, enabled, created_at)
  VALUES (@kalit, @nom, @summa, @valyuta, @sana, @davr, @grp, @izoh, @enabled, @created_at)
  ON CONFLICT(kalit) DO UPDATE SET
    nom = excluded.nom, summa = excluded.summa, valyuta = excluded.valyuta,
    sana = excluded.sana, davr = excluded.davr, grp = excluded.grp,
    izoh = excluded.izoh, enabled = excluded.enabled
`);

const DAVRLAR = ['oylik', 'yillik', 'bir marta'];

export function addObuna({ kalit, nom, summa, valyuta = '$', sana, davr = 'oylik',
                           grp = null, izoh = null, enabled = true }) {
  if (!kalit || !nom) throw new Error('Obuna: kalit va nom shart');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(sana))) {
    throw new Error(`Obuna "${kalit}": sana YYYY-MM-DD ko'rinishida bo'lsin`);
  }
  if (!DAVRLAR.includes(davr)) throw new Error(`Obuna "${kalit}": davr noto'g'ri — ${DAVRLAR.join(' | ')}`);
  _obunaQoy.run({ kalit, nom, summa: Number(summa), valyuta, sana, davr, grp, izoh,
    enabled: enabled ? 1 : 0, created_at: Date.now() });
}

export function listObunalar({ onlyEnabled = false } = {}) {
  return db.prepare(`SELECT * FROM obunalar ${onlyEnabled ? 'WHERE enabled = 1' : ''} ORDER BY sana`).all();
}
export const countObunalar = () => db.prepare('SELECT COUNT(*) AS n FROM obunalar').get().n;
export const removeObuna = (kalit) => { db.prepare('DELETE FROM obunalar WHERE kalit = ?').run(kalit); };
export const setObunaSana = (kalit, sana) => {
  db.prepare('UPDATE obunalar SET sana = ? WHERE kalit = ?').run(sana, kalit);
};

// ---- Rita: loyihalar nazorati ----

/** Loyiha qo'shadi yoki tahrirlaydi. Holat maydonlariga tegmaydi. */
const _upsertProject = db.prepare(`
  INSERT INTO projects (key, name, grp, kind, target, expect, enabled, created_at)
  VALUES (@key, @name, @grp, @kind, @target, @expect, @enabled, @created_at)
  ON CONFLICT(key) DO UPDATE SET
    name = excluded.name, grp = excluded.grp, kind = excluded.kind,
    target = excluded.target, expect = excluded.expect, enabled = excluded.enabled
`);

export function addProject({ key, name, grp = 'boshqa', kind = 'http', target, expect = null, enabled = true }) {
  if (!target) throw new Error(`Loyiha "${key}": target (URL yoki konteyner nomi) ko'rsatilmagan`);
  if (!['http', 'docker', 'systemd'].includes(kind)) throw new Error(`Loyiha "${key}": noma'lum kind "${kind}"`);
  _upsertProject.run({
    key, name, grp, kind, target, expect,
    enabled: enabled ? 1 : 0, created_at: Date.now(),
  });
}

export function listProjects({ onlyEnabled = false } = {}) {
  return db
    .prepare(`SELECT * FROM projects ${onlyEnabled ? 'WHERE enabled = 1' : ''} ORDER BY grp, name`)
    .all();
}

export function countProjects() {
  return db.prepare('SELECT COUNT(*) AS n FROM projects').get().n;
}

export function removeProject(key) {
  db.prepare('DELETE FROM checks WHERE pkey = ?').run(key);
  db.prepare('DELETE FROM projects WHERE key = ?').run(key);
}

const _saveCheck = db.prepare(
  'INSERT INTO checks (pkey, status, http, ms, note, at) VALUES (@pkey, @status, @http, @ms, @note, @at)',
);
const _updProject = db.prepare(`
  UPDATE projects SET status = @status, http = @http, ms = @ms, note = @note,
    fail_streak = @fail_streak, last_check = @at,
    last_ok = CASE WHEN @status = 'err' THEN last_ok ELSE @at END
  WHERE key = @key
`);

/** Ping natijasini yozadi: loyiha holati + tarix. */
export const recordCheck = db.transaction((key, r) => {
  const row = { pkey: key, status: r.status, http: r.http ?? null, ms: r.ms ?? null, note: r.note ?? null, at: r.at };
  _saveCheck.run(row);
  _updProject.run({ key, ...row, fail_streak: r.fail_streak });
  return true;
});

/** Oxirgi N ta tekshiruv (dashboard grafigi uchun). */
export function recentChecks(key, limit = 48) {
  return db
    .prepare('SELECT status, http, ms, at FROM checks WHERE pkey = ? ORDER BY at DESC LIMIT ?')
    .all(key, limit)
    .reverse();
}

/**
 * Berilgan davrdagi javob vaqtlari — sekinlashuvni aniqlash uchun.
 *
 * 'err' olinmaydi: yiqilgan paytdagi raqam javob vaqti emas, u kutish
 * muddati yoki ulanish xatosining tezligi. Lekin 'warn' OLINADI — sekin
 * javob aynan 'warn' deb yoziladi, uni chiqarib tashlasak sekinlashuvni
 * o'lchayotgan so'rov o'zi izlayotgan o'lchovlarni tashlab yuborardi.
 */
export function msOraliq(key, fromMs, toMs = Date.now()) {
  return db
    .prepare(`SELECT ms FROM checks
                WHERE pkey = ? AND at >= ? AND at < ? AND ms IS NOT NULL
                  AND status IN ('ok', 'warn')`)
    .all(key, fromMs, toMs)
    .map((r) => r.ms);
}

/** Ping tarixini kesadi — baza cheksiz o'smasin. */
export function pruneChecks(days = 30) {
  db.prepare('DELETE FROM checks WHERE at < ?').run(Date.now() - days * 86400_000);
}

// ---- Sara: xatoliklar ----

db.exec(`
  -- Har xato turi bitta qator: bir xil xato ming marta takrorlansa ham
  -- soni oshadi, yangi yozuv paydo bo'lmaydi.
  CREATE TABLE IF NOT EXISTS xatolar (
    manba    TEXT NOT NULL,          -- konteyner yoki servis nomi
    barmoq   TEXT NOT NULL,          -- raqam va sanalardan tozalangan shakl
    xabar    TEXT NOT NULL,          -- asl matndan namuna
    soni     INTEGER NOT NULL DEFAULT 0,
    birinchi INTEGER NOT NULL,
    oxirgi   INTEGER NOT NULL,
    aytilgan INTEGER,                -- oxirgi marta Telegramga aytilgan vaqt
    PRIMARY KEY (manba, barmoq)
  );
`);

const _xatoOl = db.prepare('SELECT * FROM xatolar WHERE manba = ? AND barmoq = ?');
const _xatoQoy = db.prepare(`
  INSERT INTO xatolar (manba, barmoq, xabar, soni, birinchi, oxirgi)
  VALUES (@manba, @barmoq, @xabar, @soni, @at, @at)
  ON CONFLICT(manba, barmoq) DO UPDATE SET
    soni = soni + @soni, oxirgi = @at, xabar = excluded.xabar
`);
const _xatoAytildi = db.prepare('UPDATE xatolar SET aytilgan = ? WHERE manba = ? AND barmoq = ?');

/** Xatoni yozadi va avval ko'rilganmi — shuni qaytaradi. */
export function xatoYoz({ manba, barmoq, xabar, soni = 1, at = Date.now() }) {
  const oldin = _xatoOl.get(manba, barmoq);
  _xatoQoy.run({ manba, barmoq, xabar, soni, at });
  return { yangimi: !oldin, oldingiSoni: oldin?.soni ?? 0, aytilgan: oldin?.aytilgan ?? null };
}
export const xatoAytildi = (manba, barmoq) => { _xatoAytildi.run(Date.now(), manba, barmoq); };
export const listXatolar = (limit = 50) =>
  db.prepare('SELECT * FROM xatolar ORDER BY oxirgi DESC LIMIT ?').all(limit);
/** Berilgan davrda ko'rilgan xatolar — hisobot uchun. */
export const xatolarOraliq = (fromMs) =>
  db.prepare('SELECT * FROM xatolar WHERE oxirgi >= ? ORDER BY soni DESC').all(fromMs);
export const pruneXatolar = (days = 30) => {
  db.prepare('DELETE FROM xatolar WHERE oxirgi < ?').run(Date.now() - days * 86400_000);
};

// ---- Debra: hisobot uchun ----

db.exec(`
  -- Kichik kalit-qiymat: oxirgi eslatma vaqti kabi mayda holatlar.
  CREATE TABLE IF NOT EXISTS kv (
    kalit   TEXT PRIMARY KEY,
    qiymat  TEXT,
    at      INTEGER NOT NULL
  );
`);

const _kvOl = db.prepare('SELECT qiymat FROM kv WHERE kalit = ?');
const _kvQoy = db.prepare('INSERT OR REPLACE INTO kv (kalit, qiymat, at) VALUES (?, ?, ?)');
export const kvOl = (kalit) => _kvOl.get(kalit)?.qiymat ?? null;
export const kvQoy = (kalit, qiymat) => { _kvQoy.run(kalit, String(qiymat), Date.now()); };

/**
 * Berilgan davrdagi holat o'zgarishlari: qaysi loyiha qachon yiqildi
 * va qachon qaytdi. `checks` da har tekshiruv yozilgani uchun ketma-ket
 * yozuvlarni solishtirib, faqat o'zgargan nuqtalar olinadi.
 */
export function holatOzgarishlari(fromMs, toMs = Date.now()) {
  const nomlar = new Map(listProjects().map((p) => [p.key, p.name]));
  const qatorlar = db
    .prepare('SELECT pkey, status, note, at FROM checks WHERE at >= ? AND at <= ? ORDER BY pkey, at')
    .all(fromMs, toMs);

  const chiq = [];
  let oldingi = null;
  let oldingiKey = null;
  for (const c of qatorlar) {
    if (c.pkey !== oldingiKey) { oldingiKey = c.pkey; oldingi = null; }
    const yiqilgan = c.status === 'err';
    const oldinYiqilgan = oldingi === 'err';
    if (oldingi !== null && yiqilgan !== oldinYiqilgan) {
      chiq.push({
        kalit: c.pkey,
        nom: nomlar.get(c.pkey) ?? c.pkey,
        turi: yiqilgan ? 'yiqildi' : 'qaytdi',
        sabab: c.note,
        at: c.at,
      });
    }
    oldingi = c.status;
  }
  return chiq.sort((a, b) => a.at - b.at);
}
