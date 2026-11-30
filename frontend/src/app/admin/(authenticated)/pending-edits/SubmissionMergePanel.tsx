"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MergeTable, mergeRows, takeStats, type Citation } from "@/components/admin/MergeTable";
import { useEntitySearch } from "@/hooks/use-entity-search";
import { defaultTake, type EntityRecord, type MergeEntityType } from "@/lib/entity-merge";
import type { PossibleDuplicate } from "@/lib/possible-duplicates";

type Comparison = {
  intoId: number;
  keeper: EntityRecord;
  submission: EntityRecord;
  newMounts: number[];
  systemNames: Record<string, string>;
  citations: Record<string, Citation>;
};

/**
 * Settles a submission that is already listed, without leaving the queue:
 * pick the existing entry, tick what it should take, merge. When the
 * submission has nothing worth keeping, it is rejected with a note that says
 * where the entry is.
 */
export default function SubmissionMergePanel({
  editId,
  entityType,
  candidates,
  onSettled,
}: {
  editId: number;
  entityType: MergeEntityType;
  /** Entries the submission may be, best match first. */
  candidates: PossibleDuplicate[];
  onSettled: () => void;
}) {
  const searchId = useId();
  const types = useMemo(() => [entityType], [entityType]);
  const { query, results, searching, searchedQuery, handleQueryChange, reset } = useEntitySearch({ types, maxResults: 8 });

  const [intoId, setIntoId] = useState<number | null>(candidates[0]?.id ?? null);
  // Counts the picks, so picking an entry that failed to load tries it again.
  const [attempt, setAttempt] = useState(0);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [take, setTake] = useState<Set<string>>(new Set());
  const [addMounts, setAddMounts] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<"merge" | "reject" | null>(null);

  useEffect(() => {
    if (intoId === null) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/admin/pending-edits/${editId}?into=${intoId}`, {
          signal: controller.signal,
        });
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) {
          setError(json.error ?? "Could not load that entry");
          return;
        }
        const loaded: Comparison = { ...json, intoId };
        setTake(new Set(defaultTake(entityType, loaded.keeper, loaded.submission)));
        setAddMounts(new Set(loaded.newMounts));
        setComparison(loaded);
      } catch {
        if (!controller.signal.aborted) setError("Could not load that entry");
      }
    })();
    return () => controller.abort();
  }, [attempt, editId, entityType, intoId]);

  function choose(id: number) {
    reset();
    if (id === intoId && error === null) return;
    setError(null);
    setComparison(null);
    setIntoId(id);
    setAttempt((n) => n + 1);
  }

  async function settle(action: "merge" | "reject", body: Record<string, unknown>, done: string) {
    setBusy(action);
    try {
      const res = await fetch(`/api/admin/pending-edits/${editId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(json?.error ?? "That did not save");
        return;
      }
      toast.success(done);
      onSettled();
    } catch {
      toast.error("That did not save");
    } finally {
      setBusy(null);
    }
  }

  // The entry on screen is the one that was picked, never the previous pick.
  const current = comparison?.intoId === intoId ? comparison : null;
  const keeperName = current ? String(current.keeper.name) : "";
  const stats = current
    ? takeStats(mergeRows(entityType, current.keeper, current.submission, take), take)
    : { fills: 0, replaces: 0 };
  const keeping = stats.fills + stats.replaces + addMounts.size;

  function rejectAsDuplicate() {
    if (!current) return;
    const path = `${entityType === "lens" ? "/lenses" : "/cameras"}/${String(current.keeper.slug)}`;
    const reason = `${keeperName} is already in the catalogue: ${window.location.origin}${path}. If something there is missing or wrong, you can edit it from that page.`;
    settle("reject", { reason }, `Rejected. "${keeperName}" is unchanged.`);
  }

  return (
    <div className="space-y-3 border-t border-amber-200 px-3 py-3 dark:border-amber-800/50">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-zinc-600 dark:text-zinc-400">Merge into:</span>
        {candidates.map((c) => (
          <Button
            key={c.id}
            size="xs"
            className="max-sm:h-9"
            variant={c.id === intoId ? "default" : "outline"}
            aria-pressed={c.id === intoId}
            disabled={busy !== null}
            onClick={() => choose(c.id)}
          >
            {c.name}
            {c.year !== null && ` (${c.year})`}
          </Button>
        ))}
        <label htmlFor={searchId} className="sr-only">
          Find another {entityType} to merge into
        </label>
        <Input
          id={searchId}
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          placeholder={`Find another ${entityType}`}
          disabled={busy !== null}
          className="h-9 w-56 sm:h-7"
        />
        {searching && (
          <span role="status" className="text-xs text-muted-foreground">
            Searching...
          </span>
        )}
        {!searching && results.length === 0 && query.length >= 2 && searchedQuery === query && (
          <span role="status" className="text-xs text-muted-foreground">
            No {entityType} found
          </span>
        )}
      </div>

      {results.length > 0 && (
        <ul aria-label="Search results" className="flex flex-wrap gap-2">
          {results.map((r) => (
            <li key={r.id}>
              <Button
                size="xs"
                variant="outline"
                className="max-sm:h-9"
                disabled={busy !== null}
                onClick={() => choose(r.id)}
              >
                {r.name}
                {r.systemName && <span className="font-normal text-muted-foreground">{r.systemName}</span>}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {error ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : (
        intoId !== null &&
        !current && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading...
          </p>
        )
      )}

      {current && !error && (
        <>
          <div className="rounded-lg bg-background">
            <MergeTable
              entityType={entityType}
              keeper={current.keeper}
              loser={current.submission}
              refs={{ systems: current.systemNames, lenses: {} }}
              citations={{ keeper: current.citations }}
              titles={{ loser: "Submitted", keeper: "Already listed" }}
              take={take}
              onTakeChange={setTake}
              disabled={busy !== null}
              offeredOnly
            />
          </div>

          {current.newMounts.map((id) => (
            <label key={id} className="flex min-h-9 items-center gap-2 text-sm sm:min-h-6">
              <input
                type="checkbox"
                className="size-4 accent-zinc-900 dark:accent-zinc-100"
                checked={addMounts.has(id)}
                disabled={busy !== null}
                onChange={(e) => {
                  const next = new Set(addMounts);
                  if (e.target.checked) next.add(id);
                  else next.delete(id);
                  setAddMounts(next);
                }}
              />
              Also list it for {current.systemNames[id] ?? `mount ${id}`}
            </label>
          ))}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="max-sm:h-9"
              disabled={busy !== null || keeping === 0}
              onClick={() =>
                settle(
                  "merge",
                  { intoId, take: [...take], addMounts: [...addMounts] },
                  `Merged into "${keeperName}".`,
                )
              }
            >
              {busy === "merge" ? "Merging..." : <>Merge into &ldquo;{keeperName}&rdquo;</>}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:h-9"
              disabled={busy !== null}
              onClick={rejectAsDuplicate}
            >
              {busy === "reject" ? "Rejecting..." : "Keep nothing, reject as duplicate"}
            </Button>
            <span className="text-sm text-zinc-600 dark:text-zinc-400">
              No new entry is created, and the submitter is told either way.
            </span>
          </div>
        </>
      )}
    </div>
  );
}
