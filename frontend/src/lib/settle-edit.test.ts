import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { pendingEdits } from "../db/schema.ts";
import { settlePendingEdit } from "./settle-edit.ts";

describe("settlePendingEdit", () => {
  const client = new PGlite();
  const db = drizzle(client);

  before(async () => {
    await client.exec(`
      create table pending_edits (
        id integer primary key,
        entity_type text, entity_id integer, changes jsonb, summary text, user_id integer, ip_hash text,
        status text not null default 'pending',
        reviewed_by_user_id integer, reviewed_at timestamptz, reject_reason text,
        created_at timestamptz default now()
      );
      insert into pending_edits (id, entity_id) values (1, 0), (2, 0);
    `);
  });
  after(() => client.close());

  const read = async (id: number) => {
    const [row] = await db.select().from(pendingEdits).where(eq(pendingEdits.id, id));
    return { status: row.status, reviewer: row.reviewedByUserId, entityId: row.entityId, reason: row.rejectReason };
  };

  it("keeps the first outcome and turns the second away", async () => {
    assert.equal(await settlePendingEdit(db, 1, { status: "approved", reviewedByUserId: 10, entityId: 653 }), true);
    assert.equal(
      await settlePendingEdit(db, 1, { status: "rejected", reviewedByUserId: 11, rejectReason: "Not a camera" }),
      false,
    );
    assert.deepEqual(await read(1), { status: "approved", reviewer: 10, entityId: 653, reason: null });
  });

  it("leaves the edit pending when the write it settles fails", async () => {
    await assert.rejects(
      db.transaction(async (tx) => {
        await settlePendingEdit(tx, 2, { status: "approved", reviewedByUserId: 10 });
        throw new Error("the entry could not be written");
      }),
    );
    assert.deepEqual(await read(2), { status: "pending", reviewer: null, entityId: 0, reason: null });
  });
});
