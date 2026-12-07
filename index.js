require("dotenv").config();
const { Client, GatewayIntentBits, PermissionsBitField } = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const ownerID = process.env.OWNER_ID;
const botToken = process.env.BOT_TOKEN;

// إعدادات السبام: 5 رسائل خلال 6 ثواني
const spamTracker = new Map();
const SPAM_LIMIT = 5;
const SPAM_WINDOW = 6000;
const TIMEOUT_DURATION = 60 * 1000;

// إعدادات الحماية (تتحكم فيها إنت كـ Owner)
let antiLinkEnabled = true;
let antiSpamEnabled = true;

client.once("clientReady", () => {
  console.log("Matrix Bot");
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  const isOwner = message.author.id === ownerID;
  const hasManageRoles = message.member?.permissions.has(PermissionsBitField.Flags.ManageRoles);
  const canGiveRoles = isOwner || hasManageRoles;

  // 1. أمر الحالة: للأونر أو اللي معاه Manage Roles
  if (message.content === "!status") {
    if (!canGiveRoles) {
      return message.reply("هذا الأمر مخصص للأونر أو أصحاب صلاحية إدارة الرولات.");
    }
    return message.reply("Matrix Bot شغال وجاهز.");
  }

  // 2. أمر إعطاء رولة: متاح للأونر أو أي رتبة فيها Manage Roles (!role @member @role)
  if (message.content.startsWith("!role")) {
    if (!canGiveRoles) {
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

    try {
      await member.roles.add(role);
      return message.reply(`تم إعطاء رولة ${role.name} للعضو ${member.user.tag}`);
    } catch (err) {
      console.error(err);
      return message.reply("حصل خطأ أثناء إعطاء الرولة.");
    }
  }

  // 3. أوامر التحكم الكامل في إعدادات البوت: للأونر فقط
  if (message.content === "!antilink") {
    if (!isOwner) {
      return message.reply("التحكم في إعدادات البوت مخصص للأونر فقط.");
    }
    antiLinkEnabled = !antiLinkEnabled;
    return message.reply(`حماية الروابط الآن: ${antiLinkEnabled ? "مفعلة" : "مقفولة"}`);
  }

  if (message.content === "!antispam") {
    if (!isOwner) {
      return message.reply("التحكم في إعدادات البوت مخصص للأونر فقط.");
    }
    antiSpamEnabled = !antiSpamEnabled;
    return message.reply(`حماية السبام الآن: ${antiSpamEnabled ? "مفعلة" : "مقفولة"}`);
  }

  // من هنا لتحت: حماية الأعضاء العاديين (الأونر وأصحاب Manage Roles مستثنون)
  if (canGiveRoles) return;

  // 4. حماية الروابط (Anti-Link)
  if (antiLinkEnabled) {
    const linkRegex = /(https?:\/\/[^\s]+|discord\.gg\/[^\s]+|discordapp\.com\/invite\/[^\s]+)/i;
    if (linkRegex.test(message.content)) {
      try {
        await message.delete();
        const warnMsg = await message.channel.send(`${message.author} ممنوع إرسال الروابط هنا.`);
        setTimeout(() => warnMsg.delete().catch(() => {}), 4000);
      } catch (err) {
        console.error(err);
      }
      return;
    }
  }

  // 5. حماية السبام (Anti-Spam)
  if (antiSpamEnabled) {
    const now = Date.now();
    const userTimestamps = spamTracker.get(message.author.id) || [];
    const recentMessages = userTimestamps.filter((time) => now - time < SPAM_WINDOW);
    recentMessages.push(now);
    spamTracker.set(message.author.id, recentMessages);

    if (recentMessages.length >= SPAM_LIMIT) {
      spamTracker.delete(message.author.id);
      try {
        if (message.member && message.member.moderatable) {
          await message.member.timeout(TIMEOUT_DURATION, "Spam detected by Matrix Bot");
        }
        const spamMsg = await message.channel.send(`${message.author} تم إعطاؤك تايم أوت بسبب السبام.`);
        setTimeout(() => spamMsg.delete().catch(() => {}), 5000);
      } catch (err) {
        console.error(err);
      }
    }
  }
});

client.login(botToken);