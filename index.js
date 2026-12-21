// ============================================================
//  Matrix Bot — بوت سيستم متكامل
//  (إدارة + ويلكم + ليفلات + فويس 24/7)
// ============================================================
require("dotenv").config(); // ← ده اللي بيربط الكود بملف .env

const fs = require("fs");
const path = require("path");
const {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  EmbedBuilder,
  Events,
  ChannelType,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  AttachmentBuilder,
} = require("discord.js");
const {
  joinVoiceChannel,
  getVoiceConnection,
  entersState,
  VoiceConnectionStatus,
} = require("@discordjs/voice");

// ------------------------------------------------------------
// الإعدادات الأساسية
// ------------------------------------------------------------
const BOT_NAME = "Matrix Bot";
const PREFIX = "!";
const EMBED_COLOR = 0x00ff88;

const ownerID = process.env.OWNER_ID;
const botToken = process.env.BOT_TOKEN;

if (!botToken) {
  console.error("❌ BOT_TOKEN مش موجود. تأكد إن ملف .env موجود جنب index.js وفيه BOT_TOKEN=...");
  process.exit(1);
}
if (!ownerID) {
  console.warn("⚠️ OWNER_ID مش موجود في .env — صلاحيات الأونر مش هتشتغل.");
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates, // للفويس واللفلات في الفويس
    GatewayIntentBits.GuildModeration, // لمراقبة الباند (الحماية)
  ],
});

// إعدادات السبام: 5 رسائل خلال 6 ثواني
const spamTracker = new Map();
const SPAM_LIMIT = 5;
const SPAM_WINDOW = 6000;
const TIMEOUT_DURATION = 60 * 1000;

// إعدادات الحماية (تتحكم فيها إنت كـ Owner)
let antiLinkEnabled = true;
let antiSpamEnabled = true;
const LINK_REGEX = /(https?:\/\/[^\s]+|discord\.gg\/[^\s]+|discordapp\.com\/invite\/[^\s]+)/i;

// إعدادات الليفلات
const XP_MIN = 15;
const XP_MAX = 25;
const XP_COOLDOWN = 60 * 1000; // رسالة واحدة كل دقيقة بتحسب XP
const VOICE_XP = 10; // XP كل دقيقة في الفويس
const xpCooldown = new Map();

// ------------------------------------------------------------
// التخزين (ملفات JSON داخل فولدر data)
// ------------------------------------------------------------
const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const LEVELS_FILE = path.join(DATA_DIR, "levels.json");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");

function loadJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

let levels = loadJSON(LEVELS_FILE); // { guildId: { userId: { xp, level } } }
let config = loadJSON(CONFIG_FILE); // { guildId: { welcomeChannel, welcomeMessage, autoRole, voiceChannel, levelRoles } }

function saveNow() {
  fs.writeFileSync(LEVELS_FILE, JSON.stringify(levels));
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveNow();
    } catch (err) {
      console.error("فشل الحفظ:", err);
    }
  }, 5000);
}

function shutdown() {
  try {
    saveNow();
  } catch {}
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("unhandledRejection", (err) => console.error("Unhandled:", err));

function guildCfg(guildId) {
  config[guildId] ||= {};
  config[guildId].levelRoles ||= {};
  return config[guildId];
}

// ------------------------------------------------------------
// الليفلات
// ------------------------------------------------------------
// عدد الـ XP المطلوب للانتقال من ليفل معين للي بعده
function xpForLevel(level) {
  return 5 * level * level + 50 * level + 100;
}

function totalXp(user) {
  let total = user.xp;
  for (let i = 0; i < user.level; i++) total += xpForLevel(i);
  return total;
}

// بيرجع الليفل الجديد لو العضو ترقّى، أو null
function addXp(guildId, userId, amount) {
  levels[guildId] ||= {};
  const user = (levels[guildId][userId] ||= { xp: 0, level: 0 });
  user.xp += amount;

  let leveledUp = false;
  while (user.xp >= xpForLevel(user.level)) {
    user.xp -= xpForLevel(user.level);
    user.level++;
    leveledUp = true;
  }
  scheduleSave();
  return leveledUp ? user.level : null;
}

async function applyLevelRoles(member, level) {
  const cfg = guildCfg(member.guild.id);
  const botMember = member.guild.members.me;
  if (!botMember) return;
  if (cfg.jailed?.[member.id]) return; // المسجون مياخدش رولات

  for (const [lvl, roleId] of Object.entries(cfg.levelRoles)) {
    if (level < Number(lvl) || member.roles.cache.has(roleId)) continue;
    const role = member.guild.roles.cache.get(roleId);
    if (role && role.position < botMember.roles.highest.position) {
      await member.roles.add(role, `وصل ليفل ${lvl}`).catch(() => {});
    }
  }
}

async function handleLevelUp(member, level, channel) {
  if (channel) {
    channel.send(`🎉 مبروك ${member}! وصلت **ليفل ${level}**`).catch(() => {});
  }
  await applyLevelRoles(member, level);
}

// XP الفويس: كل دقيقة لو العضو في فويس مع حد تاني ومش مكتوم
setInterval(() => {
  for (const guild of client.guilds.cache.values()) {
    for (const state of guild.voiceStates.cache.values()) {
      const member = state.member;
      const channel = state.channel;
      if (!member || !channel || member.user.bot) continue;
      if (channel.id === guild.afkChannelId) continue;
      if (state.selfMute || state.selfDeaf || state.serverMute || state.serverDeaf) continue;
      const humans = channel.members.filter((m) => !m.user.bot).size;
      if (humans < 2) continue;

      const newLevel = addXp(guild.id, member.id, VOICE_XP);
      if (newLevel) handleLevelUp(member, newLevel, null);
    }
  }
}, 60 * 1000);

// ------------------------------------------------------------
// الويلكم
// ------------------------------------------------------------
const DEFAULT_WELCOME = "نورت سيرفر **{server}** يا {user}! 🎉\nانت العضو رقم **{count}**.";

async function sendWelcome(member) {
  const cfg = guildCfg(member.guild.id);
  if (!cfg.welcomeChannel) return;
  const channel = member.guild.channels.cache.get(cfg.welcomeChannel);
  if (!channel || !channel.isTextBased()) return;

  const text = (cfg.welcomeMessage || DEFAULT_WELCOME)
    .replaceAll("{user}", `${member}`)
    .replaceAll("{server}", member.guild.name)
    .replaceAll("{count}", String(member.guild.memberCount));

  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle("أهلاً بيك! 👋")
    .setDescription(text)
    .setThumbnail(member.user.displayAvatarURL())
    .setTimestamp();

  await channel.send({ content: `${member}`, embeds: [embed] }).catch(console.error);
}

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.user.bot) return;
  const cfg = guildCfg(member.guild.id);

  // نظام الحماية: حساب جديد / ريد (لو اتطرد منكملش)
  if (await protection.screenJoin(member)) return;

  // لو كان مسجون وخرج ودخل تاني، نرجّعه السجن
  if (cfg.jailed?.[member.id] && cfg.jailRole) {
    await member.roles.add(cfg.jailRole, "رجع وهو مسجون").catch(console.error);
    return;
  }

  if (cfg.autoRole) {
    const role = member.guild.roles.cache.get(cfg.autoRole);
    const botMember = member.guild.members.me;
    if (!role) {
      protection.log(member.guild, "الأوتو رول", "الرولة المحددة اتمسحت. حدد رولة جديدة بـ `/autorole set`.", 0xffaa00);
    } else if (!botMember || role.managed || role.position >= botMember.roles.highest.position) {
      protection.log(member.guild, "الأوتو رول", "مقدرتش أدي رولة **" + role.name + "** لـ " + member + " لأن رتبتها أعلى من رتبة البوت.", 0xffaa00);
    } else {
      await member.roles.add(role, "Auto role").catch((err) => {
        console.error(err);
        protection.log(member.guild, "فشل الأوتو رول", member + ": " + err.message, 0xffaa00);
      });
    }
  }
  await sendWelcome(member);
});

// ------------------------------------------------------------
// الفويس (البوت يفضل قاعد في روم صوتي)
// ------------------------------------------------------------
const voiceStarted = new Map(); // guildId -> وقت بداية الاتصال

function connectVoice(guild, channelId) {
  const channel = guild.channels.cache.get(channelId);
  if (!channel || !channel.isVoiceBased()) return false;

  const old = getVoiceConnection(guild.id);
  if (old) old.destroy();

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true,
    selfMute: false,
  });
  voiceStarted.set(guild.id, Date.now());

  connection.on("stateChange", (o, n) => {
    console.log(`Voice: ${o.status} -> ${n.status}`);
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      // لو ديسكورد نقله لروم تاني أو بيعيد الاتصال، نستنى
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5000),
      ]);
    } catch {
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
    }
  });

  connection.on("error", (err) => console.error("Voice error:", err.message));
  return true;
}

// حارس: كل 15 ثانية يتأكد إن البوت في الروم المطلوب ويرجّعه لو خرج
function ensureVoice() {
  for (const guild of client.guilds.cache.values()) {
    const wanted = guildCfg(guild.id).voiceChannel;
    if (!wanted) continue;

    const connection = getVoiceConnection(guild.id);
    const status = connection?.state.status;
    const inChannel = guild.members.me?.voice?.channelId === wanted;

    const connecting =
      status === VoiceConnectionStatus.Signalling || status === VoiceConnectionStatus.Connecting;
    const startedRecently = Date.now() - (voiceStarted.get(guild.id) || 0) < 30000;
    if (connecting && startedRecently) continue; // لسه بيحاول يتصل

    if (!connection || status === VoiceConnectionStatus.Destroyed || !inChannel) {
      console.log("رجّعت البوت للفويس");
      connectVoice(guild, wanted);
    }
  }
}
setInterval(ensureVoice, 15 * 1000);

// ------------------------------------------------------------
// السجن (Jail)
// ------------------------------------------------------------
// بيعمل رولة Jail (لو مش موجودة) ويقفل كل الرومات عليها ما عدا الرومين المحددين
async function setupJail(guild, textChannel, voiceChannel) {
  const cfg = guildCfg(guild.id);
  let role = cfg.jailRole && guild.roles.cache.get(cfg.jailRole);
  if (!role) {
    role = await guild.roles.create({
      name: "Jail",
      color: 0x808080,
      permissions: [],
      reason: "رولة السجن",
    });
  }
  cfg.jailRole = role.id;
  cfg.jailText = textChannel.id;
  cfg.jailVoice = voiceChannel ? voiceChannel.id : null;
  scheduleSave();

  const allowed = new Set([textChannel.id, voiceChannel?.id].filter(Boolean));
  const channels = await guild.channels.fetch();
  let failed = 0;
  for (const channel of channels.values()) {
    if (!channel?.permissionOverwrites) continue;
    try {
      if (allowed.has(channel.id)) {
        await channel.permissionOverwrites.edit(
          role,
          channel.isVoiceBased()
            ? { ViewChannel: true, Connect: true, Speak: true }
            : { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }
        );
      } else {
        await channel.permissionOverwrites.edit(role, { ViewChannel: false });
      }
    } catch {
      failed++;
    }
  }
  return { role, failed };
}

// أي روم جديد يتعمل، رولة السجن ما تشوفوش
client.on(Events.ChannelCreate, async (channel) => {
  if (!channel.guild || !channel.permissionOverwrites) return;
  const role = channel.guild.roles.cache.get(guildCfg(channel.guild.id).jailRole);
  if (role) await channel.permissionOverwrites.edit(role, { ViewChannel: false }).catch(() => {});
});

async function jailMember(guild, member, reason, by) {
  const cfg = guildCfg(guild.id);
  const jailRole = cfg.jailRole && guild.roles.cache.get(cfg.jailRole);
  if (!jailRole || !cfg.jailText) return { error: "السجن لسه متظبطش. استخدم `/jailsetup` الأول." };
  cfg.jailed ||= {};
  if (cfg.jailed[member.id]) return { error: "العضو ده مسجون بالفعل." };
  if (member.id === guild.ownerId || member.id === client.user.id) {
    return { error: "مش ينفع أسجن الحساب ده." };
  }
  if (!member.manageable) {
    return { error: "مش عارف أعدّل رولات العضو ده (تأكد إن رتبة البوت أعلى من رتبته)." };
  }

  // الرولات اللي نقدر نشيلها نحفظها، واللي مش نقدر (Boost أو أعلى من البوت) تفضل
  const botTop = guild.members.me.roles.highest.position;
  const others = member.roles.cache.filter((r) => r.id !== guild.id);
  const removable = others.filter((r) => !r.managed && r.position < botTop);
  const keep = others.filter((r) => !removable.has(r.id));

  await member.roles.set([...keep.keys(), jailRole.id], `سجن: ${reason}`);
  cfg.jailed[member.id] = { roles: [...removable.keys()], reason, by, at: Date.now() };
  scheduleSave();

  if (member.voice.channel) {
    const jailVoice = cfg.jailVoice && guild.channels.cache.get(cfg.jailVoice);
    await (jailVoice ? member.voice.setChannel(jailVoice) : member.voice.disconnect()).catch(() => {});
  }
  guild.channels.cache.get(cfg.jailText)?.send(`🔒 ${member} اتسجن — السبب: ${reason}`).catch(() => {});
  return { ok: true };
}

async function unjailMember(guild, userId) {
  const cfg = guildCfg(guild.id);
  const record = cfg.jailed?.[userId];
  if (!record) return { error: "العضو ده مش مسجون." };

  const member = await guild.members.fetch(userId).catch(() => null);
  if (member) {
    const botTop = guild.members.me.roles.highest.position;
    const current = member.roles.cache
      .filter((r) => r.id !== guild.id && r.id !== cfg.jailRole)
      .map((r) => r.id);
    const restore = record.roles.filter((id) => {
      const r = guild.roles.cache.get(id);
      return r && !r.managed && r.position < botTop;
    });
    await member.roles.set([...new Set([...current, ...restore])], "فك السجن");
  }
  delete cfg.jailed[userId];
  scheduleSave();
  guild.channels.cache.get(cfg.jailText)?.send(`🔓 <@${userId}> اتفك سجنه.`).catch(() => {});
  return { ok: true };
}

// ------------------------------------------------------------
// التذاكر (Tickets)
// ------------------------------------------------------------
const TICKET_TYPES = {
  support: { label: "دعم فني", emoji: "🛠️", desc: "اكتب مشكلتك بالتفصيل، وفريق الدعم هيرد عليك." },
  complaint: { label: "شكوى", emoji: "📢", desc: "اكتب شكواك بالتفصيل (على عضو أو إداري أو موقف حصل)، وهتتراجع بسرية." },
  report: { label: "بلاغ", emoji: "🚨", desc: "اكتب بلاغك مع اسم العضو والدليل (صور أو روابط) لو متاح." },
  suggestion: { label: "اقتراح", emoji: "💡", desc: "اكتب اقتراحك للسيرفر، وفريق الإدارة هيرد عليك." },
  other: { label: "استفسار / أخرى", emoji: "💬", desc: "اكتب استفسارك أو طلبك، وفريق الدعم هيرد عليك قريب." },
};

function ticketPanelPayload(title, description) {
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(title || "🎫 الدعم الفني")
    .setDescription(description || "اضغط على الزرار المناسب لفتح تذكرة، وفريق الدعم هيرد عليك.");
  const row = new ActionRowBuilder().addComponents(
    Object.entries(TICKET_TYPES).map(([key, t]) =>
      new ButtonBuilder()
        .setCustomId(`ticket_open:${key}`)
        .setLabel(t.label)
        .setEmoji(t.emoji)
        .setStyle(ButtonStyle.Primary)
    )
  );
  return { embeds: [embed], components: [row] };
}

async function openTicket(guild, user, typeKey) {
  const t = guildCfg(guild.id).ticket;
  if (!t?.staffRole) return { error: "نظام التذاكر لسه متظبطش. استخدم `/ticket setup`." };
  const type = TICKET_TYPES[typeKey] || TICKET_TYPES.other;

  const existing = guild.channels.cache.find((c) => c.topic === `ticket:${user.id}`);
  if (existing) return { error: `عندك تذكرة مفتوحة بالفعل: ${existing}` };

  const F = PermissionsBitField.Flags;
  const safe = user.username.toLowerCase().replace(/[^a-z0-9]/g, "") || user.id.slice(-4);
  const channel = await guild.channels.create({
    name: `${typeKey in TICKET_TYPES ? typeKey : "other"}-${safe}`.slice(0, 90),
    type: ChannelType.GuildText,
    parent: t.category || undefined,
    topic: `ticket:${user.id}`,
    permissionOverwrites: [
      { id: guild.id, deny: [F.ViewChannel] },
      { id: user.id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory, F.AttachFiles, F.EmbedLinks] },
      { id: t.staffRole, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory, F.AttachFiles, F.ManageMessages] },
      { id: client.user.id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory, F.ManageChannels] },
    ],
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("ticket_close").setLabel("قفل التذكرة").setEmoji("🔒").setStyle(ButtonStyle.Danger)
  );
  const embed = new EmbedBuilder()
    .setColor(EMBED_COLOR)
    .setTitle(`${type.emoji} ${type.label}`)
    .setDescription(type.desc);
  await channel.send({ content: `${user} <@&${t.staffRole}>`, embeds: [embed], components: [row] });
  const inbox = t.log && guild.channels.cache.get(t.log);
  if (inbox) {
    inbox.send("🎫 تذكرة جديدة (" + type.emoji + " " + type.label + ") من " + user + " — " + channel).catch(() => {});
  }
  return { channel };
}

async function closeTicket(channel, closerTag) {
  const t = guildCfg(channel.guild.id).ticket;
  const logChannel = t?.log && channel.guild.channels.cache.get(t.log);
  if (logChannel) {
    const msgs = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (msgs) {
      const text =
        [...msgs.values()]
          .reverse()
          .map((m) => `[${m.createdAt.toISOString()}] ${m.author.tag}: ${m.content}${m.attachments.size ? " [مرفقات]" : ""}`)
          .join("\n") || "(فاضية)";
      await logChannel
        .send({
          content: `🗂️ تذكرة **${channel.name}** اتقفلت بواسطة ${closerTag}`,
          files: [new AttachmentBuilder(Buffer.from(text, "utf8"), { name: `${channel.name}.txt` })],
        })
        .catch(console.error);
    }
  }
  setTimeout(() => channel.delete("تم قفل التذكرة").catch(console.error), 5000);
}

// ------------------------------------------------------------
// الصلاحيات
// ------------------------------------------------------------
function getPerms(message) {
  const isOwner = message.author.id === ownerID;
  const perms = message.member?.permissions;
  const has = (flag) => isOwner || !!perms?.has(flag);
  return {
    isOwner,
    canGiveRoles: has(PermissionsBitField.Flags.ManageRoles),
    canClearChat: has(PermissionsBitField.Flags.ManageMessages),
    canTimeout: has(PermissionsBitField.Flags.ModerateMembers),
    canBan: has(PermissionsBitField.Flags.BanMembers),
    canConfig: has(PermissionsBitField.Flags.ManageGuild),
  };
}

// ------------------------------------------------------------
// الأوامر
// ------------------------------------------------------------
const commands = {
  // ---------- عام ----------
  async help(message) {
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`${BOT_NAME} — الأوامر`)
      .addFields(
        {
          name: "⭐ الليفلات (للكل)",
          value: "`!rank [@member]` — مستواك\n`!top` — أعلى 10 أعضاء",
        },
        {
          name: "🛡️ الإدارة",
          value:
            "`!role @member @role` — إعطاء رولة\n" +
            "`!clear 20` — مسح رسائل\n" +
            "`!timeout @member 10m [سبب]` — تايم أوت\n" +
            "`!untimeout @member` — فك التايم أوت\n" +
            "`!ban @member [سبب]` — حظر\n" +
            "`!status` — حالة البوت",
        },
        {
          name: "⚙️ الإعدادات (Manage Server)",
          value:
            "`!setwelcome #channel` — روم الويلكم\n" +
            "`!welcomemsg نص` — رسالة الويلكم (`{user}` `{server}` `{count}`)\n" +
            "`!welcomeoff` — إيقاف الويلكم\n" +
            "`!testwelcome` — تجربة الويلكم\n" +
            "`!autorole @role` / `!autorole off` — رولة تلقائية للأعضاء الجدد\n" +
            "`!levelrole 5 @role` — رولة عند ليفل معين\n" +
            "`!removelevelrole 5` — حذف رولة ليفل\n" +
            "`!join` / `!leave` — البوت يدخل/يطلع من الفويس",
        },
        {
          name: "🔒 السجن والتذاكر",
          value:
            "`!jail @member [سبب]` — سجن عضو\n" +
            "`!unjail @member` — فك السجن\n" +
            "`!jailsetup #روم-السجن [#روم-صوتي]` — ظبط السجن\n" +
            "التذاكر بتتظبط من `/ticket setup` و`/ticket panel`",
        },
        {
          name: "👑 الأونر فقط",
          value: "`!antilink` — تشغيل/إيقاف حماية الروابط\n`!antispam` — تشغيل/إيقاف حماية السبام",
        }
      );
    return message.reply({ embeds: [embed] });
  },

  async status(message, args, p) {
    if (!p.canGiveRoles) {
      return message.reply("هذا الأمر مخصص للأونر أو أصحاب صلاحية إدارة الرولات.");
    }
    const uptime = Math.floor(process.uptime() / 60);
    return message.reply(
      `${BOT_NAME} شغال وجاهز ✅\nالبنج: **${client.ws.ping}ms** | شغال من: **${uptime}** دقيقة`
    );
  },

  // ---------- إدارة ----------
  async role(message, args, p) {
    if (!p.canGiveRoles) {
      return message.reply("إعطاء الرولات مخصص للأونر أو اللي معاه صلاحية Manage Roles.");
    }
    const member = message.mentions.members.first();
    const role = message.mentions.roles.first();
    if (!member || !role) {
      return message.reply("اكتب الأمر صح كده: `!role @member @role`");
    }

    const botMember = message.guild.members.me;
    if (botMember && role.position >= botMember.roles.highest.position) {
      return message.reply("مش عارف أدي الرولة دي لأن رتبتها أعلى من أو تساوي رتبة البوت.");
    }
    // نمنع حد يدي رولة أعلى من رتبته (إلا الأونر)
    if (!p.isOwner && role.position >= message.member.roles.highest.position) {
      return message.reply("مش تقدر تدي رولة رتبتها أعلى من أو تساوي رتبتك.");
    }

    try {
      await member.roles.add(role);
      return message.reply(`تم إعطاء رولة ${role.name} للعضو ${member.user.tag}`);
    } catch (err) {
      console.error(err);
      return message.reply("حصل خطأ أثناء إعطاء الرولة.");
    }
  },

  async clear(message, args, p) {
    if (!p.canClearChat) {
      return message.reply("مسح الشات مخصص للأونر أو أصحاب صلاحية Manage Messages.");
    }
    const amount = parseInt(args[0], 10);
    if (!amount || isNaN(amount) || amount < 1 || amount > 100) {
      return message.reply("اكتب عدد الرسايل صح من 1 إلى 100، مثلاً: `!clear 20`");
    }

    try {
      const fetched = await message.channel.messages.fetch({ limit: amount + 1 });
      const deleted = await message.channel.bulkDelete(fetched, true);
      const replyMsg = await message.channel.send(
        `تم مسح **${Math.max(0, deleted.size - 1)}** رسالة.`
      );
      setTimeout(() => replyMsg.delete().catch(() => {}), 4000);
    } catch (err) {
      console.error(err);
      return message.reply(
        "حصل خطأ أثناء مسح الرسايل (تأكد إن البوت معاه Manage Messages وإن الرسايل مش أقدم من 14 يوم)."
      );
    }
  },

  async timeout(message, args, p) {
    if (!p.canTimeout) {
      return message.reply("إعطاء التايم أوت مخصص للأونر أو أصحاب صلاحية Moderate Members.");
    }
    const member = message.mentions.members.first();
    const durationStr = args[1];
    const reason = args.slice(2).join(" ") || `تايم أوت بواسطة ${BOT_NAME}`;

    if (!member || !durationStr) {
      return message.reply(
        "اكتب الأمر صح كده: `!timeout @member 10m [السبب]` (مثال: `30s` أو `10m` أو `2h` أو `1d`)"
      );
    }
    const match = durationStr.match(/^(\d+)([smhd])$/i);
    if (!match) {
      return message.reply(
        "صيغة المدة غلط. استخدم `s` للثواني، `m` للدقائق، `h` للساعات، أو `d` للأيام، مثلاً: `10m`"
      );
    }

    const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
    const durationMs = parseInt(match[1], 10) * multipliers[match[2].toLowerCase()];
    const maxTimeoutMs = 28 * 24 * 60 * 60 * 1000; // حد ديسكورد
    if (durationMs <= 0 || durationMs > maxTimeoutMs) {
      return message.reply("مدة التايم أوت لازم تكون أكبر من 0 ومش أكتر من 28 يوم.");
    }
    if (!member.moderatable) {
      return message.reply("مش عارف أدي العضو ده تايم أوت (تأكد إن رتبة البوت أعلى من رتبته).");
    }

    try {
      await member.timeout(durationMs, reason);
      return message.reply(
        `تم إعطاء تايم أوت للعضو **${member.user.tag}** لمدة **${durationStr}** — السبب: ${reason}`
      );
    } catch (err) {
      console.error(err);
      return message.reply("حصل خطأ أثناء تنفيذ التايم أوت.");
    }
  },

  async untimeout(message, args, p) {
    if (!p.canTimeout) {
      return message.reply("فك التايم أوت مخصص للأونر أو أصحاب صلاحية Moderate Members.");
    }
    const member = message.mentions.members.first();
    if (!member) return message.reply("اكتب الأمر صح كده: `!untimeout @member`");
    if (!member.moderatable) return message.reply("مش عارف أعدّل على العضو ده.");

    try {
      await member.timeout(null);
      return message.reply(`تم فك التايم أوت عن **${member.user.tag}**.`);
    } catch (err) {
      console.error(err);
      return message.reply("حصل خطأ أثناء فك التايم أوت.");
    }
  },

  async ban(message, args, p) {
    if (!p.canBan) {
      return message.reply("أمر البان مخصص للأونر أو أصحاب صلاحية Ban Members.");
    }
    const member = message.mentions.members.first();
    const reason = args.slice(1).join(" ") || `بان بواسطة ${BOT_NAME}`;

    if (!member) return message.reply("اكتب الأمر صح كده: `!ban @member [السبب]`");
    if (member.id === message.guild.ownerId || member.id === client.user.id) {
      return message.reply("مش ينفع أعمل بان للحساب ده.");
    }
    if (!member.bannable) {
      return message.reply(
        "مش عارف أعمل بان للعضو ده (تأكد إن البوت معاه صلاحية Ban Members ورتبته أعلى من رتبة العضو)."
      );
    }

    try {
      await member.ban({ reason });
      return message.reply(`تم حظر (Ban) العضو **${member.user.tag}** — السبب: ${reason}`);
    } catch (err) {
      console.error(err);
      return message.reply("حصل خطأ أثناء تنفيذ البان.");
    }
  },

  // ---------- السجن ----------
  async jail(message, args, p) {
    if (!p.canTimeout) return message.reply("السجن مخصص للأونر أو أصحاب صلاحية Moderate Members.");
    const member = message.mentions.members.first();
    const reason = args.slice(1).join(" ") || "من غير سبب";
    if (!member) return message.reply("اكتب الأمر صح كده: `!jail @member [السبب]`");
    const r = await jailMember(message.guild, member, reason, message.author.tag);
    return message.reply(r.error || `🔒 تم سجن ${member} — السبب: ${reason}`);
  },

  async unjail(message, args, p) {
    if (!p.canTimeout) return message.reply("فك السجن مخصص للأونر أو أصحاب صلاحية Moderate Members.");
    const user = message.mentions.users.first();
    if (!user) return message.reply("اكتب الأمر صح كده: `!unjail @member`");
    const r = await unjailMember(message.guild, user.id);
    return message.reply(r.error || `🔓 تم فك السجن عن ${user}`);
  },

  async jailsetup(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const chans = [...message.mentions.channels.values()];
    const text = chans.find((c) => !c.isVoiceBased());
    const voice = chans.find((c) => c.isVoiceBased());
    if (!text) return message.reply("اكتب الأمر صح كده: `!jailsetup #روم-السجن [#روم-صوتي]`");

    const waiting = await message.reply("⏳ بظبط السجن، ممكن ياخد شوية...");
    const { role, failed } = await setupJail(message.guild, text, voice);
    return waiting.edit(
      `✅ السجن جاهز. رولة **${role.name}** تشوف ${text}${voice ? ` و ${voice}` : ""} بس.` +
        (failed ? `\n⚠️ ${failed} روم معرفتش أعدّل صلاحياته (تأكد إن البوت معاه Manage Channels).` : "")
    );
  },

  // ---------- تحكم الأونر ----------
  async antilink(message, args, p) {
    if (!p.isOwner) return message.reply("التحكم في إعدادات البوت مخصص للأونر فقط.");
    antiLinkEnabled = !antiLinkEnabled;
    return message.reply(`حماية الروابط الآن: ${antiLinkEnabled ? "مفعلة" : "مقفولة"}`);
  },

  async antispam(message, args, p) {
    if (!p.isOwner) return message.reply("التحكم في إعدادات البوت مخصص للأونر فقط.");
    antiSpamEnabled = !antiSpamEnabled;
    return message.reply(`حماية السبام الآن: ${antiSpamEnabled ? "مفعلة" : "مقفولة"}`);
  },

  // ---------- الويلكم ----------
  async setwelcome(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const channel = message.mentions.channels.first();
    if (!channel || !channel.isTextBased()) {
      return message.reply("اكتب الأمر صح كده: `!setwelcome #channel`");
    }
    guildCfg(message.guild.id).welcomeChannel = channel.id;
    scheduleSave();
    return message.reply(`تم تحديد روم الويلكم: ${channel}`);
  },

  async welcomemsg(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const text = args.join(" ");
    if (!text) {
      return message.reply(
        "اكتب الرسالة بعد الأمر. تقدر تستخدم `{user}` و `{server}` و `{count}`.\nمثال: `!welcomemsg نورتنا يا {user} في {server}!`"
      );
    }
    guildCfg(message.guild.id).welcomeMessage = text;
    scheduleSave();
    return message.reply("تم حفظ رسالة الويلكم. جرّبها بـ `!testwelcome`");
  },

  async welcomeoff(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    guildCfg(message.guild.id).welcomeChannel = null;
    scheduleSave();
    return message.reply("تم إيقاف الويلكم.");
  },

  async testwelcome(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    if (!guildCfg(message.guild.id).welcomeChannel) {
      return message.reply("لسه ما حددتش روم الويلكم. استخدم `!setwelcome #channel`");
    }
    await sendWelcome(message.member);
    return message.reply("اتبعتت رسالة تجريبية في روم الويلكم.");
  },

  async autorole(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const cfg = guildCfg(message.guild.id);

    if (args[0] && args[0].toLowerCase() === "off") {
      cfg.autoRole = null;
      scheduleSave();
      return message.reply("تم إيقاف الرولة التلقائية.");
    }
    const role = message.mentions.roles.first();
    if (!role) return message.reply("اكتب الأمر صح كده: `!autorole @role` أو `!autorole off`");

    const botMember = message.guild.members.me;
    if (botMember && role.position >= botMember.roles.highest.position) {
      return message.reply("رتبة الرولة دي أعلى من أو تساوي رتبة البوت.");
    }
    cfg.autoRole = role.id;
    scheduleSave();
    return message.reply(`أي عضو جديد هياخد رولة **${role.name}** تلقائي.`);
  },

  // ---------- الليفلات ----------
  async rank(message) {
    const target = message.mentions.members.first() || message.member;
    const user = levels[message.guild.id]?.[target.id] || { xp: 0, level: 0 };
    const need = xpForLevel(user.level);

    const sorted = Object.entries(levels[message.guild.id] || {}).sort(
      (a, b) => totalXp(b[1]) - totalXp(a[1])
    );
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
    return message.reply({ embeds: [embed] });
  },

  async top(message) {
    const sorted = Object.entries(levels[message.guild.id] || {})
      .sort((a, b) => totalXp(b[1]) - totalXp(a[1]))
      .slice(0, 10);

    if (!sorted.length) return message.reply("لسه مفيش حد عنده XP.");

    const medals = ["🥇", "🥈", "🥉"];
    const lines = sorted.map(
      ([id, u], i) => `${medals[i] || `**${i + 1}.**`} <@${id}> — ليفل **${u.level}** (${totalXp(u)} XP)`
    );
    const embed = new EmbedBuilder()
      .setColor(EMBED_COLOR)
      .setTitle(`🏆 أعلى أعضاء ${message.guild.name}`)
      .setDescription(lines.join("\n"));
    return message.reply({ embeds: [embed] });
  },

  async levelrole(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const level = parseInt(args[0], 10);
    const role = message.mentions.roles.first();
    if (!level || level < 1 || !role) {
      return message.reply("اكتب الأمر صح كده: `!levelrole 5 @role`");
    }
    guildCfg(message.guild.id).levelRoles[level] = role.id;
    scheduleSave();
    return message.reply(`أي عضو يوصل ليفل **${level}** هياخد رولة **${role.name}**.`);
  },

  async removelevelrole(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const level = parseInt(args[0], 10);
    const cfg = guildCfg(message.guild.id);
    if (!level || !cfg.levelRoles[level]) {
      return message.reply("مفيش رولة متسجلة للليفل ده. مثال: `!removelevelrole 5`");
    }
    delete cfg.levelRoles[level];
    scheduleSave();
    return message.reply(`تم حذف رولة الليفل **${level}**.`);
  },

  // ---------- الفويس ----------
  async join(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    const channel = message.member.voice.channel;
    if (!channel) return message.reply("ادخل روم صوتي الأول وبعدين اكتب `!join`.");

    guildCfg(message.guild.id).voiceChannel = channel.id;
    scheduleSave();
    if (!connectVoice(message.guild, channel.id)) {
      return message.reply("معرفتش أدخل الروم ده.");
    }
    return message.reply(`دخلت **${channel.name}** وهفضل فيه 🔊`);
  },

  async leave(message, args, p) {
    if (!p.canConfig) return message.reply("الأمر ده لأصحاب صلاحية Manage Server.");
    guildCfg(message.guild.id).voiceChannel = null; // الأول نلغي إعادة الاتصال
    scheduleSave();
    const connection = getVoiceConnection(message.guild.id);
    if (!connection) return message.reply("أنا مش في أي روم صوتي.");
    connection.destroy();
    return message.reply("خرجت من الروم الصوتي.");
  },
};

// ------------------------------------------------------------
// الأحداث
// ------------------------------------------------------------
client.once(Events.ClientReady, () => {
  console.log(`${BOT_NAME} شغال كـ ${client.user.tag}`);
  ensureVoice(); // يرجع للفويس بعد أي ريستارت
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild || !message.member) return;
  const perms = getPerms(message);

  // 1) الأوامر
  if (message.content.startsWith(PREFIX)) {
    const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
    const cmd = (args.shift() || "").toLowerCase();

    if (Object.hasOwn(commands, cmd)) {
      try {
        const denied = await protection.guardMessage(message, cmd);
        if (denied) return message.reply(denied);
        await commands[cmd](message, args, perms);
      } catch (err) {
        console.error(err);
        message.reply("حصل خطأ غير متوقع.").catch(() => {});
      }
      return;
    }
  }

  // 1.5) نظام الحماية الكامل (كلمات ممنوعة / منشن جماعي / كابيتال)
  if (await protection.screenMessage(message)) return;

  // 2) حماية الأعضاء العاديين (الأونر وأصحاب Manage Roles مستثنون)
  if (!perms.canGiveRoles) {
    // حماية الروابط
    if (antiLinkEnabled && LINK_REGEX.test(message.content)) {
      try {
        await message.delete();
        const warnMsg = await message.channel.send(`${message.author} ممنوع إرسال الروابط هنا.`);
        setTimeout(() => warnMsg.delete().catch(() => {}), 4000);
      } catch (err) {
        console.error(err);
      }
      return;
    }

    // حماية السبام
    if (antiSpamEnabled) {
      const now = Date.now();
      const recent = (spamTracker.get(message.author.id) || []).filter((t) => now - t < SPAM_WINDOW);
      recent.push(now);
      spamTracker.set(message.author.id, recent);

      if (recent.length >= SPAM_LIMIT) {
        spamTracker.delete(message.author.id);
        try {
          if (message.member.moderatable) {
            await message.member.timeout(TIMEOUT_DURATION, `Spam detected by ${BOT_NAME}`);
          }
          const spamMsg = await message.channel.send(`${message.author} تم إعطاؤك تايم أوت بسبب السبام.`);
          setTimeout(() => spamMsg.delete().catch(() => {}), 5000);
        } catch (err) {
          console.error(err);
        }
        return;
      }
    }
  }

  // 3) XP على الرسائل العادية (الكل بما فيهم الإدارة)
  const key = `${message.guild.id}-${message.author.id}`;
  const now = Date.now();
  if (now - (xpCooldown.get(key) || 0) < XP_COOLDOWN) return;
  xpCooldown.set(key, now);

  const gained = Math.floor(Math.random() * (XP_MAX - XP_MIN + 1)) + XP_MIN;
  const newLevel = addXp(message.guild.id, message.author.id, gained);
  if (newLevel) await handleLevelUp(message.member, newLevel, message.channel);
});

// أوامر السلاش (/) — موجودة في ملف slash.js
const protection = require("./protection")({ client, ownerID, guildCfg, scheduleSave, EMBED_COLOR, BOT_NAME });
require("./slash")({
  extraCommands: protection.commands,
  extraHandlers: protection.handlers,
  guard: protection.guardInteraction,
  client,
  ownerID,
  guildCfg,
  scheduleSave,
  sendWelcome,
  connectVoice,
  getLevels: () => levels,
  xpForLevel,
  totalXp,
  EMBED_COLOR,
  BOT_NAME,
  jailMember,
  unjailMember,
  setupJail,
  openTicket,
  closeTicket,
  ticketPanelPayload,
  toggleAntiLink: () => (antiLinkEnabled = !antiLinkEnabled),
  toggleAntiSpam: () => (antiSpamEnabled = !antiSpamEnabled),
});

client.login(botToken);