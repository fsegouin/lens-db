/**
 * Give lenses approved from the DPReview watcher the mounts they lost.
 *
 * The watcher used to queue a new lens with its first mount only, and its
 * weekly run added the others once the lens was approved. From commit 1cc42cc
 * the approval itself closed the registry row, so the weekly run never saw
 * those lenses again and they kept a single mount. New lenses are now queued
 * with every mount; this adds the missing ones to the lenses approved in
 * between.
 *
 * It only adds, and only to a lens still exactly as that left it: its one
 * mount is the primary it was queued with, and no revision lists a mount it
 * lacks, which would mean somebody removed it. A lens approved before the
 * commit had its mounts added by the weekly run, unless
 * sync-watcher-candidates.mjs closed its row first, so one missing there may
 * have been removed. Other lenses that lack a mount are listed and left alone.
 * Each lens gets a revision, after the last one is given the mounts the lens
 * had, so that the history shows what was added.
 *
 * Usage (from frontend/):
 *   node scripts/restore-watcher-mounts.mjs           # dry run, changes nothing
 *   node scripts/restore-watcher-mounts.mjs --apply   # write it, all or nothing
 */

import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { createPool } from "./lib/db.mjs";
import { findAllSystemIds } from "../src/lib/dpreview-import.ts";

const envPath = resolve(process.cwd(), ".env.local");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const sep = trimmed.indexOf("=");
    if (sep === -1) continue;
    const key = trimmed.slice(0, sep).trim();
    const value = trimmed.slice(sep + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) process.env[key] = value;
  }
}

const apply = process.argv.includes("--apply");
/** When 1cc42cc was committed. */
const LOST_SINCE = new Date("2026-09-07T20:31:49Z");

const pool = createPool(process.env.DATABASE_URL, { max: 1 });
const client = await pool.connect();
const query = async (text, params) => (await client.query(text, params)).rows;

/** A revision's snapshot, with the fields and names `snapshotEntity` uses. */
async function snapshot(lensId, systemIds) {
  const [row] = await query("select * from lenses where id = $1", [lensId]);
  const data = { systemIds };
  for (const [column, value] of Object.entries(row)) {
    const field = column.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    if (!["viewCount", "averageRating", "ratingCount", "submittedByIp"].includes(field)) data[field] = value;
  }
  return data;
}

async function restore({ lens, have, missing }) {
  await query(
    `update revisions set data = data || jsonb_build_object('systemIds', $2::jsonb)
     where id = (select id from revisions where entity_type = 'lens' and entity_id = $1
                 order by revision_number desc limit 1)
       and not (data ? 'systemIds')`,
    [lens.id, JSON.stringify(have)],
  );
  await query(
    "insert into lens_systems (lens_id, system_id) select $1, unnest($2::int[]) on conflict do nothing",
    [lens.id, missing],
  );
  const all = [...have, ...missing].sort((a, b) => a - b);
  await query(
    `insert into revisions (entity_type, entity_id, revision_number, data, summary, user_id, changed_fields, is_patrolled, patrolled_at)
     select 'lens', $1, coalesce(max(revision_number), 0) + 1, $2::jsonb, $3, $4, '["systemIds"]'::jsonb, true, now()
     from revisions where entity_type = 'lens' and entity_id = $1`,
    [
      lens.id,
      JSON.stringify(await snapshot(lens.id, all)),
      `Added the other mounts it is made for (${lens.dpreview_url})`,
      lens.submitter,
    ],
  );
  await query("update users set edit_count = edit_count + 1 where id = $1", [lens.submitter]);
}

try {
  await client.query(apply ? "begin" : "begin read only");

  const systems = await query("select id, name from systems order by id");
  const nameOf = new Map(systems.map((s) => [s.id, s.name]));
  const names = (ids) => ids.map((id) => nameOf.get(id) ?? `#${id}`).join(", ") || "none";

  // Edits with systemIds were queued with every mount. One without them, when
  // merged into a listed lens (entity_id set), offered its reviewer the first
  // mount only; and a lens merged since could not pass on mounts it never had.
  // Both are looked up on the lens that was kept, for a person to check: only
  // a lens its one edit created is "created", and restored.
  const lenses = await query(`
    with recursive kept as (
      select id as made_id, id, merged_into_id from lenses
      union
      select kept.made_id, l.id, l.merged_into_id from kept join lenses l on l.id = kept.merged_into_id
    )
    select (p.entity_id = 0 and d.lens_id = l.id and count(*) over (partition by l.id) = 1) as created,
           l.id, l.name, l.slug, l.system_id, d.dpreview_url, p.reviewed_at, p.user_id as submitter,
           (p.changes->>'systemId')::int as queued_primary,
           coalesce(
             nullif(d.candidate_data->'specTable'->>'Lens mount', ''),
             nullif(d.candidate_data->>'mounts', ''),
             p.changes->'specs'->>'Lens mount'
           ) as mount_text,
           array(select ls.system_id from lens_systems ls where ls.lens_id = l.id order by 1) as have,
           array(
             select distinct s.id::int from revisions r, jsonb_array_elements_text(r.data->'systemIds') s(id)
             where r.entity_type = 'lens' and r.entity_id = l.id and jsonb_typeof(r.data->'systemIds') = 'array'
           ) as recorded
    from dpreview_lens_candidates d
    join pending_edits p on p.id = d.pending_edit_id
    join kept on kept.made_id = d.lens_id and kept.merged_into_id is null
    join lenses l on l.id = kept.id
    where p.status = 'approved' and not (p.changes ? 'systemIds')
    order by l.id, p.id`);

  const toRestore = [];
  const byHand = new Map();
  for (const lens of lenses) {
    const { have, recorded } = lens;
    const missing = findAllSystemIds(lens.mount_text, systems).filter((id) => !have.includes(id));
    if (missing.length === 0) continue;
    const asQueued =
      lens.created && have.length === 1 && have[0] === lens.queued_primary && lens.system_id === lens.queued_primary;
    const removed = recorded.some((id) => !have.includes(id));
    if (lens.reviewed_at >= LOST_SINCE && asQueued && !removed) toRestore.push({ lens, have, missing });
    else {
      const others = byHand.get(lens.id)?.missing ?? [];
      byHand.set(lens.id, { lens, have, missing: [...new Set([...others, ...missing])] });
    }
  }

  const added = toRestore.reduce((n, r) => n + r.missing.length, 0);
  console.log(`${toRestore.length} lens(es) to give ${added} mount(s):\n`);
  for (const { lens, have, missing } of toRestore) {
    console.log(`  #${lens.id} ${lens.name}\n      has ${names(have)}, add ${names(missing)}`);
  }
  if (byHand.size > 0) console.log(`\n${byHand.size} left alone, to check by hand:\n`);
  for (const { lens, have, missing } of byHand.values()) {
    console.log(`  #${lens.id} ${lens.name}\n      has ${names(have)}, DPReview also lists ${names(missing)}`);
  }

  if (!apply) {
    console.log("\nDry run. Re-run with --apply to write.");
  } else if (toRestore.length > 0) {
    for (const item of toRestore) await restore(item);
    await client.query("commit");
    console.log(`\nAdded ${added} mount(s) to ${toRestore.length} lens(es).`);

    const body = JSON.stringify({ tags: ["lenses"], paths: toRestore.map((r) => `/lenses/${r.lens.slug}`) });
    let result = "CRON_SECRET not set";
    if (process.env.CRON_SECRET) {
      result = await fetch(`${process.env.API_URL ?? "https://thelensdb.com"}/api/cron/revalidate`, {
        method: "POST",
        // Following one could turn the POST into a GET of some page that answers 200.
        redirect: "error",
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}`, "content-type": "application/json" },
        body,
      }).then(
        (res) => `HTTP ${res.status}`,
        (err) => `failed (${err.cause?.message || err.cause?.code || err.message})`,
      );
    }
    console.log(`revalidate: ${result}`);
    // A second run finds nothing to restore, so it would not send this again.
    if (result !== "HTTP 200") {
      if (process.env.CRON_SECRET) process.exitCode = 1;
      console.log(`The site shows the old mounts until you POST this to /api/cron/revalidate:\n${body}`);
    }
  }
} finally {
  // Undoes a dry run or a failed one; after the commit there is nothing to undo.
  await client.query("rollback");
  client.release();
  await pool.end();
}
