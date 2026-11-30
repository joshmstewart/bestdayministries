#!/usr/bin/env node
/**
 * Keeps supabase/functions/_shared/aiModels.ts on Lovable's newest models.
 *
 * Reads Lovable's published model lists (chat, images, deprecated). For each kind of
 * model we use, picks the newest current one of the same family and, if it differs
 * from what we use (or ours is on the deprecated list), rewrites aiModels.ts. The old
 * id is kept as the first fallback, so if the new id is ever rejected the functions
 * fall back on their own.
 *
 * Exit codes: 0 = up to date or updated (see GITHUB_OUTPUT "changed"),
 *             2 = could not read or understand Lovable's lists (the workflow opens an issue).
 */
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const MODELS_FILE = "supabase/functions/_shared/aiModels.ts";
const PAGES = {
  chat: "https://docs.lovable.dev/features/ai-chat.md",
  images: "https://docs.lovable.dev/features/ai-images.md",
  deprecated: "https://docs.lovable.dev/features/ai-deprecated-models.md",
};

// Each kind we use, and the family of Lovable display names that may replace it.
const KINDS = {
  chat: { page: "chat", family: /^Gemini (\d+(?:\.\d+)?) Flash$/ },
  image: { page: "images", family: /^Gemini (\d+(?:\.\d+)?) Pro Image$/ },
};

function fail(msg) {
  console.error(`AI MODEL CHECK FAILED: ${msg}`);
  out("failed", "true");
  out("reason", msg.replace(/\n/g, " "));
  process.exit(2);
}
function out(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

/** "Gemini 3.8 Flash" -> "google/gemini-3.8-flash" */
export function idFor(name) {
  return "google/" + name.trim().toLowerCase().replace(/\s+/g, "-");
}
/** Compare ids ignoring a "-preview" suffix, which Lovable's display names often drop. */
function sameModel(a, b) {
  const n = (x) => x.toLowerCase().replace(/-preview$/, "");
  return n(a) === n(b);
}
function versionOf(match) {
  return match[1].split(".").map(Number);
}
function newer(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

/** Model display names from markdown table rows: "| [Gemini 3.8 Flash](...) | ..." */
export function tableRows(md) {
  const rows = [];
  for (const line of md.split("\n")) {
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (cells.length < 2) continue;
    const m = cells[0].match(/^\[([^\]]+)\]\(/) || cells[0].match(/^\*{0,2}(Gemini[^*]+?)\*{0,2}$/);
    if (!m || !/^Gemini\b/.test(m[1])) continue;
    rows.push({ name: m[1].trim(), cells });
  }
  return rows;
}

async function get(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "ai-model-freshness-check" } });
      if (r.ok) return await r.text();
      console.error(`${url}: HTTP ${r.status} (try ${attempt})`);
    } catch (e) {
      console.error(`${url}: ${e} (try ${attempt})`);
    }
    await new Promise((res) => setTimeout(res, 5000 * attempt));
  }
  fail(`could not download ${url}`);
}

export async function main() {
  const pages = {};
  for (const [k, url] of Object.entries(PAGES)) pages[k] = await get(url);

  // Deprecated list: name -> replacement name (or null when requests just fail).
  const deprecated = new Map();
  for (const { name, cells } of tableRows(pages.deprecated)) {
    const goes = cells.map((c) => c.match(/Requests go to (Gemini .+?)\.?$/)).find(Boolean);
    deprecated.set(idFor(name), goes ? goes[1].trim() : null);
  }
  if (!deprecated.size) fail("found no Gemini models on Lovable's deprecated-models page; its format may have changed");

  const src = readFileSync(MODELS_FILE, "utf8");
  let next = src;
  const changes = [];

  for (const [kind, { page, family }] of Object.entries(KINDS)) {
    const current = src.match(new RegExp(`\\b${kind}:\\s*"([^"]+)"`))?.[1];
    if (!current) fail(`could not find the "${kind}" model in ${MODELS_FILE}`);

    let best = null;
    for (const { name } of tableRows(pages[page])) {
      const m = name.match(family);
      if (!m) continue;
      const id = idFor(name);
      if ([...deprecated.keys()].some((d) => sameModel(d, id))) continue;
      if (!best || newer(versionOf(m), best.version)) best = { id, version: versionOf(m), name };
    }
    if (!best) fail(`found no current "${family}" model on ${PAGES[page]}; its format may have changed`);

    const retired = [...deprecated.keys()].find((d) => sameModel(d, current));
    if (sameModel(best.id, current)) {
      console.log(`${kind}: ${current} is the newest (${best.name}).`);
      continue;
    }
    // Only move forward: if ours is newer than anything listed and not retired, keep it.
    const ourMatch = current.replace(/^google\//, "").replace(/-/g, " ").match(/gemini (\d+(?:\.\d+)?) /i);
    if (!retired && ourMatch && !newer(best.version, versionOf(ourMatch))) {
      console.log(`${kind}: keeping ${current}; Lovable's newest listed is ${best.id}.`);
      continue;
    }
    changes.push(`${kind}: ${current} -> ${best.id}${retired ? " (old one is on Lovable's retired list)" : ""}`);
    next = next.replace(new RegExp(`(\\b${kind}:\\s*)"${current.replace(/[.]/g, "\\.")}"`), `$1"${best.id}"`);
    // Old id becomes the first fallback; keep at most 2.
    next = next.replace(
      new RegExp(`(\\[AI_MODELS\\.${kind}\\]:\\s*)\\[([^\\]]*)\\]`),
      (_, pre, list) => {
        const old = list.split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
        const merged = [current, ...old].filter((id, i, a) => id !== best.id && a.indexOf(id) === i).slice(0, 2);
        return `${pre}[${merged.map((id) => `"${id}"`).join(", ")}]`;
      },
    );
  }

  if (!changes.length) {
    out("changed", "false");
    return;
  }
  writeFileSync(MODELS_FILE, next);
  console.log(changes.join("\n"));
  out("changed", "true");
  out("summary", changes.join("; "));
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
