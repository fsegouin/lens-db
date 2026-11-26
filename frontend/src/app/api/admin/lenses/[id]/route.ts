import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { db } from "@/db";
import { lenses, systems } from "@/db/schema";
import { requireAdminAPI, getAdminUserFromToken } from "@/lib/admin-auth";
import { createRevision } from "@/lib/revisions";
import { recordMountBaseline, syncLensSystems } from "@/lib/lens-systems";
import { revalidateEntity, touchesLists } from "@/lib/revalidate-entity";
import { eq } from "drizzle-orm";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const token = request.cookies.get("user_session")?.value;
  const authError = await requireAdminAPI(token);
  if (authError) return authError;

  const { id } = await params;
  const result = await db
    .select({
      id: lenses.id,
      name: lenses.name,
      slug: lenses.slug,
      url: lenses.url,
      brand: lenses.brand,
      systemId: lenses.systemId,
      systemName: systems.name,
      description: lenses.description,
      lensType: lenses.lensType,
      era: lenses.era,
      productionStatus: lenses.productionStatus,
      focalLengthMin: lenses.focalLengthMin,
      focalLengthMax: lenses.focalLengthMax,
      apertureMin: lenses.apertureMin,
      apertureMax: lenses.apertureMax,
      weightG: lenses.weightG,
      filterSizeMm: lenses.filterSizeMm,
      minFocusDistanceM: lenses.minFocusDistanceM,
      maxMagnification: lenses.maxMagnification,
      lensElements: lenses.lensElements,
      lensGroups: lenses.lensGroups,
      diaphragmBlades: lenses.diaphragmBlades,
      yearIntroduced: lenses.yearIntroduced,
      yearDiscontinued: lenses.yearDiscontinued,
      isZoom: lenses.isZoom,
      isMacro: lenses.isMacro,
      isPrime: lenses.isPrime,
      hasStabilization: lenses.hasStabilization,
      hasAutofocus: lenses.hasAutofocus,
      coverage: lenses.coverage,
      specs: lenses.specs,
      images: lenses.images,
      createdAt: lenses.createdAt,
    })
    .from(lenses)
    .leftJoin(systems, eq(lenses.systemId, systems.id))
    .where(eq(lenses.id, parseInt(id, 10)))
    .then((r) => r[0]);

  if (!result) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json(result);
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const token = request.cookies.get("user_session")?.value;
  const authError = await requireAdminAPI(token);
  if (authError) return authError;

  const { id } = await params;
  const admin = await getAdminUserFromToken(token);
  const body = await request.json();

  const updates: Record<string, unknown> = {};
  const fields = [
    "name", "slug", "url", "brand", "systemId", "description",
    "lensType", "era", "productionStatus",
    "focalLengthMin", "focalLengthMax", "apertureMin", "apertureMax",
    "weightG", "filterSizeMm", "minFocusDistanceM", "maxMagnification",
    "lensElements", "lensGroups", "diaphragmBlades",
    "yearIntroduced", "yearDiscontinued",
    "isZoom", "isMacro", "isPrime", "hasStabilization", "hasAutofocus", "coverage",
    "specs", "images",
  ];

  for (const field of fields) {
    if (body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  // Normalize empty strings to null for optional text fields
  const textFields = [
    "url", "brand", "description", "lensType", "era", "productionStatus", "coverage",
  ];
  for (const field of textFields) {
    if (updates[field] === "") updates[field] = null;
  }

  // The form sends every field, so work out which ones actually changed
  // before deciding how much cache the edit has to clear.
  const [previous] = await db
    .select()
    .from(lenses)
    .where(eq(lenses.id, parseInt(id, 10)))
    .limit(1);
  if (!previous) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const before = previous as Record<string, unknown>;
  if (Array.isArray(body.systemIds) || updates.systemId !== undefined) {
    await recordMountBaseline(previous.id);
  }

  const [updated] = await db
    .update(lenses)
    .set(updates)
    .where(eq(lenses.id, parseInt(id, 10)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let mountsChanged = false;
  if (Array.isArray(body.systemIds)) {
    mountsChanged = await syncLensSystems(updated.id, updated.systemId, body.systemIds);
  }

  await createRevision({
    entityType: "lens",
    entityId: parseInt(id, 10),
    userId: admin!.id,
    summary: "Admin edit",
    autoPatrol: true,
  });

  const changed = Object.keys(updates).filter(
    (k) => String(updates[k] ?? "") !== String(before[k] ?? ""),
  );
  revalidateEntity(
    "lens",
    updated.slug,
    mountsChanged || touchesLists("lens", changed) ? "lists" : "row",
  );
  if (updated.slug !== previous.slug) revalidatePath(`/lenses/${previous.slug}`);

  return NextResponse.json(updated);
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const token = request.cookies.get("user_session")?.value;
  const authError = await requireAdminAPI(token);
  if (authError) return authError;

  const { id } = await params;
  const [deleted] = await db
    .delete(lenses)
    .where(eq(lenses.id, parseInt(id, 10)))
    .returning({ slug: lenses.slug });

  if (deleted) {
    revalidatePath(`/lenses/${deleted.slug}`);
    revalidateTag("lenses", "max");
  }

  return NextResponse.json({ success: true });
}
