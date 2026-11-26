import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { pathPrefixes } from "@/lib/pending-edits";
import { normalizeControlledValue, refusedValueMessage } from "@/lib/controlled-value";
import { revalidateEntity, touchesLists } from "@/lib/revalidate-entity";
import { lenses, cameras, systems, collections, lensSeries, pendingEdits } from "@/db/schema";
import { requireUserAPI } from "@/lib/user-auth";
import { createRevision, type EntityType } from "@/lib/revisions";
import { validateEdit, getUserTier } from "@/lib/edit-validation";
import { getClientIP, hashIP } from "@/lib/api-utils";
import { createRateLimit } from "@/lib/rate-limit";
import { eq } from "drizzle-orm";
import { normalizeSensorSize } from "@/lib/sensor-size";
import { normalizeBodyType } from "@/lib/body-type";
import {
  existingSystemIds,
  extrasAfterPrimaryChange,
  recordMountBaseline,
  syncLensSystems,
} from "@/lib/lens-systems";
import { isSystemId, parseExtraSystemIds } from "@/lib/system-ids";

const editLimiter = createRateLimit("edits", 30, "3600 s"); // 30 edits per hour

const entityTables = {
  lens: lenses,
  camera: cameras,
  system: systems,
  collection: collections,
  series: lensSeries,
} as const;

// Editable fields per entity type (excludes engagement/internal fields)
const editableFields: Record<EntityType, string[]> = {
  lens: [
    "name", "url", "brand", "description", "lensType", "era", "productionStatus",
    "systemId",
    "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
    "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
    "lensElements", "lensGroups", "diaphragmBlades",
    "yearIntroduced", "yearDiscontinued",
    "isZoom", "isMacro", "isPrime", "hasStabilization", "hasAutofocus",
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

// Text fields that should be normalized (empty string → null)
const textFieldSets: Record<EntityType, string[]> = {
  lens: ["url", "brand", "description", "lensType", "era", "productionStatus"],
  camera: [
    "url", "description", "alias", "sensorType", "sensorSize", "resolution", "bodyType",
    "productionStatus", "shutterType", "shutterControl",
  ],
  system: ["manufacturer", "mountType", "description"],
  collection: ["description"],
  series: ["description"],
};

// Numeric fields that need Number() coercion
const numericFields = new Set([
  "systemId",
  "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
  "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
  "lensElements", "lensGroups", "diaphragmBlades",
  "yearIntroduced", "yearDiscontinued", "megapixels",
]);

export async function POST(request: NextRequest) {
  const token = request.cookies.get("user_session")?.value;
  const authResult = await requireUserAPI(token);
  if (authResult instanceof NextResponse) return authResult;
  const { user } = authResult;

  // Rate limit per user
  const { success: rateLimitOk } = await editLimiter.limit(`edit:${user.id}`);
  if (!rateLimitOk) {
    return NextResponse.json({ error: "Too many edits. Please wait before editing again." }, { status: 429 });
  }

  const body = await request.json();
  const { entityType, entityId, summary, changes } = body as {
    entityType: string;
    entityId: number;
    summary: string;
    changes: Record<string, unknown>;
  };

  // Validate entity type
  if (!entityType || !Object.hasOwn(entityTables, entityType)) {
    return NextResponse.json({ error: "Invalid entity type" }, { status: 400 });
  }
  const type = entityType as EntityType;

  if (!entityId || !Number.isInteger(entityId)) {
    return NextResponse.json({ error: "Invalid entity ID" }, { status: 400 });
  }

  if (!summary || typeof summary !== "string" || summary.trim().length < 3 || summary.trim().length > 500) {
    return NextResponse.json(
      { error: "Edit summary must be 3-500 characters" },
      { status: 400 }
    );
  }

  if (!changes || typeof changes !== "object" || Object.keys(changes).length === 0) {
    return NextResponse.json({ error: "No changes provided" }, { status: 400 });
  }

  // Fetch current entity
  const table = entityTables[type];
  const [current] = await db
    .select()
    .from(table)
    .where(eq(table.id, entityId))
    .limit(1);
  if (!current) {
    return NextResponse.json({ error: "Entity not found" }, { status: 404 });
  }

  const currentData = current as Record<string, unknown>;

  // Build updates from allowed fields only
  const allowed = editableFields[type];
  const updates: Record<string, unknown> = {};
  for (const field of allowed) {
    if (changes[field] !== undefined) {
      let val = changes[field];
      if (numericFields.has(field)) {
        val = val != null && val !== "" ? Number(val) : null;
        if (val !== null && (!Number.isFinite(val))) {
          return NextResponse.json({ error: `${field} must be a finite number` }, { status: 400 });
        }
      }
      updates[field] = val;
    }
  }

  // Normalize empty strings to null
  const textFields = textFieldSets[type];
  for (const field of textFields) {
    if (updates[field] === "") updates[field] = null;
  }
  // The same vocabularies the review queue applies on approval. An edit from
  // a trusted account is written straight away, so without this it reached
  // the table verbatim, and these columns are matched with exact equality.
  for (const [field, val] of Object.entries(updates)) {
    const normalized = normalizeControlledValue(field, val);
    if (normalized === undefined) continue;
    if (normalized === null) {
      return NextResponse.json({ error: refusedValueMessage(field, val) }, { status: 400 });
    }
    updates[field] = normalized;
  }
  if (type === "camera") {
    const megapixels = updates.megapixels !== undefined ? updates.megapixels : currentData.megapixels;
    if (updates.sensorSize !== undefined) {
      updates.sensorSize = normalizeSensorSize(updates.sensorSize, megapixels);
    }
    if (updates.bodyType !== undefined) {
      updates.bodyType = normalizeBodyType(updates.bodyType, megapixels);
    }
  }

  // A lens's mounts live in lens_systems, not on its row. `systemIds` is the
  // whole list of its other mounts.
  if (type === "lens" && changes.systemIds !== undefined) {
    const primary = (updates.systemId !== undefined ? updates.systemId : currentData.systemId) as number | null;
    const extras = parseExtraSystemIds(changes.systemIds, primary);
    if (!extras) {
      return NextResponse.json({ error: "systemIds must be a list of mount ids" }, { status: 400 });
    }
    if ((await existingSystemIds(extras)).length !== extras.length) {
      return NextResponse.json({ error: "One of those mounts does not exist" }, { status: 400 });
    }
    updates.systemIds = extras;
  }

  // system_id references systems (and a lens's trigger mirrors it into
  // lens_systems), so a mount merged away since the editor loaded the list
  // would fail the write with a database error.
  if (
    typeof updates.systemId === "number" &&
    (!isSystemId(updates.systemId) || (await existingSystemIds([updates.systemId])).length === 0)
  ) {
    return NextResponse.json({ error: "That mount does not exist" }, { status: 400 });
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No valid changes provided" }, { status: 400 });
  }

  // Validate the edit
  const validationError = await validateEdit({
    user,
    entityType: type,
    protectionLevel: currentData.protectionLevel as string | null,
    newData: { ...currentData, ...updates },
    oldData: currentData,
  });
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 403 });
  }

  const ipHash = await hashIP(getClientIP(request));
  const userTier = getUserTier(user);
  const canAutoApply = userTier !== "none";

  if (!canAutoApply) {
    // Queue the edit for admin review
    const [pending] = await db
      .insert(pendingEdits)
      .values({
        entityType: type,
        entityId,
        changes: updates,
        summary: summary.trim(),
        userId: user.id,
        ipHash,
      })
      .returning({ id: pendingEdits.id });

    return NextResponse.json({
      success: true,
      pending: true,
      pendingEditId: pending.id,
      message: "Your edit has been submitted for review. An admin will approve it shortly.",
    });
  }

  // Apply the update immediately for autoconfirmed/trusted/admin users
  const { systemIds, ...columnUpdates } = updates;
  let mountsChanged = false;
  if (type === "lens" && (systemIds !== undefined || columnUpdates.systemId !== undefined)) {
    const primary = (columnUpdates.systemId !== undefined ? columnUpdates.systemId : currentData.systemId) as number | null;
    // Both read before the row update, whose trigger adds the new primary.
    await recordMountBaseline(entityId);
    const extras = Array.isArray(systemIds)
      ? (systemIds as number[])
      : await extrasAfterPrimaryChange(entityId, currentData.systemId as number | null, primary);
    if (Object.keys(columnUpdates).length > 0) {
      await db.update(table).set(columnUpdates).where(eq(table.id, entityId));
    }
    mountsChanged = await syncLensSystems(entityId, primary, extras);
  } else {
    await db.update(table).set(columnUpdates).where(eq(table.id, entityId));
  }

  const isAdmin = user.role === "admin";
  const isTrusted = user.role === "trusted";

  const revision = await createRevision({
    entityType: type,
    entityId,
    summary: summary.trim(),
    userId: user.id,
    ipHash,
    autoPatrol: isAdmin || isTrusted,
  });

  // The page is ISR with a week's revalidate. Approval busts it; a direct
  // apply did not, so a trusted editor's own correction could stay hidden
  // from them for days, which reads as the edit having been lost.
  const slug = typeof currentData.slug === "string" ? currentData.slug : null;
  if (slug) {
    if (type === "lens" || type === "camera") {
      revalidateEntity(
        type,
        slug,
        mountsChanged || touchesLists(type, Object.keys(columnUpdates)) ? "lists" : "row",
      );
    } else {
      revalidatePath(`${pathPrefixes[type]}/${slug}`);
    }
  }

  return NextResponse.json({
    success: true,
    pending: false,
    revisionId: revision.id,
    revisionNumber: revision.revisionNumber,
  });
}
