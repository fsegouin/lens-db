import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { pendingEdits } from "@/db/schema";
import { requireAdminAPI } from "@/lib/admin-auth";
import { getCurrentUser } from "@/lib/user-auth";
import {
  applyPendingEditApproval,
  applySubmissionMerge,
  loadSubmissionMerge,
  notifyEditReviewed,
  syncWatcherCandidate,
} from "@/lib/pending-edits";
import { getCitations } from "@/lib/citations";
import { systemNamesById } from "@/lib/lens-systems";
import { settlePendingEdit } from "@/lib/settle-edit";
import { isRowId, isSystemId } from "@/lib/system-ids";
import { eq } from "drizzle-orm";

const REFUSALS = {
  not_a_submission: { error: "Only a new lens or camera can be merged into an entry", status: 400 },
  entry_missing: { error: "That entry no longer exists", status: 404 },
  entry_merged: { error: "That entry was itself merged into another one; pick that one instead", status: 409 },
  nothing_taken: { error: "Pick at least one value to keep, or reject the submission", status: 400 },
  already_reviewed: { error: "This edit has already been reviewed", status: 409 },
} as const;

function refuse(reason: keyof typeof REFUSALS) {
  const { error, status } = REFUSALS[reason];
  return NextResponse.json({ error }, { status });
}

/**
 * ?into=<id>: a submitted lens or camera beside the existing entry it may be,
 * for the reviewer to pick what that entry takes from it.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authError = await requireAdminAPI(request.cookies.get("user_session")?.value);
  if (authError) return authError;

  const editId = parseInt((await params).id, 10);
  const intoId = parseInt(new URL(request.url).searchParams.get("into") ?? "", 10);
  if (!isRowId(editId) || !isRowId(intoId)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }
  const [edit] = await db.select().from(pendingEdits).where(eq(pendingEdits.id, editId)).limit(1);
  if (!edit) return NextResponse.json({ error: "Pending edit not found" }, { status: 404 });
  if (edit.status !== "pending") return refuse("already_reviewed");

  const merge = await loadSubmissionMerge(edit, intoId);
  if (!merge.ok) return refuse(merge.reason);

  const { entityType, keeper, submission, newMounts } = merge;
  const [citations, systemNames] = await Promise.all([
    getCitations(entityType, intoId),
    systemNamesById([keeper.systemId, submission.systemId, ...newMounts].filter(isSystemId)),
  ]);
  return NextResponse.json({
    entityType,
    keeper,
    submission,
    newMounts,
    systemNames,
    citations: Object.fromEntries(
      [...citations].map(([field, c]) => [field, { sourceName: c.sourceName, sourceUrl: c.sourceUrl }]),
    ),
  });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const token = request.cookies.get("user_session")?.value;
  const authError = await requireAdminAPI(token);
  if (authError) return authError;

  const admin = await getCurrentUser();
  if (!admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const editId = parseInt(id, 10);
  if (!isRowId(editId)) {
    return NextResponse.json({ error: "Invalid ID" }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  if (!body || !["approve", "reject", "merge"].includes(body.action)) {
    return NextResponse.json(
      { error: "Invalid action. Use 'approve', 'reject' or 'merge'" },
      { status: 400 }
    );
  }

  const [edit] = await db
    .select()
    .from(pendingEdits)
    .where(eq(pendingEdits.id, editId))
    .limit(1);

  if (!edit) {
    return NextResponse.json({ error: "Pending edit not found" }, { status: 404 });
  }

  if (edit.status !== "pending") {
    return NextResponse.json(
      { error: "This edit has already been reviewed" },
      { status: 400 }
    );
  }

  if (body.action === "reject") {
    const rejected = await settlePendingEdit(db, editId, {
      status: "rejected",
      reviewedByUserId: admin.id,
      rejectReason: body.reason || null,
    });
    if (!rejected) return refuse("already_reviewed");

    // A rejected watcher submission must not be proposed again either.
    await syncWatcherCandidate(edit, { status: "rejected" });

    await notifyEditReviewed(edit, { status: "rejected", reason: body.reason || null }, admin.id);

    return NextResponse.json({ success: true, action: "rejected" });
  }

  if (body.action === "merge") {
    const { intoId, take, addMounts } = body;
    const valid =
      isRowId(intoId) &&
      Array.isArray(take) &&
      take.every((key: unknown) => typeof key === "string") &&
      Array.isArray(addMounts) &&
      addMounts.every(isSystemId);
    if (!valid) {
      return NextResponse.json({ error: "merge needs intoId, take and addMounts" }, { status: 400 });
    }
    const merged = await applySubmissionMerge(edit, { intoId, take, addMounts }, admin.id);
    if (!merged.ok) return refuse(merged.reason);

    await notifyEditReviewed(edit, { status: "approved", entityId: merged.entityId, merged: true }, admin.id);

    return NextResponse.json({ success: true, action: "merged", taken: merged.taken });
  }

  // Approve: apply the changes to the entity
  const result = await applyPendingEditApproval(edit, admin.id);

  if (!result.ok) {
    if (result.reason === "already_reviewed") return refuse("already_reviewed");
    if (result.reason === "entity_missing") {
      return NextResponse.json(
        { error: "Entity no longer exists. Edit has been rejected." },
        { status: 404 }
      );
    }
    if (result.reason === "missing_name") {
      return NextResponse.json({ error: "New entity must have a name" }, { status: 400 });
    }
    if (result.reason === "stale_system") {
      return NextResponse.json(
        { error: "The mount this edit names has since been merged away. Reject it, or edit the entry directly." },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "No valid changes in this edit" }, { status: 400 });
  }

  await notifyEditReviewed(edit, { status: "approved", entityId: result.entityId }, admin.id);

  return NextResponse.json({ success: true, action: "approved" });
}
