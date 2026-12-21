// ============================================================
//  أوامر السلاش (/) لـ Matrix Bot
// ============================================================
const {
  SlashCommandBuilder,
  PermissionFlagsBits: P,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
} = require("discord.js");
const { getVoiceConnection } = require("@discordjs/voice");

module.exports = function setupSlash(ctx) {
  const {
    client,
    ownerID,
    guildCfg,
    scheduleSave,
    getLevels,
    xpForLevel,
    totalXp,
    sendWelcome,
    connectVoice,
    toggleAntiLink,
    toggleAntiSpam,
    EMBED_COLOR,
    BOT_NAME,
    jailMember,
    unjailMember,
    setupJail,
    openTicket,
    closeTicket,
    ticketPanelPayload,
  } = ctx;

  // مدد التايم أوت (بالثواني) — بتظهر كقايمة اختيار
  const DURATIONS = [
    ["دقيقة", 60],
    ["5 دقايق", 300],
    ["10 دقايق", 600],
    ["نص ساعة", 1800],
    ["ساعة", 3600],
    ["6 ساعات", 21600],
    ["يوم", 86400],
    ["أسبوع", 604800],
    ["28 يوم (الحد الأقصى)", 2419200],
  ];
  const durationLabel = (sec) => (DURATIONS.find((d) => d[1] === sec) || [`${sec} ثانية`])[0];

  // ----------------------------------------------------------
  // تعريف الأوامر
  // ----------------------------------------------------------
  const commandData = [
    ...(ctx.extraCommands || []),
    new SlashCommandBuilder().setName("help").setDescription("عرض كل الأوامر"),

    new SlashCommandBuilder()
      .setName("status")
      .setDescription("حالة البوت")
      .setDefaultMemberPermissions(P.ManageRoles),

    new SlashCommandBuilder()
      .setName("timeout")
      .setDescription("إعطاء تايم أوت لعضو")
      .setDefaultMemberPermissions(P.ModerateMembers)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true))
      .addIntegerOption((o) =>
        o
          .setName("duration")
          .setDescription("المدة")
          .setRequired(true)
          .addChoices(...DURATIONS.map(([name, value]) => ({ name, value })))
      )
      .addStringOption((o) => o.setName("reason").setDescription("السبب (اختياري)")),

    new SlashCommandBuilder()
      .setName("untimeout")
      .setDescription("فك التايم أوت عن عضو")
      .setDefaultMemberPermissions(P.ModerateMembers)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true)),

    new SlashCommandBuilder()
      .setName("clear")
      .setDescription("مسح رسائل من الشات")
      .setDefaultMemberPermissions(P.ManageMessages)
      .addIntegerOption((o) =>
        o
          .setName("amount")
          .setDescription("عدد الرسائل (من 1 إلى 100)")
          .setRequired(true)
          .setMinValue(1)
          .setMaxValue(100)
      ),

    new SlashCommandBuilder()
      .setName("ban")
      .setDescription("حظر عضو")
      .setDefaultMemberPermissions(P.BanMembers)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("السبب (اختياري)")),

    new SlashCommandBuilder()
      .setName("role")
      .setDescription("إعطاء رولة لعضو")
      .setDefaultMemberPermissions(P.ManageRoles)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true))
      .addRoleOption((o) => o.setName("role").setDescription("الرولة").setRequired(true)),

    new SlashCommandBuilder()
      .setName("rank")
      .setDescription("شوف مستواك أو مستوى عضو تاني")
      .addUserOption((o) => o.setName("member").setDescription("العضو (اختياري)")),

    new SlashCommandBuilder().setName("top").setDescription("أعلى 10 أعضاء في الليفلات"),

    new SlashCommandBuilder()
      .setName("welcome")
      .setDescription("إعدادات الويلكم")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) =>
        s
          .setName("channel")
          .setDescription("تحديد روم الويلكم")
          .addChannelOption((o) =>
            o
              .setName("channel")
              .setDescription("الروم")
              .setRequired(true)
              .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          )
      )
      .addSubcommand((s) =>
        s
          .setName("message")
          .setDescription("تغيير رسالة الويلكم ({user} {server} {count})")
          .addStringOption((o) => o.setName("text").setDescription("نص الرسالة").setRequired(true))
      )
      .addSubcommand((s) => s.setName("off").setDescription("إيقاف الويلكم"))
      .addSubcommand((s) => s.setName("test").setDescription("تجربة رسالة الويلكم"))
      .addSubcommand((s) =>
        s
          .setName("autorole")
          .setDescription("رولة تتدي تلقائي للأعضاء الجدد (سيبها فاضية للإيقاف)")
          .addRoleOption((o) => o.setName("role").setDescription("الرولة"))
      ),

    new SlashCommandBuilder()
      .setName("levelrole")
      .setDescription("رولات الليفلات")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) =>
        s
          .setName("add")
          .setDescription("رولة تتدي عند ليفل معين")
          .addIntegerOption((o) =>
            o.setName("level").setDescription("الليفل").setRequired(true).setMinValue(1).setMaxValue(1000)
          )
          .addRoleOption((o) => o.setName("role").setDescription("الرولة").setRequired(true))
      )
      .addSubcommand((s) =>
        s
          .setName("remove")
          .setDescription("حذف رولة ليفل")
          .addIntegerOption((o) =>
            o.setName("level").setDescription("الليفل").setRequired(true).setMinValue(1).setMaxValue(1000)
          )
      ),

    new SlashCommandBuilder()
      .setName("voice")
      .setDescription("تحكم في دخول البوت للفويس")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) =>
        s
          .setName("join")
          .setDescription("البوت يدخل الروم الصوتي ويفضل فيه")
          .addChannelOption((o) =>
            o
              .setName("channel")
              .setDescription("الروم الصوتي (لو سيبته فاضي هيدخل الروم اللي انت فيه)")
              .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
          )
      )
      .addSubcommand((s) => s.setName("leave").setDescription("البوت يطلع من الروم الصوتي")),

    new SlashCommandBuilder()
      .setName("antilink")
      .setDescription("تشغيل/إيقاف حماية الروابط (للأونر)")
      .setDefaultMemberPermissions(P.Administrator),

    new SlashCommandBuilder()
      .setName("antispam")
      .setDescription("تشغيل/إيقاف حماية السبام (للأونر)")
      .setDefaultMemberPermissions(P.Administrator),
    new SlashCommandBuilder()
      .setName("jail")
      .setDescription("سجن عضو (بيشيل رولاته ويديه رولة Jail)")
      .setDefaultMemberPermissions(P.ModerateMembers)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("السبب (اختياري)")),

    new SlashCommandBuilder()
      .setName("unjail")
      .setDescription("فك السجن عن عضو ورجوع رولاته")
      .setDefaultMemberPermissions(P.ModerateMembers)
      .addUserOption((o) => o.setName("member").setDescription("العضو").setRequired(true)),

    new SlashCommandBuilder()
      .setName("jailsetup")
      .setDescription("ظبط السجن: الرومين اللي المسجون يقدر يدخلهم")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addChannelOption((o) =>
        o.setName("text").setDescription("روم السجن (كتابة)").setRequired(true).addChannelTypes(ChannelType.GuildText)
      )
      .addChannelOption((o) =>
        o.setName("voice").setDescription("روم السجن الصوتي (اختياري)").addChannelTypes(ChannelType.GuildVoice)
      ),

    new SlashCommandBuilder()
      .setName("ticket")
      .setDescription("إعدادات نظام التذاكر")
      .setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand((s) =>
        s
          .setName("setup")
          .setDescription("ظبط نظام التذاكر")
          .addRoleOption((o) => o.setName("staff").setDescription("رولة فريق الدعم").setRequired(true))
          .addChannelOption((o) =>
            o
              .setName("category")
              .setDescription("الكاتيجوري اللي التذاكر هتتفتح فيها")
              .addChannelTypes(ChannelType.GuildCategory)
          )
          .addChannelOption((o) =>
            o
              .setName("log")
              .setDescription("روم سجل التذاكر (بيتبعت فيه نسخة من المحادثة)")
              .addChannelTypes(ChannelType.GuildText)
          )
      )
      .addSubcommand((s) =>
        s
          .setName("panel")
          .setDescription("إرسال لوحة فتح التذاكر")
          .addChannelOption((o) =>
            o
              .setName("channel")
              .setDescription("الروم اللي هتتبعت فيه اللوحة (الحالي لو سيبته فاضي)")
              .addChannelTypes(ChannelType.GuildText)
          )
          .addStringOption((o) => o.setName("title").setDescription("عنوان اللوحة"))
          .addStringOption((o) => o.setName("description").setDescription("وصف اللوحة"))
      ),

    new SlashCommandBuilder().setName("closeticket").setDescription("قفل التذكرة الحالية"),
  ].map((c) => c.toJSON());

  // ----------------------------------------------------------
  // أدوات مساعدة
  // ----------------------------------------------------------
  const isOwner = (i) => i.user.id === ownerID;
  const can = (i, flag) => isOwner(i) || !!i.memberPermissions?.has(flag);
  const reply = (i, content) => i.reply({ content, flags: MessageFlags.Ephemeral });
  const deny = (i, perm) => reply(i, `مش معاك صلاحية ${perm}.`);

  // قفل تذكرة: صاحبها أو فريق الدعم أو اللي معاه Manage Channels
  async function tryClose(i) {
    const ch = i.channel;
    if (!ch?.topic?.startsWith("ticket:")) return reply(i, "ده مش روم تذكرة.");
    const ownerId = ch.topic.split(":")[1];
    const staffRole = guildCfg(i.guild.id).ticket?.staffRole;
    const allowed =
      i.user.id === ownerId ||
      (staffRole && i.member.roles.cache.has(staffRole)) ||
      can(i, P.ManageChannels);
    if (!allowed) return reply(i, "مش تقدر تقفل التذكرة دي.");
    await i.reply("🔒 التذكرة هتتقفل بعد 5 ثواني...");
    return closeTicket(ch, i.user.tag);
  }

  // ----------------------------------------------------------
  // تنفيذ الأوامر
  // ----------------------------------------------------------
  const handlers = {
    ...(ctx.extraHandlers || {}),
    async help(i) {
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(`${BOT_NAME} — الأوامر`)
        .setDescription("اكتب `/` وهتلاقي الأوامر دي تظهر لك:")
        .addFields(
          { name: "⭐ الليفلات", value: "`/rank` `/top`" },
          { name: "🛡️ الإدارة", value: "`/timeout` `/untimeout` `/clear` `/ban` `/role` `/status`" },
          { name: "👋 الويلكم", value: "`/welcome channel` `/welcome message` `/welcome test` `/welcome autorole` `/welcome off`" },
          { name: "🏅 رولات الليفل", value: "`/levelrole add` `/levelrole remove`" },
          { name: "🔊 الفويس", value: "`/voice join` `/voice leave`" },
          { name: "🔒 السجن", value: "`/jail` `/unjail` `/jailsetup`" },
          { name: "🎫 التذاكر", value: "`/ticket setup` `/ticket panel` `/closeticket`" },
          { name: "👑 الأونر", value: "`/antilink` `/antispam`" }
        );
      return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },

    async status(i) {
      if (!can(i, P.ManageRoles)) return deny(i, "Manage Roles");
      const uptime = Math.floor(process.uptime() / 60);
      return i.reply(`${BOT_NAME} شغال وجاهز ✅\nالبنج: **${client.ws.ping}ms** | شغال من: **${uptime}** دقيقة`);
    },

    async timeout(i) {
      if (!can(i, P.ModerateMembers)) return deny(i, "Moderate Members");
      const member = i.options.getMember("member");
      const seconds = i.options.getInteger("duration", true);
      const reason = i.options.getString("reason") || `تايم أوت بواسطة ${BOT_NAME}`;

      if (!member) return reply(i, "العضو ده مش موجود في السيرفر.");
      if (!member.moderatable) {
        return reply(i, "مش عارف أدي العضو ده تايم أوت (تأكد إن رتبة البوت أعلى من رتبته).");
      }
      await member.timeout(seconds * 1000, reason);
      return i.reply(`تم إعطاء تايم أوت للعضو **${member.user.tag}** لمدة **${durationLabel(seconds)}** — السبب: ${reason}`);
    },

    async untimeout(i) {
      if (!can(i, P.ModerateMembers)) return deny(i, "Moderate Members");
      const member = i.options.getMember("member");
      if (!member) return reply(i, "العضو ده مش موجود في السيرفر.");
      if (!member.moderatable) return reply(i, "مش عارف أعدّل على العضو ده.");
      await member.timeout(null);
      return i.reply(`تم فك التايم أوت عن **${member.user.tag}**.`);
    },

    async clear(i) {
      if (!can(i, P.ManageMessages)) return deny(i, "Manage Messages");
      const amount = i.options.getInteger("amount", true);
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        const deleted = await i.channel.bulkDelete(amount, true);
        return i.editReply(`تم مسح **${deleted.size}** رسالة.`);
      } catch (err) {
        console.error(err);
        return i.editReply("حصل خطأ أثناء المسح (تأكد إن البوت معاه Manage Messages وإن الرسايل مش أقدم من 14 يوم).");
      }
    },

    async ban(i) {
      if (!can(i, P.BanMembers)) return deny(i, "Ban Members");
      const member = i.options.getMember("member");
      const reason = i.options.getString("reason") || `بان بواسطة ${BOT_NAME}`;

      if (!member) return reply(i, "العضو ده مش موجود في السيرفر.");
      if (member.id === i.guild.ownerId || member.id === client.user.id) {
        return reply(i, "مش ينفع أعمل بان للحساب ده.");
      }
      if (!member.bannable) {
        return reply(i, "مش عارف أعمل بان للعضو ده (تأكد إن البوت معاه Ban Members ورتبته أعلى من رتبة العضو).");
      }
      await member.ban({ reason });
      return i.reply(`تم حظر (Ban) العضو **${member.user.tag}** — السبب: ${reason}`);
    },

    async role(i) {
      if (!can(i, P.ManageRoles)) return deny(i, "Manage Roles");
      const member = i.options.getMember("member");
      const role = i.options.getRole("role", true);
      if (!member) return reply(i, "العضو ده مش موجود في السيرفر.");

      const botMember = i.guild.members.me;
      if (botMember && role.position >= botMember.roles.highest.position) {
        return reply(i, "مش عارف أدي الرولة دي لأن رتبتها أعلى من أو تساوي رتبة البوت.");
      }
      if (!isOwner(i) && role.position >= i.member.roles.highest.position) {
        return reply(i, "مش تقدر تدي رولة رتبتها أعلى من أو تساوي رتبتك.");
      }
      await member.roles.add(role);
      return i.reply(`تم إعطاء رولة **${role.name}** للعضو ${member}`);
    },

    async rank(i) {
      const levels = getLevels();
      const target = i.options.getMember("member") || i.member;
      const guildLevels = levels[i.guild.id] || {};
      const user = guildLevels[target.id] || { xp: 0, level: 0 };
      const need = xpForLevel(user.level);

      const sorted = Object.entries(guildLevels).sort((a, b) => totalXp(b[1]) - totalXp(a[1]));
      const position = sorted.findIndex(([id]) => id === target.id) + 1;

      const filled = Math.min(10, Math.round((user.xp / need) * 10));
      const bar = "█".repeat(filled) + "░".repeat(10 - filled);

      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setAuthor({ name: target.displayName, iconURL: target.user.displayAvatarURL() })
        .addFields(
          { name: "الليفل", value: `**${user.level}**`, inline: true },
          { name: "الترتيب", value: position ? `**#${position}**` : "—", inline: true },
          { name: "التقدم", value: `${bar}\n${user.xp} / ${need} XP` }
        );
      return i.reply({ embeds: [embed] });
    },

    async top(i) {
      const levels = getLevels();
      const sorted = Object.entries(levels[i.guild.id] || {})
        .sort((a, b) => totalXp(b[1]) - totalXp(a[1]))
        .slice(0, 10);
      if (!sorted.length) return reply(i, "لسه مفيش حد عنده XP.");

      const medals = ["🥇", "🥈", "🥉"];
      const lines = sorted.map(
        ([id, u], n) => `${medals[n] || `**${n + 1}.**`} <@${id}> — ليفل **${u.level}** (${totalXp(u)} XP)`
      );
      const embed = new EmbedBuilder()
        .setColor(EMBED_COLOR)
        .setTitle(`🏆 أعلى أعضاء ${i.guild.name}`)
        .setDescription(lines.join("\n"));
      return i.reply({ embeds: [embed] });
    },

    async welcome(i) {
      if (!can(i, P.ManageGuild)) return deny(i, "Manage Server");
      const cfg = guildCfg(i.guild.id);
      const sub = i.options.getSubcommand();

      if (sub === "channel") {
        const channel = i.options.getChannel("channel", true);
        cfg.welcomeChannel = channel.id;
        scheduleSave();
        return reply(i, `تم تحديد روم الويلكم: ${channel}`);
      }
      if (sub === "message") {
        cfg.welcomeMessage = i.options.getString("text", true);
        scheduleSave();
        return reply(i, "تم حفظ رسالة الويلكم. جرّبها بـ `/welcome test`");
      }
      if (sub === "off") {
        cfg.welcomeChannel = null;
        scheduleSave();
        return reply(i, "تم إيقاف الويلكم.");
      }
      if (sub === "test") {
        if (!cfg.welcomeChannel) return reply(i, "لسه ما حددتش روم الويلكم. استخدم `/welcome channel`");
        await sendWelcome(i.member);
        return reply(i, "اتبعتت رسالة تجريبية في روم الويلكم.");
      }
      if (sub === "autorole") {
        const role = i.options.getRole("role");
        if (!role) {
          cfg.autoRole = null;
          scheduleSave();
          return reply(i, "تم إيقاف الرولة التلقائية.");
        }
        const botMember = i.guild.members.me;
        if (botMember && role.position >= botMember.roles.highest.position) {
          return reply(i, "رتبة الرولة دي أعلى من أو تساوي رتبة البوت.");
        }
        cfg.autoRole = role.id;
        scheduleSave();
        return reply(i, `أي عضو جديد هياخد رولة **${role.name}** تلقائي.`);
      }
    },

    async levelrole(i) {
      if (!can(i, P.ManageGuild)) return deny(i, "Manage Server");
      const cfg = guildCfg(i.guild.id);
      const sub = i.options.getSubcommand();
      const level = i.options.getInteger("level", true);

      if (sub === "add") {
        const role = i.options.getRole("role", true);
        cfg.levelRoles[level] = role.id;
        scheduleSave();
        return reply(i, `أي عضو يوصل ليفل **${level}** هياخد رولة **${role.name}**.`);
      }
      if (sub === "remove") {
        if (!cfg.levelRoles[level]) return reply(i, "مفيش رولة متسجلة للليفل ده.");
        delete cfg.levelRoles[level];
        scheduleSave();
        return reply(i, `تم حذف رولة الليفل **${level}**.`);
      }
    },

    async voice(i) {
      if (!can(i, P.ManageGuild)) return deny(i, "Manage Server");
      const cfg = guildCfg(i.guild.id);
      const sub = i.options.getSubcommand();

      if (sub === "join") {
        const channel = i.options.getChannel("channel") || i.member.voice?.channel;
        if (!channel) return reply(i, "ادخل روم صوتي الأول، أو اختار الروم من الأمر.");
        cfg.voiceChannel = channel.id;
        scheduleSave();
        if (!connectVoice(i.guild, channel.id)) return reply(i, "معرفتش أدخل الروم ده.");
        return i.reply(`دخلت **${channel.name}** وهفضل فيه 🔊`);
      }
      if (sub === "leave") {
        cfg.voiceChannel = null; // الأول نلغي إعادة الاتصال
        scheduleSave();
        const connection = getVoiceConnection(i.guild.id);
        if (!connection) return reply(i, "أنا مش في أي روم صوتي.");
        connection.destroy();
        return i.reply("خرجت من الروم الصوتي.");
      }
    },

    async antilink(i) {
      if (!isOwner(i)) return reply(i, "التحكم في إعدادات البوت مخصص للأونر فقط.");
      return i.reply(`حماية الروابط الآن: ${toggleAntiLink() ? "مفعلة" : "مقفولة"}`);
    },

    async antispam(i) {
      if (!isOwner(i)) return reply(i, "التحكم في إعدادات البوت مخصص للأونر فقط.");
      return i.reply(`حماية السبام الآن: ${toggleAntiSpam() ? "مفعلة" : "مقفولة"}`);
    },

    async jail(i) {
      if (!can(i, P.ModerateMembers)) return deny(i, "Moderate Members");
      const member = i.options.getMember("member");
      const reason = i.options.getString("reason") || "من غير سبب";
      if (!member) return reply(i, "العضو ده مش موجود في السيرفر.");
      await i.deferReply();
      const r = await jailMember(i.guild, member, reason, i.user.tag);
      return i.editReply(r.error || `🔒 تم سجن ${member} — السبب: ${reason}`);
    },

    async unjail(i) {
      if (!can(i, P.ModerateMembers)) return deny(i, "Moderate Members");
      const user = i.options.getUser("member", true);
      await i.deferReply();
      const r = await unjailMember(i.guild, user.id);
      return i.editReply(r.error || `🔓 تم فك السجن عن ${user}`);
    },

    async jailsetup(i) {
      if (!can(i, P.ManageGuild)) return deny(i, "Manage Server");
      const text = i.options.getChannel("text", true);
      const voice = i.options.getChannel("voice");
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const { role, failed } = await setupJail(i.guild, text, voice);
      return i.editReply(
        `✅ السجن جاهز. رولة **${role.name}** تشوف ${text}${voice ? ` و ${voice}` : ""} بس.` +
          (failed ? `\n⚠️ ${failed} روم معرفتش أعدّل صلاحياته (تأكد إن البوت معاه Manage Channels).` : "")
      );
    },

    async ticket(i) {
      if (!can(i, P.ManageGuild)) return deny(i, "Manage Server");
      const cfg = guildCfg(i.guild.id);
      const sub = i.options.getSubcommand();

      if (sub === "setup") {
        const staff = i.options.getRole("staff", true);
        const category = i.options.getChannel("category");
        const log = i.options.getChannel("log");
        cfg.ticket = { staffRole: staff.id, category: category?.id || null, log: log?.id || null };
        scheduleSave();
        return reply(i, `✅ نظام التذاكر اتظبط. فريق الدعم: ${staff}\nدلوقتي استخدم \`/ticket panel\` عشان تبعت اللوحة.`);
      }
      if (sub === "panel") {
        if (!cfg.ticket?.staffRole) return reply(i, "ظبط النظام الأول بـ `/ticket setup`.");
        const channel = i.options.getChannel("channel") || i.channel;
        await channel.send(
          ticketPanelPayload(i.options.getString("title"), i.options.getString("description"))
        );
        return reply(i, `تم إرسال لوحة التذاكر في ${channel}`);
      }
    },

    async closeticket(i) {
      return tryClose(i);
    },
  };

  // ----------------------------------------------------------
  // استقبال الأوامر
  // ----------------------------------------------------------
  client.on(Events.InteractionCreate, async (i) => {
    // أزرار التذاكر
    if (i.isButton()) {
      if (!i.guild) return;
      try {
        if (i.customId.startsWith("ticket_open:")) {
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const r = await openTicket(i.guild, i.user, i.customId.split(":")[1]);
          return i.editReply(r.error || `✅ تم فتح تذكرتك: ${r.channel}`);
        }
        if (i.customId === "ticket_close") return tryClose(i);
      } catch (err) {
        console.error(err);
        const msg = "حصل خطأ أثناء تنفيذ العملية (تأكد إن البوت معاه Manage Channels).";
        if (i.deferred || i.replied) i.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        else reply(i, msg).catch(() => {});
      }
      return;
    }

    if (!i.isChatInputCommand() || !i.guild) return;
    const handler = handlers[i.commandName];
    if (!handler) return;

    try {
      const denied = ctx.guard ? await ctx.guard(i) : null;
      if (denied) return reply(i, denied);
      await handler(i);
    } catch (err) {
      console.error(`خطأ في /${i.commandName}:`, err);
      const msg = "حصل خطأ أثناء تنفيذ الأمر.";
      if (i.deferred || i.replied) i.followUp({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      else reply(i, msg).catch(() => {});
    }
  });

  // ----------------------------------------------------------
  // تسجيل الأوامر في كل سيرفر (بيظهروا فورًا)
  // ----------------------------------------------------------
  async function registerFor(guild) {
    try {
      await guild.commands.set(commandData);
    } catch (err) {
      console.error(`فشل تسجيل أوامر السلاش في ${guild.name}:`, err.message);
    }
  }

  client.once(Events.ClientReady, async () => {
    for (const guild of client.guilds.cache.values()) await registerFor(guild);
    console.log("✅ أوامر السلاش اتسجلت.");
  });
  client.on(Events.GuildCreate, registerFor);
};