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
const { ofisChatlari, isOfisChat } = await import('../src/agents/kotib/approval.js');
const { saveBizConn, saveBizContact, getBizRelay, saveBizRelay, royxatQosh, royxatOchir, faolQoy } = await import('../src/core/db.js');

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

/** Soxta Telegram: yuborilgan xabarlarni yozib boradi, hech qayerga chiqmaydi. */
function soxtaBot(handlers = {}) {
  const calls = [];
  let nextId = 500;
  const yoz = (chat, text, opts) => {
    const id = ++nextId;
    calls.push({ chat: String(chat), text, opts, id });
    return { message_id: id };
  };
  // Tahrirlash yangi xabar yaratmaydi — borini o'zgartiradi
  const tahrir = (id, matn) => {
    const c = calls.find((x) => x.id === id);
    if (!c) throw new Error('tahrirlash uchun xabar topilmadi');
    c.text = matn;
    c.tahrirlandi = (c.tahrirlandi ?? 0) + 1;
    return true;
  };
  return { calls, bot: { on: (e, fn) => { handlers[e] = fn; }, action: () => {}, telegram: {
    sendMessage: async (chat, text, opts) => yoz(chat, text, opts),
    editMessageText: async (_chat, id, _inline, matn) => tahrir(id, matn),
    editMessageCaption: async (_chat, id, _inline, matn) => tahrir(id, matn),
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') {
        return { id: 'conn', user: { id: 42 }, is_enabled: true, rights: { can_reply: true } };
      }
      return yoz(data.chat_id, data.text ?? data.caption, data);
    },
  } }, handlers };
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

test('ofis chatlari: guruh va egasining bot chati', () => {
  assert.deepEqual(ofisChatlari(), ['-100', '42']);
  assert.equal(isOfisChat('-100'), true);
  assert.equal(isOfisChat(42), true);
  assert.equal(isOfisChat(-7), false);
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

test('ro\'yxatdan tashqari odam guruhga, ro\'yxatdagisi bot chatiga tushadi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Salom! Saytingiz qancha turadi?' });
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Я передал ваше сообщение.' });

  const { calls, bot, handlers } = soxtaBot();
  attachBusiness(bot);
  const xabar = {
    chat: { id: 77 }, from: { id: 77, first_name: 'Ivan', username: 'ivan' },
    message_id: 11, date: Math.floor(Date.now() / 1000), business_connection_id: 'conn',
    text: 'Здравствуйте! Сколько стоит сайт?',
  };
  await handlers.business_message({ update: { business_message: xabar } });

  /*
   * Ro'yxatda yo'q — hammasi guruhga, bot chatiga hech narsa tushmaydi.
   * Eng muhimi: kim yozgani, asl matn, o'zbekchasi va avtomatik javob
   * haqidagi qator — hammasi BITTA xabarda.
   */
  const q = calls.filter((c) => c.chat === '-100');
  assert.equal(q.length, 1);
  const satr = q[0].text.split('\n');
  assert.equal(satr[0], '<b>@ivan</b>');                  // 1-qator: username
  assert.equal(satr[1], 'ID: <code>77</code>');           // 2-qator: telegram id
  assert.equal(satr[2], '');
  assert.equal(satr[3], xabar.text);                      // asl matn
  assert.equal(satr[5], 'Salom! Saytingiz qancha turadi?');
  assert.equal(satr[7], "<i>Ruscha → O'zbekcha</i>");     // oxirida: qaysi tildan
  assert.match(q[0].text, /🤖 <i>Avtomatik javob yuborildi<\/i>/);
  assert.equal(q[0].tahrirlandi, 1);                      // yangi xabar emas, tahrir
  assert.equal(calls.filter((c) => c.chat === '42').length, 0);
  const bog = getBizRelay('-100', q[0].id);
  assert.equal(bog.chat_id, 77);
  assert.equal(bog.lang, 'ru');
  assert.equal(bog.src_message_id, 11);                   // lichkadagi asl xabar
  const mijoz = calls.filter((c) => c.chat === '77');
  assert.equal(mijoz.length, 1);
  assert.equal(mijoz[0].text, 'Я передал ваше сообщение.');

  // Endi shu odam ro'yxatga qo'shildi — xabari faqat bot chatiga tushadi
  royxatQosh({ kalit: '@ivan' });
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Rahmat!' });
  const ikkinchi = soxtaBot();
  attachBusiness(ikkinchi.bot);
  await ikkinchi.handlers.business_message({ update: { business_message: { ...xabar, message_id: 12, text: 'Спасибо!' } } });
  assert.equal(ikkinchi.calls.filter((c) => c.chat === '-100').length, 0);
  const botQ = ikkinchi.calls.filter((c) => c.chat === '42');
  assert.equal(botQ.length, 1);
  assert.match(botQ[0].text, /^<b>@ivan<\/b>\nID: <code>77<\/code>\n\nСпасибо!\n\nRahmat!\n\n<i>Ruscha → O'zbekcha<\/i>/);
  assert.equal(getBizRelay('42', botQ[0].id).src_message_id, 12);
  royxatOchir('@ivan');
});

test('ro\'yxatdagi odamning bot chati ishlamasa xabar guruhga tushadi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  royxatQosh({ kalit: '80' });
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: 'Salom' });
  const handlers = {};
  const calls = [];
  let nextId = 600;
  const yoz = (chat, text, opts) => {
    if (String(chat) === '42') throw new Error('Forbidden: bot can\'t initiate conversation with a user');
    const id = ++nextId;
    calls.push({ chat: String(chat), text, opts, id });
    return { message_id: id };
  };
  attachBusiness({ on: (e, fn) => { handlers[e] = fn; }, action: () => {}, telegram: {
    sendMessage: async (chat, text, opts) => yoz(chat, text, opts),
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') return { id: 'conn', user: { id: 42 }, is_enabled: true, rights: { can_reply: true } };
      return yoz(data.chat_id, data.text, data);
    },
  } });
  await handlers.business_message({ update: { business_message: {
    chat: { id: 80 }, from: { id: 80, first_name: 'Oleg' }, message_id: 14,
    date: Math.floor(Date.now() / 1000), business_connection_id: 'conn', text: 'Привет',
  } } });
  const guruh = calls.filter((c) => c.chat === '-100');
  const xabar = guruh.find((c) => /ID: <code>80<\/code>/.test(c.text));
  assert.ok(xabar, 'xabar guruhga tushishi kerak');
  assert.match(xabar.text, /Привет/);
  assert.match(xabar.text, /Ruscha → O'zbekcha/);
  // Shaxsiy chat ochilmagani bir marta aytiladi
  assert.equal(guruh.filter((c) => /\/start/.test(c.text)).length, 1);
  royxatOchir('80');
});

test('boshqa odam yozib qolsa xabar ajralib turadi va o\'tish tugmasi chiqadi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  royxatQosh({ kalit: '@olga' });
  faolQoy(777);                      // hozir boshqa odam bilan gaplashyapmiz
  navbat.push({ til: 'en', til_nomi: 'inglizcha', tarjima: 'Mobil ilova ham qilasizmi?' });
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'I passed your message on.' });
  const { calls, bot, handlers } = soxtaBot();
  attachBusiness(bot);
  await handlers.business_message({ update: { business_message: {
    chat: { id: 95 }, from: { id: 95, first_name: 'Olga', username: 'olga' }, message_id: 3,
    date: Math.floor(Date.now() / 1000), business_connection_id: 'conn',
    text: 'Do you also make mobile apps?',
  } } });
  const sarlavha = calls.find((c) => c.chat === '42');
  assert.match(sarlavha.text, /\u{1F514}\u{1F514} <b>YANGI ODAM YOZDI<\/b>/u);
  assert.match(sarlavha.text, /@olga/);
  const tugma = sarlavha.opts.reply_markup.inline_keyboard.flat()[0];
  assert.equal(tugma.callback_data, 'ofis:switch:@olga');
  // O'sha odam bilan gaplashayotganda ogohlantirish qo'yilmaydi
  faolQoy(95);
  navbat.push({ til: 'en', til_nomi: 'inglizcha', tarjima: 'Narxi qancha?' });
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'I passed your message on.' });
  const ikki = soxtaBot();
  attachBusiness(ikki.bot);
  await ikki.handlers.business_message({ update: { business_message: {
    chat: { id: 95 }, from: { id: 95, first_name: 'Olga', username: 'olga' }, message_id: 4,
    date: Math.floor(Date.now() / 1000), business_connection_id: 'conn', text: 'How much?',
  } } });
  assert.doesNotMatch(ikki.calls.find((c) => c.chat === '42').text, /YANGI ODAM/);
  royxatOchir('@olga');
  faolQoy(null);
});

test('o\'zbekcha lichka xabariga tarjima qo\'shilmaydi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  const { calls, bot, handlers } = soxtaBot();
  attachBusiness(bot);
  await handlers.business_message({ update: { business_message: {
    chat: { id: 79 }, from: { id: 79, first_name: 'Ali' }, message_id: 13,
    date: Math.floor(Date.now() / 1000), business_connection_id: 'conn',
    text: 'Salom, narxi qancha?',
  } } });
  assert.equal(calls.filter((c) => /🌐/.test(c.text ?? '')).length, 0);
  assert.equal(getBizRelay('-100', calls[0].id).lang, 'uz');
  // O'zbekcha mijozga avtomatik javob asl matnda ketadi
  assert.equal(calls.find((c) => c.chat === '79').text, 'Xabaringizni yetkazdim.');
});

test('javob guruhda ham, bot chatida ham mijoz tiliga o\'girilib tasdiqlashga qo\'yiladi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  saveBizContact({ chat: { id: 90 }, from: { username: 'ivan' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Ivan');
  // Bir xil xabar id'si ikki chatda ikki xil ma'noga ega bo'lishi mumkin
  saveBizRelay({ ofisChatId: '-100', messageId: 900, chatId: 90, connId: 'conn', sender: 'Ivan', lang: 'ru', langName: 'ruscha' });
  saveBizRelay({ ofisChatId: '42', messageId: 900, chatId: 90, connId: 'conn', sender: 'Ivan', lang: 'ru', langName: 'ruscha' });

  for (const ofis of ['-100', '42']) {
    navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Сайт стоит 500 долларов.' });
    const { calls, bot } = soxtaBot();
    const javoblar = [];
    const ctx = {
      chat: { id: ofis }, from: { id: 42 },
      message: { message_id: 901, text: 'Sayt 500 dollar turadi.', reply_to_message: { message_id: 900 } },
      reply: async (text) => { javoblar.push(text); return { message_id: 1 }; },
      sendChatAction: async () => {},
    };
    assert.equal(await tarjimaliJavob(bot, ctx, 'Sayt 500 dollar turadi.'), true, ofis);
    // Mijozga hali hech narsa ketmadi — faqat shu chatdagi qoralama
    assert.equal(calls.filter((c) => c.chat === '90').length, 0);
    const qoralama = calls.at(-1);
    assert.equal(qoralama.chat, ofis);
    assert.equal(qoralama.text, 'Сайт стоит 500 долларов.');
    assert.match(qoralama.opts.reply_markup.inline_keyboard[0][0].callback_data, /^biz:send:/);
    assert.match(javoblar[0], /O'zbekcha → Ruscha/);
  }

  // Egasi o'zi ruscha yozsa matn o'zgarmasdan qoralamaga tushadi
  navbat.push({ til: 'ru', til_nomi: 'ruscha', tarjima: '' });
  const { calls, bot } = soxtaBot();
  assert.equal(await tarjimaliJavob(bot, {
    chat: { id: '-100' }, from: { id: 42 },
    message: { message_id: 902, reply_to_message: { message_id: 900 } },
    reply: async () => ({ message_id: 1 }), sendChatAction: async () => {},
  }, 'Сайт стоит 500 долларов.'), true);
  assert.equal(calls.at(-1).text, 'Сайт стоит 500 долларов.');
});

test('begona odam, o\'zbekcha xabar, boshqa chat va bog\'lanmagan reply tarjimaga tushmaydi', async () => {
  tozala();
  saveBizConn(42, 'conn');
  saveBizRelay({ ofisChatId: '-100', messageId: 910, chatId: 91, connId: 'conn', sender: 'Ali', lang: 'uz', langName: 'o\'zbekcha' });
  saveBizRelay({ ofisChatId: '-100', messageId: 913, chatId: 91, connId: 'conn', sender: 'Ivan', lang: 'ru', langName: 'ruscha' });
  const { bot } = soxtaBot();
  const asos = { chat: { id: '-100' }, reply: async () => ({}), sendChatAction: async () => {} };

  // Mijoz o'zbekcha yozgan — javobni tarjima qilish kerak emas
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 },
    message: { message_id: 911, reply_to_message: { message_id: 910 } } }, 'Xo\'p, bo\'ladi'), false);
  // Bog'lanmagan xabarga reply — Debra o'zi javob beradi
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 },
    message: { message_id: 912, reply_to_message: { message_id: 999 } } }, 'salom'), false);
  // Egasi bo'lmagan a'zo
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 7 },
    message: { message_id: 914, reply_to_message: { message_id: 913 } } }, 'salom'), false);
  // Boshqa chat (xabar id'si bir xil bo'lsa ham)
  assert.equal(await tarjimaliJavob(bot, { ...asos, chat: { id: -500 }, from: { id: 42 },
    message: { message_id: 915, reply_to_message: { message_id: 913 } } }, 'salom'), false);
  // Reply emas
  assert.equal(await tarjimaliJavob(bot, { ...asos, from: { id: 42 }, message: { message_id: 916 } }, 'salom'), false);
  assert.equal(sorovlar.length, 0);
});
