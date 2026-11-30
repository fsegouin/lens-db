import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { pendingEdits } from "../db/schema.ts";

/**
 * Records the outcome of an edit that is still pending, and says whether it
 * was. Two reviews of one edit can both have read it as pending, so each
 * approval, merge and rejection goes through here and only the first counts.
 * One that also writes the entry passes its transaction, so that a write that
 * fails leaves the edit pending.
 */
export async function settlePendingEdit<T extends PgQueryResultHKT>(
  executor: Pick<PgDatabase<T>, "update">,
  editId: number,
  outcome: {
    status: "approved" | "rejected";
    reviewedByUserId: number;
    rejectReason?: string | null;
    /** The entry a submission was merged into. */
    entityId?: number;
  },
): Promise<boolean> {
  const settled = await executor
    .update(pendingEdits)
    .set({ ...outcome, reviewedAt: new Date() })
    .where(and(eq(pendingEdits.id, editId), eq(pendingEdits.status, "pending")))
    .returning({ id: pendingEdits.id });
  return settled.length > 0;
}
