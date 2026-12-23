// ============================================================
//  نظام الحماية الكامل لـ Matrix Bot (نسخة 2)
//  القاعدة الأساسية: اللي رتبته تحت رتبة البوت ما يقدرش يخرّب
//  ولا ينفذ أوامر على اللي فوقه، واللي فوق البوت بره الحماية.
// ============================================================
const {
  SlashCommandBuilder,
  PermissionFlagsBits: P,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  AuditLogEvent,
  GatewayIntentBits,
} = require("discord.js");

module.exports = function setupProtection(ctx) {
  const { client, ownerID, guildCfg, scheduleSave, EMBED_COLOR } = ctx;

  // أي خطأ مش متوقع يتسجل بدل ما البوت يقع ويفضل يعمل ريستارت
  process.on("uncaughtException", (err) => console.error("Uncaught:", err));

  // انتنت الباند (GuildModeration) — بتتقرا وقت تسجيل الدخول فبنضيفها هنا
  client.options.intents = client.options.intents.add(GatewayIntentBits.GuildModeration);

  // ----------------------------------------------------------
  // إعدادات ثابتة (تقدر تغيّر الأرقام دي)
  // ----------------------------------------------------------
  const MENTION_LIMIT = 5; // منشن 5 أو أكتر في رسالة واحدة = مخالفة
  const STRIKE_LIMIT = 3; // 3 مخالفات
  const STRIKE_WINDOW = 10 * 60 * 1000; // خلال 10 دقايق = تايم أوت 10 دقايق
  const BAN_LIMIT = 3; // 3 باندات
  const BAN_WINDOW = 30 * 1000; // خلال 30 ثانية = باند جماعي
  const RAID_LOCK = 5 * 60 * 1000; // وضع الريد بيفضل 5 دقايق
  const DANGEROUS = [
    P.Administrator,
    P.ManageGuild,
    P.ManageRoles,
    P.ManageChannels,
    P.BanMembers,
    P.KickMembers,
    P.ManageWebhooks,
  ];

  const FEATURES = {
    badwords: "فلتر الكلمات الممنوعة",
    mentions: "منع المنشن الجماعي",
    caps: "منع الكتابة بحروف كابيتال",
    raid: "حماية الريد (دخول جماعي)",
    antinuke: "منع التخريب (حذف رومات/رولات، باند جماعي) لمن هم تحت البوت",
    antibot: "منع إضافة بوتات من شخص غير موثوق",
  };
  const DEFAULT_FEATURES = { badwords: true, mentions: true, caps: false, raid: true, antinuke: true, antibot: true };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ----------------------------------------------------------
  // إعدادات السيرفر وأدوات عامة
  // ----------------------------------------------------------
  function pc(guildId) {
    const p = (guildCfg(guildId).protect ||= {});
    p.features ||= {};
    for (const [k, v] of Object.entries(DEFAULT_FEATURES)) if (p.features[k] === undefined) p.features[k] = v;
    p.badWords ||= [];
    p.whitelist ||= [];
    p.stripped ||= {};
    p.minAccountDays ??= 0;
    p.raidJoins ??= 6;
    p.raidSeconds ??= 10;
    p.raidUntil ??= 0;
    return p;
  }

  // موثوق = الأونر أو صاحب السيرفر أو البوت نفسه أو اللي في القائمة البيضاء
  const isTrusted = (guild, userId) =>
    userId === ownerID ||
    userId === guild.ownerId ||
    userId === client.user.id ||
    pc(guild.id).whitelist.includes(userId);

  // منع التخريب: بس صاحب السيرفر والبوت والقائمة البيضاء مستثنيين.
  // OWNER_ID بيتعامل زي أي حد حسب رتبته (تحت البوت = الحماية عليه، فوقه = بره الحماية).
  const isTrustedNuke = (guild, userId) =>
    userId === guild.ownerId || userId === client.user.id || pc(guild.id).whitelist.includes(userId);

  const getMe = async (guild) => guild.members.me ?? (await guild.members.fetchMe());
  const botTopOf = async (guild) => (await getMe(guild)).roles.highest.position;

  // آخر الأحداث اللي الحماية شافتها (بتظهر في /protect check)
  const lastEvents = new Map();
  function note(guild, text) {
    const list = lastEvents.get(guild.id) || [];
    list.push({ t: Math.floor(Date.now() / 1000), text });
    if (list.length > 6) list.shift();
    lastEvents.set(guild.id, list);
  }

  async function log(guild, title, description, color = 0xff5555) {
    const p = pc(guild.id);
    const channel = p.log && guild.channels.cache.get(p.log);
    if (!channel) return;
    const embed = new EmbedBuilder().setColor(color).setTitle(`🛡️ ${title}`).setDescription(description).setTimestamp();
    channel.send({ embeds: [embed] }).catch(() => {});
  }

  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // تشكيل وتطويل
      .replace(/[إأآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه");

  // ----------------------------------------------------------
  // قاعدة الرتب: مين يقدر ينفذ أوامر على مين
  // ----------------------------------------------------------
  const GUARDED = new Set(["timeout", "untimeout", "ban", "role", "jail", "unjail"]);

  function denyReason(guild, executor, executorId, target, role) {
    if (executorId === ownerID || executorId === guild.ownerId) return null;

    if (target) {
      if (target.id === guild.ownerId) return "مش ينفع تنفذ أمر على صاحب السيرفر.";
      if (target.id === client.user.id) return "مش ينفع تنفذ أمر على البوت.";
      if (!executor) return "مقدرتش أتأكد من رتبتك.";
      if (target.roles.highest.position >= executor.roles.highest.position) {
        return "مش تقدر تنفذ الأمر ده على عضو رتبته أعلى منك أو زي رتبتك.";
      }
    }
    if (role) {
      if (role.id === guild.id || role.managed) {
        return "الرولة دي مش ينفع تتدي يدويًا (everyone أو تبع بوت/Boost).";
      }
      if (!executor) return "مقدرتش أتأكد من رتبتك.";
      if (role.position >= executor.roles.highest.position) {
        return "مش تقدر تدي رولة رتبتها أعلى منك أو زي رتبتك.";
      }
      if (!executor.permissions.has(P.Administrator)) {
        const risky = DANGEROUS.some((f) => role.permissions.has(f, false) && !executor.permissions.has(f, false));
        if (risky) return "مش تقدر تدي رولة فيها صلاحيات خطيرة مش معاك.";
      }
    }
    return null;
  }

  async function guardInteraction(i) {
    if (!GUARDED.has(i.commandName)) return null;
    const target = i.options.getMember("member");
    const role = i.commandName === "role" ? i.options.getRole("role") : null;
    return denyReason(i.guild, i.member, i.user.id, target, role);
  }

  async function guardMessage(message, cmd) {
    if (!GUARDED.has(cmd)) return null;
    const target = message.mentions.members.first();
    const role = cmd === "role" ? message.mentions.roles.first() : null;
    return denyReason(message.guild, message.member, message.author.id, target, role);
  }

  // ----------------------------------------------------------
  // حماية الرسائل: كلمات ممنوعة + منشن جماعي + كابيتال
  // ----------------------------------------------------------
  const strikes = new Map();

  async function violation(message, reason, timeoutMs = 0) {
    const { guild, author, member } = message;
    await message.delete().catch(() => {});
    const warn = await message.channel.send(`${author} ⚠️ ${reason} — ممنوع هنا.`).catch(() => null);
    if (warn) setTimeout(() => warn.delete().catch(() => {}), 5000);

    const key = `${guild.id}:${author.id}`;
    const now = Date.now();
    const list = (strikes.get(key) || []).filter((t) => now - t < STRIKE_WINDOW);
    list.push(now);
    strikes.set(key, list);

    const ms = timeoutMs || (list.length >= STRIKE_LIMIT ? 10 * 60 * 1000 : 0);
    let extra = "";
    if (ms && member.moderatable) {
      await member.timeout(ms, reason).catch(() => {});
      extra = `\nتايم أوت ${Math.round(ms / 60000)} دقيقة.`;
      if (list.length >= STRIKE_LIMIT) strikes.delete(key);
    }
    log(guild, "مخالفة", `${author} — ${reason}\nفي ${message.channel}${extra}`);
  }

  // بيرجع true لو الرسالة اتمسحت (index.js بيوقف معالجتها)
  async function screenMessage(message) {
    if (message.author.bot || !message.guild || !message.member) return false;
    const { guild, content } = message;
    if (isTrusted(guild, message.author.id)) return false;
    if (message.member.permissions.has(P.ManageMessages)) return false; // الإدارة مستثناة
    const p = pc(guild.id);

    if (p.features.badwords && p.badWords.length) {
      const text = normalize(content);
      if (p.badWords.some((w) => text.includes(normalize(w)))) {
        await violation(message, "كلمة ممنوعة");
        return true;
      }
    }
    if (p.features.mentions) {
      const count = message.mentions.users.size + message.mentions.roles.size;
      if (count >= MENTION_LIMIT) {
        await violation(message, `منشن جماعي (${count})`, 10 * 60 * 1000);
        return true;
      }
    }
    if (p.features.caps && content.length >= 15) {
      const letters = content.replace(/[^A-Za-z]/g, "");
      if (letters.length >= 10) {
        const upper = letters.replace(/[^A-Z]/g, "").length;
        if (upper / letters.length > 0.7) {
          await violation(message, "حروف كابيتال كتير");
          return true;
        }
      }
    }
    return false;
  }

  // ----------------------------------------------------------
  // حماية الدخول: حسابات جديدة + ريد (بيرجع true لو العضو اتطرد)
  // ----------------------------------------------------------
  const joins = new Map();

  async function screenJoin(member) {
    const guild = member.guild;
    if (member.user.bot || isTrusted(guild, member.id)) return false;
    const p = pc(guild.id);

    if (p.minAccountDays > 0) {
      const ageDays = (Date.now() - member.user.createdTimestamp) / 86400000;
      if (ageDays < p.minAccountDays) {
        await member.user
          .send(`حسابك جديد جدًا (أقل من ${p.minAccountDays} يوم) فمقدرناش نقبلك في **${guild.name}**. جرّب تاني بعد شوية.`)
          .catch(() => {});
        await member.kick("حساب جديد").catch(() => {});
        log(guild, "طرد حساب جديد", `${member.user.tag} — عمر الحساب ${ageDays.toFixed(1)} يوم`, 0xffaa00);
        return true;
      }
    }

    if (!p.features.raid) return false;
    const now = Date.now();
    const recent = (joins.get(guild.id) || []).filter((j) => now - j.t < p.raidSeconds * 1000);
    recent.push({ t: now, id: member.id });
    joins.set(guild.id, recent);

    if (now < p.raidUntil) {
      await member.kick("وضع حماية الريد شغال").catch(() => {});
      return true;
    }
    if (recent.length >= p.raidJoins) {
      p.raidUntil = now + RAID_LOCK;
      scheduleSave();
      joins.delete(guild.id);
      for (const j of recent) {
        const m = await guild.members.fetch(j.id).catch(() => null);
        if (m && !isTrusted(guild, m.id)) await m.kick("ريد").catch(() => {});
      }
      log(
        guild,
        "🚨 ريد اتكشف!",
        `دخل ${recent.length} عضو خلال ${p.raidSeconds} ثانية واتطردوا.\nوضع الحماية شغال ${RAID_LOCK / 60000} دقايق: أي عضو جديد هيتطرد.\nلإيقافه: \`/protect raidstop\``
      );
      return true;
    }
    return false;
  }

  // بوتات غريبة
  client.on(Events.GuildMemberAdd, async (member) => {
    if (!member.user.bot) return;
    const guild = member.guild;
    if (!pc(guild.id).features.antibot || member.id === client.user.id) return;

    const entry = await findEntry(guild, AuditLogEvent.BotAdd, member.id);
    if (!entry?.executor) {
      return log(guild, "بوت جديد", `${member.user.tag} دخل السيرفر ومقدرتش أعرف مين أضافه (محتاج صلاحية View Audit Log).`, 0xffaa00);
    }
    if (isTrusted(guild, entry.executor.id)) return;

    await member.kick("بوت أضافه شخص غير موثوق").catch(() => {});
    log(guild, "طرد بوت", `${member.user.tag} اتطرد لأن ${entry.executor} مش في القائمة الموثوقة.`);
  });

  // ----------------------------------------------------------
  // منع التخريب: اللي تحت البوت بيتشال منه الرول على طول
  // ----------------------------------------------------------
  const auditWarned = new Map();

  async function findEntry(guild, type, targetId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await sleep(700 * attempt); // سجل التدقيق ساعات بيتأخر ثانية
      const logs = await guild.fetchAuditLogs({ type, limit: 10 }).catch(() => null);
      if (!logs) {
        note(guild, "❌ مقدرتش أقرا سجل التدقيق (محتاج صلاحية View Audit Log)");
        if (Date.now() - (auditWarned.get(guild.id) || 0) > 3600000) {
          auditWarned.set(guild.id, Date.now());
          log(guild, "تحذير", "مقدرتش أقرا سجل التدقيق. اديني صلاحية **View Audit Log** عشان الحماية تشتغل.", 0xffaa00);
        }
        return null;
      }
      // الـ id بتاع الروم/الرولة فريد، فأحدث حدث عليه هو اللي إحنا عايزينه (من غير الاعتماد على الساعة)
      const entry = logs.entries.find((e) => (e.targetId ?? e.target?.id) === targetId);
      if (entry) return entry;
    }
    note(guild, "⚠️ الحدث حصل بس مش لاقي منفّذه في سجل التدقيق");
    return null;
  }

  // بيشيل الرولات الخطيرة (أو كل رولاته لو مفيش خطيرة) — من غير طرد
  async function stripExecutor(guild, userId, reason) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member) return "العضو مش موجود في السيرفر.";
    if (member.roles.highest.position >= (await botTopOf(guild))) {
      return "⚠️ رتبته أعلى من (أو زي) رتبة البوت فمقدرتش أشيل رولاته. ارفع رتبة البوت فوقه.";
    }
    const all = member.roles.cache.filter((r) => !r.managed && r.id !== guild.id);
    let targets = all.filter((r) => DANGEROUS.some((f) => r.permissions.has(f)));
    if (!targets.size) targets = all;
    if (!targets.size) return "مفيش رولات أقدر أشيلها منه.";

    try {
      await member.roles.remove(targets, reason);
    } catch (err) {
      return `⚠️ فشلت إزالة الرولات: ${err.message}`;
    }
    const p = pc(guild.id);
    p.stripped[userId] = { roles: [...targets.keys()], reason, at: Date.now() };
    scheduleSave();
    return `اتشالت منه الرولات: ${targets.map((r) => r.name).join("، ")}\nلو ده غلط: \`/protect restore\``;
  }

  const counters = new Map();

  async function guardAction(guild, { type, targetId, label, limit = 1, undo, exempt }) {
    if (!pc(guild.id).features.antinuke) return note(guild, `${label}: اتجاهل (منع التخريب مقفول)`);
    if (exempt?.()) return note(guild, `${label}: اتجاهل (روم تذكرة أو رولة بوت)`);

    const entry = await findEntry(guild, type, targetId);
    if (!entry?.executor) return;
    const uid = entry.executor.id;
    if (isTrustedNuke(guild, uid)) {
      return note(guild, `${label}: المنفّذ <@${uid}> مستثنى (صاحب السيرفر أو البوت أو القائمة البيضاء)`);
    }

    if (limit > 1) {
      const key = `${guild.id}:${uid}:${label}`;
      const now = Date.now();
      const list = (counters.get(key) || []).filter((t) => now - t < BAN_WINDOW);
      list.push(now);
      counters.set(key, list);
      if (list.length < limit) return note(guild, `${label}: <@${uid}> (${list.length}/${limit})`);
      counters.delete(key);
    }

    const result = await stripExecutor(guild, uid, `منع تخريب: ${label}`);
    let undone = "";
    if (undo) {
      try {
        undone = `\n✅ ${await undo()}`;
      } catch (err) {
        undone = `\n⚠️ معرفتش أرجّع اللي اتغيّر: ${err.message}`;
      }
    }
    note(guild, `${label}: <@${uid}> — ${result.split("\n")[0]}`);
    log(guild, "🚨 محاولة تخريب", `<@${uid}> عمل **${label}**.\n${result}${undone}`);
    guild
      .fetchOwner()
      .then((o) => o.send(`🚨 في **${guild.name}**: <@${uid}> عمل ${label}.\n${result}${undone}`))
      .catch(() => {});
  }

  async function recreateChannel(guild, ch) {
    const opts = {
      name: ch.name,
      type: ch.type,
      parent: ch.parentId || undefined,
      topic: ch.topic || undefined,
      nsfw: ch.nsfw,
      rateLimitPerUser: ch.rateLimitPerUser,
      bitrate: ch.bitrate,
      userLimit: ch.userLimit,
      position: ch.rawPosition,
      permissionOverwrites: ch.permissionOverwrites.cache.map((o) => ({
        id: o.id,
        type: o.type,
        allow: o.allow,
        deny: o.deny,
      })),
      reason: "استرجاع روم اتمسح",
    };
    for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
    await guild.channels.create(opts);
  }

  client.on(Events.ChannelDelete, (ch) => {
    if (!ch.guild) return;
    guardAction(ch.guild, {
      type: AuditLogEvent.ChannelDelete,
      targetId: ch.id,
      label: "حذف روم",
      exempt: () => ch.topic?.startsWith?.("ticket:"), // تذاكر الدعم بتتقفل عادي
      undo: async () => {
        await recreateChannel(ch.guild, ch);
        return `الروم **${ch.name}** اتعمله استرجاع (بنفس الصلاحيات).`;
      },
    });
  });

  client.on(Events.GuildRoleCreate, (role) =>
    guardAction(role.guild, {
      type: AuditLogEvent.RoleCreate,
      targetId: role.id,
      label: "إنشاء رولة",
      exempt: () => role.managed,
      undo: async () => {
        await role.delete("منع تخريب");
        return `الرولة **${role.name}** اتمسحت.`;
      },
    })
  );

  client.on(Events.GuildRoleDelete, (role) =>
    guardAction(role.guild, {
      type: AuditLogEvent.RoleDelete,
      targetId: role.id,
      label: "حذف رولة",
      exempt: () => role.managed,
      undo: async () => {
        await role.guild.roles.create({
          name: role.name,
          color: role.color,
          hoist: role.hoist,
          mentionable: role.mentionable,
          permissions: role.permissions,
          reason: "استرجاع رولة اتمسحت",
        });
        return `الرولة **${role.name}** اتعملها استرجاع (من غير الأعضاء).`;
      },
    })
  );

  client.on(Events.GuildRoleUpdate, (oldRole, newRole) => {
    const gained = DANGEROUS.filter((f) => newRole.permissions.has(f, false) && !oldRole.permissions.has(f, false));
    if (!gained.length) return;
    guardAction(newRole.guild, {
      type: AuditLogEvent.RoleUpdate,
      targetId: newRole.id,
      label: "إعطاء رولة صلاحيات خطيرة",
      exempt: () => newRole.managed,
      undo: async () => {
        await newRole.setPermissions(oldRole.permissions, "منع تخريب");
        return `صلاحيات الرولة **${newRole.name}** رجعت زي ما كانت.`;
      },
    });
  });

  client.on(Events.GuildBanAdd, (ban) =>
    guardAction(ban.guild, {
      type: AuditLogEvent.MemberBanAdd,
      targetId: ban.user.id,
      label: "باند جماعي",
      limit: BAN_LIMIT,
    })
  );

  // ----------------------------------------------------------
  // بعد التشغيل: نتأكد إن أوامر السلاش ظاهرة، ولو لأ نبلّغك بالسبب
  // ----------------------------------------------------------
  const VERIFY_DELAY = process.env.PROTECT_VERIFY_DELAY ? Number(process.env.PROTECT_VERIFY_DELAY) : 15000;

  client.once(Events.ClientReady, async () => {
    const link = `https://discord.com/oauth2/authorize?client_id=${client.user.id}&scope=bot%20applications.commands&permissions=8`;
    console.log(`🔗 لينك دعوة البوت (فيه صلاحية أوامر السلاش): ${link}`);
    await sleep(VERIFY_DELAY);

    for (const guild of client.guilds.cache.values()) {
      const cmds = await guild.commands.fetch().catch((err) => err);
      if (cmds instanceof Error || !cmds.some((c) => c.name === "protect")) {
        const why = cmds instanceof Error ? cmds.message : "الأوامر مش متسجلة";
        const msg =
          `⚠️ أوامر السلاش مش ظاهرة في سيرفر "${guild.name}" (${why}).\n` +
          `الحل: افتح اللينك ده واعمل Authorize للسيرفر (من غير ما تطرد البوت)، وبعدين اعمل Restart:\n${link}`;
        console.error(msg);
        if (ownerID) client.users.fetch(ownerID).then((u) => u.send(msg)).catch(() => {});
      } else {
        console.log(`✅ أوامر السلاش ظاهرة في "${guild.name}" (${cmds.size} أمر).`);
      }
    }
  });

  // ----------------------------------------------------------
  // أوامر السلاش
  // ----------------------------------------------------------
  const commands = [
    new SlashCommandBuilder()
      .setName("protect")
      .setDescription("نظام الحماية")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) => s.setName("status").setDescription("عرض إعدادات الحماية"))
      .addSubcommand((s) =>
        s
          .setName("toggle")
          .setDescription("تشغيل/إيقاف خاصية حماية")
          .addStringOption((o) =>
            o
              .setName("feature")
              .setDescription("الخاصية")
              .setRequired(true)
              .addChoices(...Object.entries(FEATURES).map(([value, name]) => ({ name, value })))
          )
          .addBooleanOption((o) => o.setName("enabled").setDescription("تشغيل؟").setRequired(true))
      )
      .addSubcommand((s) =>
        s
          .setName("log")
          .setDescription("تحديد روم لوج الحماية")
          .addChannelOption((o) =>
            o.setName("channel").setDescription("الروم").setRequired(true).addChannelTypes(ChannelType.GuildText)
          )
      )
      .addSubcommand((s) =>
        s
          .setName("newaccount")
          .setDescription("طرد الحسابات الجديدة (0 = إيقاف)")
          .addIntegerOption((o) =>
            o.setName("days").setDescription("أقل عمر للحساب بالأيام").setRequired(true).setMinValue(0).setMaxValue(365)
          )
      )
      .addSubcommand((s) =>
        s
          .setName("raid")
          .setDescription("ضبط حساسية حماية الريد")
          .addIntegerOption((o) =>
            o.setName("joins").setDescription("عدد الداخلين").setRequired(true).setMinValue(2).setMaxValue(50)
          )
          .addIntegerOption((o) =>
            o.setName("seconds").setDescription("خلال كام ثانية").setRequired(true).setMinValue(3).setMaxValue(120)
          )
      )
      .addSubcommand((s) => s.setName("raidstop").setDescription("إيقاف وضع الريد فورًا"))
      .addSubcommand((s) =>
        s
          .setName("check")
          .setDescription("فحص الحماية: ليه اشتغلت أو ما اشتغلتش (ممكن تختار عضو)")
          .addUserOption((o) => o.setName("member").setDescription("عضو تفحص هل الحماية هتمسكه"))
      )
      .addSubcommand((s) =>
        s
          .setName("restore")
          .setDescription("إرجاع الرولات اللي الحماية شالتها من عضو (للأونر)")
          .addUserOption((o) => o.setName("user").setDescription("العضو").setRequired(true))
      )
      .addSubcommandGroup((g) =>
        g
          .setName("badword")
          .setDescription("الكلمات الممنوعة")
          .addSubcommand((s) =>
            s
              .setName("add")
              .setDescription("إضافة كلمة ممنوعة")
              .addStringOption((o) => o.setName("word").setDescription("الكلمة").setRequired(true))
          )
          .addSubcommand((s) =>
            s
              .setName("remove")
              .setDescription("حذف كلمة")
              .addStringOption((o) => o.setName("word").setDescription("الكلمة").setRequired(true))
          )
          .addSubcommand((s) => s.setName("list").setDescription("عرض الكلمات الممنوعة"))
      )
      .addSubcommandGroup((g) =>
        g
          .setName("whitelist")
          .setDescription("الأعضاء الموثوقين (مستثنيين من الحماية) — للأونر فقط")
          .addSubcommand((s) =>
            s
              .setName("add")
              .setDescription("إضافة عضو موثوق")
              .addUserOption((o) => o.setName("user").setDescription("العضو").setRequired(true))
          )
          .addSubcommand((s) =>
            s
              .setName("remove")
              .setDescription("إزالة عضو من الموثوقين")
              .addUserOption((o) => o.setName("user").setDescription("العضو").setRequired(true))
          )
          .addSubcommand((s) => s.setName("list").setDescription("عرض الموثوقين"))
      ),

    new SlashCommandBuilder()
      .setName("autorole")
      .setDescription("رولة تتدي تلقائي لأي عضو جديد أول ما يدخل")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) =>
        s
          .setName("set")
          .setDescription("تحديد الرولة")
          .addRoleOption((o) => o.setName("role").setDescription("الرولة").setRequired(true))
      )
      .addSubcommand((s) => s.setName("off").setDescription("إيقاف الأوتو رول"))
      .addSubcommand((s) => s.setName("status").setDescription("عرض الأوتو رول الحالي وهل شغال")),

    new SlashCommandBuilder()
      .setName("lock")
      .setDescription("قفل الروم الحالي (محدش يكتب فيه)")
      .setDefaultMemberPermissions(P.ManageChannels),

    new SlashCommandBuilder()
      .setName("unlock")
      .setDescription("فتح الروم الحالي")
      .setDefaultMemberPermissions(P.ManageChannels),
  ];

  const reply = (i, content) => i.reply({ content, flags: MessageFlags.Ephemeral });
  const isTop = (i) => i.user.id === ownerID || i.user.id === i.guild.ownerId; // الأونر الحقيقي بس
  const can = (i, flag) => isTop(i) || !!i.memberPermissions?.has(flag);

  const handlers = {
    async protect(i) {
      if (!can(i, P.ManageGuild)) return reply(i, "مش معاك صلاحية Manage Server.");
      const p = pc(i.guild.id);
      const group = i.options.getSubcommandGroup(false);
      const sub = i.options.getSubcommand();

      if (group === "badword") {
        if (sub === "list") {
          return reply(i, p.badWords.length ? `الكلمات الممنوعة:\n${p.badWords.join("، ")}` : "مفيش كلمات ممنوعة لسه.");
        }
        const word = i.options.getString("word", true).trim().toLowerCase();
        if (sub === "add") {
          if (!p.badWords.includes(word)) p.badWords.push(word);
          scheduleSave();
          return reply(i, `تمت إضافة "${word}" للكلمات الممنوعة.`);
        }
        const before = p.badWords.length;
        p.badWords = p.badWords.filter((w) => w !== word);
        scheduleSave();
        return reply(i, before === p.badWords.length ? "الكلمة دي مش موجودة." : `تم حذف "${word}".`);
      }

      if (group === "whitelist") {
        if (!isTop(i)) return reply(i, "إدارة القائمة الموثوقة للأونر فقط.");
        if (sub === "list") {
          return reply(i, p.whitelist.length ? p.whitelist.map((id) => `<@${id}>`).join("، ") : "القائمة فاضية.");
        }
        const user = i.options.getUser("user", true);
        if (sub === "add") {
          if (!p.whitelist.includes(user.id)) p.whitelist.push(user.id);
          scheduleSave();
          return reply(i, `${user} بقى موثوق ومستثنى من الحماية.`);
        }
        p.whitelist = p.whitelist.filter((id) => id !== user.id);
        scheduleSave();
        return reply(i, `${user} اتشال من الموثوقين.`);
      }

      if (sub === "status") {
        const on = (v) => (v ? "✅" : "⛔");
        const botRole = (await getMe(i.guild)).roles.highest;
        const embed = new EmbedBuilder()
          .setColor(EMBED_COLOR)
          .setTitle("🛡️ إعدادات الحماية")
          .setDescription(Object.entries(FEATURES).map(([k, name]) => `${on(p.features[k])} ${name}`).join("\n"))
          .addFields(
            { name: "رتبة البوت", value: `${botRole} (الحماية بتشتغل على اللي تحتها)`, inline: false },
            { name: "روم اللوج", value: p.log ? `<#${p.log}>` : "مش محدد (`/protect log`)", inline: true },
            { name: "الكلمات الممنوعة", value: String(p.badWords.length), inline: true },
            { name: "الموثوقين", value: String(p.whitelist.length), inline: true },
            { name: "عمر الحساب الأدنى", value: p.minAccountDays ? `${p.minAccountDays} يوم` : "مقفول", inline: true },
            { name: "حساسية الريد", value: `${p.raidJoins} داخلين / ${p.raidSeconds} ثانية`, inline: true },
            { name: "وضع الريد", value: Date.now() < p.raidUntil ? "🚨 شغال" : "عادي", inline: true }
          );
        return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      }

      if (sub === "toggle") {
        const feature = i.options.getString("feature", true);
        const enabled = i.options.getBoolean("enabled", true);
        if ((feature === "antinuke" || feature === "antibot") && !isTop(i)) {
          return reply(i, "الخاصية دي بيتحكم فيها الأونر فقط.");
        }
        p.features[feature] = enabled;
        scheduleSave();
        return reply(i, `${enabled ? "✅ اتشغلت" : "⛔ اتقفلت"}: ${FEATURES[feature]}`);
      }

      if (sub === "log") {
        const channel = i.options.getChannel("channel", true);
        p.log = channel.id;
        scheduleSave();
        return reply(i, `تم تحديد روم لوج الحماية: ${channel}`);
      }

      if (sub === "newaccount") {
        p.minAccountDays = i.options.getInteger("days", true);
        scheduleSave();
        return reply(i, p.minAccountDays ? `هيتطرد أي حساب عمره أقل من ${p.minAccountDays} يوم.` : "تم إيقاف طرد الحسابات الجديدة.");
      }

      if (sub === "raid") {
        p.raidJoins = i.options.getInteger("joins", true);
        p.raidSeconds = i.options.getInteger("seconds", true);
        scheduleSave();
        return reply(i, `الريد هيتكشف لو دخل ${p.raidJoins} أعضاء خلال ${p.raidSeconds} ثانية.`);
      }

      if (sub === "raidstop") {
        p.raidUntil = 0;
        scheduleSave();
        return reply(i, "تم إيقاف وضع الريد.");
      }

      if (sub === "check") {
        const me = await getMe(i.guild);
        const botTop = me.roles.highest.position;
        const yes = (v, text) => `${v ? "✅" : "❌"} ${text}`;
        const out = [
          `رتبة البوت: **${me.roles.highest.name}** (موقعها ${botTop})`,
          yes(me.permissions.has(P.ViewAuditLog), "View Audit Log (ضروري عشان يعرف مين مسح)"),
          yes(me.permissions.has(P.ManageRoles), "Manage Roles (عشان يسحب الرولات)"),
          yes(me.permissions.has(P.ManageChannels), "Manage Channels (عشان يرجّع الرومات)"),
          yes(p.features.antinuke, "منع التخريب شغال"),
          p.log ? `✅ روم اللوج: <#${p.log}>` : "⚠️ روم اللوج مش محدد (`/protect log`)",
        ];

        const target = i.options.getMember("member");
        if (target) {
          out.push("", `**فحص ${target}:**`);
          const dangerousRoles = target.roles.cache.filter(
            (r) => !r.managed && r.id !== i.guild.id && DANGEROUS.some((f) => r.permissions.has(f))
          );
          if (target.id === i.guild.ownerId) {
            out.push("❌ ده **صاحب السيرفر**: ديسكورد مش بيسمح بتقييده، فالحماية مش هتمسكه أبدًا. جرّب بحساب تاني.");
          } else if (pc(i.guild.id).whitelist.includes(target.id)) {
            out.push("❌ في **القائمة الموثوقة** فالحماية مستثنياه.");
          } else if (target.roles.highest.position >= botTop) {
            out.push(`❌ أعلى رتبة عنده (**${target.roles.highest.name}**، موقعها ${target.roles.highest.position}) فوق أو زي رتبة البوت، فالحماية مش بتلمسه. ارفع رولة البوت فوقها لو عايز تحميه.`);
          } else {
            out.push(`✅ رتبته (**${target.roles.highest.name}**، موقعها ${target.roles.highest.position}) تحت البوت، فالحماية **هتمسكه**.`);
            out.push(
              dangerousRoles.size
                ? `لو مسح روم هيتسحب منه: ${dangerousRoles.map((r) => r.name).join("، ")}`
                : "لو مسح روم هيتسحب منه كل رولاته (مفيش عنده رولة بصلاحيات خطيرة)."
            );
          }
        }

        const events = lastEvents.get(i.guild.id) || [];
        out.push("", "**آخر أحداث وصلت للحماية:**");
        out.push(...(events.length ? events.map((e) => `<t:${e.t}:R> ${e.text}`) : ["لسه ما وصلش أي حدث (امسح روم تجريبي بحساب تاني وشوف)."]));
        return reply(i, out.join("\n"));
      }

      if (sub === "restore") {
        if (!isTop(i)) return reply(i, "الأمر ده للأونر فقط.");
        const user = i.options.getUser("user", true);
        const rec = p.stripped[user.id];
        if (!rec) return reply(i, "مفيش رولات متشالة من العضو ده.");
        const member = await i.guild.members.fetch(user.id).catch(() => null);
        if (!member) return reply(i, "العضو مش موجود في السيرفر.");
        const botTop = await botTopOf(i.guild);
        const roles = rec.roles.filter((id) => {
          const r = i.guild.roles.cache.get(id);
          return r && !r.managed && r.position < botTop;
        });
        await member.roles.add(roles, "استرجاع بعد منع تخريب");
        delete p.stripped[user.id];
        scheduleSave();
        return reply(i, `✅ رجّعت ${roles.length} رولة لـ ${user}.`);
      }
    },

    async autorole(i) {
      if (!can(i, P.ManageGuild)) return reply(i, "مش معاك صلاحية Manage Server.");
      const cfg = guildCfg(i.guild.id);
      const sub = i.options.getSubcommand();
      const botTop = await botTopOf(i.guild);

      if (sub === "off") {
        cfg.autoRole = null;
        scheduleSave();
        return reply(i, "تم إيقاف الأوتو رول.");
      }

      if (sub === "status") {
        if (!cfg.autoRole) return reply(i, "الأوتو رول مقفول. استخدم `/autorole set`.");
        const role = i.guild.roles.cache.get(cfg.autoRole);
        if (!role) return reply(i, "⚠️ الرولة المحددة اتمسحت. حدد رولة جديدة بـ `/autorole set`.");
        return reply(
          i,
          role.position < botTop
            ? `✅ الأوتو رول شغال: ${role} هتتدي لأي عضو جديد.`
            : `⚠️ الأوتو رول محدد (${role}) بس رتبتها أعلى من البوت فمش هتتدي. ارفع رولة البوت فوقها.`
        );
      }

      const role = i.options.getRole("role", true);
      const denied = denyReason(i.guild, i.member, i.user.id, null, role);
      if (denied) return reply(i, denied);
      if (DANGEROUS.some((f) => role.permissions.has(f, false))) {
        return reply(i, "مش ينفع الأوتو رول يكون فيه صلاحيات إدارية خطيرة.");
      }
      if (role.position >= botTop) {
        return reply(i, "رتبة الرولة دي أعلى من أو تساوي رتبة البوت. ارفع رولة البوت فوقها من إعدادات السيرفر.");
      }
      cfg.autoRole = role.id;
      scheduleSave();
      return reply(i, `✅ أي عضو جديد هياخد رولة ${role} تلقائي أول ما يدخل.`);
    },

    async lock(i) {
      if (!can(i, P.ManageChannels)) return reply(i, "مش معاك صلاحية Manage Channels.");
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }, { reason: `lock by ${i.user.tag}` });
      return i.reply("🔒 الروم اتقفل. محدش يقدر يكتب فيه (غير الإدارة).");
    },

    async unlock(i) {
      if (!can(i, P.ManageChannels)) return reply(i, "مش معاك صلاحية Manage Channels.");
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }, { reason: `unlock by ${i.user.tag}` });
      return i.reply("🔓 الروم اتفتح.");
    },
  };

  return { commands, handlers, screenMessage, screenJoin, guardInteraction, guardMessage, log };
};