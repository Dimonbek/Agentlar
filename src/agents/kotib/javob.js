import { config } from '../../core/config.js';
import { log } from '../../core/logger.js';
import { esc } from '../../core/telegram.js';
import { getBizRelay } from '../../core/db.js';
import { tarjimaQil, bosh } from '../../core/tarjima.js';
import { isBusinessOwner, proposePrivateMessage, isOfisChat, KUTILMOQDA } from './approval.js';

/**
 * Guruhda uzatilgan lichka xabariga yozilgan javobni mijozning tiliga o'giradi
 * va tasdiqlashga qo'yadi.
 *
 * Nega tasdiqlash saqlanib qoldi: bu xabar begona odamga, Dexterning nomidan
 * ketadi. Tarjima avtomatik, yuborish esa bitta tugma — shunda noto'g'ri
 * o'girilgan gap mijozga o'z-o'zidan uchib ketmaydi.
 *
 * true qaytarsa — xabar shu yerda ishlangan, Debra uni o'ziga berilgan savol
 * deb olmaydi.
 */
export async function tarjimaliJavob(bot, ctx, matn) {
  if (!config.tarjima.enabled) return false;
  const replyTo = ctx.message?.reply_to_message;
  if (!replyTo?.message_id) return false;
  if (!isOfisChat(ctx.chat?.id)) return false;
  if (!isBusinessOwner(ctx.from?.id)) return false;

  // Bu chatdagi xabar qaysi lichkaga tegishli va mijoz qaysi tilda yozgan?
  const guruhda = String(ctx.chat?.id) === String(config.chat.groupChatId);
  const bog = getBizRelay(ctx.chat.id, replyTo.message_id, { eski: guruhda });
  if (!bog?.lang || bog.lang === 'uz') return false;

  const toza = String(matn ?? '').trim();
  if (!toza) return false;

  const nomi = bog.lang_name || bog.lang;
  await ctx.sendChatAction('typing').catch(() => {});

  let t;
  try {
    t = await tarjimaQil(toza, { maqsad: bog.lang });
  } catch (e) {
    log.warn(`Debra: javob tarjimasi ishlamadi — ${e.message.slice(0, 160)}`);
    await ctx.reply(
      `⚠️ Javobingizni ${esc(nomi)}ga o'girib bo'lmadi. Qayta yuborib ko'ring.`,
      { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message.message_id } },
    ).catch(() => {});
    return true;
  }

  // Dexter o'zi mijozning tilida yozgan bo'lsa matn o'zgarmasdan ketadi
  const chiqish = t?.kerak ? t.matn : toza;
  const yol = t?.kerak ? `O'zbekcha → ${bosh(nomi)}` : `${bosh(nomi)} (tarjima shart emas)`;

  await ctx.reply(
    `🌐 <b>${esc(yol)}</b> — ${esc(bog.sender || 'mijoz')}ga javob tayyor, tasdiqlang 👇`,
    { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message.message_id } },
  ).catch(() => {});

  const natija = await proposePrivateMessage(bot, bog.chat_id, chiqish, {
    userId: ctx.from.id,
    groupId: ctx.chat.id,
  });
  if (natija !== KUTILMOQDA) {
    await ctx.reply(`⚠️ ${natija}`, { reply_parameters: { message_id: ctx.message.message_id } })
      .catch(() => {});
  }
  log.info(`Debra: javob tarjima qilindi (uz → ${bog.lang}, ${bog.sender})`);
  return true;
}
