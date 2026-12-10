# Agentlar — Dilmurodning Telegram agentlari

Bitta Node.js xizmatida to‘rtta agent, Telegram integratsiyasi, loyiha monitoringi va ofis veb-sahifasi ishlaydi. Har bir agentning vazifasi alohida.

## Ofis sahifasidan agentlarga topshiriq berish

- Ofisning chap panelidagi **Chat** bo‘limidan **Hamma**ni tanlab bitta xabarni to‘rtala agentga yuboring yoki Debra, Rita, Layla va Sara bilan alohida yozing. Har bir suhbat SQLite bazasida alohida saqlanadi; Hamma javobida agent nomi ko‘rinadi.
- Agentlar bosh sahifasidan yoki loyiha bo‘limidan **Loyiha qo‘shish**ni bosing. Loyiha nomi, kaliti, bo‘limi, manzili va monitoring turini kiriting. Loyiha sahifasidagi **Loyihani o‘chirish** monitoring yozuvi va tekshiruv tarixini olib tashlaydi, server xizmatini to‘xtatmaydi.
- Loyihani vaqtincha to‘xtatish uchun Debra yoki Laylaga loyiha nomi va muddatini yozing, masalan: `Xarajat loyihasini 1 soatga to‘xtat`.
- Agent faqat reja tayyorlaydi. Sahifada xizmat nomi va qayta ishga tushish vaqti chiqadi. Ko‘rsatilgan `TOXTAT <loyiha-kaliti>` iborasini kiritib tasdiqlagandan keyingina ilova xizmati to‘xtaydi.
- Muddati tugagach xizmat avtomatik qayta ishga tushadi. Umumiy Caddy shlyuzi, ma’lumotlar bazasi va pochta xizmatini chatdan to‘xtatib bo‘lmaydi. Boshqaruv faqat monitoring ro‘yxatidagi Docker va systemd ilova xizmatlariga tegishli.
- Reja, tasdiqlash, xato va avtomatik qayta ishga tushish `office_actions` jadvalida, bajarilgan ishlar esa `data/xotira/tarix/voqealar.jsonl` va agent xotirasida qayd qilinadi. Ofis suhbat oynasida oxirgi amallar ko‘rinadi.
- Ofis serveri ichki manzilda tinglaydi; internetga chiqaruvchi Caddy Basic Auth orqali himoyalangan bo‘lishi kerak. Kod yangilangach, ishlayotgan servisni qayta deploy/restart qiling.

## Debra: Telegram shaxsiy xabarlari

- Telegram Business → Chatbots orqali Debraga kerakli suhbatlarni o‘qish va javob berish ruxsatini bering. `BUSINESS_OWNER_ID` ga o‘zingizning raqamli Telegram user ID’ingizni kiriting. Oldindan saqlangan Business egasi ham ishlaydi; ikkalasi ham yo‘q bo‘lsa Debra buyruq bajarmaydi.
- Kiruvchi matn, GIF, video, rasm, ovoz, audio, hujjat, stiker va video doira guruhga asl fayl ID’si bilan uzatiladi. Yuboruvchining ismi, username’i (mavjud bo‘lsa) va chat ID alohida ko‘rsatiladi. Albom elementlari alohida xabarlar sifatida uzatiladi. Kontakt va joylashuv ham uzatiladi; so‘rovnoma va zar natijasi matn bilan ko‘rsatiladi. Uzatish xatosi guruhda bildiriladi.
- «Debra, @username ga ertaga soat 10 da uchrashamiz deb yoz» deb topshiring. Ism bilan ham qidirish mumkin. Debra oluvchi va to‘liq matnni chiqaradi; faqat hisob egasi **Yuborish** tugmasini bosganda yuboradi. **Bekor qilish** ham bor. Tasdiqlash 10 daqiqa amal qiladi; qayta ishga tushganda kutilayotgan qoralamalar bekor bo‘ladi.
- **Tarjima.** Lichka xabari ofisga **bitta xabar** bo'lib tushadi: birinchi qatorda @username, ikkinchisida Telegram ID, so'ng asl matn, o'zbekchasi va oxirida qaysi tildan o'girilgani. Rasm, video yoki faylda shu blok o'sha xabarning izohi bo'ladi (stikerda izoh bo'lmagani uchun ikkita xabar ketadi). O'zbekcha xabarga tarjima qo'shilmaydi. Shu xabarga guruhda reply qilib javob yozsangiz (matn yoki ovoz), javobingiz mijozning tiliga o'giriladi va **Yuborish / Bekor qilish** tugmalari bilan tasdiqlashga qo'yiladi — tarjima avtomatik, yuborish esa tugma bilan. Avtomatik birinchi javob ham mijozning tilida ketadi. Tarjima Gemini bilan (bepul kvota), u ishlamasa Claude bilan qilinadi; `TARJIMA=0` butunlay o'chiradi. Reply ichida "Debra, ..." deb chaqirsangiz tarjima emas, Debraning o'zi javob beradi.
- **Lichka ofisi (Debra bilan shaxsiy chat).** `/start` yoki `/ofis` panelni ochadi. **➕ Odam qo'shish** bilan ID yoki @username kiritasiz: shu ro'yxatdagilarning xabari guruhga emas, shaxsiy chatingizga tushadi; ro'yxatda yo'qlar avvalgidek guruhga boradi (`LICHKA_OFIS=royxat` — sukut; `guruh`, `bot`, `ikkisi` ham bor).
- **Javob yozish.** Xabarga reply qilsangiz — javob o'sha odamga, lichkada aynan o'sha xabarga reply bo'lib ketadi. Reply qilmasangiz — oxirgi suhbatdoshingizga (12 soat jim turilsa qaytadan so'raladi). Hech kim tanlanmagan bo'lsa tugmali ro'yxat chiqadi, har tugmada ism va @username/ID ko'rinadi. Har bir odamga birinchi xabarda bir marta ruxsat so'raladi, keyin avtomatik ketaveradi (panelda **•** belgisi — hali so'ralmagan). Siz o'zbekcha yozasiz, mijoz o'z tilida oladi; rasm, video, stiker va ovozni ham reply bilan yuborsa bo'ladi, izohi tarjima qilinadi.
- **Boshqa odam yozib qolsa** sarlavha 🔔🔔 bilan ajralib turadi va «Shu odamga javob yozish» tugmasi chiqadi — bosib o'sha suhbatga o'tasiz, yoki to'g'ridan-to'g'ri uning xabariga reply qilasiz.
- **Qayerda ko'rinadi.** Lichka xabari jamoa guruhiga yoki Debra boti bilan shaxsiy chatingizga tushadi — ikkalasida ham bitta xabar ichida kim yozgani, asl matn va tarjimasi. Shaxsiy chatda ham o'sha xabarga reply qilib javob yozsangiz tarjima qilinib tasdiqlashga qo'yiladi; guruhni ochish shart emas. Buning uchun Debra botini bir marta ochib `/start` bosing, aks holda guruhda ogohlantirish chiqadi. `LICHKA_OFIS=guruh` faqat guruhga, `LICHKA_OFIS=bot` faqat shaxsiy chatga yuboradi (sukut bo'yicha `ikkisi`). Shaxsiy chatda Debra boshqa savollarga javob bermaydi — u yer faqat lichka javoblari uchun.
- Avtomatik shaxsiy javoblar o‘chirilgan (`BUSINESS_AUTOREPLY=1` ham xabar yubormaydi). Begona guruh a’zolari Debra buyruqlarini bajartira olmaydi.
- Bot faqat Business orqali o‘ziga ochilgan suhbatlarni ko‘radi; eski yozishmalarni Telegram’dan yuklab olmaydi. Avval saqlangan kontaktlar ism bilan topiladi, username yangi kiruvchi xabarda yangilanadi. Telegram javob yuborishni oxirgi 24 soatda kiruvchi xabari bo‘lgan suhbatlar bilan cheklaydi: [BusinessBotRights](https://core.telegram.org/bots/api#businessbotrights).
- Mahalliy tekshiruv: `node --test test/debra.test.js`. Testlar Telegramga haqiqiy xabar yubormaydi.

Kod o‘zgargach ishlayotgan servisni qayta ishga tushirish/deploy qilish kerak.

| Agent | Bot | Vazifa | Holat |
|-------|-----|--------|-------|
| **Radar** | alohida bot | Har kuni AI yangiliklari (o'zbekcha) + biznes g'oyasi | ✅ tayyor |
| **Lingo** | alohida bot | Har kuni ingliz tili (SRS, so'zlar, o'qish, yozish) | ⏳ keyingi |
| **Kotib** | Business bot | Shaxsiy xabarlar, o'chirilgan xabarlar, avto-javob | ⏳ keyingi |

Hozircha **Radar** ishlaydi. Umumiy yadro (`src/core/`) qolgan agentlarga ham xizmat qiladi.

---

## Radar nima qiladi

- **09:00** — 🤖 *AI Digest*: 7+ manbadan (TechCrunch, VentureBeat, The Verge, MIT, Ars Technica, Google, Simon Willison, Hacker News) eng muhim 5 ta yangilikni tanlab, o'zbekchaga tarjima qilib, "nega muhim" izohi bilan gruppaga tashlaydi.
- **20:00** — 💡 *Kunning g'oyasi*: Show HN / Ask HN'dan (va imkoni bo'lsa Reddit) ishlab ketgan mikro-biznesni topib, O'zbekiston bozoriga moslab tahlil qiladi: qayerda ishladi, daromad, qanday ishlaydi, O'zbekistonda qanday, birinchi qadam, xavf.

Takrorlanmaslik SQLite'da URL-hash orqali kuzatiladi. Xabar muvaffaqiyatli yuborilgandan **keyin** "ko'rilgan" deb belgilanadi — xatolik bo'lsa yangilik yo'qolmaydi.

---

## 1. Botlarni yaratish (@BotFather)

1. Telegram'da [@BotFather](https://t.me/BotFather) ga `/newbot` yozing.
2. Ism va username bering (masalan `Dilmurod Radar` / `dimonbek_radar_bot`).
3. Berilgan tokenni `.env` dagi `RADAR_BOT_TOKEN` ga qo'ying.

## 2. Gruppani sozlash (Topics / Forum rejimi tavsiya)

1. Yangi gruppa oching, uch botni ham **admin** qiling.
2. Gruppa sozlamalari → **Topics** (forum) rejimini yoqing.
3. Ikki mavzu oching: `🤖 AI Yangiliklar` va `💡 G'oyalar`.

**Gruppa va mavzu ID'larini olish:**

- Gruppa ID: botni gruppaga qo'shib, gruppaga biror xabar yozing, keyin
  `https://api.telegram.org/bot<TOKEN>/getUpdates` ni brauzerda oching. `chat.id` (manfiy son, `-100...`) — bu `GROUP_CHAT_ID`.
- Mavzu ID: har mavzuga xabar yozing, o'sha `getUpdates` javobida `message_thread_id` — bu `TOPIC_NEWS_ID` / `TOPIC_IDEAS_ID`.

> Topics ishlatmasangiz `TOPIC_*` ni bo'sh qoldiring — hammasi asosiy oqimga tushadi.

## 3. Sozlash

```bash
cp .env.example .env
# .env ni to'ldiring: ANTHROPIC_API_KEY, RADAR_BOT_TOKEN, GROUP_CHAT_ID, TOPIC_*
npm install
```

## 4. Sinash (darhol bitta post)

```bash
npm run radar:news
```

```bash
npm run radar:idea
```

Gruppaga post kelsa — ishladi. Doimiy jadval rejimi:

```bash
npm start
```

---

## Railway'ga deploy

1. Reponi GitHub'ga yuklang, Railway'da yangi proyekt → shu repo.
2. **Variables** bo'limiga `.env` dagi hamma o'zgaruvchini qo'shing
   (`ANTHROPIC_API_KEY`, `RADAR_BOT_TOKEN`, `GROUP_CHAT_ID`, `TOPIC_*`, `TZ=Asia/Tashkent`).
3. **Volume** qo'shing, mount yo'li `/app/data`, va `DB_PATH=/app/data/agentlar.db` o'zgaruvchisini bering — SQLite qayta ishga tushganda saqlanib qolsin.
4. Deploy. Servis `worker` sifatida doim ishlaydi, cron ichkarida jadval bo'yicha ishga tushadi.

---

## Sozlamalar (.env)

| O'zgaruvchi | Vazifa | Default |
|-------------|--------|---------|
| `LLM_MODEL` | Model: `claude-opus-4-8` \| `claude-sonnet-5` \| `claude-haiku-4-5` | `claude-opus-4-8` |
| `LLM_EFFORT` | Tafakkur chuqurligi: `low`..`max` (past = arzon) | `medium` |
| `CRON_NEWS` / `CRON_IDEA` | Jadval (cron formati, TZ bo'yicha) | `0 9 * * *` / `0 20 * * *` |
| `NEWS_COUNT` | Postdagi yangiliklar soni | `5` |
| `NEWS_WINDOW_HOURS` | Necha soatlik yangiliklar hisobga olinadi | `36` |

> **Model tanlash:** arzonroq/tezroq variant uchun `LLM_MODEL=claude-haiku-4-5` qo'ying — tarjima va tanlash uchun yetarli. Sifatliroq g'oya tahlili uchun `claude-opus-4-8` qoldiring.

---

## Tuzilma

```
src/
├─ core/            # umumiy yadro (uch agent uchun)
│  ├─ config.js     # .env o'qish
│  ├─ db.js         # SQLite: takrorlanish + jurnallar
│  ├─ llm.js        # Anthropic — sxemaga mos JSON
│  ├─ telegram.js   # yuborish, 4096-belgi bo'lish, HTML
│  └─ logger.js
├─ agents/
│  └─ radar/
│     ├─ sources.js   # RSS + Hacker News + Reddit(best-effort)
│     ├─ pipeline.js  # tanlash → tarjima → formatlash
│     └─ index.js     # cron jadval
└─ index.js         # kirish nuqtasi (--once=radar:news bilan bir martalik)
```

Lingo va Kotib qo'shilganda `src/agents/lingo/` va `src/agents/kotib/` sifatida shu yadroni ishlatadi.
