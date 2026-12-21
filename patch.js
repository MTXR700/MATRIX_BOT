// ============================================================
//  patch.js — بيعدّل index.js و slash.js لوحده (شغّله مرة واحدة)
//  الاستخدام:  node patch.js
// ============================================================
const fs = require("fs");

function patchFile(file, edits) {
  let s = fs.readFileSync(file, "utf8");
  const crlf = s.includes("\r\n");
  s = s.replace(/\r\n/g, "\n");
  let changed = 0;

  for (const { find, replace, done } of edits) {
    if (s.includes(done)) {
      console.log(`↷ ${file}: التعديل ده متعمل قبل كده (${done})`);
      continue;
    }
    if (s.split(find).length !== 2) {
      console.error(`✖ ${file}: مش لاقي المكان ده بالظبط:\n${find}\nتأكد إن الملف هو آخر نسخة بعتها لك.`);
      process.exit(1);
    }
    s = s.replace(find, () => replace);
    changed++;
  }

  if (changed) {
    fs.copyFileSync(file, file + ".bak"); // نسخة احتياطية
    fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s, "utf8");
  }
  console.log(`✔ ${file}: ${changed} تعديل`);
}

// ---------------------------------------------------------------
// index.js
// ---------------------------------------------------------------
patchFile("index.js", [
  // أنواع التذاكر: دعم + شكوى + بلاغ + اقتراح + استفسار
  {
    done: "complaint: {",
    find: `  support: { label: "دعم فني", emoji: "🛠️" },`,
    replace:
      `  support: { label: "دعم فني", emoji: "🛠️", desc: "اكتب مشكلتك بالتفصيل، وفريق الدعم هيرد عليك." },\n` +
      `  complaint: { label: "شكوى", emoji: "📢", desc: "اكتب شكواك بالتفصيل (على عضو أو إداري أو موقف حصل)، وهتتراجع بسرية." },`,
  },
  {
    done: "suggestion: {",
    find: `  report: { label: "بلاغ", emoji: "🚨" },`,
    replace:
      `  report: { label: "بلاغ", emoji: "🚨", desc: "اكتب بلاغك مع اسم العضو والدليل (صور أو روابط) لو متاح." },\n` +
      `  suggestion: { label: "اقتراح", emoji: "💡", desc: "اكتب اقتراحك للسيرفر، وفريق الإدارة هيرد عليك." },`,
  },
  {
    done: `emoji: "💬", desc:`,
    find: `  other: { label: "استفسار / أخرى", emoji: "💬" },`,
    replace: `  other: { label: "استفسار / أخرى", emoji: "💬", desc: "اكتب استفسارك أو طلبك، وفريق الدعم هيرد عليك قريب." },`,
  },
  // رسالة الرد التلقائي حسب نوع التذكرة
  {
    done: ".setDescription(type.desc);",
    find: `    .setDescription("اكتب مشكلتك أو طلبك بالتفصيل، وفريق الدعم هيرد عليك قريب.");`,
    replace: `    .setDescription(type.desc);`,
  },
  // إشعار لفريق الدعم في روم التذاكر (نفس روم اللوج المحدد في /ticket setup)
  {
    done: "تذكرة جديدة (",
    find: `  return { channel };`,
    replace:
      `  const inbox = t.log && guild.channels.cache.get(t.log);\n` +
      `  if (inbox) {\n` +
      `    inbox.send("🎫 تذكرة جديدة (" + type.emoji + " " + type.label + ") من " + user + " — " + channel).catch(() => {});\n` +
      `  }\n` +
      `  return { channel };`,
  },
  // تحميل نظام الحماية وربطه بالسلاش
  {
    done: `require("./protection")`,
    find: `require("./slash")({`,
    replace:
      `const protection = require("./protection")({ client, ownerID, guildCfg, scheduleSave, EMBED_COLOR, BOT_NAME });\n` +
      `require("./slash")({\n` +
      `  extraCommands: protection.commands,\n` +
      `  extraHandlers: protection.handlers,`,
  },
]);

// ---------------------------------------------------------------
// slash.js
// ---------------------------------------------------------------
patchFile("slash.js", [
  {
    done: "ctx.extraCommands",
    find: `  const commandData = [`,
    replace: `  const commandData = [\n    ...(ctx.extraCommands || []),`,
  },
  {
    done: "ctx.extraHandlers",
    find: `  const handlers = {`,
    replace: `  const handlers = {\n    ...(ctx.extraHandlers || {}),`,
  },
]);

console.log("\nخلصنا ✅ — دلوقتي شغّل البوت (node index.js) وجرّب /protect status");