"use client";

import { useId, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  IMAGES_KEY,
  MERGE_FIELDS,
  SPECS_PREFIX,
  defaultTake,
  imagesOf,
  isEmptyValue,
  newImages,
  replacesValue,
  specsOf,
  takeValue,
  type EntityRecord,
  type ImageEntry,
  type MergeEntityType,
  type MergeField,
} from "@/lib/entity-merge";

export type Citation = { sourceName: string; sourceUrl: string | null };

/** Names for the foreign keys on screen, by id. */
export type MergeRefs = { systems: Record<string, string>; lenses: Record<string, string> };

type Row = {
  key: string;
  label: string;
  kind: MergeField["kind"] | "spec" | "images";
  /** What the keeper would get if this row is taken. */
  left: unknown;
  right: unknown;
  same: boolean;
  /** False when the left side has nothing to offer. */
  takeable: boolean;
};

const GRID = "grid grid-cols-[8.5rem_1fr_2.5rem_1fr] items-start gap-x-3 lg:grid-cols-[11rem_1fr_3rem_1fr] lg:gap-x-4";

function entityHref(type: MergeEntityType, slug: unknown): string {
  return `${type === "lens" ? "/lenses" : "/cameras"}/${String(slug)}`;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Every field the two records can be compared on, in review order. */
export function mergeRows(
  entityType: MergeEntityType,
  keeper: EntityRecord,
  loser: EntityRecord,
  take: Set<string>,
): Row[] {
  const rows: Row[] = [];
  const taken = [...take];
  for (const field of MERGE_FIELDS[entityType]) {
    const left = takeValue(entityType, field.key, keeper, loser, taken);
    const right = keeper[field.key];
    if (isEmptyValue(left) && isEmptyValue(right)) continue;
    rows.push({
      key: field.key,
      label: field.label,
      kind: field.kind,
      left,
      right,
      same: sameValue(left, right),
      takeable: !isEmptyValue(left),
    });
  }
  const keeperSpecs = specsOf(keeper);
  const loserSpecs = specsOf(loser);
  const specKeys = [...new Set([...Object.keys(keeperSpecs), ...Object.keys(loserSpecs)])].sort(
    (a, b) => a.localeCompare(b),
  );
  for (const specKey of specKeys) {
    const left = loserSpecs[specKey];
    const right = keeperSpecs[specKey];
    rows.push({
      key: SPECS_PREFIX + specKey,
      label: specKey,
      kind: "spec",
      left,
      right,
      same: sameValue(left, right),
      takeable: !isEmptyValue(left),
    });
  }
  const loserImages = imagesOf(loser);
  const extra = newImages(keeper, loser);
  if (imagesOf(keeper).length > 0 || loserImages.length > 0) {
    rows.push({
      key: IMAGES_KEY,
      label: "Photos",
      kind: "images",
      left: loserImages,
      right: imagesOf(keeper),
      same: loserImages.length > 0 && extra.length === 0,
      takeable: extra.length > 0,
    });
  }
  return rows;
}

/** What the ticked rows would do to the keeper. */
export function takeStats(rows: Row[], take: Set<string>) {
  const onOffer = rows.filter((r) => r.takeable && !r.same);
  const taken = onOffer.filter((r) => take.has(r.key));
  const replaces = taken.filter((r) => replacesValue(r.key, r.right)).length;
  return { onOffer: onOffer.map((r) => r.key), fills: taken.length - replaces, replaces };
}

function ValueText({
  value,
  row,
  refs,
  muted,
}: {
  value: unknown;
  row: Row;
  refs: MergeRefs;
  muted?: boolean;
}) {
  const cls = muted ? "text-zinc-500 dark:text-zinc-400" : "text-zinc-900 dark:text-zinc-100";
  if (isEmptyValue(value)) return <span className="text-zinc-500 italic dark:text-zinc-400">empty</span>;
  if (row.kind === "boolean") return <span className={cls}>{value ? "Yes" : "No"}</span>;
  if (row.kind === "ref") {
    const id = String(value);
    const name = row.key === "systemId" ? refs.systems[id] : refs.lenses[id];
    return <span className={cls}>{name ?? `#${id}`}</span>;
  }
  if (row.kind === "longtext") {
    return (
      <div className={`max-h-48 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed ${cls}`}>
        {String(value)}
      </div>
    );
  }
  const text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^https?:\/\//.test(text)) {
    return (
      <a href={text} target="_blank" rel="noreferrer" className={`break-all underline-offset-2 hover:underline ${cls}`}>
        {text}
      </a>
    );
  }
  return <span className={`break-words ${cls}`}>{text}</span>;
}

function Thumbs({
  images,
  dim,
  highlight,
}: {
  images: ImageEntry[];
  /** Photos the other side already has. */
  dim?: Set<string>;
  /** Photos arriving with this merge. */
  highlight?: Set<string>;
}) {
  if (images.length === 0) return <span className="text-zinc-500 italic dark:text-zinc-400">none</span>;
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((img) => {
        const dimmed = dim?.has(img.src);
        const lit = highlight?.has(img.src);
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={img.src}
            src={img.src}
            alt={typeof img.alt === "string" ? img.alt : ""}
            title={dimmed ? "The keeper already has this photo" : lit ? "Arriving with this merge" : undefined}
            className={`h-16 w-16 rounded border object-cover ${
              lit
                ? "border-emerald-500 ring-2 ring-emerald-300 dark:border-emerald-400 dark:ring-emerald-700"
                : "border-zinc-200 dark:border-zinc-700"
            } ${dimmed ? "opacity-40" : ""}`}
          />
        );
      })}
    </div>
  );
}

function SourceLine({ citation }: { citation: Citation | undefined }) {
  if (!citation) return null;
  const body = citation.sourceUrl && /^https?:\/\//i.test(citation.sourceUrl) ? (
    <a href={citation.sourceUrl} target="_blank" rel="noreferrer" className="hover:underline">
      {citation.sourceName}
    </a>
  ) : (
    citation.sourceName
  );
  return <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">via {body}</div>;
}

/**
 * Two records side by side, the keeper on the right. Ticking a row brings its
 * value across from the left. Read only without `onTakeChange`.
 */
export function MergeTable({
  entityType,
  keeper,
  loser,
  refs,
  citations,
  titles,
  take,
  onTakeChange,
  disabled,
  toolbar,
  offeredOnly = false,
}: {
  entityType: MergeEntityType;
  keeper: EntityRecord;
  loser: EntityRecord;
  refs: MergeRefs;
  citations: { keeper?: Record<string, Citation>; loser?: Record<string, Citation> };
  titles: { keeper: string; loser: string };
  take: Set<string>;
  onTakeChange?: (take: Set<string>) => void;
  disabled: boolean;
  /** Extra controls at the start of the toolbar. */
  toolbar?: ReactNode;
  /** Leave out the rows the left side has nothing for. */
  offeredOnly?: boolean;
}) {
  const idPrefix = useId();
  const editable = onTakeChange !== undefined;
  const rows = mergeRows(entityType, keeper, loser, take);
  const { onOffer, fills, replaces } = takeStats(rows, take);

  function toggle(key: string) {
    const next = new Set(take);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onTakeChange?.(next);
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
      <div className="min-w-[44rem]">
        {/* Column headers */}
        <div className={`${GRID} border-b border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/60`}>
          <div className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">Field</div>
          <SideHeader
            title={titles.loser}
            record={loser}
            type={entityType}
            tone="muted"
          />
          <div />
          <SideHeader
            title={titles.keeper}
            record={keeper}
            type={entityType}
            tone="strong"
          />
        </div>

        {/* Toolbar */}
        {editable && (
          <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-4 py-2 text-sm dark:border-zinc-800">
            {toolbar && (
              <>
                {toolbar}
                <span aria-hidden="true" className="mx-1 text-zinc-300 dark:text-zinc-700">|</span>
              </>
            )}
            <span className="text-zinc-500 dark:text-zinc-400">From the left, bring:</span>
            <Button
              variant="outline"
              size="xs" className="max-sm:h-9"
              onClick={() => onTakeChange?.(new Set(defaultTake(entityType, keeper, loser)))}
              disabled={disabled}
            >
              What the keeper lacks
            </Button>
            <Button
              variant="outline"
              size="xs" className="max-sm:h-9"
              onClick={() => onTakeChange?.(new Set(onOffer))}
              disabled={disabled}
            >
              Everything
            </Button>
            <Button variant="outline" size="xs" className="max-sm:h-9" onClick={() => onTakeChange?.(new Set())} disabled={disabled}>
              Nothing
            </Button>
            <span className="ml-auto text-zinc-500 dark:text-zinc-400" aria-live="polite">
              {fills} fill{fills === 1 ? "s a gap" : " gaps"}
              {replaces > 0 && (
                <>
                  , <span className="font-medium text-amber-700 dark:text-amber-400">{replaces} replace{replaces === 1 ? "s" : ""}</span>
                </>
              )}
              {" "}· {onOffer.length} on offer
            </span>
          </div>
        )}

        {rows.filter((row) => row.takeable || !offeredOnly).map((row) => {
          const taking = editable && row.takeable && !row.same && take.has(row.key);
          const replacing = taking && replacesValue(row.key, row.right);
          const leftCite = row.kind === "images" ? undefined : citations.loser?.[row.key];
          const rightCite = row.kind === "images" ? undefined : citations.keeper?.[row.key];
          const inputId = `${idPrefix}-${row.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
          const canTick = editable && row.takeable && !row.same;
          return (
            <div
              key={row.key}
              className={`${GRID} border-b border-zinc-100 px-4 py-2.5 text-sm last:border-b-0 dark:border-zinc-800/60 ${
                row.same ? "bg-zinc-50/60 dark:bg-zinc-900/30" : ""
              }`}
            >
              {canTick ? (
                <label htmlFor={inputId} className="cursor-pointer pt-0.5 font-medium text-zinc-700 dark:text-zinc-300">
                  {row.label}
                  {row.kind === "spec" && <SpecBadge />}
                </label>
              ) : (
                <div className="pt-0.5 font-medium text-zinc-700 dark:text-zinc-300">
                  {row.label}
                  {row.kind === "spec" && <SpecBadge />}
                </div>
              )}

              {/* Left: the record being retired, or the submission */}
              <div className={row.same ? "opacity-60" : ""}>
                {row.kind === "images" ? (
                  <Thumbs images={row.left as ImageEntry[]} dim={new Set(imagesOf(keeper).map((i) => i.src))} />
                ) : (
                  <ValueText value={row.left} row={row} refs={refs} muted={!row.takeable} />
                )}
                <SourceLine citation={leftCite} />
              </div>

              {/* Middle: the control */}
              <div className="flex justify-center pt-0.5">
                {row.same ? (
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    <span aria-hidden>same</span>
                    <span className="sr-only">Both records agree</span>
                  </span>
                ) : canTick ? (
                  // The padding makes the box easier to hit without moving the row.
                  <label className="-m-2.5 flex cursor-pointer self-start p-2.5">
                    <input
                      id={inputId}
                      type="checkbox"
                      className="size-4 cursor-pointer accent-zinc-900 dark:accent-zinc-100"
                      checked={taking}
                      onChange={() => toggle(row.key)}
                      disabled={disabled}
                      aria-label={`Take ${row.label} from ${String(loser.name)}`}
                    />
                  </label>
                ) : (
                  <span className="text-zinc-300 dark:text-zinc-700">
                    <span aria-hidden>·</span>
                    <span className="sr-only">{row.takeable ? "Resolved" : "Nothing to take"}</span>
                  </span>
                )}
              </div>

              {/* Right: the keeper, showing what it will hold after the merge */}
              <div>
                {row.kind === "images" ? (
                  <Thumbs
                    images={taking ? [...(row.right as ImageEntry[]), ...newImages(keeper, loser)] : (row.right as ImageEntry[])}
                    highlight={taking ? new Set(newImages(keeper, loser).map((i) => i.src)) : undefined}
                  />
                ) : taking ? (
                  <div className="space-y-1">
                    <div
                      className={`rounded border-l-2 px-1.5 py-0.5 ${
                        replacing
                          ? "border-amber-500 bg-amber-50 ring-1 ring-amber-200 dark:border-amber-400 dark:bg-amber-900/30 dark:ring-amber-700"
                          : "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-200 dark:border-emerald-400 dark:bg-emerald-900/40 dark:ring-emerald-600"
                      }`}
                    >
                      <ValueText value={row.left} row={row} refs={refs} />
                    </div>
                    {replacing && (
                      <div className="text-xs text-zinc-500 line-through dark:text-zinc-400">
                        <ValueText value={row.right} row={row} refs={refs} muted />
                      </div>
                    )}
                  </div>
                ) : (
                  <ValueText value={row.right} row={row} refs={refs} />
                )}
                <SourceLine citation={taking ? leftCite : rightCite} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SpecBadge() {
  return (
    <span className="ml-1 text-[10px] font-normal uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
      spec
    </span>
  );
}

function SideHeader({
  title,
  record,
  type,
  tone,
}: {
  title: string;
  record: EntityRecord;
  type: MergeEntityType;
  tone: "muted" | "strong";
}) {
  return (
    <div className="min-w-0">
      <div
        className={`text-xs font-medium uppercase tracking-wide ${
          tone === "strong" ? "text-emerald-700 dark:text-emerald-400" : "text-zinc-500 dark:text-zinc-400"
        }`}
      >
        {title}
      </div>
      {record.id === undefined ? (
        // A submission: it has no page, and no id to show.
        <div className="truncate font-semibold text-zinc-900 dark:text-zinc-100" title={String(record.name)}>
          {String(record.name)}
        </div>
      ) : (
        <>
          <Link
            href={entityHref(type, record.slug)}
            target="_blank"
            className="block truncate font-semibold text-zinc-900 hover:underline dark:text-zinc-100"
            title={String(record.name)}
          >
            {String(record.name)}
          </Link>
          <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
            #{String(record.id)} · /{String(record.slug)}
            {typeof record.viewCount === "number" && ` · ${record.viewCount} views`}
          </div>
        </>
      )}
    </div>
  );
}
