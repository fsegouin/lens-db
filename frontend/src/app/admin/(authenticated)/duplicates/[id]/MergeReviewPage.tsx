"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { MergeTable, mergeRows, takeStats, type Citation, type MergeRefs } from "@/components/admin/MergeTable";
import { defaultTake, type EntityRecord, type MergeEntityType } from "@/lib/entity-merge";

type Side = {
  record: EntityRecord;
  citations: Record<string, Citation>;
};

type Payload = {
  flag: {
    id: number;
    sourceEntityId: number;
    targetEntityId: number;
    reason: string | null;
    status: string;
  };
  entityType: MergeEntityType;
  source: Side;
  target: Side;
  refs: MergeRefs;
};

export default function MergeReviewPage({ flagId }: { flagId: number }) {
  const router = useRouter();
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Which of the two rows survives. The flag's target is the default, as the
  // old one-click buttons had it; a resolved flag shows whichever one did.
  const [keepSide, setKeepSide] = useState<"target" | "source">("target");
  const [take, setTake] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"confirm" | "dismiss" | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/duplicates/${flagId}`);
        const json = (await res.json()) as Payload & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(json.error ?? "Could not load this flag");
          return;
        }
        if (json.flag.status !== "pending" && json.target.record.mergedIntoId === json.source.record.id) {
          setKeepSide("source");
        }
        setData(json);
      } catch {
        if (!cancelled) setError("Could not load this flag");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [flagId]);

  const pending = data?.flag.status === "pending";
  const keeperSide = data ? (keepSide === "target" ? data.target : data.source) : null;
  const loserSide = data ? (keepSide === "target" ? data.source : data.target) : null;
  const keeper = keeperSide?.record ?? null;
  const loser = loserSide?.record ?? null;

  const rows = useMemo(
    () => (data && keeper && loser ? mergeRows(data.entityType, keeper, loser, take) : []),
    [data, keeper, loser, take],
  );

  const resetToDefault = useCallback(() => {
    if (!data || !keeper || !loser) return;
    setTake(new Set(pending ? defaultTake(data.entityType, keeper, loser) : []));
  }, [data, keeper, loser, pending]);

  // Recompute the default whenever the pair or the keeper side changes.
  useEffect(() => {
    resetToDefault();
  }, [resetToDefault]);

  async function resolve(action: "confirm" | "dismiss") {
    if (!data || !keeper || !loser) return;
    setBusy(action);
    try {
      const res = await fetch(`/api/admin/duplicates/${flagId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          action === "confirm"
            ? { action, keepEntityId: keeper.id, take: [...take] }
            : { action },
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? "That did not save");
        return;
      }
      if (action === "confirm") {
        const n = (json.taken as string[]).length;
        toast.success(
          n === 0
            ? `Merged. "${String(keeper.name)}" kept every field as it was.`
            : `Merged. "${String(keeper.name)}" took ${n} field${n === 1 ? "" : "s"}.`,
        );
      } else {
        toast.success("Dismissed. The two stay separate.");
      }
      router.push("/admin/duplicates");
    } catch {
      toast.error("That did not save");
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return (
      <div className="space-y-4 p-6">
        <BackLink />
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
      </div>
    );
  }
  if (!data || !keeper || !loser || !keeperSide || !loserSide) {
    return (
      <div className="space-y-4 p-6">
        <BackLink />
        <p role="status" className="text-sm text-muted-foreground">Loading...</p>
      </div>
    );
  }

  const { replaces } = takeStats(rows, take);
  const nameRow = rows.find((r) => r.key === "name");
  const finalName = nameRow && take.has("name") && !nameRow.same ? String(nameRow.left) : String(keeper.name);
  const relations =
    data.entityType === "lens"
      ? "its ratings, collection and series memberships, tags and kit entries"
      : "its ratings, lens compatibility rows and kit entries";

  return (
    <div className="space-y-6 p-6">
      <BackLink />

      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
          {pending ? "Merge duplicates" : "Duplicate flag"}
        </h1>
        {pending ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            The right column is what survives. Tick a row to bring that value across from the left;
            everything unticked stays as the keeper has it. The record on the left is retired behind a
            redirect, and {relations} move to the keeper either way.
          </p>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {data.flag.status === "confirmed"
              ? "This pair was merged. What each row took is in the keeper's revision history; the values shown are as they stand now."
              : "This pair was dismissed as not the same product. Both records stay as they are."}
          </p>
        )}
        {data.flag.reason && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Reason given: {data.flag.reason}</p>
        )}
      </div>

      <MergeTable
        entityType={data.entityType}
        keeper={keeper}
        loser={loser}
        refs={data.refs}
        citations={{ keeper: keeperSide.citations, loser: loserSide.citations }}
        titles={
          pending
            ? { loser: "Retire", keeper: "Keep" }
            : data.flag.status === "confirmed"
              ? { loser: "Retired", keeper: "Kept" }
              : { loser: "Flagged", keeper: "Flagged against" }
        }
        take={take}
        onTakeChange={pending ? setTake : undefined}
        disabled={busy !== null}
        toolbar={
          <Button
            variant="outline"
            size="xs"
            className="max-sm:h-9"
            onClick={() => setKeepSide((s) => (s === "target" ? "source" : "target"))}
            disabled={busy !== null}
          >
            Swap sides
          </Button>
        }
      />

      {pending && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => resolve("confirm")} disabled={busy !== null}>
            {busy === "confirm" ? "Merging..." : <>Merge into &ldquo;{finalName}&rdquo;</>}
          </Button>
          <Button variant="ghost" onClick={() => resolve("dismiss")} disabled={busy !== null}>
            {busy === "dismiss" ? "Saving..." : "Not duplicates"}
          </Button>
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            &ldquo;{String(loser.name)}&rdquo; will redirect to the keeper. Nothing is deleted.
            {replaces > 0 && (
              <>
                {" "}
                <span className="font-medium text-amber-700 dark:text-amber-400">
                  {replaces} value{replaces === 1 ? "" : "s"} the keeper already had will be replaced.
                </span>
              </>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/admin/duplicates" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
      &larr; Duplicate flags
    </Link>
  );
}
