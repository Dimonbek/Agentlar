import { randomUUID } from 'node:crypto';
import { config } from '../../core/config.js';
import { log } from '../../core/logger.js';
import { esc } from '../../core/telegram.js';
import {
  getBizConn, getBizContacts, getBizContact,
  getBizRelay, saveBizRelay,
  royxat, royxatQosh, royxatOchir, royxatTop, royxatAvto, royxatChat, royxatKalit,
  faolQoy, faolOl, qoralamaQosh, qoralamaOl, qoralamaOchir,
} from '../../core/db.js';
import { tarjimaQil, bosh } from '../../core/tarjima.js';
import { isBusinessOwner } from './approval.js';
import { relayMessage, messageKind, messageLabel } from './relay.js';

/*
 * Lichka ofisi — Debra boti bilan shaxsiy chat.
 *
 * Shu yerda egasi o'z ro'yxatidagi odamlar bilan yozishadi: xabar kelsa avval
 * asl tilida, keyin o'zbekchasi tushadi; egasi o'zbekcha yozadi, Debra esa
 * uni mijozning tiliga o'girib yuboradi. Birinchi xabarda bir marta ruxsat
 * so'raladi, keyin o'sha odamga avtomatik ketaveradi.
 */

/** Shuncha vaqt jim turilsa "hozir kim bilan gaplashyapmiz" qaytadan so'raladi. */
const FAOL_TTL = 12 * 3600_000;
const kutilmoqda = new Map();   // egasi id -> nimani kutyapmiz ('qosh')

const qisqaId = () => randomUUID().replace(/-/g, '').slice(0, 10);

function egasi() {
  return config.business.ownerId ?? getBizConn().owner_id;
}

/** Ro'yxat va lichka kontaktlarini bitta ko'rinishga keltiradi. */
export function odamlar() {
  const kontaktlar = getBizContacts();
  const chiq = [];
  for (const r of royxat()) {
    /*
     * Ro'yxatga @username bilan kiritilgan odamning chat_id si bo'lmaydi.
     * Lichka kontaktlari ichidan o'shani topamiz (username yoki id bo'yicha)
     * va chat_id ni ro'yxatga biriktirib qo'yamiz — aks holda bitta odam
     * ro'yxatda ham, kontaktlarda ham alohida bo'lib ko'rinardi.
     */
    const k = kontaktlar.find((c) => (
      (r.chat_id != null && String(c.chat_id) === String(r.chat_id)) ||
      royxatKalit(c.username || c.chat_id) === r.kalit
    ));
    if (k && r.chat_id == null) royxatChat(r.kalit, k.chat_id, k.sender);
    chiq.push({
      kalit: r.kalit,
      chatId: r.chat_id ?? k?.chat_id ?? null,
      nom: r.nom || k?.sender || null,
      username: k?.username || (r.kalit.startsWith('@') ? r.kalit.slice(1) : null),
      royxatda: true,
      avto: !!r.avto,
    });
  }
  for (const c of kontaktlar) {
    const kalit = royxatKalit(c.username || c.chat_id);
    // Ro'yxatdagi odam ikkinchi marta chiqmasin: na chat_id, na kalit bo'yicha
    if (chiq.some((x) => (x.chatId != null && String(x.chatId) === String(c.chat_id)) || x.kalit === kalit)) continue;
    chiq.push({
      kalit,
      chatId: c.chat_id,
      nom: c.sender,
      username: c.username,
      royxatda: false,
      avto: false,
    });
  }
  return chiq;
}

/** Tugma va xabarlarda ko'rinadigan nom: "Ali (@ali)" yoki "Ali (id 123)". */
export function odamNomi(o) {
  if (!o) return 'mijoz';
  const belgi = o.username ? `@${o.username}` : o.chatId ? `id ${o.chatId}` : o.kalit;
  // Ism bo'sh yoki faqat ko'rinmas belgidan iborat bo'lsa — faqat @username/ID
  const nom = String(o.nom ?? '').replace(/[\s\u200b-\u200f\u2060\ufeff]+/g, ' ').trim();
  return nom ? `${nom} (${belgi})` : String(belgi);
}

function odamTop(kalit) {
  const k = royxatKalit(kalit);
  const hamma = odamlar();
  // Lichkaga yozgani (chat_id bor) ustun: faqat o'shanga javob yozib bo'ladi
  return hamma.find((o) => o.kalit === k && o.chatId) ?? hamma.find((o) => o.kalit === k) ?? null;
}

function odamChatBoyicha(chatId) {
  return odamlar().find((o) => String(o.chatId) === String(chatId)) ?? null;
}

// ---- Marshrut: kim botga, kim guruhga ----

/**
 * Kiruvchi lichka xabari qaysi chat(lar)ga tushadi.
 * Sukut bo'yicha ("royxat"): ro'yxatdagilar — egasining bot chatiga,
 * qolganlari — jamoa guruhiga.
 */
export function marshrut(m) {
  const guruh = config.chat.groupChatId ? String(config.chat.groupChatId) : null;
  const uy = egasi() ? String(egasi()) : null;
  const qayerga = config.business.ofis;

  if (qayerga === 'guruh') return [guruh].filter(Boolean);
  if (qayerga === 'bot') return [uy].filter(Boolean);
  if (qayerga === 'ikkisi') return [guruh, uy].filter(Boolean);

  const r = royxatTop({
    chatId: m?.chat?.id,
    userId: m?.from?.id,
    username: m?.from?.username,
  });
  if (r && uy) {
    // Ro'yxatga username bilan kiritilgan bo'lsa chat_id shu yerda biriktiriladi
    if (m?.chat?.id) {
      const nom = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') || null;
      royxatChat(r.kalit, m.chat.id, nom);
    }
    return [uy];
  }
  return [guruh].filter(Boolean);
}

/** Bot chatida xabar ajralib ko'rinsinmi: boshqa odam bilan gaplashayotganda. */
export function diqqatKerakmi(m) {
  const faol = faolOl();
  return !!faol.chat_id && String(faol.chat_id) !== String(m?.chat?.id);
}

// ---- Panel ----

function panelTugmalari() {
  const rows = odamlar()
    .filter((o) => o.royxatda)
    .slice(0, 12)
    .map((o) => [{
      text: `${o.chatId ? '✍️' : '⏳'} ${odamNomi(o)}${o.avto ? '' : ' •'}`,
      callback_data: `ofis:pick:${o.kalit}`,
    }]);
  rows.push([
    { text: '➕ Odam qo‘shish', callback_data: 'ofis:add' },
    { text: '🗑 O‘chirish', callback_data: 'ofis:del' },
  ]);
  return rows;
}

function panelMatni() {
  const faol = faolOl();
  const kim = faol.chat_id ? odamChatBoyicha(faol.chat_id) : null;
  const ro = odamlar().filter((o) => o.royxatda);
  return (
    '👥 <b>Lichka ofisi</b>\n\n' +
    (ro.length
      ? `Ro‘yxatda ${ro.length} ta odam. Yozish uchun ismini bosing.\n` +
        '⏳ — hali lichkaga yozmagan, • — yuborish uchun ruxsat so‘raladi.\n'
      : 'Ro‘yxat bo‘sh. «Odam qo‘shish» bilan ID yoki @username kiriting.\n') +
    (kim ? `\nHozir: <b>${esc(odamNomi(kim))}</b>` : '\nHozir hech kim tanlanmagan.')
  );
}

async function panel(ctx) {
  await ctx.reply(panelMatni(), {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: panelTugmalari() },
  });
}

/** Kimga yuborishni so'raydi: qoralama saqlanadi, ro'yxat tugmalar bilan chiqadi. */
async function kimgaSora(ctx, m) {
  const id = qoralamaQosh({ id: qisqaId(), xabar: m });
  const tugmalar = odamlar()
    .filter((o) => o.chatId)
    .slice(0, 10)
    .map((o) => [{
      text: `${o.royxatda ? '👤' : '💬'} ${odamNomi(o)}`,
      callback_data: `ofis:to:${id}:${o.kalit}`,
    }]);
  if (!tugmalar.length) {
    await ctx.reply('Hali hech kim lichkaga yozmagan — kimga yuborishni bilmayapman.');
    return;
  }
  tugmalar.push([{ text: '➕ Odam qo‘shish', callback_data: 'ofis:add' }]);
  await ctx.reply(
    `Bu xabarni kimga yuboray?\n<i>${esc((m.text || m.caption || `[${messageLabel(m)}]`).slice(0, 120))}</i>`,
    { parse_mode: 'HTML', reply_markup: { inline_keyboard: tugmalar },
      reply_parameters: { message_id: m.message_id } },
  );
}

// ---- Yuborish ----

/** Egasining matnini mijozning tiliga o'giradi (kerak bo'lmasa o'zini qaytaradi). */
async function javobTarjimasi(matn, til) {
  if (!matn || !til || til === 'uz') return { matn, tarjima: false, til: null };
  try {
    const t = await tarjimaQil(matn, { maqsad: til });
    return t?.kerak ? { matn: t.matn, tarjima: true, til } : { matn, tarjima: false, til };
  } catch (e) {
    log.warn(`Ofis: javob tarjima qilinmadi — ${e.message.slice(0, 120)}`);
    return { matn, tarjima: false, til, xato: true };
  }
}

/*
 * Telegram faqat sanoqli emojiga reaksiya qo'yishga ruxsat beradi va ✅
 * ular orasida yo'q (REACTION_INVALID) — shuning uchun "ketdi" belgisi
 * 👌 bo'ladi. Ro'yxat o'zgarsa ham birinchi o'tgani eslab qolinadi.
 */
const BELGILAR = ['👌', '👍', '🤝'];
let belgiEmoji = null;

/** Egasining xabariga "ketdi" belgisini qo'yadi (yangi xabar yubormay). */
async function belgiQoy(bot, chatId, messageId) {
  for (const emoji of belgiEmoji ? [belgiEmoji] : BELGILAR) {
    try {
      await bot.telegram.callApi('setMessageReaction', {
        chat_id: chatId, message_id: messageId, reaction: [{ type: 'emoji', emoji }],
      });
      belgiEmoji = emoji;
      return true;
    } catch (e) {
      log.warn(`Ofis: ${emoji} reaksiyasi qo'yilmadi — ${e.message.slice(0, 100)}`);
    }
  }
  return false;
}

/**
 * Yuborishni mijozga yetkazadi.
 *
 * Tasdiq uchun yangi xabar yozilmaydi: ruxsat so'ralgan xabar o'rniga
 * «✅ Javob yuborildi» bo'lib tahrirlanadi, avtomatik ketganda esa
 * egasining o'z xabariga ✅ reaksiya qo'yiladi. Xato bo'lgandagina
 * sababi bilan ko'rsatiladi — chunki uni bilib qo'yish kerak.
 */
async function yubor(bot, ctx, { chatId, srcId, m, majburiy = false, tahrirId = null }) {
  const chat = ctx.chat?.id ?? ctx.callbackQuery?.message?.chat?.id;
  /** Natijani ko'rsatadi: bor xabarni tahrirlaydi yoki yangisini yozadi. */
  const natija = async (matn, tugmalar = null) => {
    const qoshimcha = { parse_mode: 'HTML', ...(tugmalar ? { reply_markup: tugmalar } : {}) };
    if (tahrirId) {
      try {
        await bot.telegram.editMessageText(chat, tahrirId, undefined, matn, qoshimcha);
        return;
      } catch (e) {
        log.warn(`Ofis: xabar tahrirlanmadi — ${e.message.slice(0, 100)}`);
      }
    }
    await ctx.reply(matn, {
      ...qoshimcha,
      ...(m?.message_id ? { reply_parameters: { message_id: m.message_id } } : {}),
    }).catch(() => {});
  };

  const conn = getBizConn();
  if (!conn.conn_id) {
    await natija('\u274c <b>Yuborilmadi</b> \u2014 Business ulanishi yo\'q.\n' +
      '<i>Telegram Business \u2192 Chatbots dan Debrani qayta ulang.</i>');
    return;
  }
  const odam = odamChatBoyicha(chatId) ?? { chatId, kalit: royxatKalit(chatId), nom: null, username: null };
  const kalit = royxatQosh({ kalit: odam.kalit, chatId, nom: odam.nom });
  const ruxsat = majburiy || !!royxatTop({ chatId })?.avto;

  if (!ruxsat) {
    const id = qoralamaQosh({ id: qisqaId(), chatId, srcId, xabar: m });
    await natija(
      `<b>${esc(odamNomi(odam))}</b> ga yuborilsinmi?\n` +
      '<i>Bir marta tasdiqlang \u2014 keyin shu odamga avtomatik ketaveradi.</i>',
      { inline_keyboard: [[
        { text: '\u2705 Yuborilsin', callback_data: `ofis:ok:${id}` },
        { text: '\u274c Bekor', callback_data: `ofis:bekor:${id}` },
      ]] },
    );
    return;
  }

  const kontakt = getBizContact(chatId);
  const til = kontakt?.lang && kontakt.lang !== 'uz' ? kontakt.lang : null;
  const tilNomi = kontakt?.lang_name || til;
  const qoshimcha = { business_connection_id: conn.conn_id };

  try {
    let tarjimali = false;
    if (messageKind(m) === 'text') {
      const t = await javobTarjimasi(m.text, til);
      tarjimali = t.tarjima;
      await bot.telegram.sendMessage(chatId, t.matn, {
        ...qoshimcha,
        // Tarjima qilinmagan bo'lsa qalin/kursiv kabi belgilar saqlanadi
        ...(t.tarjima ? {} : { entities: m.entities }),
        ...(srcId ? { reply_parameters: { message_id: srcId } } : {}),
      });
    } else {
      // Rasm, video, stiker, ovoz — asl fayl ID bilan; izoh bo'lsa tarjima qilinadi
      const t = await javobTarjimasi(m.caption, til);
      tarjimali = t.tarjima;
      const nusxa = { ...m, caption: t.matn ?? undefined, caption_entities: undefined };
      await relayMessage(bot.telegram, chatId, nusxa, srcId, qoshimcha);
    }
    faolQoy(chatId);
    log.info(`Ofis: javob yuborildi (${odamNomi(odam)}${til ? `, uz → ${til}` : ''})`);

    if (tahrirId) {
      await natija(
        `\u2705 <b>Javob yuborildi</b> \u2014 ${esc(odamNomi(odam))}` +
        (tarjimali ? `\n<i>${esc(bosh(tilNomi))} tiliga o\u2018girib yuborildi.</i>` : ''),
      );
    } else if (m?.message_id && !(await belgiQoy(bot, chat, m.message_id))) {
      // Reaksiya qo'yib bo'lmadi — hech bo'lmasa bitta qator bilan bildiramiz
      await ctx.reply(`\u2705 <b>Yuborildi</b> \u2014 ${esc(odamNomi(odam))}`,
        { parse_mode: 'HTML', reply_parameters: { message_id: m.message_id } }).catch(() => {});
    }
  } catch (e) {
    log.warn(`Ofis: yuborilmadi — ${e.message.slice(0, 160)}`);
    await natija(
      `\u274c <b>Yuborilmadi</b> \u2014 ${esc(odamNomi(odam))}\n` +
      `<i>${esc(e.message.slice(0, 160))}</i>\n` +
      '<i>Telegram javobni faqat oxirgi 24 soatda xabar yozgan odamlarga ruxsat beradi.</i>',
    );
  }
  return kalit;
}

// ---- Egasining bot chatidagi xabari ----

/** Debra bilan shaxsiy chatdagi har bir xabar shu yerdan o'tadi. */
export async function ofisXabar(bot, ctx) {
  const m = ctx.message;
  if (!m || !isBusinessOwner(ctx.from?.id)) return;

  const matn = (m.text || '').trim();

  // 1. Odam qo'shish kutilyaptimi
  if (kutilmoqda.get(String(ctx.from.id)) === 'qosh' && matn && !matn.startsWith('/')) {
    kutilmoqda.delete(String(ctx.from.id));
    const kalit = royxatQosh({ kalit: matn.split(/\s+/)[0] });
    if (!kalit) {
      await ctx.reply('Tushunmadim. ID (raqam) yoki @username yuboring.');
      return;
    }
    const odam = odamTop(kalit);
    await ctx.reply(
      `✅ <b>${esc(odamNomi(odam) || kalit)}</b> ro‘yxatga qo‘shildi.\n` +
      (odam?.chatId
        ? 'Endi uning xabarlari shu yerga tushadi.'
        : '<i>U lichkaga yozishi bilan xabarlari shu yerga tusha boshlaydi.</i>'),
      { parse_mode: 'HTML' },
    );
    await panel(ctx);
    return;
  }

  // 2. Buyruqlar
  if (matn.startsWith('/')) {
    const buyruq = matn.split(/[\s@]/)[0].toLowerCase();
    if (['/start', '/ofis', '/royxat', '/help'].includes(buyruq)) {
      await panel(ctx);
      return;
    }
    if (buyruq === '/kim') {
      const faol = faolOl();
      const kim = faol.chat_id ? odamChatBoyicha(faol.chat_id) : null;
      await ctx.reply(kim ? `Hozir: <b>${esc(odamNomi(kim))}</b>` : 'Hozir hech kim tanlanmagan.',
        { parse_mode: 'HTML' });
      return;
    }
    await panel(ctx);
    return;
  }

  // 3. Kimga? Reply bo'lsa — o'sha odamga va o'sha xabarga javob bo'lib
  const bog = m.reply_to_message
    ? getBizRelay(ctx.chat.id, m.reply_to_message.message_id)
    : null;
  if (bog?.chat_id) {
    await yubor(bot, ctx, { chatId: bog.chat_id, srcId: bog.src_message_id ?? null, m });
    return;
  }

  // 4. Reply emas — faol suhbat bo'lsa o'shanga, bo'lmasa ro'yxat chiqadi
  const faol = faolOl();
  // Suhbat eskirgan bo'lsa qayta so'raymiz: uzoq tanaffusdan keyin xabar
  // o'zi bilmagan odamga ketib qolmasin
  if (faol.chat_id && Date.now() - (faol.at ?? 0) < FAOL_TTL) {
    await yubor(bot, ctx, { chatId: faol.chat_id, srcId: null, m });
    return;
  }
  await kimgaSora(ctx, m);
}

// ---- Tugmalar ----

export function attachOfis(bot) {
  bot.action(/^ofis:(.+)$/, async (ctx) => {
    try {
      if (!isBusinessOwner(ctx.from?.id)) {
        await ctx.answerCbQuery('Ruxsat yo‘q.');
        return;
      }
      const [amal, ...qism] = String(ctx.match[1]).split(':');

      if (amal === 'panel') {
        await ctx.answerCbQuery();
        await panel(ctx);
        return;
      }

      if (amal === 'add') {
        kutilmoqda.set(String(ctx.from.id), 'qosh');
        await ctx.answerCbQuery();
        await ctx.reply('Kimni qo‘shay? ID (raqam) yoki @username yuboring.');
        return;
      }

      if (amal === 'del') {
        const tugmalar = odamlar().filter((o) => o.royxatda)
          .map((o) => [{ text: `🗑 ${odamNomi(o)}`, callback_data: `ofis:rm:${o.kalit}` }]);
        await ctx.answerCbQuery();
        if (!tugmalar.length) {
          await ctx.reply('Ro‘yxat bo‘sh.');
          return;
        }
        tugmalar.push([{ text: '⬅️ Orqaga', callback_data: 'ofis:panel' }]);
        await ctx.reply('Kimni ro‘yxatdan olay?', { reply_markup: { inline_keyboard: tugmalar } });
        return;
      }

      if (amal === 'rm') {
        royxatOchir(qism.join(':'));
        await ctx.answerCbQuery('O‘chirildi');
        await panel(ctx);
        return;
      }

      if (amal === 'stop') {
        royxatAvto(qism.join(':'), 0);
        await ctx.answerCbQuery('Avtomatik yuborish to‘xtatildi');
        return;
      }

      if (amal === 'pick' || amal === 'switch') {
        const odam = odamTop(qism.join(':'));
        if (!odam?.chatId) {
          await ctx.answerCbQuery('Bu odam hali lichkaga yozmagan.');
          return;
        }
        faolQoy(odam.chatId);
        await ctx.answerCbQuery();
        await ctx.reply(
          `✍️ Endi <b>${esc(odamNomi(odam))}</b> bilan gaplashyapsiz.\n` +
          '<i>Yozing — o‘zbekchasini uning tiliga o‘girib yuboraman.</i>',
          { parse_mode: 'HTML' },
        );
        return;
      }

      if (amal === 'to') {
        const [id, ...kalitQismi] = qism;
        const qoralama = qoralamaOl(id);
        const odam = odamTop(kalitQismi.join(':'));
        if (!odam?.chatId) {
          // Qoralama joyida qoladi: boshqa odamni tanlash mumkin
          await ctx.answerCbQuery('Bu odam hali lichkaga yozmagan — unga yoza olmayman.');
          return;
        }
        if (!qoralama) {
          await ctx.answerCbQuery('Qoralama topilmadi — xabarni qayta yuboring.');
          return;
        }
        qoralamaOchir(id);
        faolQoy(odam.chatId);
        await ctx.answerCbQuery();
        // "Kimga yuboray?" xabarining o'zi natijaga aylanadi — yangisi yozilmaydi
        await yubor(bot, ctx, {
          chatId: odam.chatId, srcId: null, m: qoralama.m,
          tahrirId: ctx.callbackQuery?.message?.message_id ?? null,
        });
        return;
      }

      if (amal === 'ok' || amal === 'bekor') {
        const id = qism.join(':');
        const qoralama = qoralamaOl(id);
        qoralamaOchir(id);        // ikki marta bosilsa ikki marta ketmasin
        await ctx.answerCbQuery();
        const tahrirId = ctx.callbackQuery?.message?.message_id ?? null;
        if (amal === 'bekor' || !qoralama) {
          const matn = amal === 'bekor'
            ? '❌ <b>Bekor qilindi</b>'
            : '❌ <b>Qoralama topilmadi</b> — xabarni qayta yuboring.';
          await ctx.telegram.editMessageText(ctx.chat.id, tahrirId, undefined, matn, { parse_mode: 'HTML' })
            .catch(() => ctx.reply(matn.replace(/<[^>]+>/g, '')));
          return;
        }
        const odam = odamChatBoyicha(qoralama.chatId);
        const kalit = royxatQosh({
          kalit: odam?.kalit ?? royxatKalit(qoralama.chatId),
          chatId: qoralama.chatId,
          nom: odam?.nom ?? null,
        });
        royxatAvto(kalit, 1);     // endi shu odamga so'ralmaydi
        // So'rov xabarining o'zi «✅ Javob yuborildi» bo'lib tahrirlanadi
        await yubor(bot, ctx, { ...qoralama, majburiy: true, tahrirId });
        return;
      }

      await ctx.answerCbQuery();
    } catch (e) {
      log.error('Ofis tugmasi xatosi:', e.message?.slice(0, 160));
      await ctx.answerCbQuery('Xatolik').catch(() => {});
    }
  });
}

/** Kiruvchi xabar bot chatiga tushganda ishlatiladigan qo'shimcha tugmalar. */
export function kiruvchiTugmalar(m) {
  const odam = odamChatBoyicha(m?.chat?.id) ?? null;
  if (!odam?.kalit) return null;
  return { inline_keyboard: [[
    { text: '✍️ Shu odamga javob yozish', callback_data: `ofis:switch:${odam.kalit}` },
  ]] };
}

export { yubor as ofisYubor, panel as ofisPanel };
