import { config } from '../../core/config.js';
import { log } from '../../core/logger.js';
import { esc, splitMessage } from '../../core/telegram.js';
import {
  saveBizMessage,
  getBizMessage,
  saveBizContact,
  saveBizConn,
  getBizConn,
  saveBizRelay,
  canAutoReply,
  markAutoReply,
} from '../../core/db.js';
import { tarjimaQil, bosh } from '../../core/tarjima.js';
import { messageLabel, relayMessage } from './relay.js';
import { ofisChatlari } from './approval.js';

/** Telegram Business (lichka) update'lari — bulardan foydalanish uchun launch'da allowedUpdates ochilishi kerak. */
export const BUSINESS_UPDATES = [
  'message',
  'callback_query',
  'edited_message',
  'business_connection',
  'business_message',
  'edited_business_message',
  'deleted_business_messages',
];

/** Kiruvchi matnni o'zbekchaga o'giradi; qilib bo'lmasa ofislarda bildiradi. */
async function tarjimaniTop(bot, m, ofislar) {
  const matn = m.text || m.caption;
  if (!matn) return null;
  try {
    return await tarjimaQil(matn, { maqsad: 'uz' });
  } catch (e) {
    log.warn(`Debra: tarjima qilinmadi — ${e.message.slice(0, 160)}`);
    for (const o of ofislar) {
      await bot.telegram.sendMessage(
        o.chatId,
        '⚠️ Bu xabarni tarjima qilib bo\'lmadi — asl matni yuqorida.',
        { reply_parameters: { message_id: o.uzatilganId || o.headerId } },
      ).catch(() => {});
    }
    return null;
  }
}

/**
 * Tarjimani bitta ofis chatiga qo'yadi va o'sha chatdagi xabarlarni lichka
 * hamda til bilan bog'laydi. Shu bog'lanish tufayli egasi qaysi chatda
 * javob yozsa ham, javob to'g'ri odamga va to'g'ri tilga ketadi.
 */
async function tarjimaChiqar(bot, o, bog, t) {
  for (const id of [o.headerId, o.uzatilganId]) {
    if (id) saveBizRelay({ ofisChatId: o.chatId, messageId: id, ...bog });
  }
  if (!t?.kerak) return;                      // o'zbekcha xabar — tarjima shart emas

  const javobId = o.uzatilganId || o.headerId;
  const sarlavha = `🌐 <b>${esc(bosh(t.tilNomi))} → O'zbekcha</b>\n\n`;
  const izoh = `\n\n<i>Javobni shu xabarga reply qilib yozing — ${esc(t.tilNomi)}ga o'girib beraman.</i>`;
  let birinchi = null;
  for (const bolak of splitMessage(sarlavha + esc(t.matn) + izoh)) {
    const opts = {
      link_preview_options: { is_disabled: true },
      ...(birinchi ? {} : { reply_parameters: { message_id: javobId } }),
    };
    // Uzun tarjima bo'linganda teg o'rtadan kesilishi mumkin — HTML
    // o'tmasa tarjima yo'qolmasin, teglarsiz ketsin
    let yub;
    try {
      yub = await bot.telegram.sendMessage(o.chatId, bolak, { ...opts, parse_mode: 'HTML' });
    } catch {
      log.warn('Debra: tarjima HTML bilan ketmadi, oddiy matn bilan yuborildi');
      yub = await bot.telegram.sendMessage(o.chatId, bolak.replace(/<[^>]+>/g, ''), opts);
    }
    birinchi ??= yub?.message_id;
    if (yub?.message_id) saveBizRelay({ ofisChatId: o.chatId, messageId: yub.message_id, ...bog });
  }
}

/*
 * Egasining shaxsiy bot chati ishlamasa (bot ochilmagan yoki bloklangan)
 * guruhda bir marta aytamiz — har xabarda takrorlanib turmasin.
 */
let shaxsiyOgohAt = 0;

function ofisXatosi(bot, ofisId) {
  const guruh = config.chat.groupChatId;
  if (!guruh || String(ofisId) === String(guruh)) return;
  if (Date.now() - shaxsiyOgohAt < 6 * 3600_000) return;
  shaxsiyOgohAt = Date.now();
  bot.telegram.sendMessage(
    guruh,
    '⚠️ Lichka xabarini shaxsiy chatga yubora olmadim. Debra botini ochib <b>/start</b> bosing — shundan keyin xabarlar u yerga ham keladi.',
    { parse_mode: 'HTML' },
  ).catch(() => {});
}

/*
 * Avtomatik birinchi javob matni mijozning tilida.
 *
 * Matn o'zgarmas, shuning uchun har bir til uchun bir marta tarjima
 * qilinadi va eslab qolinadi: o'nta ruszabon mijoz o'nta bir xil so'rov
 * yubormaydi.
 */
const avtoKesh = new Map();

async function avtoJavobMatni(til) {
  const asl = config.business.autoReplyText;
  if (!til || til === 'uz') return asl;
  if (avtoKesh.has(til)) return avtoKesh.get(til);
  try {
    const t = await tarjimaQil(asl, { maqsad: til });
    const matn = t?.kerak ? t.matn : asl;
    avtoKesh.set(til, matn);
    return matn;
  } catch (e) {
    log.warn(`Debra: avtomatik javob tarjima qilinmadi (${til}) — ${e.message.slice(0, 100)}`);
    return asl;
  }
}

/**
 * Debra botiga Business handlerlarini ulaydi:
 *  - lichka xabari kelsa → kimdan kelgani va kontentini guruhga yetkazadi
 *  - xabar o'chirilsa → saqlangan matn bilan guruhga xabar beradi
 */
export function attachBusiness(bot) {
  if (!(config.business.ownerId ?? getBizConn().owner_id)) {
    log.error('Debra Business: BUSINESS_OWNER_ID sozlanmagan va bazada egasi yo‘q. Kiruvchi xabarlar va buyruqlar egasi sozlanguncha qabul qilinmaydi.');
  }
  // Ulanish holati — egasi (Dexter) user id va connection id saqlanadi
  bot.on('business_connection', (ctx) => {
    const c = ctx.update.business_connection;
    const ownerId = config.business.ownerId ?? getBizConn().owner_id;
    if (!ownerId || String(c.user?.id) !== String(ownerId)) return;
    if (c.is_enabled) {
      saveBizConn(c.user?.id ?? null, c.id);
      log.info(`Business ulandi: owner=${c.user?.id}, conn=${c.id}`);
    } else {
      if (getBizConn().conn_id === c.id) saveBizConn(ownerId, null);
      log.info('Business ulanish o\'chirildi');
    }
  });

  // Lichka xabar keldi
  bot.on('business_message', async (ctx) => {
    try {
      const m = ctx.update.business_message;
      const conn = getBizConn();
      const ownerId = config.business.ownerId ?? conn.owner_id;

      if (!ownerId || !m.business_connection_id) return;
      // Verify the connection with Telegram, including after restart/revocation.
      const live = await bot.telegram.callApi('getBusinessConnection', { business_connection_id: m.business_connection_id });
      if (!live.is_enabled || String(live.user?.id) !== String(ownerId)) return;
      saveBizConn(ownerId, live.id);
      if (String(m.from?.id) === String(ownerId) || m.sender_business_bot || m.from?.is_bot) return;

      const sender =
        [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') ||
        (m.from?.username ? `@${m.from.username}` : 'Noma\'lum');
      const text = m.text || m.caption || `[${messageLabel(m)}]`;

      saveBizContact(m, sender);
      saveBizMessage(m.chat.id, m.message_id, sender, text);

      const sarlavhaMatn =
        `${m.from?.username ? `@${esc(m.from.username)}` : 'Username yo‘q'}\n` +
        `Telegram ID: <code>${esc(m.from?.id ?? m.chat.id)}</code>\n` +
        `Xabar turi: ${messageLabel(m)}\n` +
        `Xabarning o‘zi quyida 👇`;
      const bog = { chatId: m.chat.id, connId: live.id, sender };

      /*
       * Xabar har bir "ofis" chatiga tushadi: jamoa guruhi va/yoki egasining
       * Debra bilan shaxsiy chati (LICHKA_OFIS). Biri ishlamasa — masalan
       * egasi botni hali ochmagan bo'lsa — qolgani baribir xabardor bo'ladi.
       */
      const ofislar = [];
      for (const ofisId of ofisChatlari()) {
        try {
          const header = await bot.telegram.sendMessage(ofisId, sarlavhaMatn,
            { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
          saveBizRelay({ ofisChatId: ofisId, messageId: header.message_id, ...bog });
          let uzatilgan;
          try {
            uzatilgan = await relayMessage(bot.telegram, ofisId, m, header.message_id);
          } catch (e) {
            await bot.telegram.sendMessage(ofisId,
              `⚠️ ${sender}: ${messageLabel(m)} uzatilmadi. Telegramda asl xabarni tekshiring.`,
              { reply_parameters: { message_id: header.message_id } }).catch(() => {});
            throw e;
          }
          if (uzatilgan?.message_id) {
            saveBizRelay({ ofisChatId: ofisId, messageId: uzatilgan.message_id, ...bog });
          }
          ofislar.push({ chatId: ofisId, headerId: header.message_id, uzatilganId: uzatilgan?.message_id });
        } catch (e) {
          log.error(`Debra: ${ofisId} ga uzatilmadi — ${e.message.slice(0, 160)}`);
          ofisXatosi(bot, ofisId);
        }
      }
      if (!ofislar.length) throw new Error('lichka xabari hech qayerga uzatilmadi');
      log.info(`Debra: lichka xabar yetkazildi (${sender}) → ${ofislar.map((o) => o.chatId).join(', ')}`);

      /*
       * Tarjima. Asl xabar allaqachon joyida — avval o'sha tildagisi,
       * keyin o'zbekchasi tushsin. Xabar o'zbekcha bo'lsa hech narsa
       * qo'shilmaydi, faqat til eslab qolinadi.
       */
      const tarjima = await tarjimaniTop(bot, m, ofislar);
      if (tarjima) {
        const tilBilan = { ...bog, lang: tarjima.til, langName: tarjima.tilNomi };
        for (const o of ofislar) {
          await tarjimaChiqar(bot, o, tilBilan, tarjima)
            .catch((e) => log.warn(`Debra: tarjima qo'yilmadi (${o.chatId}) — ${e.message.slice(0, 120)}`));
        }
        if (tarjima.kerak) log.info(`Debra: xabar tarjima qilindi (${tarjima.til} → uz, ${sender})`);
      }

      /*
       * Avtomatik birinchi javob. Faqat shu bitta, oldindan yozilgan matn
       * ketadi — mazmunli javobni egasi guruhdagi «Yuborish» tugmasi bilan
       * tasdiqlaydi. Ya'ni Debra odamning o'rniga suhbat qurmaydi, shunchaki
       * "xabaringiz yetib bordi" deb qo'yadi.
       *
       * Bir mijozga bir necha soatda bir marta: ketma-ket besh xabar yozgan
       * odam beshta bir xil javob olmasin.
       */
      if (config.business.autoReply && canAutoReply(m.chat.id, config.business.autoReplySoat)) {
        if (!(live.rights?.can_reply ?? live.can_reply)) {
          log.warn('Debra: avtomatik javob ketmadi — Business ulanishda javob huquqi yo\'q');
        } else {
          try {
            // Mijoz boshqa tilda yozgan bo'lsa avtomatik javob ham o'sha tilda ketadi
            const javobMatn = await avtoJavobMatni(tarjima?.til);
            await bot.telegram.sendMessage(m.chat.id, javobMatn,
              { business_connection_id: live.id });
            markAutoReply(m.chat.id);
            log.info(`Debra: avtomatik javob yuborildi (${sender})`);
            // Egasi nima ketganini bilib tursin
            for (const o of ofislar) {
              await bot.telegram.sendMessage(o.chatId,
                `🤖 Avtomatik javob yuborildi:\n<i>${esc(javobMatn)}</i>`,
                { parse_mode: 'HTML', reply_parameters: { message_id: o.headerId } })
                .catch(() => {});
            }
          } catch (e) {
            log.warn(`Debra: avtomatik javob ketmadi — ${e.message}`);
          }
        }
      }
    } catch (e) {
      log.error('business_message xatosi:', e.message);
    }
  });

  // Lichkadagi xabar o'chirildi
  bot.on('deleted_business_messages', async (ctx) => {
    try {
      const d = ctx.update.deleted_business_messages;
      if (!getBizConn().conn_id || d.business_connection_id !== getBizConn().conn_id) return;
      for (const id of d.message_ids) {
        const saved = getBizMessage(d.chat.id, id);
        const who = saved?.sender || d.chat?.first_name || 'Kimdir';
        const what = saved?.text ? `\nMatni: <i>${esc(saved.text)}</i>` : ' (matni saqlanmagan)';
        for (const ofisId of ofisChatlari()) {
          await bot.telegram.sendMessage(
            ofisId,
            `🗑 <b>${esc(who)}</b> lichkadagi xabarini o'chirdi.${what}`,
            { parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
          ).catch((e) => log.warn(`Debra: o'chirilgan xabar bildirilmadi (${ofisId}) — ${e.message.slice(0, 100)}`));
        }
      }
      log.info('Debra: o\'chirilgan xabar(lar) bildirildi');
    } catch (e) {
      log.error('deleted_business_messages xatosi:', e.message);
    }
  });
}
