// ============================================================
//  patch2.js — بيربط نسخة الحماية الجديدة بـ index.js و slash.js
//  الاستخدام (بعد ما تستبدل protection.js):  node patch2.js
// ============================================================
const fs = require("fs");

function patchFile(file, edits) {
  let s = fs.readFileSync(file, "utf8");
  const crlf = s.includes("\r\n");
  s = s.replace(/\r\n/g, "\n");
  let changed = 0;

  for (const { find, replace, done } of edits) {
    if (s.includes(done)) {
      console.log("↷ " + file + ": التعديل ده متعمل قبل كده (" + done + ")");
      continue;
    }
    if (s.split(find).length !== 2) {
      console.error("✖ " + file + ": مش لاقي المكان ده بالظبط:\n" + find + "\nتأكد إنك شغّلت patch.js الأول وإن الملف هو آخر نسخة.");
      process.exit(1);
    }
    s = s.replace(find, () => replace);
    changed++;
  }

  if (changed) {
    fs.copyFileSync(file, file + ".bak2"); // نسخة احتياطية
    fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s, "utf8");
  }
  console.log("✔ " + file + ": " + changed + " تعديل");
}

const lines = (...l) => l.join("\n");

// ---------------------------------------------------------------
// index.js
// ---------------------------------------------------------------
patchFile("index.js", [
  // انتنت الباند
  {
    done: "GatewayIntentBits.GuildModeration",
    find: "    GatewayIntentBits.GuildVoiceStates, // للفويس واللفلات في الفويس",
    replace: lines(
      "    GatewayIntentBits.GuildVoiceStates, // للفويس واللفلات في الفويس",
      "    GatewayIntentBits.GuildModeration, // لمراقبة الباند (الحماية)"
    ),
  },
  // الأوتو رول: بيتأكد ويبلّغ في لوج الحماية لو مقدرش يدي الرولة
  {
    done: "فشل الأوتو رول",
    find: lines(
      "  if (cfg.autoRole) {",
      "    const role = member.guild.roles.cache.get(cfg.autoRole);",
      "    const botMember = member.guild.members.me;",
      "    if (role && botMember && role.position < botMember.roles.highest.position) {",
      '      await member.roles.add(role, "Auto role").catch(console.error);',
      "    }",
      "  }"
    ),
    replace: lines(
      "  if (cfg.autoRole) {",
      "    const role = member.guild.roles.cache.get(cfg.autoRole);",
      "    const botMember = member.guild.members.me;",
      "    if (!role) {",
      '      protection.log(member.guild, "الأوتو رول", "الرولة المحددة اتمسحت. حدد رولة جديدة بـ `/autorole set`.", 0xffaa00);',
      "    } else if (!botMember || role.managed || role.position >= botMember.roles.highest.position) {",
      '      protection.log(member.guild, "الأوتو رول", "مقدرتش أدي رولة **" + role.name + "** لـ " + member + " لأن رتبتها أعلى من رتبة البوت.", 0xffaa00);',
      "    } else {",
      '      await member.roles.add(role, "Auto role").catch((err) => {',
      "        console.error(err);",
      '        protection.log(member.guild, "فشل الأوتو رول", member + ": " + err.message, 0xffaa00);',
      "      });",
      "    }",
      "  }"
    ),
  },
  // فحص الدخول (حساب جديد / ريد) قبل الويلكم والأوتو رول
  {
    done: "protection.screenJoin",
    find: "  // لو كان مسجون وخرج ودخل تاني، نرجّعه السجن",
    replace: lines(
      "  // نظام الحماية: حساب جديد / ريد (لو اتطرد منكملش)",
      "  if (await protection.screenJoin(member)) return;",
      "",
      "  // لو كان مسجون وخرج ودخل تاني، نرجّعه السجن"
    ),
  },
  // فحص الرسائل (كلمات ممنوعة / منشن / كابيتال)
  {
    done: "protection.screenMessage",
    find: "  // 2) حماية الأعضاء العاديين (الأونر وأصحاب Manage Roles مستثنون)",
    replace: lines(
      "  // 1.5) نظام الحماية الكامل (كلمات ممنوعة / منشن جماعي / كابيتال)",
      "  if (await protection.screenMessage(message)) return;",
      "",
      "  // 2) حماية الأعضاء العاديين (الأونر وأصحاب Manage Roles مستثنون)"
    ),
  },
  // قاعدة الرتب على أوامر ! (مين يقدر ينفذ على مين)
  {
    done: "protection.guardMessage",
    find: "        await commands[cmd](message, args, perms);",
    replace: lines(
      "        const denied = await protection.guardMessage(message, cmd);",
      "        if (denied) return message.reply(denied);",
      "        await commands[cmd](message, args, perms);"
    ),
  },
  // قاعدة الرتب على أوامر السلاش
  {
    done: "protection.guardInteraction",
    find: "  extraHandlers: protection.handlers,",
    replace: lines("  extraHandlers: protection.handlers,", "  guard: protection.guardInteraction,"),
  },
]);

// ---------------------------------------------------------------
// slash.js
// ---------------------------------------------------------------
patchFile("slash.js", [
  {
    done: "ctx.guard",
    find: "      await handler(i);",
    replace: lines(
      "      const denied = ctx.guard ? await ctx.guard(i) : null;",
      "      if (denied) return reply(i, denied);",
      "      await handler(i);"
    ),
  },
]);

console.log("\nخلصنا ✅ — شغّل البوت (node index.js) وجرّب /protect status و /autorole status");