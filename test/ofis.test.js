import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.ANTHROPIC_API_KEY = 'test';
process.env.RADAR_BOT_TOKEN = 'test';
process.env.GROUP_CHAT_ID = '-100';
process.env.BUSINESS_OWNER_ID = '42';
process.env.GEMINI_API_KEY = 'test';

const { ofisXabar, attachOfis, marshrut, diqqatKerakmi, odamlar } = await import('../src/agents/kotib/ofis.js');
const {
  saveBizConn, saveBizContact, saveBizRelay, kontaktTil,
  royxatQosh, royxatTop, royxat, faolQoy, faolOl, qoralamaOl,
} = await import('../src/core/db.js');

const navbat = [];
globalThis.fetch = async (url, init) => {
  const javob = navbat.shift();
  if (!javob) throw new Error('soxta Gemini: navbat bo\'sh');
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(javob) }] } }] }) };
};

/** Soxta bot: yuborilgan hamma narsani yozib boradi, tugma ishlovchisini ushlaydi. */
function soxtaBot(yiqil = null) {
  const calls = [];
  const javoblar = [];
  const reaksiyalar = [];
  let nextId = 300;
  let tugmaIshlovchi = null;
  // Tahrirlash yangi xabar yaratmaydi — borini o'zgartiradi
  const tahrir = (id, matn, opts) => {
    const j = javoblar.find((x) => x.id === id);
    if (!j) throw new Error('tahrirlash uchun xabar topilmadi');
    j.text = matn;
    j.opts = opts;
    j.tahrirlandi = (j.tahrirlandi ?? 0) + 1;
    return true;
  };
  const bot = {
    action: (_re, fn) => { tugmaIshlovchi = fn; },
    telegram: {
      sendMessage: async (chat, text, opts) => {
        // yiqil — o'sha chatga yuborish xato bersin (Telegram rad etgandek)
        if (yiqil && String(chat) === String(yiqil)) throw new Error('Bad Request: message can\'t be sent');
        calls.push({ api: 'sendMessage', chat: String(chat), text, opts, id: ++nextId });
        return { message_id: nextId };
      },
      editMessageText: async (_chat, id, _inline, matn, opts) => tahrir(id, matn, opts),
      callApi: async (method, data) => {
        if (method === 'setMessageReaction') {
          reaksiyalar.push({ chat: String(data.chat_id), id: data.message_id, emoji: data.reaction[0].emoji });
          return true;
        }
        calls.push({ api: method, chat: String(data.chat_id), text: data.text ?? data.caption, opts: data, id: ++nextId });
        return { message_id: nextId };
      },
    },
  };
  attachOfis(bot);
  const ctx = (message) => ({
    chat: { id: '42' }, from: { id: 42 }, message, telegram: bot.telegram,
    reply: async (text, opts) => {
      const javob = { text, opts, id: ++nextId };
      javoblar.push(javob);
      return { message_id: javob.id };
    },
    answerCbQuery: async () => {},
    editMessageReplyMarkup: async () => {},
    sendChatAction: async () => {},
  });
  // Tugma bosilganda ctx aynan o'sha xabar ustida ishlaydi
  const bos = async (data) => {
    const c = ctx({ message_id: ++nextId });
    c.match = ['', data];
    c.callbackQuery = { message: { message_id: javoblar.at(-1)?.id, chat: { id: '42' } } };
    await tugmaIshlovchi(c);
    return c;
  };
  return { bot, calls, javoblar, reaksiyalar, ctx, bos };
}

/** Oxirgi javobdagi tugmalardan callback_data larni oladi. */
function tugmalar(javob) {
  return (javob?.opts?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
}

test('marshrut: ro\'yxatdagilar bot chatiga, qolganlari guruhga', () => {
  saveBizConn(42, 'conn');
  assert.deepEqual(marshrut({ chat: { id: 500 }, from: { id: 500, username: 'begona' } }), ['-100']);
  royxatQosh({ kalit: '@tanish' });
  assert.deepEqual(marshrut({ chat: { id: 501 }, from: { id: 501, username: 'Tanish' } }), ['42']);
  // username bilan kiritilgan odamning chat_id si birinchi xabarda biriktiriladi
  assert.equal(royxatTop({ chatId: 501 })?.kalit, '@tanish');
  // ID bilan kiritish ham ishlaydi
  royxatQosh({ kalit: '502' });
  assert.deepEqual(marshrut({ chat: { id: 502 }, from: { id: 502 } }), ['42']);
});

test('diqqat: boshqa odam bilan gaplashayotganda yangi xabar ajralib turadi', () => {
  faolQoy(777);
  assert.equal(diqqatKerakmi({ chat: { id: 777 } }), false);
  assert.equal(diqqatKerakmi({ chat: { id: 888 } }), true);
});

test('reply bilan javob: birinchisida ruxsat so\'raladi, keyin avtomatik ketadi', async () => {
  saveBizConn(42, 'conn');
  saveBizContact({ chat: { id: 777 }, from: { username: 'ivan' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Ivan');
  kontaktTil(777, 'ru', 'ruscha');
  // Guruh/bot chatidagi xabar lichkadagi 5-xabarga bog'langan
  saveBizRelay({ ofisChatId: '42', messageId: 10, chatId: 777, connId: 'conn', sender: 'Ivan',
    lang: 'ru', langName: 'ruscha', srcMessageId: 5 });

  const { bot, calls, javoblar, reaksiyalar, ctx, bos } = soxtaBot();
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Сайт стоит 500 долларов.' });

  await ofisXabar(bot, ctx({ message_id: 11, text: 'Sayt 500 dollar turadi.', reply_to_message: { message_id: 10 } }));
  // Hali hech narsa ketmadi — ruxsat so'ralyapti
  assert.equal(calls.filter((c) => c.chat === '777').length, 0);
  assert.match(javoblar.at(-1).text, /yuborilsinmi/i);
  const ok = tugmalar(javoblar.at(-1)).find((d) => d.startsWith('ofis:ok:'));
  assert.ok(ok);

  const soraganId = javoblar.at(-1).id;
  await bos(ok.slice('ofis:'.length));
  const ketgan = calls.filter((c) => c.chat === '777');
  assert.equal(ketgan.length, 1);
  assert.equal(ketgan[0].text, 'Сайт стоит 500 долларов.');
  assert.equal(ketgan[0].opts.business_connection_id, 'conn');
  assert.equal(ketgan[0].opts.reply_parameters.message_id, 5);   // mijozning xabariga reply
  assert.equal(royxatTop({ chatId: 777 }).avto, 1);
  assert.equal(String(faolOl().chat_id), '777');
  // Yangi xabar emas — so'rovning o'zi natijaga aylandi
  assert.equal(javoblar.at(-1).id, soraganId);
  assert.equal(javoblar.at(-1).tahrirlandi, 1);
  assert.match(javoblar.at(-1).text, /^✅ <b>Javob yuborildi<\/b> — Ivan \(@ivan\)/);

  // Ikkinchi xabar reply'siz — faol suhbatga avtomatik ketadi
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Домен отдельно.' });
  const javoblarSoni = javoblar.length;
  await ofisXabar(bot, ctx({ message_id: 12, text: 'Domen alohida.' }));
  const ketgan2 = calls.filter((c) => c.chat === '777');
  assert.equal(ketgan2.length, 2);
  assert.equal(ketgan2[1].text, 'Домен отдельно.');
  assert.equal(ketgan2[1].opts.reply_parameters, undefined);
  // Hech qanday yangi xabar yo'q — faqat egasining xabariga belgi qo'yiladi
  assert.equal(javoblar.length, javoblarSoni);
  assert.deepEqual(reaksiyalar.at(-1), { chat: '42', id: 12, emoji: '👍' });
});

test('rasm, video va stiker asl fayl bilan ketadi, izoh tarjima qilinadi', async () => {
  saveBizConn(42, 'conn');
  faolQoy(777);
  const { bot, calls, javoblar, reaksiyalar, ctx } = soxtaBot();
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Вот наш пример.' });
  await ofisXabar(bot, ctx({ message_id: 13, photo: [{ file_id: 'kichik' }, { file_id: 'asl' }], caption: 'Mana namunamiz.' }));
  const rasm = calls.filter((c) => c.chat === '777').at(-1);
  assert.equal(rasm.api, 'sendPhoto');
  assert.equal(rasm.opts.photo, 'asl');
  assert.equal(rasm.opts.caption, 'Вот наш пример.');
  assert.equal(rasm.opts.business_connection_id, 'conn');

  await ofisXabar(bot, ctx({ message_id: 14, sticker: { file_id: 'stiker' } }));
  const st = calls.filter((c) => c.chat === '777').at(-1);
  assert.equal(st.api, 'sendSticker');
  assert.equal(st.opts.sticker, 'stiker');
  // Rasm ham, stiker ham tasdiq xabarisiz — faqat belgi
  assert.equal(javoblar.length, 0);
  assert.deepEqual(reaksiyalar.map((r) => r.id), [13, 14]);
});

test('reply ham, faol suhbat ham bo\'lmasa foydalanuvchilar ro\'yxati chiqadi', async () => {
  saveBizConn(42, 'conn');
  saveBizContact({ chat: { id: 888 }, from: { username: 'olga' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Olga');
  kontaktTil(888, 'ru', 'ruscha');
  faolQoy(null);
  const { bot, calls, javoblar, ctx, bos } = soxtaBot();

  await ofisXabar(bot, ctx({ message_id: 15, text: 'Salom!' }));
  assert.match(javoblar.at(-1).text, /kimga yuboray/i);
  const kimga = tugmalar(javoblar.at(-1));
  // Tugmalarda username/id ko'rinadi
  assert.ok(javoblar.at(-1).opts.reply_markup.inline_keyboard.flat().some((b) => /@olga/.test(b.text)));
  const olga = kimga.find((d) => d.endsWith('@olga'));
  assert.ok(olga);
  // Qoralama bazada turadi: servis qayta ishga tushsa ham tugma ishlaydi
  const qoralamaId = olga.split(':')[2];
  assert.equal(qoralamaOl(qoralamaId).m.text, 'Salom!');

  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Привет!' });
  await bos(olga.slice('ofis:'.length));
  // Yangi odam — avval ruxsat so'raydi
  assert.match(javoblar.at(-1).text, /yuborilsinmi/i);
  const ok = tugmalar(javoblar.at(-1)).find((d) => d.startsWith('ofis:ok:'));
  await bos(ok.slice('ofis:'.length));
  const ketgan = calls.filter((c) => c.chat === '888');
  assert.equal(ketgan.length, 1);
  assert.equal(ketgan[0].text, 'Привет!');
  assert.equal(String(faolOl().chat_id), '888');
});

test('@username bilan qo\'shilgan odam kontakti bilan birlashadi', async () => {
  // Egasi uni qo'lda qo'shgan (chat_id yo'q), lichkada esa alohida kontakt bor
  royxatQosh({ kalit: '@whatxdg' });
  saveBizContact({ chat: { id: 8404 }, from: { username: 'whatxdg' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Alyona');
  kontaktTil(8404, 'ru', 'ruscha');

  const bitta = odamlar().filter((o) => o.kalit === '@whatxdg');
  assert.equal(bitta.length, 1);                 // ikki marta chiqmaydi
  assert.equal(String(bitta[0].chatId), '8404'); // chat_id kontaktdan olindi
  assert.equal(bitta[0].royxatda, true);
  assert.equal(royxatTop({ chatId: 8404 })?.kalit, '@whatxdg');  // bazaga ham yozildi

  // Tugmani bosganda «qoralama eskirdi» demaydi, xabar ketadi
  faolQoy(null);
  const { bot, calls, javoblar, ctx, bos } = soxtaBot();
  await ofisXabar(bot, ctx({ message_id: 20, text: 'salom qalaysan' }));
  const tanlov = tugmalar(javoblar.at(-1)).find((d) => d.endsWith('@whatxdg'));
  assert.ok(tanlov);
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'привет, как ты' });
  await bos(tanlov.slice('ofis:'.length));
  const ok = tugmalar(javoblar.at(-1)).find((d) => d.startsWith('ofis:ok:'));
  assert.ok(ok, javoblar.at(-1).text);
  await bos(ok.slice('ofis:'.length));
  const ketgan = calls.filter((c) => c.chat === '8404');
  assert.equal(ketgan.length, 1);
  assert.equal(ketgan[0].text, 'привет, как ты');
});

test('lichkaga hali yozmagan odamga bosilsa qoralama saqlanib qoladi', async () => {
  royxatQosh({ kalit: '@hali_yozmagan' });
  faolQoy(null);
  const { bot, javoblar, ctx, bos } = soxtaBot();
  await ofisXabar(bot, ctx({ message_id: 21, text: 'Salom' }));
  const id = tugmalar(javoblar.at(-1))[0].split(':')[2];
  // Ro'yxatdagi odamda chat_id yo'q — tugma ro'yxatda ko'rinmaydi,
  // lekin eski xabardan bosilsa ham qoralama o'chib ketmasligi kerak
  await bos(`to:${id}:@hali_yozmagan`);
  assert.ok(qoralamaOl(id), 'qoralama saqlanib qolishi kerak');
});

test('panel: odam qo\'shish, ro\'yxat tugmalari va o\'chirish', async () => {
  const { bot, javoblar, ctx, bos } = soxtaBot();
  await ofisXabar(bot, ctx({ message_id: 16, text: '/start' }));
  assert.match(javoblar.at(-1).text, /Lichka ofisi/);
  assert.ok(tugmalar(javoblar.at(-1)).includes('ofis:add'));

  await bos('add');
  assert.match(javoblar.at(-1).text, /username/i);
  await ofisXabar(bot, ctx({ message_id: 17, text: '@yangi_mijoz' }));
  assert.ok(royxat().some((r) => r.kalit === '@yangi_mijoz'));
  assert.match(javoblar.at(-2).text, /ro‘yxatga qo‘shildi/);

  await bos('rm:@yangi_mijoz');
  assert.equal(royxat().some((r) => r.kalit === '@yangi_mijoz'), false);
});

test('ismi bo\'sh kontakt faqat @username bilan ko\'rinadi', async () => {
  saveBizContact({ chat: { id: 999 }, from: { username: 'Pampyska0' }, business_connection_id: 'conn', date: Date.now() / 1000 }, '  ');
  const { odamNomi, odamlar } = await import('../src/agents/kotib/ofis.js');
  const o = odamlar().find((x) => String(x.chatId) === '999');
  assert.equal(odamNomi(o), '@Pampyska0');
});

test('yuborilmasa sababi bilan ko\'rsatiladi, belgi qo\'yilmaydi', async () => {
  saveBizConn(42, 'conn');
  faolQoy(777);                       // bu odamga ruxsat avval berilgan
  const { bot, javoblar, reaksiyalar, ctx } = soxtaBot('777');
  navbat.push({ til: 'uz', til_nomi: 'o\'zbekcha', tarjima: 'Ещё один вопрос.' });
  await ofisXabar(bot, ctx({ message_id: 30, text: 'Yana bitta savol.' }));
  assert.match(javoblar.at(-1).text, /^❌ <b>Yuborilmadi<\/b>/);
  assert.match(javoblar.at(-1).text, /message can't be sent/);
  assert.match(javoblar.at(-1).text, /24 soat/);
  assert.equal(javoblar.at(-1).opts.reply_parameters.message_id, 30);
  assert.equal(reaksiyalar.length, 0);
});

test('begona odam ofisda hech narsa qila olmaydi', async () => {
  const { bot, calls, javoblar, ctx } = soxtaBot();
  const c = ctx({ message_id: 18, text: 'Salom' });
  c.from = { id: 999 };
  const oldin = calls.length + javoblar.length;
  await ofisXabar(bot, c);
  assert.equal(calls.length + javoblar.length, oldin);
});
