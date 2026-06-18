/**
 * AHYPAR Discord Bot — Complete Single File
 * 
 * Required environment variables (set in Replit Secrets):
 *   DISCORD_BOT_TOKEN       — Bot token from Discord Developer Portal
 *   DISCORD_CLIENT_ID       — Application ID from Discord Developer Portal
 *   DISCORD_GUILD_ID        — Your Discord server ID
 *   FIREBASE_SERVICE_ACCOUNT — Full JSON from Firebase → Project Settings → Service Accounts
 *   FIREBASE_DATABASE_URL   — Your Realtime Database URL (e.g. https://ayhapar-adm-default-rtdb.firebaseio.com)
 * 
 * Run with: node bot-complete.mjs
 * Install:  npm install discord.js firebase-admin
 */

import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
} from "discord.js";

import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getDatabase } from "firebase-admin/database";

// ─── Constants ────────────────────────────────────────────────────────────────
const ALLOWED_ROLE_ID = "1504777894478483476";
const OWNER_USER_ID   = "1393216433709908051";
const EPHEMERAL_CMDS  = new Set(["codelastmgr", "passcode"]);

// ─── Firebase Setup ───────────────────────────────────────────────────────────
function initFirebase() {
  const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  const databaseURL        = process.env.FIREBASE_DATABASE_URL;

  if (!serviceAccountEnv) throw new Error("Missing: FIREBASE_SERVICE_ACCOUNT");
  if (!databaseURL)        throw new Error("Missing: FIREBASE_DATABASE_URL");

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(serviceAccountEnv);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT must be valid JSON (copy the entire .json file contents)");
  }

  // Fix: private_key sometimes gets \n escaped instead of real newlines when pasted
  if (serviceAccount.private_key && !serviceAccount.private_key.includes("\n")) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
  }

  if (!serviceAccount.private_key || !serviceAccount.client_email) {
    throw new Error(`Service account JSON is missing fields. Found: ${Object.keys(serviceAccount).join(", ")}`);
  }

  if (getApps().length === 0) {
    initializeApp({ credential: cert(serviceAccount), databaseURL });
    console.log(`[Firebase] Connected — project: ${serviceAccount.project_id}`);
  }
}

function getRtdb() {
  return getDatabase();
}

// ─── DB Helpers ───────────────────────────────────────────────────────────────
async function rtGet(path) {
  const snap = await getRtdb().ref(path).once("value");
  return snap.exists() ? snap.val() : null;
}

async function rtPush(path, data) {
  await getRtdb().ref(path).push(data);
}

async function rtSet(path, data) {
  await getRtdb().ref(path).set(data);
}

async function rtUpdate(path, data) {
  await getRtdb().ref(path).update(data);
}

async function addLog(icon, actor, action) {
  await rtPush("ahypar_logs", { icon, actor, action, time: new Date().toLocaleString() });
}

// ─── Permission Helpers ───────────────────────────────────────────────────────
function hasAccess(interaction) {
  const member = interaction.member;
  if (!member) return false;
  const roles = member.roles;
  if (Array.isArray(roles)) return roles.includes(ALLOWED_ROLE_ID);
  if (roles?.cache?.has) return roles.cache.has(ALLOWED_ROLE_ID);
  return false;
}

function isOwner(interaction) {
  return interaction.user.id === OWNER_USER_ID;
}

// ─── Embed Helpers ────────────────────────────────────────────────────────────
function errorEmbed(msg) {
  return new EmbedBuilder().setColor(0xe74c3c).setDescription(`❌ ${msg}`);
}

function successEmbed(title, fields = []) {
  const embed = new EmbedBuilder().setColor(0x2ecc71).setTitle(title).setTimestamp();
  for (const f of fields) embed.addFields(f);
  return embed;
}

// ─── Command Handlers ─────────────────────────────────────────────────────────
async function handleApprules(interaction) {
  const data = await rtGet("ahypar_new_data");
  const content = data?.appRules ?? "No application rules have been set yet.";
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x3498db).setTitle("📜 Application Rules").setDescription(content).setTimestamp()],
  });
}

async function handleCurrapprules(interaction) {
  const data = await rtGet("ahypar_new_data");
  const content = data?.curAppRules ?? data?.appRules ?? "No current application rules set.";
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x9b59b6).setTitle("📋 Current Active Application Rules").setDescription(content).setTimestamp()],
  });
}

async function handleAnnounce(interaction) {
  const text  = interaction.options.getString("content", true);
  const title = interaction.options.getString("title", true);
  await rtPush("announcements", {
    author: interaction.user.username,
    text: `**${title}**\n${text}`,
    time: Date.now(),
    timeStr: new Date().toLocaleString(),
    edited: false,
  });
  await addLog("📢", interaction.user.username, `published announcement: "${title}"`);
  await interaction.editReply({
    embeds: [successEmbed("📢 Announcement Published", [
      { name: "Title", value: title },
      { name: "Content", value: text },
      { name: "Posted By", value: interaction.user.username },
    ])],
  });
}

async function handlePromo(interaction) {
  const name = interaction.options.getString("name", true);
  const role = interaction.options.getString("role", true);
  const data  = await rtGet("ahypar_new_data");
  const admins = data?.admins ?? [];
  const idx    = admins.findIndex((a) => a.name.toLowerCase() === name.toLowerCase());
  if (idx === -1) { await interaction.editReply({ embeds: [errorEmbed(`Admin "${name}" not found.`)] }); return; }
  admins[idx].role = role;
  await rtSet("ahypar_new_data/admins", admins);
  await addLog("🎖️", interaction.user.username, `promoted ${name} to "${role}"`);
  await interaction.editReply({
    embeds: [successEmbed(`🎖️ ${name} Promoted`, [
      { name: "New Role", value: role },
      { name: "Promoted By", value: interaction.user.username },
    ])],
  });
}

async function handleCurradm(interaction) {
  const data   = await rtGet("ahypar_new_data");
  const admins = data?.admins ?? [];
  if (admins.length === 0) { await interaction.editReply({ embeds: [errorEmbed("No admins found.")] }); return; }
  const list = admins.map((a) => `• **${a.name}** — ${a.role ?? "no role"}`).join("\n");
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x3498db).setTitle(`👥 Current Admins (${admins.length})`).setDescription(list.substring(0, 4000)).setTimestamp()],
  });
}

async function handleCurrmgr(interaction) {
  const data     = await rtGet("ahypar_new_data");
  const requests = data?.requests ?? [];
  const fields   = [{ name: "Total Applications", value: String(requests.length), inline: true }];
  if (requests.length > 0) {
    const list = requests.map((r) => `• **${r.name}** (Rank: ${r.lvl})${r.submitted ? ` — ${r.submitted}` : ""}`).join("\n");
    fields.push({ name: "Pending Applicants", value: list.substring(0, 1024), inline: false });
  }
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0xf39c12).setTitle("📋 Manager / Staff Applications").addFields(fields).setTimestamp()],
  });
}

async function handleApprovemgr(interaction) {
  if (!isOwner(interaction)) { await interaction.editReply({ embeds: [errorEmbed("Only the owner can approve applications.")] }); return; }
  const name    = interaction.options.getString("name", true);
  const data    = await rtGet("ahypar_new_data");
  const admins  = data?.admins ?? [];
  const requests = data?.requests ?? [];
  const reqIdx  = requests.findIndex((r) => r.name.toLowerCase() === name.toLowerCase());
  if (reqIdx === -1) { await interaction.editReply({ embeds: [errorEmbed(`No pending application for "${name}".`)] }); return; }
  const req  = requests[reqIdx];
  const code = String(1000 + Math.floor(Math.random() * 8999));
  const newAdmin = { name: req.name, lvl: req.lvl, bank: "0", warnings: "None", passcode: code, role: "admin", email: req.email ?? "", securityPw: req.securityPw ?? "" };
  if (!admins.some((a) => a.name?.toLowerCase() === req.name.toLowerCase())) admins.push(newAdmin);
  requests.splice(reqIdx, 1);
  await rtUpdate("ahypar_new_data", { admins, requests, lastApproved: { name: req.name, passcode: code, approvedAt: new Date().toLocaleString(), approvedBy: interaction.user.username } });
  await addLog("✅", interaction.user.username, `approved application from ${req.name}`);
  await interaction.editReply({
    embeds: [successEmbed("✅ Application Approved", [
      { name: "Applicant", value: req.name },
      { name: "Rank", value: req.lvl },
      { name: "Approved By", value: interaction.user.username },
      { name: "Note", value: "Use /codelastmgr to retrieve the passcode." },
    ])],
  });
}

async function handleCodelastmgr(interaction) {
  if (!isOwner(interaction)) { await interaction.editReply({ embeds: [errorEmbed("Only the owner can view pincodes.")] }); return; }
  const data = await rtGet("ahypar_new_data");
  if (!data?.lastApproved) { await interaction.editReply({ embeds: [errorEmbed("No approved applications found yet.")] }); return; }
  const { name, passcode, approvedAt, approvedBy } = data.lastApproved;
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x9b59b6).setTitle("🔐 Last Approved Applicant")
      .addFields([{ name: "Name", value: name, inline: true }, { name: "Passcode", value: passcode, inline: true }, { name: "Approved By", value: approvedBy, inline: true }, { name: "Approved At", value: approvedAt }])
      .setTimestamp()],
  });
}

async function handleOnadm(interaction) {
  const data   = await rtGet("ahypar_new_data");
  const admins = data?.admins ?? [];
  if (admins.length === 0) { await interaction.editReply({ embeds: [errorEmbed("No admins found.")] }); return; }
  const onlineChecks = await Promise.all(admins.map(async (a) => {
    const statusKey = a.name.replace(/\s/g, "_");
    const snap = await getRtdb().ref(`admin_status/${statusKey}`).once("value");
    const val  = snap.val();
    return { ...a, isOnline: val?.online === true };
  }));
  const online = onlineChecks.filter((a) => a.isOnline);
  if (online.length === 0) {
    await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x95a5a6).setTitle("🔴 Online Admins").setDescription("No admins are currently online.").setTimestamp()] });
    return;
  }
  const list = online.map((a) => `• **${a.name}** — ${a.role ?? "no role"}`).join("\n");
  await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x2ecc71).setTitle(`🟢 Online Admins (${online.length})`).setDescription(list).setTimestamp()] });
}

async function handleLb(interaction) {
  const fileRef = interaction.options.getString("file", true).trim();
  const privacy = interaction.options.getString("privacy", true);
  const data    = await rtGet("ahypar_new_data");
  const history = data?.history ?? [];
  const fileIndex = isNaN(Number(fileRef))
    ? history.findIndex((h) => h.title.toLowerCase().includes(fileRef.toLowerCase()))
    : parseInt(fileRef) - 1;
  if (fileIndex < 0 || fileIndex >= history.length) { await interaction.editReply({ embeds: [errorEmbed(`Leaderboard file "${fileRef}" not found.`)] }); return; }
  const lbStatusMap = { pb: "published_public", hc: "published_hc", cl: "closed" };
  await rtUpdate("ahypar_new_data", { lbStatus: lbStatusMap[privacy], lbFileIndex: fileIndex });
  await addLog("🎖️", interaction.user.username, `set leaderboard to "${privacy}" for file: ${history[fileIndex].title}`);
  if (privacy === "cl") { await interaction.editReply({ embeds: [successEmbed("🔒 Leaderboard Closed", [{ name: "File", value: history[fileIndex].title }])] }); return; }
  const file  = history[fileIndex];
  const stats = {};
  for (const l of file.logs ?? []) {
    if (!stats[l.n]) stats[l.n] = { n: l.n, pts: 0 };
    stats[l.n].pts += parseFloat(String(l.pts)) || 0;
  }
  const sorted       = Object.values(stats).sort((a, b) => b.pts - a.pts).slice(0, 10);
  const privacyLabel = privacy === "pb" ? "Public" : "High Command";
  if (sorted.length === 0) { await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x3498db).setTitle(`🏆 ${file.title} — ${privacyLabel}`).setDescription("No entries yet.").setTimestamp()] }); return; }
  const desc = sorted.map((e, i) => `**#${i + 1}** ${e.n} — ${e.pts} pts`).join("\n");
  await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0xf1c40f).setTitle(`🏆 ${file.title} — ${privacyLabel}`).setDescription(desc).setTimestamp()] });
}

async function handleOpensf(interaction) {
  const fileRef = interaction.options.getString("file", true).trim();
  const data    = await rtGet("ahypar_new_data");
  const history = data?.history ?? [];
  const fileIndex = isNaN(Number(fileRef))
    ? history.findIndex((h) => h.title.toLowerCase().includes(fileRef.toLowerCase()))
    : parseInt(fileRef) - 1;
  if (fileIndex < 0 || fileIndex >= history.length) { await interaction.editReply({ embeds: [errorEmbed(`Stored file "${fileRef}" not found.`)] }); return; }
  const file = history[fileIndex];
  await addLog("📁", interaction.user.username, `opened stored file: "${file.title}"`);
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x1abc9c).setTitle(`📁 Stored File — ${file.title}`)
      .addFields([{ name: "Entries", value: String(file.logs?.length ?? 0), inline: true }, { name: "File Index", value: String(fileIndex + 1), inline: true }])
      .setTimestamp()],
  });
}

async function handleAcl(interaction) {
  const timeStr = interaction.options.getString("time", true).trim();
  const match   = timeStr.match(/^(\d+)(min|h|m|y)$/);
  if (!match) { await interaction.editReply({ embeds: [errorEmbed("Invalid time format. Use: 30min, 2h, 1m, 1y")] }); return; }
  const value  = parseInt(match[1], 10);
  const unit   = match[2];
  const unitMs = { min: 60000, h: 3600000, m: 2592000000, y: 31536000000 };
  const cutoff = Date.now() - value * unitMs[unit];
  const snap   = await getRtdb().ref("ahypar_logs").orderByKey().limitToLast(200).once("value");
  const val    = snap.val();
  if (!val) { await interaction.editReply({ embeds: [errorEmbed("No activity logs found.")] }); return; }
  const entries  = Object.values(val).reverse();
  const filtered = entries.filter((l) => { if (!l.time) return false; const ts = new Date(l.time).getTime(); return !isNaN(ts) && ts >= cutoff; });
  if (filtered.length === 0) { await interaction.editReply({ embeds: [errorEmbed(`No activity in the last ${timeStr}.`)] }); return; }
  const lines = filtered.slice(0, 20).map((l) => `${l.icon ?? "📌"} **${l.actor ?? "System"}** — ${l.action ?? "unknown"}\n\`${l.time}\``).join("\n\n");
  await interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x95a5a6).setTitle(`📋 Active Logs — Last ${timeStr} (${filtered.length} entries)`).setDescription(lines.substring(0, 4000)).setTimestamp()] });
}

async function handleKick(interaction) {
  if (!isOwner(interaction)) { await interaction.editReply({ embeds: [errorEmbed("Only the owner can use /kick.")] }); return; }
  const name   = interaction.options.getString("name", true);
  const reason = interaction.options.getString("reason", true);
  const data   = await rtGet("ahypar_new_data");
  const admins = data?.admins ?? [];
  const idx    = admins.findIndex((a) => a.name.toLowerCase() === name.toLowerCase());
  if (idx === -1) { await interaction.editReply({ embeds: [errorEmbed(`Admin "${name}" not found.`)] }); return; }
  const kicked = admins[idx];
  admins.splice(idx, 1);
  await rtSet("ahypar_new_data/admins", admins);
  await addLog("🚫", interaction.user.username, `kicked admin: ${kicked.name} — Reason: ${reason}`);
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0xe74c3c).setTitle("🚫 Admin Removed")
      .addFields([{ name: "Name", value: kicked.name, inline: true }, { name: "Was Role", value: kicked.role ?? "unknown", inline: true }, { name: "Reason", value: reason }, { name: "Kicked By", value: interaction.user.username }])
      .setTimestamp()],
  });
}

async function handlePasscode(interaction) {
  if (!isOwner(interaction)) { await interaction.editReply({ embeds: [errorEmbed("Only the owner can use /passcode.")] }); return; }
  const name   = interaction.options.getString("name", true);
  const data   = await rtGet("ahypar_new_data");
  const admins = data?.admins ?? [];
  const admin  = admins.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (!admin) { await interaction.editReply({ embeds: [errorEmbed(`No admin found with name "${name}".`)] }); return; }
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(0x8e44ad).setTitle("🔐 Confidential — Passcode Lookup")
      .addFields([{ name: "Name", value: admin.name, inline: true }, { name: "Login Passcode", value: admin.passcode ?? "Not set", inline: true }, { name: "Email", value: admin.email ?? "Not set" }])
      .setTimestamp()],
  });
}

// ─── Slash Command Definitions ────────────────────────────────────────────────
const commands = [
  new SlashCommandBuilder().setName("apprules").setDescription("View general application rules"),
  new SlashCommandBuilder().setName("curapprules").setDescription("View current active application rules"),
  new SlashCommandBuilder().setName("announce").setDescription("Publish an announcement")
    .addStringOption((o) => o.setName("title").setDescription("Title").setRequired(true))
    .addStringOption((o) => o.setName("content").setDescription("Content").setRequired(true)),
  new SlashCommandBuilder().setName("promo").setDescription("Promote a staff member")
    .addStringOption((o) => o.setName("name").setDescription("Staff name").setRequired(true))
    .addStringOption((o) => o.setName("role").setDescription("New role").setRequired(true)),
  new SlashCommandBuilder().setName("curradm").setDescription("List all current admins"),
  new SlashCommandBuilder().setName("currmgr").setDescription("Check pending staff applications"),
  new SlashCommandBuilder().setName("aprovemgr").setDescription("Approve a pending application (Owner only)")
    .addStringOption((o) => o.setName("name").setDescription("Applicant name").setRequired(true)),
  new SlashCommandBuilder().setName("codelastmgr").setDescription("Get last approved passcode (Owner only)"),
  new SlashCommandBuilder().setName("onadm").setDescription("List currently online admins"),
  new SlashCommandBuilder().setName("lb").setDescription("Open a leaderboard file")
    .addStringOption((o) => o.setName("file").setDescription("File name or number").setRequired(true))
    .addStringOption((o) => o.setName("privacy").setDescription("Privacy setting").setRequired(true)
      .addChoices({ name: "Public (pb)", value: "pb" }, { name: "High Command (hc)", value: "hc" }, { name: "Close (cl)", value: "cl" })),
  new SlashCommandBuilder().setName("opensf").setDescription("Open a stored file")
    .addStringOption((o) => o.setName("file").setDescription("File name or number").setRequired(true)),
  new SlashCommandBuilder().setName("acl").setDescription("View active logs for a time range (Owner only)")
    .addStringOption((o) => o.setName("time").setDescription("e.g. 30min, 2h, 1m, 1y").setRequired(true)),
  new SlashCommandBuilder().setName("kick").setDescription("Remove an admin (Owner only)")
    .addStringOption((o) => o.setName("name").setDescription("Admin name").setRequired(true))
    .addStringOption((o) => o.setName("reason").setDescription("Reason").setRequired(true)),
  new SlashCommandBuilder().setName("passcode").setDescription("Get a member's passcode (Owner only)")
    .addStringOption((o) => o.setName("name").setDescription("Member name").setRequired(true)),
];

// ─── Command Registration ─────────────────────────────────────────────────────
async function registerCommands(token) {
  const guildId  = process.env.DISCORD_GUILD_ID;
  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!guildId)  { console.warn("[Bot] DISCORD_GUILD_ID not set — skipping registration"); return; }
  const rest = new REST({ version: "10" }).setToken(token);
  try {
    const appInfo = await rest.get(Routes.currentApplication());
    const appId   = clientId ?? appInfo.id;
    try {
      await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: commands.map((c) => c.toJSON()) });
      console.log(`[Bot] Registered ${commands.length} commands to guild ${guildId}`);
    } catch {
      await rest.put(Routes.applicationCommands(appId), { body: commands.map((c) => c.toJSON()) });
      console.log(`[Bot] Registered ${commands.length} commands globally`);
    }
  } catch (err) {
    console.error("[Bot] Failed to register commands:", err);
  }
}

// ─── Bot Client ───────────────────────────────────────────────────────────────
let client = null;
let isReconnecting = false;

function attachEvents(c) {
  c.once("clientReady", (ready) => console.log(`[Bot] Logged in as ${ready.user.tag}`));
  c.on("shardDisconnect", (e, id) => console.warn(`[Bot] Disconnected shard ${id} — code ${e.code}`));
  c.on("shardReconnecting", (id) => console.log(`[Bot] Reconnecting shard ${id}…`));
  c.on("shardResume", (id, n) => console.log(`[Bot] Shard ${id} resumed (${n} events replayed)`));
  c.on("error", (err) => console.error("[Bot] Client error:", err));

  c.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    const ephemeral = EPHEMERAL_CMDS.has(interaction.commandName);
    try {
      await interaction.deferReply({ ephemeral });
    } catch {
      console.warn(`[Bot] Failed to defer ${interaction.commandName} — interaction expired`);
      return;
    }
    try {
      if (!hasAccess(interaction) && !isOwner(interaction)) {
        await interaction.editReply({ embeds: [errorEmbed("You do not have permission to use this command.")] });
        return;
      }
      switch (interaction.commandName) {
        case "apprules":    await handleApprules(interaction);    break;
        case "curapprules": await handleCurrapprules(interaction);break;
        case "announce":    await handleAnnounce(interaction);    break;
        case "promo":       await handlePromo(interaction);       break;
        case "curradm":     await handleCurradm(interaction);     break;
        case "currmgr":     await handleCurrmgr(interaction);     break;
        case "aprovemgr":   await handleApprovemgr(interaction);  break;
        case "codelastmgr": await handleCodelastmgr(interaction); break;
        case "onadm":       await handleOnadm(interaction);       break;
        case "lb":          await handleLb(interaction);          break;
        case "opensf":      await handleOpensf(interaction);      break;
        case "acl":         await handleAcl(interaction);         break;
        case "kick":        await handleKick(interaction);        break;
        case "passcode":    await handlePasscode(interaction);    break;
        default: await interaction.editReply({ embeds: [errorEmbed("Unknown command.")] });
      }
    } catch (err) {
      console.error(`[Bot] Error in /${interaction.commandName}:`, err);
      try { await interaction.editReply({ embeds: [errorEmbed("An error occurred. Please try again.")] }); } catch { /* expired */ }
    }
  });
}

async function spawnClient(token) {
  if (client) { try { client.destroy(); } catch { /**/ } client = null; }
  client = new Client({ intents: [GatewayIntentBits.Guilds], rest: { retries: 5, timeout: 15_000 } });
  attachEvents(client);
  await client.login(token);
  await registerCommands(token);
}

function startWatchdog(token) {
  setInterval(async () => {
    if (isReconnecting) return;
    const notReady = !client?.isReady();
    const badPing  = client?.ws?.ping !== undefined && client.ws.ping < 0;
    if (notReady || badPing) {
      isReconnecting = true;
      console.warn("[Bot] Watchdog: connection lost — reconnecting…");
      try { await spawnClient(token); console.log("[Bot] Watchdog: reconnected"); }
      catch (err) { console.error("[Bot] Watchdog: reconnect failed:", err); }
      finally { isReconnecting = false; }
    }
  }, 30_000);
}

// ─── Crash Guards ─────────────────────────────────────────────────────────────
process.on("unhandledRejection", (reason) => console.error("[Process] Unhandled rejection:", reason));
process.on("uncaughtException",  (err)    => console.error("[Process] Uncaught exception:",  err));

// ─── Start ────────────────────────────────────────────────────────────────────
const token = process.env.DISCORD_BOT_TOKEN;
if (!token) {
  console.error("DISCORD_BOT_TOKEN is not set. Please add it to your environment variables.");
  process.exit(1);
}

try {
  initFirebase();
  console.log("[Firebase] Initialized successfully");
} catch (err) {
  console.error("[Firebase] Init failed:", err.message);
  process.exit(1);
}

await spawnClient(token);
startWatchdog(token);
console.log("[Bot] AHYPAR bot is running.");
