// Renames a Scrum Attendance member and merges them into an existing name, e.g. a misspelling:
//   "Althamash" -> "Althmash"
// - roster: the old name is dropped (the new name is added in its place if missing)
// - attendance: old-name entries move to the new name; on a date where the new name already
//   has an entry, the new name's entry is kept and the old one is dropped
// - last working day: moved to the new name unless it already has one
//
//   node scripts/rename-prod-scrum-member.mjs "Althamash" "Althmash"            # dry run, production
//   node scripts/rename-prod-scrum-member.mjs "Althamash" "Althmash" --apply    # backs up to data/, then writes
//   node scripts/rename-prod-scrum-member.mjs "Althamash" "Althmash" --local [--apply]   # data/store.json instead
//
// Production reads the token from HELPIT_PROD_BLOB_TOKEN (.env.local or the environment).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvLocal() {
  const file = resolve(".env.local");
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const [from, to] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!from || !to) {
  console.error('Usage: node scripts/rename-prod-scrum-member.mjs "<old name>" "<new name>" [--local] [--apply]');
  process.exit(1);
}
const apply = process.argv.includes("--apply");
const local = process.argv.includes("--local");
const localFile = resolve("data", "store.json");

let text;
let token;
if (local) {
  text = readFileSync(localFile, "utf8");
} else {
  token = process.env.HELPIT_PROD_BLOB_TOKEN || loadEnvLocal().HELPIT_PROD_BLOB_TOKEN;
  if (!token) {
    console.error("HELPIT_PROD_BLOB_TOKEN not found (.env.local or environment).");
    process.exit(1);
  }
  const { get } = await import("@vercel/blob");
  const result = await get("store.json", { access: "private", useCache: false, token });
  if (!result || !result.stream) {
    console.error("store.json not found in the production Blob store.");
    process.exit(1);
  }
  text = await new Response(result.stream).text();
}
const store = JSON.parse(text);

const norm = (s) => String(s).trim().toLowerCase();
const isFrom = (m) => norm(m) === norm(from);
const isTo = (m) => norm(m) === norm(to);

const members = store.scrumMembers ?? [];
const attendance = store.scrumAttendance ?? [];
const toName = members.find(isTo) ?? to;

// Roster: replace the old name in place (keeps order), dropping it if the new name already exists.
const hasTo = members.some(isTo);
const nextMembers = [];
for (const m of members) {
  if (isFrom(m)) {
    if (!hasTo && !nextMembers.some(isTo)) nextMembers.push(toName);
  } else {
    nextMembers.push(m);
  }
}

const toDates = new Set(attendance.filter((e) => isTo(e.member)).map((e) => e.date));
let moved = 0;
let dropped = 0;
const nextAttendance = [];
for (const e of attendance) {
  if (!isFrom(e.member)) {
    nextAttendance.push(e);
  } else if (toDates.has(e.date)) {
    dropped += 1; // the new name already has this date
  } else {
    nextAttendance.push({ ...e, member: toName });
    toDates.add(e.date);
    moved += 1;
  }
}

// Move a per-member date map (last day / start date) to the new name, keeping any the new name already has.
function moveDates(map) {
  const out = { ...(map ?? {}) };
  for (const key of Object.keys(out)) {
    if (!isFrom(key)) continue;
    if (!Object.keys(out).some(isTo)) out[toName] = out[key];
    delete out[key];
  }
  return out;
}
const lastDays = moveDates(store.scrumMemberLastDays);
const startDays = moveDates(store.scrumMemberStartDays);

console.log(`Store: ${local ? localFile : "production"}`);
console.log(`Roster before: ${members.join(", ")}`);
console.log(`Roster after:  ${nextMembers.join(", ")}`);
console.log(`"${from}" entries: ${moved} moved to "${toName}", ${dropped} dropped (date already logged for "${toName}")`);

if (!members.some(isFrom) && moved + dropped === 0) {
  console.log("Nothing to rename.");
  process.exit(0);
}
if (!apply) {
  console.log("\nDry run only. Re-run with --apply to back up and write.");
  process.exit(0);
}

const next = JSON.stringify(
  { ...store, scrumMembers: nextMembers, scrumAttendance: nextAttendance, scrumMemberLastDays: lastDays, scrumMemberStartDays: startDays },
  null,
  2
);
const backup = resolve(
  "data",
  `store.${local ? "local" : "prod"}-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
);
writeFileSync(backup, text);
console.log(`\nBackup written: ${backup}`);

if (local) {
  writeFileSync(localFile, next);
} else {
  const { put } = await import("@vercel/blob");
  await put("store.json", next, {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    token,
  });
}
console.log(`Done. "${from}" is now "${toName}".`);
