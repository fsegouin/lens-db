import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

// The DPReview watcher's routes, run on an in-process database. This is .mjs
// because the installed @types/node does not know registerHooks.

// Before any app module loads: only the in-process database may be used.
delete process.env.DATABASE_URL;
process.env.CRON_SECRET = "test";

// Node resolves neither "@/" nor extensionless imports, and these modules need
// Next, R2 or a model. The model always answers that a match is a duplicate.
const SRC = new URL("../src/", import.meta.url).href;
const STUBS = {
  "next/cache": "export const revalidatePath = () => {}, revalidateTag = () => {};",
  "@/lib/r2-upload": `
    export const objectExists = async (key) => { await globalThis.beforeUpload?.(key); return true; };
    export const publicUrlFor = (key) => "https://images.example/" + key;
    export const fetchAndUpload = null;`,
  "@/lib/dpreview-dedupe-llm": `
    export const DUPLICATE_CONFIDENCE_THRESHOLD = 0.9;
    export const judgeDuplicate = async () => ({ verdict: "duplicate", confidence: 1, reasoning: "" });`,
  "@/lib/dpreview-camera-dedupe-llm": `
    export const CAMERA_DUPLICATE_CONFIDENCE_THRESHOLD = 0.9;
    export const judgeCameraDuplicate = async () => ({ verdict: "duplicate", confidence: 1, reasoning: "" });`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (STUBS[specifier]) {
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    }
    if (specifier === "next/server") return next("next/server.js", context);
    let base = null;
    if (specifier.startsWith("@/")) base = SRC + specifier.slice(2);
    else if (specifier.startsWith(".") && context.parentURL?.startsWith(SRC)) {
      base = new URL(specifier, context.parentURL).href;
    }
    const found = base && [`${base}.ts`, `${base}/index.ts`].find((url) => existsSync(fileURLToPath(url)));
    return next(found || specifier, context);
  },
});

const schema = await import("../src/db/schema.ts");
const { createPool } = await import("../src/db/pool.ts");
const { createRevision } = await import("../src/lib/revisions.ts");
const route = {
  lens: await import("../src/app/api/cron/dpreview-lenses/route.ts"),
  camera: await import("../src/app/api/cron/dpreview-cameras/route.ts"),
  lensReview: await import("../src/app/api/cron/dpreview-review/route.ts"),
  cameraReview: await import("../src/app/api/cron/dpreview-camera-review/route.ts"),
};
const {
  cameras,
  dpreviewCameraCandidates,
  dpreviewLensCandidates,
  lenses,
  lensSystems,
  pendingEdits,
  revisions,
  systems,
  users,
} = schema;

const { generateDrizzleJson, generateMigration } = createRequire(import.meta.url)("drizzle-kit/api");
const DDL = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));

const SONY = 1;
const NIKON = 2;
const LENS = 1;
const RETIRED = 2;

let client;
let db;

beforeEach(async () => {
  // The routes log each outcome, and the failures made here on purpose.
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
  client = new PGlite();
  db = drizzle(client, { schema });
  globalThis.__lensDb = db;
  for (const statement of DDL) await client.exec(statement);
  await db.insert(systems).values([
    { name: "Sony E", slug: "sony-e" },
    { name: "Nikon Z", slug: "nikon-z" },
  ]);
  await db.insert(lenses).values([
    { name: "Acme 50mm", slug: "acme-50mm", systemId: SONY },
    { name: "Acme Oldname", slug: "acme-oldname", systemId: SONY, mergedIntoId: LENS },
  ]);
  await db.insert(lensSystems).values({ lensId: LENS, systemId: SONY });
  await db.insert(cameras).values([
    { name: "Acme Cam", slug: "acme-cam" },
    { name: "Acme Oldcam", slug: "acme-oldcam", mergedIntoId: LENS },
  ]);
});

afterEach(async () => {
  mock.restoreAll();
  delete globalThis.beforeUpload;
  await client.close();
});

const candidate = (name, extra = {}) => ({
  dpreviewSlug: name.toLowerCase().replaceAll(" ", "-"),
  dpreviewUrl: `https://www.dpreview.com/${name.toLowerCase().replaceAll(" ", "-")}`,
  name,
  specTable: { "Lens mount": "Sony FE, Nikon Z", Weight: "300 g" },
  imageUrls: [],
  ...extra,
});

async function send(handler, body) {
  const res = await handler(
    new Request("http://localhost/", {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer test" },
      body: body && JSON.stringify(body),
    }),
  );
  return { http: res.status, ...(await res.json()) };
}

/** A candidate held for manual review, matched to `matchedId`. */
async function park(kind, data, matchedId) {
  const { dpreviewSlug, dpreviewUrl, name } = data;
  const row = { dpreviewSlug, dpreviewUrl, name, status: "review", candidateData: data };
  if (kind === "lens") await db.insert(dpreviewLensCandidates).values({ ...row, lensId: matchedId });
  else await db.insert(dpreviewCameraCandidates).values({ ...row, cameraId: matchedId });
}

const registry = (table) => db.select().from(table).orderBy(asc(table.id));
const mountsOf = async (lensId) =>
  (await db.select().from(lensSystems).where(eq(lensSystems.lensId, lensId)).orderBy(asc(lensSystems.systemId))).map(
    (row) => row.systemId,
  );
const summaries = async (entityType) =>
  (await db.select().from(revisions).where(eq(revisions.entityType, entityType)).orderBy(asc(revisions.id))).map(
    (row) => row.summary,
  );

/** Fails every write `check` refuses, until the returned function is called. */
async function refuse(table, check) {
  await client.exec(`alter table ${table} add constraint refused check (${check}) not valid`);
  return () => client.exec(`alter table ${table} drop constraint refused`);
}

describe("the mounts of a new lens", () => {
  it("are all queued for review", async () => {
    const { status } = await send(route.lens.POST, candidate("Newbrand 35mm"));
    assert.equal(status, "created");
    const [edit] = await db.select().from(pendingEdits);
    assert.equal(edit.changes.systemId, SONY);
    assert.deepEqual(edit.changes.systemIds, [NIKON]);
  });
});

describe("an entry that has been merged away", () => {
  it("leads a matched lens to the one it was merged into", async () => {
    const { status, lensId } = await send(route.lens.POST, candidate("Acme Oldname"));
    assert.deepEqual([status, lensId], ["matched", LENS]);
    assert.deepEqual(await mountsOf(LENS), [SONY, NIKON]);
    assert.deepEqual(await mountsOf(RETIRED), []);
    assert.equal((await registry(dpreviewLensCandidates))[0].lensId, LENS);
  });

  it("leads a matched camera to the one it was merged into", async () => {
    const { status, cameraId } = await send(route.camera.POST, candidate("Acme Oldcam"));
    assert.deepEqual([status, cameraId], ["matched", LENS]);
    assert.equal((await registry(dpreviewCameraCandidates))[0].cameraId, LENS);
  });

  it("is replaced in the manual lens review", async () => {
    const data = candidate("Acme Review");
    await park("lens", data, RETIRED);
    assert.equal((await send(route.lensReview.GET)).items[0].matchedLensId, LENS);

    const body = { dpreviewSlug: data.dpreviewSlug, decision: "duplicate" };
    assert.equal((await send(route.lensReview.POST, body)).lensId, LENS);
    assert.deepEqual(await mountsOf(LENS), [SONY, NIKON]);
    assert.deepEqual(await mountsOf(RETIRED), []);
    assert.equal((await registry(dpreviewLensCandidates))[0].lensId, LENS);
  });

  it("is replaced in the manual review of a new version", async () => {
    const data = candidate("Acme Review II");
    await park("lens", data, RETIRED);
    const body = { dpreviewSlug: data.dpreviewSlug, decision: "version" };
    const { versionGroupId } = await send(route.lensReview.POST, body);
    const groups = (await registry(lenses)).map((lens) => lens.versionGroupId);
    assert.deepEqual(groups, [versionGroupId, null, versionGroupId]);
  });

  it("is replaced in the manual camera review", async () => {
    const data = candidate("Acme Review");
    await park("camera", data, RETIRED);
    assert.equal((await send(route.cameraReview.GET)).items[0].matchedCameraId, LENS);

    const body = { dpreviewSlug: data.dpreviewSlug, decision: "duplicate" };
    assert.equal((await send(route.cameraReview.POST, body)).cameraId, LENS);
    assert.equal((await registry(dpreviewCameraCandidates))[0].cameraId, LENS);
  });
});

describe("a merged submission whose target was deleted", () => {
  for (const [entityType, handlers, table, column] of [
    ["lens", route.lens, dpreviewLensCandidates, "lensId"],
    ["camera", route.camera, dpreviewCameraCandidates, "cameraId"],
  ]) {
    it(`does not stop the weekly ${entityType} run`, async () => {
      const [user] = await db
        .insert(users)
        .values({ email: "a@example.com", passwordHash: "!", displayName: "A" })
        .returning();
      const [edit] = await db
        .insert(pendingEdits)
        .values({
          entityType,
          entityId: 999,
          changes: { slug: "gone" },
          summary: "s",
          userId: user.id,
          status: "approved",
        })
        .returning();
      const { dpreviewSlug, dpreviewUrl, name } = candidate("Gone");
      await db.insert(table).values({ dpreviewSlug, dpreviewUrl, name, status: "pending", pendingEditId: edit.id });

      const { http, seenSlugs } = await send(handlers.GET);
      assert.deepEqual([http, seenSlugs], [200, [dpreviewSlug]]);
      const [row] = await registry(table);
      assert.deepEqual([row.status, row[column]], ["imported", null]);
    });
  }
});

describe("a write that fails part way", () => {
  it("leaves the lens for the retry to enrich and record", async () => {
    await createRevision({ entityType: "lens", entityId: LENS, summary: "Before" });
    const recover = await refuse("revisions", "summary not like 'DPReview%'");
    const data = candidate("Acme 50mm");
    assert.equal((await send(route.lens.POST, data)).http, 500);
    assert.deepEqual(await mountsOf(LENS), [SONY]);

    await recover();
    const { http, enrichedFields } = await send(route.lens.POST, data);
    assert.equal(http, 200);
    assert.ok(enrichedFields.includes("mounts") && enrichedFields.includes("weightG"));
    assert.deepEqual(await summaries("lens"), ["Before", `DPReview watcher: enriched from ${data.dpreviewUrl}`]);

    await db.update(lenses).set({ description: "Edited" }).where(eq(lenses.id, LENS));
    const next = await createRevision({ entityType: "lens", entityId: LENS, summary: "After" });
    assert.deepEqual(next.changedFields, ["description"]);
  });

  it("leaves the camera for the retry to enrich and record", async () => {
    const recover = await refuse("revisions", "summary not like 'DPReview%'");
    const data = candidate("Acme Cam");
    assert.equal((await send(route.camera.POST, data)).http, 500);

    await recover();
    const { http, enrichedFields } = await send(route.camera.POST, data);
    assert.equal(http, 200);
    assert.ok(enrichedFields.includes("weightG"));
    assert.deepEqual(await summaries("camera"), [`DPReview watcher: enriched from ${data.dpreviewUrl}`]);
  });

  for (const [what, table, check] of [
    ["its revision", "revisions", "summary not like 'DPReview watcher: new version%'"],
    ["its registry row", "dpreview_lens_candidates", "status <> 'imported'"],
  ]) {
    it(`does not create a new version twice when ${what} could not be written`, async () => {
      const data = candidate("Acme 50mm II");
      await park("lens", data, LENS);
      const body = { dpreviewSlug: data.dpreviewSlug, decision: "version" };
      const recover = await refuse(table, check);
      assert.equal((await send(route.lensReview.POST, body)).http, 500);

      await recover();
      const { http, newLensId } = await send(route.lensReview.POST, body);
      assert.equal(http, 200);
      const slugs = (await registry(lenses)).map((lens) => lens.slug);
      assert.deepEqual(slugs, ["acme-50mm", "acme-oldname", "acme-50mm-ii"]);
      const [row] = await registry(dpreviewLensCandidates);
      assert.deepEqual([row.status, row.lensId], ["imported", newLensId]);
      assert.deepEqual(await mountsOf(newLensId), [SONY, NIKON]);
    });
  }
});

describe("a version resolved while another one uploads its images", () => {
  /** Resolves `first`, and `second` while the images of `first` are uploading. */
  async function overlap(first, second) {
    const { promise: uploading, resolve: reached } = Promise.withResolvers();
    const { promise: held, resolve: release } = Promise.withResolvers();
    globalThis.beforeUpload = () => {
      delete globalThis.beforeUpload;
      reached();
      return held;
    };
    const resolveItem = (data) =>
      send(route.lensReview.POST, { dpreviewSlug: data.dpreviewSlug, decision: "version" });
    const pending = resolveItem(first);
    await uploading;
    const other = await resolveItem(second);
    release();
    return [await pending, other];
  }
  const withImage = (name) => candidate(name, { imageUrls: ["https://www.dpreview.com/a.jpg"] });

  it("is created once when it is the same one", async () => {
    const data = withImage("Acme 50mm II");
    await park("lens", data, LENS);
    const answers = await overlap(data, data);
    assert.deepEqual(answers.map((answer) => answer.http), [500, 200]);
    const slugs = (await registry(lenses)).map((lens) => lens.slug);
    assert.deepEqual(slugs, ["acme-50mm", "acme-oldname", "acme-50mm-ii"]);
  });

  it("joins the same group when it is another one of the same lens", async () => {
    const first = withImage("Acme 50mm II");
    const second = withImage("Acme 50mm III");
    await park("lens", first, LENS);
    await park("lens", second, LENS);
    const answers = await overlap(first, second);
    assert.deepEqual(answers.map((answer) => answer.http), [200, 200]);
    const groups = (await registry(lenses)).filter((lens) => lens.id !== RETIRED).map((lens) => lens.versionGroupId);
    assert.equal(groups.length, 3);
    assert.equal(new Set(groups).size, 1);
    assert.notEqual(groups[0], null);
  });
});

describe("createPool", () => {
  it("survives losing a connection that is in use", () => {
    const pool = createPool("postgres://nobody:none@127.0.0.1:1/none");
    const connection = new EventEmitter();
    pool.emit("connect", connection);
    assert.doesNotThrow(() => connection.emit("error", new Error("Connection terminated unexpectedly")));
  });
});
