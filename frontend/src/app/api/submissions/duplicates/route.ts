import { NextRequest, NextResponse } from "next/server";
import { requireUserAPI } from "@/lib/user-auth";
import { rateLimiters } from "@/lib/rate-limit";
import {
  findPossibleCameras,
  findPossibleLenses,
  getCachedCameraNames,
} from "@/lib/possible-duplicates";

const LENS_FIELDS = ["brand", "focalLengthMin", "focalLengthMax", "apertureMin"];

/**
 * What the submission form asks while someone fills it in, so they learn the
 * entry exists before they have typed the rest of it. POST /api/submissions
 * makes the same check again.
 */
export async function GET(request: NextRequest) {
  const authResult = await requireUserAPI(request.cookies.get("user_session")?.value);
  if (authResult instanceof NextResponse) return authResult;

  const { success } = await rateLimiters.duplicateCheck.limit(`duplicate-check:${authResult.user.id}`);
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const text = (key: string) => searchParams.get(key)?.trim().slice(0, 200) ?? "";
  const entityType = searchParams.get("entityType");
  if (entityType !== "lens" && entityType !== "camera") {
    return NextResponse.json({ error: "Entity type must be 'lens' or 'camera'" }, { status: 400 });
  }

  const name = text("name");
  if (name.length < 2) return NextResponse.json({ possibleDuplicates: [] });

  const possibleDuplicates =
    entityType === "camera"
      ? await findPossibleCameras({ name, alias: searchParams.get("alias") }, await getCachedCameraNames())
      : await findPossibleLenses({ name, ...Object.fromEntries(LENS_FIELDS.map((f) => [f, text(f)])) });

  return NextResponse.json({ possibleDuplicates });
}
