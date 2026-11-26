import { revalidatePath } from "next/cache";
import { revalidateEntity, touchesLists } from "@/lib/revalidate-entity";
import { db } from "@/db";
import {
  pendingEdits,
  lenses,
  cameras,
  systems,
  collections,
  lensSeries,
  dpreviewLensCandidates,
  dpreviewCameraCandidates,
} from "@/db/schema";
import { createRevision, type EntityType } from "@/lib/revisions";
import { normalizeControlledValue } from "@/lib/controlled-value";
import { normalizeSensorSize } from "@/lib/sensor-size";
import { normalizeBodyType } from "@/lib/body-type";
import { inferCameraBrand } from "@/lib/camera-brand-infer";
import {
  existingSystemIds,
  extrasAfterPrimaryChange,
  recordMountBaseline,
  syncLensSystems,
} from "@/lib/lens-systems";
import { isSystemId, parseExtraSystemIds } from "@/lib/system-ids";
import { sendEditApprovedEmail, sendEditRejectedEmail } from "@/lib/email";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

const entityTables = {
  lens: lenses,
  camera: cameras,
  system: systems,
  collection: collections,
  series: lensSeries,
} as const;

export const pathPrefixes: Record<string, string> = {
  lens: "/lenses",
  camera: "/cameras",
  system: "/systems",
  collection: "/collections",
  series: "/lenses/series",
};

/**
 * Tell the author what happened to their edit.
 *
 * Before this, a first edit vanished into a queue the author could not see
 * and nothing ever came back. Failure here is logged and swallowed: a review
 * that succeeded must not be reported as failed because an email bounced.
 * The reviewer reviewing their own edit gets nothing.
 */
export async function notifyEditReviewed(
  edit: typeof pendingEdits.$inferSelect,
  outcome: { status: "approved"; entityId: number } | { status: "rejected"; reason: string | null },
  reviewerId: number,
): Promise<void> {
  if (edit.userId === reviewerId) return;
  try {
    const [author] = await db
      .select({ email: users.email, displayName: users.displayName, isBanned: users.isBanned })
      .from(users)
      .where(eq(users.id, edit.userId))
      .limit(1);
    if (!author || author.isBanned) return;

    const entityType = edit.entityType as EntityType;
    const table = entityTables[entityType];
    const entityId = outcome.status === "approved" ? outcome.entityId : edit.entityId;
    let entityName = "a record";
    let entityPath = pathPrefixes[entityType] ?? "/";
    if (table && entityId > 0) {
      const [entity] = await db
        .select({ name: table.name, slug: table.slug })
        .from(table)
        .where(eq(table.id, entityId))
        .limit(1);
      if (entity) {
        entityName = entity.name;
        entityPath = `${pathPrefixes[entityType]}/${entity.slug}`;
      }
    } else if (entityId === 0) {
      const proposed = (edit.changes as Record<string, unknown>).name;
      if (typeof proposed === "string" && proposed) entityName = proposed;
    }

    const base = {
      to: author.email,
      displayName: author.displayName,
      entityName,
      entityPath,
      entityType,
      entityId,
      summary: edit.summary,
    };
    if (outcome.status === "approved") {
      await sendEditApprovedEmail(base);
    } else {
      await sendEditRejectedEmail({ ...base, reason: outcome.reason });
    }
  } catch (err) {
    console.error(
      `[pending-edits] Failed to notify author of edit ${edit.id} (${outcome.status}):`,
      err instanceof Error ? err.message : err,
    );
  }
}

export type ApprovalResult =
  | { ok: true; entityId: number }
  | {
      ok: false;
      reason: "no_valid_changes" | "missing_name" | "entity_missing" | "stale_system";
    };

/**
 * Tell the DPReview watcher's seen-registry how a reviewer answered.
 *
 * The registry is how the watcher decides what is new: a product it has
 * already imported or rejected must never be proposed again. The cron routes
 * that import a candidate themselves keep it up to date, but the admin queue
 * did not, so approving a watcher submission created the entity and left its
 * candidate at "pending" with a null entity id. The next weekly run then read
 * that as an unseen product and proposed it all over again — 14 cameras were
 * sitting in exactly that state, already imported and queued to come back.
 *
 * Matched on `pendingEditId`, which the watcher sets when it files the edit,
 * so this is a no-op for any edit the watcher did not author.
 */
export async function syncWatcherCandidate(
  edit: typeof pendingEdits.$inferSelect,
  outcome: { status: "approved"; entityId: number } | { status: "rejected" },
): Promise<void> {
  if (edit.entityType === "lens") {
    await db
      .update(dpreviewLensCandidates)
      .set(
        outcome.status === "approved"
          ? { status: "imported", lensId: outcome.entityId }
          : { status: "rejected" },
      )
      .where(eq(dpreviewLensCandidates.pendingEditId, edit.id));
    return;
  }
  if (edit.entityType === "camera") {
    await db
      .update(dpreviewCameraCandidates)
      .set(
        outcome.status === "approved"
          ? { status: "imported", cameraId: outcome.entityId }
          : { status: "rejected" },
      )
      .where(eq(dpreviewCameraCandidates.pendingEditId, edit.id));
  }
}

/**
 * Apply one pending edit (the "approve" action): re-validates the changes
 * against the field allowlist, creates or updates the entity, writes the
 * revision, marks the edit approved, and revalidates the public page.
 *
 * On "entity_missing" the edit is auto-rejected before returning.
 * Shared by the single-edit route and the bulk approve-all endpoint.
 */
export async function applyPendingEditApproval(
  edit: typeof pendingEdits.$inferSelect,
  adminId: number,
): Promise<ApprovalResult> {
  const entityType = edit.entityType as EntityType;
  const table = entityTables[entityType];
  const rawChanges = edit.changes as Record<string, unknown>;

  // Re-validate changes against the allowed field list (defense in depth)
  const allowedFields: Record<string, string[]> = {
    lens: [
      "name", "url", "brand", "description", "lensType", "era", "productionStatus",
      "systemId",
      "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
      "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
      "lensElements", "lensGroups", "diaphragmBlades",
      "yearIntroduced", "yearDiscontinued",
      "isZoom", "isMacro", "isPrime", "hasStabilization", "hasAutofocus",
      "coverage",
      "systemIds",
    ],
    camera: [
      "name", "url", "description", "alias",
      "systemId",
      "sensorType", "sensorSize", "megapixels", "resolution",
      "yearIntroduced", "yearDiscontinued", "productionStatus", "bodyType",
      "shutterType", "shutterControl", "weightG",
    ],
    system: ["name", "manufacturer", "mountType", "description"],
    collection: ["name", "description"],
    series: ["name", "description"],
  };
  const allowed = new Set(allowedFields[entityType] ?? []);
  const changes: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawChanges)) {
    if (!allowed.has(key)) continue;
    const normalized = normalizeControlledValue(key, val);
    // A value the vocabulary cannot place is dropped rather than written: these
    // columns are filtered with exact equality, so one stray spelling is a
    // filter that silently returns nothing.
    if (normalized !== undefined) {
      if (normalized !== null) changes[key] = normalized;
      continue;
    }
    changes[key] = val;
  }

  // sensorSize and bodyType have a vocabulary too, but the right label depends
  // on whether the body is digital ("SLR" is a DSLR with megapixels, "35mm" is
  // Full frame), so they are normalised here with the row's megapixels. This is
  // where a DPReview audit correction such as "Mid-size SLR" would otherwise
  // reach the table verbatim.
  if (
    entityType === "camera" &&
    (typeof changes.sensorSize === "string" || typeof changes.bodyType === "string")
  ) {
    let megapixels: unknown = changes.megapixels;
    if (megapixels === undefined && edit.entityId !== 0) {
      const [row] = await db
        .select({ megapixels: cameras.megapixels })
        .from(cameras)
        .where(eq(cameras.id, edit.entityId))
        .limit(1);
      megapixels = row?.megapixels ?? null;
    }
    // A new DPReview camera whose page has no pixel count still names its
    // sensor type, and no film body has one.
    if (megapixels == null && typeof changes.sensorType === "string" && changes.sensorType.trim()) {
      megapixels = true;
    }
    if (typeof changes.sensorSize === "string") {
      changes.sensorSize = normalizeSensorSize(changes.sensorSize, megapixels);
    }
    if (typeof changes.bodyType === "string") {
      changes.bodyType = normalizeBodyType(changes.bodyType, megapixels);
    }
  }

  // The lens's other mounts go to lens_systems once the row is written, not
  // onto the row itself.
  let proposedMounts: number[] | null = null;
  if (entityType === "lens" && "systemIds" in changes) {
    proposedMounts = parseExtraSystemIds(changes.systemIds, null);
    delete changes.systemIds;
  }

  if (Object.keys(changes).length === 0 && proposedMounts === null) {
    return { ok: false, reason: "no_valid_changes" };
  }

  const isNewEntity = edit.entityId === 0;

  // Also allow "slug" for new entity creation only — never on updates
  if (isNewEntity && rawChanges.slug) changes.slug = rawChanges.slug;

  // New lens and camera creations may also carry scraped specs and R2-hosted
  // images. Only the submissions API (whose field whitelist excludes these)
  // and the CRON_SECRET-protected DPReview watcher write entityId=0 edits;
  // the shape and R2-host checks below are defense in depth.
  if (isNewEntity && (entityType === "lens" || entityType === "camera")) {
    const specs = rawChanges.specs;
    if (
      specs &&
      typeof specs === "object" &&
      !Array.isArray(specs) &&
      Object.values(specs).every((v) => typeof v === "string")
    ) {
      changes.specs = specs;
    }

    const images = rawChanges.images;
    const r2Public = process.env.R2_PUBLIC_URL;
    if (
      r2Public &&
      Array.isArray(images) &&
      images.length > 0 &&
      images.every((img) => {
        if (!img || typeof img !== "object") return false;
        const { src, alt } = img as { src?: unknown; alt?: unknown };
        return (
          typeof src === "string" &&
          src.startsWith(`${r2Public}/`) &&
          typeof alt === "string"
        );
      })
    ) {
      changes.images = images;
    }
  }

  /*
   * A mount that has since been merged away.
   *
   * Edits queued before a mount consolidation still name the id they were
   * written with, and the trigger that mirrors lenses.system_id into
   * lens_systems fails its foreign key on insert or update. That surfaced as
   * "failed query: insert into lenses", which points at the wrong table and
   * gives an admin nothing to act on.
   */
  if (typeof changes.systemId === "number") {
    if (!isSystemId(changes.systemId)) return { ok: false, reason: "stale_system" };
    const [system] = await db
      .select({ id: systems.id })
      .from(systems)
      .where(eq(systems.id, changes.systemId))
      .limit(1);
    if (!system) return { ok: false, reason: "stale_system" };
  }

  let targetEntityId: number;

  if (isNewEntity) {
    // Create a new entity
    if (!changes.name) {
      return { ok: false, reason: "missing_name" };
    }

    const insertData: Record<string, unknown> = { ...changes };
    // Ensure required defaults
    if (entityType === "lens") {
      insertData.specs = insertData.specs ?? {};
      insertData.images = insertData.images ?? [];
      insertData.isZoom = insertData.isZoom ?? false;
      insertData.isMacro = insertData.isMacro ?? false;
      insertData.isPrime = insertData.isPrime ?? false;
      insertData.hasStabilization = insertData.hasStabilization ?? false;
      insertData.hasAutofocus = insertData.hasAutofocus ?? false;
    } else if (entityType === "camera") {
      insertData.specs = insertData.specs ?? {};
      insertData.images = insertData.images ?? [];
      insertData.brand = await inferCameraBrand(String(changes.name));
    }

    const [created] = await db
      .insert(table)
      .values(insertData as never)
      .returning({ id: table.id });
    targetEntityId = created.id;
  } else {
    // Verify entity still exists
    const [entity] = await db
      .select({ id: table.id })
      .from(table)
      .where(eq(table.id, edit.entityId))
      .limit(1);

    if (!entity) {
      // Entity was deleted since the edit was submitted — auto-reject
      await db
        .update(pendingEdits)
        .set({
          status: "rejected",
          reviewedByUserId: adminId,
          reviewedAt: new Date(),
          rejectReason: "Entity no longer exists",
        })
        .where(eq(pendingEdits.id, edit.id));
      return { ok: false, reason: "entity_missing" };
    }

    // A new primary mount without a list of the others keeps them and drops
    // the old primary, as a direct edit does. Worked out now rather than when
    // the edit was queued, so mounts added meanwhile are not undone.
    if (entityType === "lens" && (proposedMounts !== null || "systemId" in changes)) {
      const [row] = await db
        .select({ systemId: lenses.systemId })
        .from(lenses)
        .where(eq(lenses.id, edit.entityId))
        .limit(1);
      await recordMountBaseline(edit.entityId);
      if (proposedMounts === null) {
        proposedMounts = await extrasAfterPrimaryChange(
          edit.entityId,
          row?.systemId ?? null,
          (changes.systemId as number | null) ?? null,
        );
      }
    }

    // Apply the update
    if (Object.keys(changes).length > 0) {
      await db.update(table).set(changes).where(eq(table.id, edit.entityId));
    }
    targetEntityId = edit.entityId;
  }

  let mountsChanged = false;
  if (proposedMounts !== null) {
    // Read the primary back rather than trusting the edit: it may not have
    // touched it. A mount merged away since the edit was queued is dropped.
    const [row] = await db
      .select({ systemId: lenses.systemId })
      .from(lenses)
      .where(eq(lenses.id, targetEntityId))
      .limit(1);
    mountsChanged = await syncLensSystems(
      targetEntityId,
      row?.systemId,
      await existingSystemIds(proposedMounts),
    );
  }

  // Create revision attributed to the original submitter
  await createRevision({
    entityType,
    entityId: targetEntityId,
    summary: edit.summary,
    userId: edit.userId,
    ipHash: edit.ipHash,
    autoPatrol: true, // Admin-approved edits are auto-patrolled
  });

  // Mark as approved
  await db
    .update(pendingEdits)
    .set({
      status: "approved",
      reviewedByUserId: adminId,
      reviewedAt: new Date(),
    })
    .where(eq(pendingEdits.id, edit.id));

  // The watcher must not propose this product again next week.
  await syncWatcherCandidate(edit, { status: "approved", entityId: targetEntityId });

  // Revalidate the public page for this entity
  const [entity] = await db
    .select({ slug: table.slug })
    .from(table)
    .where(eq(table.id, targetEntityId))
    .limit(1);

  if (entity) {
    if (entityType === "lens" || entityType === "camera") {
      // A new row shows up in every list; an edit only where its fields do.
      const scope =
        isNewEntity || mountsChanged || touchesLists(entityType, Object.keys(changes))
          ? "lists"
          : "row";
      revalidateEntity(entityType, entity.slug, scope);
    } else {
      revalidatePath(`${pathPrefixes[entityType]}/${entity.slug}`);
    }
  }

  return { ok: true, entityId: targetEntityId };
}
