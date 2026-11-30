"use client";

import type { Ref } from "react";
import type { PossibleDuplicate } from "@/lib/possible-duplicates";

const COPY = {
  lens: {
    path: "/lenses",
    advice:
      "Each lens has one entry listing every mount it was made for. If yours is one of these on another mount, add your mount to it instead.",
    action: "Add your mount",
    confirm: "Mine is a different lens",
  },
  camera: {
    path: "/cameras",
    advice: "If yours is one of these, add what you know to its entry instead of submitting a new one.",
    action: "Edit this entry",
    confirm: "Mine is a different camera",
  },
} as const;

/** The listed entries a submission may be, shown while it is being filled in. */
export default function DuplicateWarning({
  ref,
  entityType,
  duplicates,
  confirmed,
  onConfirmedChange,
}: {
  ref: Ref<HTMLDivElement>;
  entityType: "lens" | "camera";
  duplicates: PossibleDuplicate[];
  /** The submitter says theirs is none of these. */
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
}) {
  const copy = COPY[entityType];
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby="duplicates-title"
      className="mt-2 scroll-mt-24 rounded-lg border border-amber-300 bg-amber-50/60 p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-amber-700/60 dark:bg-amber-950/20"
    >
      <h2 id="duplicates-title" className="text-sm font-semibold text-amber-900 dark:text-amber-100">
        This {entityType} may already be listed
      </h2>
      <p className="mt-1 text-sm text-amber-900/90 dark:text-amber-100/90">{copy.advice}</p>
      <ul className="mt-3 divide-y divide-amber-200 dark:divide-amber-800/60">
        {duplicates.map((d) => {
          const details = [...d.mounts, d.year].filter(Boolean).join(", ");
          return (
            <li
              key={d.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm"
            >
              <span className="min-w-0">
                {/* A new tab, so what has been filled in so far is not lost. */}
                <a
                  href={`${copy.path}/${d.slug}`}
                  target="_blank"
                  rel="noopener"
                  className="font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
                >
                  {d.name}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                {details && <span className="text-zinc-600 dark:text-zinc-400"> ({details})</span>}
              </span>
              <a
                href={`${copy.path}/${d.slug}#edit`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-9 shrink-0 items-center font-medium text-amber-900 underline underline-offset-2 dark:text-amber-100"
              >
                {copy.action}
                <span className="sr-only">: {d.name} (opens in a new tab)</span>
              </a>
            </li>
          );
        })}
      </ul>
      <label className="mt-2 flex min-h-9 items-center gap-2 text-sm font-medium text-amber-900 dark:text-amber-100">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => onConfirmedChange(e.target.checked)}
          className="size-4 rounded border-zinc-300 dark:border-zinc-600"
        />
        {copy.confirm}
      </label>
    </div>
  );
}
