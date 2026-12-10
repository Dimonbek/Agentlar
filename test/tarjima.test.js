import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.ANTHROPIC_API_KEY = 'test';
process.env.RADAR_BOT_TOKEN = 'test';
process.env.GROUP_CHAT_ID = '-100';
process.env.BUSINESS_OWNER_ID = '42';
process.env.GEMINI_API_KEY = 'test';
process.env.BUSINESS_AUTOREPLY = '1';
process.env.BUSINESS_AUTOREPLY_TEXT = 'Xabaringizni yetkazdim.';

const { tilKod, tilNomi, bosh, ehtimolUzbek, tarjimaQil } = await import('../src/core/tarjima.js');
const { attachBusiness } = await import('../src/agents/kotib/business.js');
const { tarjimaliJavob } = await import('../src/agents/kotib/javob.js');
const { saveBizConn, saveBizContact, getBizRelay, saveBizRelay } = await import('../src/core/db.js');

/*
 * Gemini o'rniga soxta javob. Haqiqiy tarmoqqa chiqmaydi: navbatga qo'yilgan
 * javoblar ketma-ket beriladi, so'rov matnlari esa tekshirish uchun yoziladi.
 */
const navbat = [];
const sorovlar = [];
globalThis.fetch = async (url, init) => {
  sorovlar.push(JSON.parse(init.body).contents[0].parts[0].text);
  const javob = navbat.shift();
  if (!javob) throw new Error('soxta Gemini: navbat bo\'sh');
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(javob) }] } }] }) };
};

function tozala() {
  navbat.length = 0;
  sorovlar.length = 0;
}

test('til kodi, nomi va o\'zbekcha matn belgisi', () => {
  assert.equal(tilKod('RU-ru'), 'ru');
  assert.equal(tilKod(''), null);
  assert.equal(tilNomi('ru'), 'ruscha');
  assert.equal(tilNomi('xx', 'Klingoncha'), 'klingoncha');
  assert.equal(bosh('ruscha'), 'Ruscha');
  // Ikki ishonchli o'zbekcha so'z — model so'ralmaydi
  assert.equal(ehtimolUzbek('Salom, narxi qancha?'), true);
  assert.equal(ehtimolUzbek('Hello, how much does it cost?'), false);
  assert.equal(ehtimolUzbek('Здравствуйте, сколько стоит?'), false);
});

test('tarjimaQil: chet tilni o\'zbekchaga o\'giradi, o\'zbekchaga kvota sarflamaydi', async () => {
  tozala();
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Salom, narxi qancha?' });
  const t = await tarjimaQil('Здравствуйте, сколько стоит?');
  assert.equal(t.til, 'ru');
  assert.equal(t.tilNomi, 'ruscha');
  assert.equal(t.matn, 'Salom, narxi qancha?');
  assert.equal(t.kerak, true);
  assert.equal(sorovlar.length, 1);

  // Aniq o'zbekcha matn modelga umuman borilmaydi
  const uz = await tarjimaQil('Salom, narxi qancha?');
  assert.equal(uz.kerak, false);
  assert.equal(uz.matn, null);
  assert.equal(sorovlar.length, 1);

  // Harf yo'q — tarjima qilinmaydi
  assert.equal(await tarjimaQil('+998 90 123 45 67'), null);

  // Model "allaqachon maqsad tilida" degan bo'lsa tarjima qo'shilmaydi
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: '' });
  const nokerak = await tarjimaQil('Assalom, qalaysiz');
  assert.equal(nokerak.kerak, false);
});

test('lichka xabari: avval asl matn, keyin o\'zbekcha tarjima; avtomatik javob mijoz tilida', async () => {
  tozala();
  saveBizConn(42, 'conn');
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Salom! Saytingiz qancha turadi?' });
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Я передал ваше сообщение.' });

  const handlers = {}, calls = [];
  let nextId = 500;
  attachBusiness({ on: (e, fn) => { handlers[e] = fn; }, telegram: {
    sendMessage: async (chat, text, opts) => {
      calls.push({ api: 'sendMessage', chat, text, opts });
      return { message_id: ++nextId };
    },
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') {
        return { id: 'conn', user: { id: 42 }, is_enabled: true, rights: { can_reply: true } };
      }
      calls.push({ api: method, chat: data.chat_id, text: data.text, opts: data });
      return { message_id: ++nextId };
    },
  } });

  const m = { chat: { id: 77 }, from: { id: 77, first_name: 'Ivan', username: 'ivan' },
    message_id: 11, date: Math.floor(Date.now() / 1000), business_connection_id: 'conn',
    text: 'Здравствуйте! Сколько стоит сайт?' };
  await handlers.business_message({ update: { business_message: m } });

  // 1) header, 2) asl rus matni, 3) o'zbekcha tarjima, 4) mijozga avto-javob, 5) guruhga eslatma
  assert.match(calls[0].text, /@ivan/);
  assert.equal(calls[1].text, 'Здравствуйте! Сколько стоит сайт?');
  assert.match(calls[2].text, /Ruscha → O'zbekcha/);
  assert.match(calls[2].text, /Salom! Saytingiz qancha turadi\?/);
  // Tarjima asl xabarga reply bo'lib tushadi (header 501, asl matn 502)
  assert.equal(calls[2].opts.reply_parameters.message_id, 502);
  // Mijozga ketgan avtomatik javob ruschaga o'girilgan
  assert.equal(calls[3].chat, 77);
  assert.equal(calls[3].text, 'Я передал ваше сообщение.');
  assert.match(calls[4].text, /Avtomatik javob yuborildi/);

  // Guruhdagi uchala xabar ham lichkaga va tilga bog'landi
  for (const id of [501, 502, 503]) {
    const bog = getBizRelay(id);
    assert.equal(bog.chat_id, 77);
    assert.equal(bog.lang, 'ru');
    assert.equal(bog.lang_name, 'ruscha');
  }

  // Ikkinchi ruscha xabarda avto-javob tarjimasi keshdan olinadi (yangi so'rov yo'q)
  const oldin = sorovlar.length;
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Rahmat' });
  await handlers.business_message({ update: { business_message: { ...m, chat: { id: 78 }, from: { id: 78, first_name: 'Pavel' }, message_id: 12, text: 'Спасибо' } } });
  assert.equal(sorovlar.length, oldin + 1);
});

test('o\'zbekcha lichka xabariga tarjima qo\'shilmaydi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  const handlers = {}, calls = [];
  let nextId = 700;
  attachBusiness({ on: (e, fn) => { handlers[e] = fn; }, telegram: {
    sendMessage: async (chat, text) => { calls.push({ chat, text }); return { message_id: ++nextId }; },
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') return { id: 'conn', user: { id: 42 }, is_enabled: true, rights: { can_reply: true } };
      calls.push({ chat: data.chat_id, text: data.text });
      return { message_id: ++nextId };
    },
  } });
  await handlers.business_message({ update: { business_message: {
    chat: { id: 79 }, from: { id: 79, first_name: 'Ali' }, message_id: 13,
    date: Math.floor(Date.now() / 1000), business_connection_id: 'conn',
    text: 'Salom, narxi qancha?',
  } } });
  assert.equal(calls.filter((c) => /🌐/.test(c.text ?? '')).length, 0);
  assert.equal(getBizRelay(701).lang, 'uz');
  // O'zbekcha mijozga avtomatik javob asl matnda ketadi
  assert.equal(calls.find((c) => c.chat === 79).text, 'Xabaringizni yetkazdim.');
});

test('guruhdagi javob mijoz tiliga o\'giriladi va tasdiqlashga qo\'yiladi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  saveBizContact({ chat: { id: 90 }, from: { username: 'ivan' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Ivan');
  saveBizRelay({ groupMessageId: 900, chatId: 90, connId: 'conn', sender: 'Ivan', lang: 'ru', langName: 'ruscha' });
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Сайт стоит 500 долларов.' });

  const yuborilgan = [];
  let nextId = 950;
  const bot = { telegram: {
    sendMessage: async (chat, text, opts) => { yuborilgan.push({ chat, text, opts }); return { message_id: ++nextId }; },
    callApi: async () => ({ user: { id: 42 }, is_enabled: true, rights: { can_reply: true } }),
  } };
  const javoblar = [];
  const ctx = {
    chat: { id: '-100' }, from: { id: 42 },
    message: { message_id: 901, text: 'Sayt 500 dollar turadi.', reply_to_message: { message_id: 900 } },
    reply: async (text) => { javoblar.push(text); return { message_id: ++nextId }; },
    sendChatAction: async () => {},
  };

  assert.equal(await tarjimaliJavob(bot, ctx, 'Sayt 500 dollar turadi.'), true);
  // Mijozga hali hech narsa ketmadi — faqat guruhdagi qoralama
  assert.equal(yuborilgan.filter((y) => y.chat === 90).length, 0);
  const qoralama = yuborilgan.at(-1);
  assert.equal(qoralama.text, 'Сайт стоит 500 долларов.');
  assert.match(qoralama.opts.reply_markup.inline_keyboard[0][0].callback_data, /^biz:send:/);
  assert.match(javoblar[0], /O'zbekcha → Ruscha/);

  // Egasi o'zi ruscha yozsa matn o'zgarmasdan qoralamaga tushadi
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: '' });
  assert.equal(await tarjimaliJavob(bot, ctx, 'Сайт стоит 500 долларов.'), true);
  assert.equal(yuborilgan.at(-1).text, 'Сайт стоит 500 долларов.');
});

test('begona odam, o\'zbekcha xabar va bog\'lanmagan reply tarjimaga tushmaydi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  saveBizRelay({ groupMessageId: 910, chatId: 91, connId: 'conn', sender: 'Ali', lang: 'uz', langName: 'o\'zbekcha' });
  const bot = { telegram: { sendMessage: async () => ({ message_id: 1 }), callApi: async () => ({}) } };
  const asos = { chat: { id: '-100' }, reply: async () => ({}), sendChatAction: async () => {} };

  // Mijoz o'zbekcha yozgan — javobni tarjima qilish kerak emas
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 },
    message: { message_id: 911, reply_to_message: { message_id: 910 } } }, 'Xo\'p, bo\'ladi'), false);
  // Bog'lanmagan xabarga reply — Debra o'zi javob beradi
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 },
    message: { message_id: 912, reply_to_message: { message_id: 999 } } }, 'salom'), false);
  // Egasi bo'lmagan a'zo
  saveBizRelay({ groupMessageId: 913, chatId: 91, connId: 'conn', sender: 'Ivan', lang: 'ru', langName: 'ruscha' });
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 7 },
    message: { message_id: 914, reply_to_message: { message_id: 913 } } }, 'salom'), false);
  // Reply emas
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 }, message: { message_id: 915 } }, 'salom'), false);
  assert.equal(sorovlar.length, 0);
});
