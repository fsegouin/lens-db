"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SHUTTER_CONTROLS, SHUTTER_TYPES } from "@/lib/shutter";
import { ERA, PRODUCTION_STATUS } from "@/lib/vocabularies";
import type { PossibleDuplicate } from "@/lib/possible-duplicates";
import DuplicateWarning from "./DuplicateWarning";

type SystemOption = { id: number; name: string };

const selectClassName =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

const lensFields = [
  { name: "name", label: "Name", type: "text", required: true },
  { name: "brand", label: "Brand", type: "text" },
  { name: "description", label: "Description", type: "textarea" },
  { name: "systemId", label: "Mount System", type: "select" },
  { name: "coverage", label: "Coverage", type: "coverage" },
  { name: "url", label: "Reference URL", type: "text" },
  { name: "lensType", label: "Lens Type", type: "text", placeholder: "e.g. Standard, Wide Angle, Telephoto" },
  { name: "era", label: "Era", type: "choice", options: ERA },
  { name: "productionStatus", label: "Production Status", type: "choice", options: PRODUCTION_STATUS },
  { name: "focalLengthMin", label: "Focal Length Min (mm)", type: "number" },
  { name: "focalLengthMax", label: "Focal Length Max (mm)", type: "number" },
  { name: "apertureMin", label: "Max Aperture, wide end (f/)", type: "number" },
  { name: "apertureMax", label: "Max Aperture, long end (f/)", type: "number" },
  { name: "weightG", label: "Weight (g)", type: "number" },
  { name: "filterSizeMm", label: "Filter Size (mm)", type: "number" },
  { name: "minFocusDistanceM", label: "Min Focus Distance (m)", type: "number" },
  { name: "maxMagnification", label: "Max Magnification", type: "number" },
  { name: "lensElements", label: "Lens Elements", type: "number" },
  { name: "lensGroups", label: "Lens Groups", type: "number" },
  { name: "diaphragmBlades", label: "Diaphragm Blades", type: "number" },
  { name: "yearIntroduced", label: "Year Introduced", type: "number" },
  { name: "yearDiscontinued", label: "Year Discontinued", type: "number" },
  { name: "hasAutofocus", label: "Has Autofocus", type: "boolean" },
  { name: "hasStabilization", label: "Has Stabilization", type: "boolean" },
  { name: "isZoom", label: "Zoom Lens", type: "boolean" },
  { name: "isMacro", label: "Macro Lens", type: "boolean" },
  { name: "isPrime", label: "Prime Lens", type: "boolean" },
] as const;

const cameraFields = [
  { name: "name", label: "Name", type: "text", required: true },
  { name: "description", label: "Description", type: "textarea" },
  { name: "systemId", label: "Mount System", type: "select" },
  { name: "url", label: "Reference URL", type: "text" },
  { name: "alias", label: "Alias", type: "text" },
  { name: "sensorType", label: "Sensor Type", type: "text", placeholder: "e.g. CMOS, CCD" },
  { name: "sensorSize", label: "Sensor Size", type: "text", placeholder: "e.g. Full frame, APS-C, 35mm" },
  { name: "megapixels", label: "Megapixels", type: "number" },
  { name: "resolution", label: "Resolution", type: "text", placeholder: "e.g. 6000x4000" },
  { name: "yearIntroduced", label: "Year Introduced", type: "number" },
  { name: "bodyType", label: "Body Type", type: "text", placeholder: "e.g. SLR, Mirrorless, Rangefinder" },
  { name: "shutterType", label: "Shutter Type", type: "choice", options: SHUTTER_TYPES },
  { name: "shutterControl", label: "Shutter Control", type: "choice", options: SHUTTER_CONTROLS },
  { name: "weightG", label: "Weight (g)", type: "number" },
] as const;

// What tells one lens or camera from another: a change to any of these can
// change which listed entries it may be.
const IDENTITY_FIELDS = {
  lens: ["name", "brand", "focalLengthMin", "focalLengthMax", "apertureMin"],
  camera: ["name", "alias"],
} as const;

/** The identifying fields as a query string, or null until there is a name. */
function duplicateQuery(entityType: "lens" | "camera", data: Record<string, unknown>): string | null {
  if (String(data.name ?? "").trim().length < 2) return null;
  const params = new URLSearchParams({ entityType });
  for (const field of IDENTITY_FIELDS[entityType]) {
    const value = String(data[field] ?? "").trim();
    if (value) params.set(field, value);
  }
  return params.toString();
}

export default function SubmitForm({ systems }: { systems: SystemOption[] }) {
  const router = useRouter();
  const [entityType, setEntityType] = useState<"lens" | "camera">("lens");
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [summary, setSummary] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [duplicates, setDuplicates] = useState<PossibleDuplicate[]>([]);
  // The matches the submitter said theirs is none of. Every one on screen has
  // to be among them, so only a new match has to be answered for again.
  const [ruledOut, setRuledOut] = useState<number[]>([]);
  const warningRef = useRef<HTMLDivElement>(null);
  const checkRef = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{
    pending: boolean;
    slug?: string;
    entityType?: string;
  } | null>(null);

  const fields = entityType === "lens" ? lensFields : cameraFields;
  const confirmed = duplicates.length > 0 && duplicates.every((d) => ruledOut.includes(d.id));
  const query = duplicateQuery(entityType, formData);

  // Warn while the form is being filled in, once typing stops. A failed check
  // says nothing: the server makes it again on submit.
  useEffect(() => {
    const controller = new AbortController();
    checkRef.current = controller;
    const timer = setTimeout(
      async () => {
        if (!query) {
          setDuplicates([]);
          return;
        }
        let found: PossibleDuplicate[] = [];
        try {
          const res = await fetch(`/api/submissions/duplicates?${query}`, { signal: controller.signal });
          if (res.ok) found = (await res.json()).possibleDuplicates;
        } catch {
          // Superseded by newer input, or offline.
        }
        // The matches on screen were for what was typed before, so a failed
        // check clears them too.
        if (!controller.signal.aborted) setDuplicates(found);
      },
      query ? 400 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  function handleTypeChange(type: "lens" | "camera") {
    setEntityType(type);
    setFormData({});
    setSummary("");
    setError("");
    setDuplicates([]);
    setRuledOut([]);
    setResult(null);
  }

  function updateField(name: string, value: unknown) {
    setFormData((prev) => ({ ...prev, [name]: value }));
    // Another name may mean another product, which nothing is ruled out for.
    if (name === "name") setRuledOut([]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // The answer to this submission replaces a check still on its way.
    checkRef.current?.abort();
    setError("");
    setSubmitting(true);

    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          data: formData,
          summary: summary.trim(),
          notDuplicateOf: confirmed ? duplicates.map((d) => d.id) : [],
        }),
      });

      const data = await res.json();
      if (res.status === 409 && Array.isArray(data.possibleDuplicates)) {
        setDuplicates(data.possibleDuplicates);
        setError(
          `This ${entityType} may already be listed. Check the matches under its name, and if yours is none of them, tick the box there and submit again.`,
        );
        // Focused after the panel renders, which it may be doing for the first time.
        requestAnimationFrame(() => warningRef.current?.focus());
        return;
      }
      if (!res.ok) {
        setError(data.error || "Submission failed");
        return;
      }

      setDuplicates([]);
      setRuledOut([]);

      setResult({
        pending: data.pending,
        slug: data.slug,
        entityType: data.entityType,
      });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-6 dark:border-emerald-800/50 dark:bg-emerald-950/20">
        <h2 className="mb-2 text-lg font-semibold text-emerald-800 dark:text-emerald-200">
          {result.pending ? "Submitted for Review" : "Entry Created"}
        </h2>
        <p className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">
          {result.pending
            ? "Your submission has been queued for admin review. You'll see it appear once approved."
            : `Your ${result.entityType} has been added to the database.`}
        </p>
        <div className="flex gap-2">
          {!result.pending && result.slug && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                router.push(
                  result.entityType === "lens"
                    ? `/lenses/${result.slug}`
                    : `/cameras/${result.slug}`
                )
              }
            >
              View Entry
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFormData({});
              setSummary("");
              setResult(null);
            }}
          >
            Submit Another
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Entity type toggle */}
      <div role="group" aria-label="Entry type" className="flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
        <button
          type="button"
          aria-pressed={entityType === "lens"}
          onClick={() => handleTypeChange("lens")}
          className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            entityType === "lens"
              ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100"
              : "text-muted-foreground hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          }`}
        >
          Lens
        </button>
        <button
          type="button"
          aria-pressed={entityType === "camera"}
          onClick={() => handleTypeChange("camera")}
          className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            entityType === "camera"
              ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100"
              : "text-muted-foreground hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          }`}
        >
          Camera
        </button>
      </div>

      {/* Form fields */}
      <div className="space-y-4">
        {fields.map((field) => (
          <div key={field.name}>
            <label
              htmlFor={field.name}
              className="mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300"
            >
              {field.label}
              {"required" in field && field.required && (
                <span aria-hidden="true" className="ml-1 text-red-500">*</span>
              )}
            </label>

            {field.type === "textarea" ? (
              <Textarea
                id={field.name}
                value={(formData[field.name] as string) ?? ""}
                onChange={(e) => updateField(field.name, e.target.value)}
                placeholder={"placeholder" in field ? (field.placeholder as string) : undefined}
                rows={3}
              />
            ) : field.type === "select" ? (
              <select
                id={field.name}
                value={(formData[field.name] as string) ?? ""}
                onChange={(e) =>
                  updateField(
                    field.name,
                    e.target.value ? Number(e.target.value) : null
                  )
                }
                className={selectClassName}
              >
                <option value="">Select...</option>
                {systems.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : field.type === "choice" ? (
              <select
                id={field.name}
                value={(formData[field.name] as string) ?? ""}
                onChange={(e) => updateField(field.name, e.target.value || null)}
                className={selectClassName}
              >
                <option value="">Select...</option>
                {field.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : field.type === "coverage" ? (
              <select
                id={field.name}
                value={(formData[field.name] as string) ?? ""}
                onChange={(e) => updateField(field.name, e.target.value || null)}
                className={selectClassName}
              >
                <option value="">Select...</option>
                <option value="full-frame">Full Frame</option>
                <option value="aps-c">APS-C</option>
                <option value="micro-four-thirds">Micro Four Thirds</option>
                <option value="medium-format">Medium Format</option>
              </select>
            ) : field.type === "boolean" ? (
              <label className="flex items-center gap-2">
                <input
                  id={field.name}
                  type="checkbox"
                  checked={!!formData[field.name]}
                  onChange={(e) => updateField(field.name, e.target.checked)}
                  className="size-4 rounded border-zinc-300 dark:border-zinc-600"
                />
                <span className="text-sm text-muted-foreground">
                  Yes
                </span>
              </label>
            ) : (
              <Input
                id={field.name}
                type={field.type}
                value={(formData[field.name] as string) ?? ""}
                onChange={(e) => updateField(field.name, e.target.value)}
                placeholder={"placeholder" in field ? (field.placeholder as string) : undefined}
                required={"required" in field && field.required}
              />
            )}

            {field.name === "name" && (
              <>
                <p role="status" className="sr-only">
                  {duplicates.length > 0 &&
                    `This ${entityType} may already be listed. ${duplicates.length} possible match${duplicates.length === 1 ? "" : "es"} below the name.`}
                </p>
                {duplicates.length > 0 && (
                  <DuplicateWarning
                    ref={warningRef}
                    entityType={entityType}
                    duplicates={duplicates}
                    confirmed={confirmed}
                    onConfirmedChange={(yes) => setRuledOut(yes ? duplicates.map((d) => d.id) : [])}
                  />
                )}
              </>
            )}
          </div>
        ))}
      </div>

      {/* Summary */}
      <div>
        <label
          htmlFor="summary"
          className="mb-1 block text-sm font-medium text-zinc-700 dark:text-zinc-300"
        >
          Edit Summary <span aria-hidden="true" className="ml-1 text-red-500">*</span>
        </label>
        <Input
          id="summary"
          aria-describedby="summary-hint"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Brief description of this submission"
          required
          maxLength={500}
        />
        <p id="summary-hint" className="mt-1 text-xs text-muted-foreground">
          Briefly describe what you&apos;re adding (3-500 characters)
        </p>
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <Button type="submit" disabled={submitting}>
        {submitting ? "Submitting..." : "Submit"}
      </Button>
    </form>
  );
}
