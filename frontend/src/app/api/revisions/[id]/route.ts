import { NextRequest, NextResponse } from "next/server";
import { getRevision, diffRevisions } from "@/lib/revisions";
import { db } from "@/db";
import { revisions } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { systemNamesById } from "@/lib/lens-systems";

type Diff = ReturnType<typeof diffRevisions>;

// Mount fields hold ids; the history shows the mount's name.
const MOUNT_FIELDS = new Set(["systemId", "systemIds"]);

async function nameMounts(diff: Diff): Promise<Diff> {
  const mountDiffs = diff.filter((d) => MOUNT_FIELDS.has(d.field));
  if (mountDiffs.length === 0) return diff;
  const ids = mountDiffs
    .flatMap((d) => [d.oldValue, d.newValue].flat())
    .filter((v): v is number => Number.isInteger(v));
  const names = await systemNamesById(ids);
  const name = (v: unknown) => (typeof v === "number" ? (names[v] ?? `Mount ${v}`) : v);
  const nameAll = (v: unknown) => (Array.isArray(v) ? v.map(name) : name(v));
  return diff.map((d) =>
    MOUNT_FIELDS.has(d.field) ? { ...d, oldValue: nameAll(d.oldValue), newValue: nameAll(d.newValue) } : d,
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const revisionId = parseInt(id, 10);
  if (Number.isNaN(revisionId)) {
    return NextResponse.json({ error: "Invalid revision ID" }, { status: 400 });
  }

  const revision = await getRevision(revisionId);
  if (!revision) {
    return NextResponse.json({ error: "Revision not found" }, { status: 404 });
  }

  // Compute diff against previous revision if one exists
  let diff = null;
  if (revision.revisionNumber > 1) {
    const [prev] = await db
      .select({ data: revisions.data })
      .from(revisions)
      .where(
        and(
          eq(revisions.entityType, revision.entityType),
          eq(revisions.entityId, revision.entityId),
          eq(revisions.revisionNumber, revision.revisionNumber - 1)
        )
      )
      .limit(1);
    if (prev) {
      diff = await nameMounts(
        diffRevisions(
          prev.data as Record<string, unknown>,
          revision.data as Record<string, unknown>
        )
      );
    }
  }

  return NextResponse.json({ revision, diff });
}
