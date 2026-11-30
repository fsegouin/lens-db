"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { PossibleDuplicate } from "@/lib/possible-duplicates";
import SubmissionMergePanel from "./SubmissionMergePanel";

const PAGE_SIZE = 50;

type PendingEdit = {
  id: number;
  entityType: string;
  entityId: number;
  entityName: string;
  entitySlug: string | null;
  changes: Record<string, unknown>;
  /** The entity's values for the fields this edit would overwrite. */
  current: Record<string, unknown>;
  /** Listed entries a new lens or camera may be. */
  possibleDuplicates: PossibleDuplicate[];
  summary: string;
  userId: number;
  displayName: string | null;
  createdAt: string;
};

function formatDate(date: string): string {
  return new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const FIELD_NAMES: Record<string, string> = {
  systemId: "Mount",
  systemIds: "Also made for",
};

function formatFieldName(field: string): string {
  if (FIELD_NAMES[field]) return FIELD_NAMES[field];
  return field
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (s) => s.toUpperCase())
    .trim();
}

/** Where an entity of this type lives on the public site. */
function entityPath(type: string, slug: string): string | null {
  switch (type) {
    case "lens":
      return `/lenses/${slug}`;
    case "camera":
      return `/cameras/${slug}`;
    case "system":
      return `/systems/${slug}`;
    case "collection":
      return `/collections/${slug}`;
    case "series":
      return `/lenses/series/${slug}`;
    default:
      return null;
  }
}

/** Mount fields hold ids; a reviewer reads the mount's name. */
function formatFieldValue(field: string, value: unknown, systemNames: Record<number, string>): string {
  const name = (v: unknown) => (typeof v === "number" ? (systemNames[v] ?? `Mount ${v}`) : v);
  if (field === "systemId") return formatValue(name(value));
  if (field === "systemIds" && Array.isArray(value)) {
    return value.length === 0 ? "(none)" : value.map((v) => String(name(v))).join(", ");
  }
  return formatValue(value);
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    if (value.length === 0) return "(empty)";
    const items = value.map((v) =>
      v && typeof v === "object" && "src" in v ? String((v as { src: unknown }).src) : String(v)
    );
    return `${value.length} item${value.length === 1 ? "" : "s"}: ${items.join(", ")}`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value).map(([k, v]) => `${k}: ${v}`).join("; ");
    return entries.length > 300 ? `${entries.slice(0, 300)}…` : entries;
  }
  return String(value);
}

export default function PendingEditsPage() {
  const router = useRouter();
  const [edits, setEdits] = useState<PendingEdit[]>([]);
  const [total, setTotal] = useState(0);
  const [systemNames, setSystemNames] = useState<Record<number, string>>({});
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [mergingId, setMergingId] = useState<number | null>(null);
  const [bulkProgress, setBulkProgress] = useState<number | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page) });
    try {
      const res = await fetch(`/api/admin/pending-edits?${params}`);
      const data = await res.json();
      setEdits(data.pendingEdits ?? []);
      setSystemNames(data.systemNames ?? {});
      setTotal(data.total ?? 0);
    } catch {
      setEdits([]);
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  async function handleApproveAll() {
    if (!confirm(`Approve ALL ${total} pending edits? This applies every queued change, except new entries that may already be listed.`)) return;
    setBulkProgress(0);
    let approved = 0;
    const failed: { id: number; reason: string }[] = [];
    let afterId = 0;
    let stopped = false;
    try {
      for (;;) {
        const res = await fetch("/api/admin/pending-edits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "approve_all", afterId }),
        });
        if (!res.ok) {
          stopped = true;
          break;
        }
        const data = await res.json();
        approved += data.approved;
        failed.push(...data.failed);
        setBulkProgress(approved);
        if (data.lastId === null) break;
        afterId = data.lastId;
      }
    } catch {
      stopped = true;
    } finally {
      setBulkProgress(null);
      fetchData();
      router.refresh();
    }
    if (stopped) {
      alert(`Approving stopped on an error after ${approved}. Check the queue, then run it again for the rest.`);
    }
    if (failed.length > 0) {
      alert(`Approved ${approved}. ${failed.length} could not be applied and remain pending:\n` +
        failed.map((f) => `#${f.id}: ${f.reason}`).join("\n"));
    }
  }

  async function handleAction(editId: number, action: "approve" | "reject") {
    setActionLoading(editId);
    try {
      const res = await fetch(`/api/admin/pending-edits/${editId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        alert(data?.error || `Could not ${action} this edit.`);
      }
      // A failed approve can still change the queue: an edit whose entry is
      // gone is rejected on the server.
      fetchData();
      if (res.ok) router.refresh();
    } finally {
      setActionLoading(null);
    }
  }

  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">
          Pending Edits
        </h1>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">{total} pending</span>
          {total > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleApproveAll}
              disabled={bulkProgress !== null}
            >
              {bulkProgress !== null ? `Approving… ${bulkProgress}` : "Approve all"}
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Loading...</p>
      ) : edits.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pending edits to review.</p>
      ) : (
        <div className="space-y-2">
          {edits.map((edit) => (
            <div
              key={edit.id}
              className="rounded-lg border border-amber-200 bg-amber-50/50 dark:border-amber-800/50 dark:bg-amber-950/20"
            >
              <div className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start sm:gap-3">
                <div className="min-w-0 sm:flex-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="shrink-0 rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                      {edit.entityType}
                    </span>
                    {edit.entityId === 0 && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">
                        New
                      </span>
                    )}
                    {(() => {
                      // A new-entity submission has no page to open yet.
                      if (edit.entityId === 0) {
                        return (
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">
                            {(edit.changes.name as string) || "Untitled"}
                          </span>
                        );
                      }
                      const href = edit.entitySlug
                        ? entityPath(edit.entityType, edit.entitySlug)
                        : null;
                      if (!href) {
                        return (
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">
                            {edit.entityName}
                          </span>
                        );
                      }
                      return (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {edit.entityName}
                        </a>
                      );
                    })()}
                  </div>
                  <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">
                    {edit.summary}
                  </p>
                  {edit.possibleDuplicates.length > 0 && (
                    <p className="mt-0.5 text-sm font-medium text-amber-800 dark:text-amber-300">
                      May already be listed:{" "}
                      {edit.possibleDuplicates.map((d, i) => (
                        <span key={d.id}>
                          {i > 0 && ", "}
                          <a
                            href={entityPath(edit.entityType, d.slug) ?? undefined}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2"
                          >
                            {d.name}
                            {d.year !== null && ` (${d.year})`}
                          </a>
                        </span>
                      ))}
                    </p>
                  )}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {edit.displayName || "Unknown user"} — {formatDate(edit.createdAt)}
                    {" — "}
                    <button
                      type="button"
                      aria-expanded={expandedId === edit.id}
                      onClick={() => setExpandedId(expandedId === edit.id ? null : edit.id)}
                      className="inline-flex items-center text-blue-600 hover:underline max-sm:min-h-9 dark:text-blue-400"
                    >
                      {expandedId === edit.id ? "Hide changes" : "Show changes"}
                    </button>
                  </p>
                </div>

                <div className="flex shrink-0 gap-1">
                  {edit.entityId === 0 && (edit.entityType === "lens" || edit.entityType === "camera") && (
                    <Button
                      variant={edit.possibleDuplicates.length > 0 ? "default" : "outline"}
                      size="xs"
                      className="max-sm:h-9 max-sm:px-3"
                      aria-expanded={mergingId === edit.id}
                      aria-label={`Merge ${(edit.changes.name as string) || "new entry"} into an existing entry`}
                      onClick={() => setMergingId(mergingId === edit.id ? null : edit.id)}
                      disabled={actionLoading === edit.id}
                    >
                      Merge
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="xs"
                    className="max-sm:h-9 max-sm:px-3"
                    aria-label={`Approve edit for ${edit.entityId === 0 ? (edit.changes.name as string) || "new entry" : edit.entityName}`}
                    onClick={() => handleAction(edit.id, "approve")}
                    disabled={actionLoading === edit.id}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="destructive"
                    aria-label={`Reject edit for ${edit.entityId === 0 ? (edit.changes.name as string) || "new entry" : edit.entityName}`}
                    size="xs"
                    className="max-sm:h-9 max-sm:px-3"
                    onClick={() => {
                      if (confirm("Reject this edit?")) {
                        handleAction(edit.id, "reject");
                      }
                    }}
                    disabled={actionLoading === edit.id}
                  >
                    Reject
                  </Button>
                </div>
              </div>

              {mergingId === edit.id && (edit.entityType === "lens" || edit.entityType === "camera") && (
                <SubmissionMergePanel
                  editId={edit.id}
                  entityType={edit.entityType}
                  candidates={edit.possibleDuplicates}
                  onSettled={() => {
                    setMergingId(null);
                    fetchData();
                    router.refresh();
                  }}
                />
              )}

              {expandedId === edit.id && (
                <div className="border-t border-amber-200 px-3 py-2 dark:border-amber-800/50">
                  {Array.isArray(edit.changes._audit) && edit.changes._audit.length > 0 && (
                    <div className="mb-2 rounded border border-red-300 bg-red-50 px-2 py-1.5 text-xs text-red-800 dark:border-red-800/50 dark:bg-red-950/30 dark:text-red-300">
                      <p className="font-semibold">LLM spec audit flagged:</p>
                      {(edit.changes._audit as Array<{ field: string; problem: string; rawValue: string; extractedValue: string }>).map((issue, i) => (
                        <p key={i}>
                          {issue.problem.toUpperCase()} <span className="font-mono">{issue.field}</span>: raw says “{issue.rawValue}”, extracted “{issue.extractedValue}”
                        </p>
                      ))}
                    </div>
                  )}
                  {/*
                    Same reading as the merge review: the proposed value sits in
                    a tinted box, amber when it would overwrite something and
                    emerald when it only fills a gap, with the value it replaces
                    struck through underneath. That distinction is the whole
                    question a reviewer is answering here.
                  */}
                  <table className="w-full text-sm" aria-label="Proposed changes">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground">
                        <th scope="col" className="pb-1 pr-3 font-medium">Field</th>
                        <th scope="col" className="pb-1 font-medium">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(edit.changes).filter(([field]) => field !== "_audit").map(([field, value]) => {
                        // A new entity overwrites nothing, and a key that is not
                        // a column of the table has no before value to show.
                        const hasCurrent = edit.entityId !== 0 && field in (edit.current ?? {});
                        const before = hasCurrent ? edit.current[field] : undefined;
                        const beforeText = hasCurrent ? formatFieldValue(field, before, systemNames) : null;
                        const afterText = formatFieldValue(field, value, systemNames);
                        const unchanged = beforeText !== null && beforeText === afterText;
                        // "(empty)" is what formatValue calls a null, so a gap
                        // being filled is not an overwrite, and neither is a
                        // mount added to the ones a lens already has.
                        const onlyAddsMounts =
                          field === "systemIds" &&
                          Array.isArray(before) &&
                          Array.isArray(value) &&
                          before.every((id) => value.includes(id));
                        const replacing =
                          beforeText !== null &&
                          !unchanged &&
                          beforeText !== "(empty)" &&
                          beforeText !== "(none)" &&
                          !onlyAddsMounts;
                        return (
                          <tr key={field} className="border-t border-zinc-200 align-top dark:border-zinc-700">
                            <td className="w-40 py-1 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                              {formatFieldName(field)}
                            </td>
                            <td className="py-1">
                              <div
                                className={`rounded border-l-2 px-1.5 py-0.5 ${
                                  unchanged
                                    ? "border-zinc-300 bg-zinc-50 text-zinc-500 dark:border-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-400"
                                    : replacing
                                      ? "border-amber-500 bg-amber-50 ring-1 ring-amber-200 dark:border-amber-400 dark:bg-amber-900/30 dark:ring-amber-700"
                                      : "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-200 dark:border-emerald-400 dark:bg-emerald-900/40 dark:ring-emerald-600"
                                }`}
                              >
                                {afterText}
                                {unchanged && (
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    (no change)
                                  </span>
                                )}
                              </div>
                              {replacing && (
                                <div className="mt-0.5 text-xs text-zinc-400 line-through dark:text-zinc-500">
                                  {beforeText}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {total > PAGE_SIZE && (
        <div className="flex items-center justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {page} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= Math.ceil(total / PAGE_SIZE)}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
