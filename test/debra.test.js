// Brifing xotiraga yozadi — haqiqiy fayllarga tegmasin
import './qum.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.ANTHROPIC_API_KEY = 'test';
process.env.RADAR_BOT_TOKEN = 'test';
process.env.GROUP_CHAT_ID = '-100';
process.env.BUSINESS_OWNER_ID = '42';
// Bu fayl uzatish va tasdiqlashni tekshiradi — tarjima o'chirilgan, aks holda
// har bir soxta xabar uchun modelga haqiqiy so'rov ketardi (tarjima.test.js'da
// u soxta javob bilan alohida tekshiriladi).
process.env.TARJIMA = '0';

const { relayMessage } = await import('../src/agents/kotib/relay.js');
const { attachBusiness } = await import('../src/agents/kotib/business.js');
const { attachPrivateApproval, proposePrivateMessage } = await import('../src/agents/kotib/approval.js');
const { saveBizConn, saveBizContact, getBizContacts } = await import('../src/core/db.js');
const { runDebraTool, debraTools } = await import('../src/agents/kotib/tools.js');
const { runCoordinatorBriefing, getDebraDomainStatus, getLaylaDomainStatus, getRitaDomainStatus, getSaraDomainStatus } = await import('../src/agents/kotib/briefing.js');

test('captionless media uses original Telegram file IDs; text keeps entities', async () => {
  for (const [kind, method] of Object.entries({ animation: 'sendAnimation', video: 'sendVideo',
    photo: 'sendPhoto', voice: 'sendVoice', audio: 'sendAudio', document: 'sendDocument',
    sticker: 'sendSticker', video_note: 'sendVideoNote' })) {
    const calls = [];
    await relayMessage({ callApi: async (...args) => calls.push(args) }, '-100',
      { [kind]: kind === 'photo' ? [{ file_id: 'small' }, { file_id: 'original' }] : { file_id: 'original' } }, 8);
    assert.equal(calls[0][0], method);
    assert.equal(calls[0][1][kind], 'original');
    assert.equal(calls[0][1].reply_parameters.message_id, 8);
  }
  const entities = [{ type: 'bold', offset: 0, length: 5 }];
  await relayMessage({ callApi: async (method, data) => {
    assert.equal(method, 'sendMessage'); assert.deepEqual(data.entities, entities);
  } }, '-100', { text: 'hello', entities }, 8);
});

test('Business relays GIF with identity, ignores owner/foreign connections, never auto-replies', async () => {
  saveBizConn(42, 'conn');
  const handlers = {}, calls = [];
  const bot = { on: (event, fn) => { handlers[event] = fn; }, telegram: {
    sendMessage: async (...args) => { calls.push(['sendMessage', ...args]); return { message_id: 1 }; },
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') return { id: data.business_connection_id, user: { id: data.business_connection_id === 'foreign' ? 99 : 42 }, is_enabled: true };
      calls.push([method, data]);
    },
  } };
  attachBusiness(bot);
  const m = { chat: { id: 7 }, from: { id: 7, first_name: 'Ali', username: 'AliTest' },
    message_id: 10, date: Math.floor(Date.now() / 1000), business_connection_id: 'conn', animation: { file_id: 'gif' } };
  await handlers.business_message({ update: { business_message: m } });
  // GIF bitta xabar bo'lib ketadi: kim yozgani uning izohida
  assert.equal(calls[0][0], 'sendAnimation');
  assert.equal(calls[0][1].animation, 'gif');
  assert.equal(calls[0][1].caption, '<b>@AliTest</b>\nID: <code>7</code>');
  assert.equal(calls[0][1].parse_mode, 'HTML');
  assert.equal(calls.length, 1);
  assert.equal(getBizContacts()[0].username, 'AliTest');
  const count = calls.length;
  await handlers.business_message({ update: { business_message: { ...m, from: { id: 42 } } } });
  await handlers.business_message({ update: { business_message: { ...m, business_connection_id: 'foreign' } } });
  assert.equal(calls.length, count);
});

test('Business handler relays text, photo, video, GIF and sticker with sender ID and captions', async () => {
  saveBizConn(42, 'conn');
  const handlers = {}, headers = [], payloads = [];
  attachBusiness({ on: (event, fn) => { handlers[event] = fn; }, telegram: {
    sendMessage: async (chat, text) => { headers.push(text); return { message_id: headers.length }; },
    callApi: async (method, data) => {
      if (method === 'getBusinessConnection') return { id: 'conn', user: { id: 42 }, is_enabled: true };
      payloads.push({ method, data });
    },
  } });
  const boshi = '<b>Ali</b>\nID: <code>8</code>';
  const cases = [
    // matn \u2014 bitta xabar, media yo'q
    [{ text: 'Salom <Debra>' }, null, null, null],
    [{ photo: [{ file_id: 'photo' }], caption: 'Rasm izohi' }, 'sendPhoto', 'photo', 'photo'],
    [{ video: { file_id: 'video' } }, 'sendVideo', 'video', 'video'],
    [{ animation: { file_id: 'gif' }, document: { file_id: 'gif-document' } }, 'sendAnimation', 'animation', 'gif'],
    [{ sticker: { file_id: 'sticker' } }, 'sendSticker', 'sticker', 'sticker'],
  ];
  for (const [content, method, field, expected] of cases) {
    const eskiMatn = headers.length;
    const eskiMedia = payloads.length;
    await handlers.business_message({ update: { business_message: {
      chat: { id: 7 }, from: { id: 8, first_name: 'Ali' }, business_connection_id: 'conn',
      message_id: 100 + headers.length + payloads.length, date: Math.floor(Date.now() / 1000), ...content,
    } } });
    if (!method) {
      assert.equal(headers.length, eskiMatn + 1);
      assert.equal(payloads.length, eskiMedia);
      assert.equal(headers.at(-1), `${boshi}\n\nSalom &lt;Debra&gt;`);
      continue;
    }
    assert.equal(payloads.at(-1).method, method);
    assert.equal(payloads.at(-1).data[field], expected);
    if (method === 'sendSticker') {
      // Stikerga izoh qo'yib bo'lmaydi \u2014 kim yozgani alohida qatorda
      assert.equal(headers.length, eskiMatn + 1);
      assert.equal(headers.at(-1), boshi);
    } else {
      assert.equal(headers.length, eskiMatn, 'media bilan qo\'shimcha xabar ketmasin');
      assert.match(payloads.at(-1).data.caption, new RegExp(`^${boshi.replace(/[<>/]/g, '\\$&')}`));
      if (content.caption) assert.match(payloads.at(-1).data.caption, /Rasm izohi/);
    }
  }
});

test('only owner may approve exact draft; duplicate/foreign clicks and revoked connection cannot send', async () => {
  saveBizConn(42, 'conn');
  saveBizContact({ chat: { id: 7 }, from: { username: 'AliTest' }, business_connection_id: 'conn', date: Date.now() / 1000 }, 'Ali');
  let handler, nextId = 100;
  const calls = [];
  const bot = { action: (_, fn) => { handler = fn; }, telegram: {
    sendMessage: async (chat, text, opts) => { const message_id = ++nextId; calls.push({ chat, text, opts, message_id }); return { message_id }; },
    callApi: async () => ({ user: { id: 42 }, is_enabled: true, rights: { can_reply: true } }),
  } };
  const auth = { userId: 42, groupId: '-100' };
  assert.match(await proposePrivateMessage(bot, 7, 'hello', { ...auth, userId: 99 }), /Ruxsat/);
  assert.equal(calls.length, 0);
  assert.match(await runDebraTool('list_contacts', {}, { bot }), /Ruxsat/);
  assert.match(await runDebraTool('list_contacts', { search: '@alitest' }, { bot, auth }), /chat_id=7/);
  attachPrivateApproval(bot);
  await proposePrivateMessage(bot, 7, 'hello', auth);
  assert.equal(calls.filter(c => c.chat === 7).length, 0);
  const draft = calls.at(-1);
  const id = draft.opts.reply_markup.inline_keyboard[0][0].callback_data.slice('biz:send:'.length);
  const ctx = { match: ['', 'send', id], from: { id: 99 }, chat: { id: '-100' },
    callbackQuery: { message: { message_id: draft.message_id } },
    answerCbQuery: async () => {}, editMessageReplyMarkup: async () => {}, reply: async () => {} };
  await handler(ctx);
  assert.equal(calls.filter(c => c.chat === 7).length, 0);
  ctx.from.id = 42;
  await Promise.all([handler(ctx), handler(ctx)]);
  assert.equal(calls.filter(c => c.chat === 7).length, 1);
  assert.equal(calls.at(-1).text, 'hello');
  await proposePrivateMessage(bot, 7, 'second', auth);
  const second = calls.at(-1);
  ctx.match[2] = second.opts.reply_markup.inline_keyboard[0][0].callback_data.slice('biz:send:'.length);
  ctx.callbackQuery.message.message_id = second.message_id;
  saveBizConn(42, null);
  await handler(ctx);
  assert.equal(calls.filter(c => c.chat === 7).length, 1);
});

test('debraTools schema includes get_team_status and runDebraTool handles it', async () => {
  const toolNames = debraTools.map((t) => t.name);
  assert.ok(toolNames.includes('get_team_status'));

  const auth = { userId: 42, groupId: '-100' };
  const status = await runDebraTool('get_team_status', {}, { auth });
  assert.ok(status.debra);
  assert.ok(status.layla);
  assert.ok(status.rita);
  assert.ok(status.sara);

  assert.equal(status.debra.agent, 'Debra 🗂');
  assert.equal(status.layla.agent, 'Layla 🏗️💳');
  assert.equal(status.rita.agent, 'Rita 🛰');
  assert.equal(status.sara.agent, 'Sara 🔎');
});

test('runCoordinatorBriefing produces formatted briefing and records to memory', async () => {
  const result = await runCoordinatorBriefing();
  assert.equal(result.muvaffaqiyatli, true);
  assert.match(result.matn, /DIMON Agency — Ertalabki Jamoa Brifingi/);
  assert.match(result.matn, /Debra/);
  assert.match(result.matn, /Layla/);
  assert.match(result.matn, /Rita/);
  assert.match(result.matn, /Sara/);
});
