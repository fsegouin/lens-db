"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Link from "next/link";
import { XIcon } from "lucide-react";
import { trackEvent } from "@/lib/analytics";

type FieldConfig = {
  name: string;
  label: string;
  // "mounts" is a list of mount ids: the lens's mounts besides the primary
  // one in its `systemId` field.
  type: "text" | "number" | "textarea" | "boolean" | "select" | "mounts";
  optionsSource?: "systems";
  // A select over a fixed vocabulary, whose values are the labels themselves.
  options?: readonly string[];
};

type SelectOption = { value: string | number; label: string };

export default function EditButton({
  entityType,
  entityId,
  currentValues,
  fields,
}: {
  entityType: string;
  entityId: number;
  currentValues: Record<string, unknown>;
  fields: FieldConfig[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  // Signing in brings people back to this page with the editor open.
  const returnHere = `?${new URLSearchParams({ next: `${pathname}#edit` })}`;
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [summary, setSummary] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [loadingContext, setLoadingContext] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null);
  const [systemOptions, setSystemOptions] = useState<SelectOption[] | null>(null);
  const successTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    return () => clearTimeout(successTimerRef.current);
  }, []);

  // A link to the page with #edit opens the editor straight away: the submit
  // form sends people here to add what they know to an entry already listed.
  useEffect(() => {
    if (window.location.hash === "#edit") handleOpen(true);
    // Once, on arrival; handleOpen reads nothing that changes after mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const needsSystems = fields.some((f) => f.optionsSource === "systems");

  async function loadContext() {
    setLoadingContext(true);
    try {
      const promises: Promise<Response>[] = [fetch("/api/auth/me")];
      if (needsSystems && systemOptions === null) {
        promises.push(fetch("/api/systems"));
      }
      const [meRes, systemsRes] = await Promise.all(promises);
      const meData = await meRes.json();
      setIsLoggedIn(!!meData.user);
      if (systemsRes) {
        const systemsData = await systemsRes.json();
        setSystemOptions(
          (systemsData.systems as { id: number; name: string }[]).map((s) => ({
            value: s.id,
            label: s.name,
          })),
        );
      }
    } catch {
      setIsLoggedIn(false);
    } finally {
      setLoadingContext(false);
    }
  }

  function handleOpen(isOpen: boolean) {
    if (isOpen) {
      const init: Record<string, unknown> = {};
      for (const field of fields) {
        init[field.name] =
          field.type === "mounts"
            ? [...((currentValues[field.name] as number[] | undefined) ?? [])]
            : (currentValues[field.name] ?? "");
      }
      setValues(init);
      setSummary("");
      setError(null);
      setSuccess(false);
      loadContext();
    }
    setOpen(isOpen);
  }

  function getOptions(field: FieldConfig): SelectOption[] {
    if (field.optionsSource === "systems") return systemOptions ?? [];
    return (field.options ?? []).map((o) => ({ value: o, label: o }));
  }

  function mountList(value: unknown): number[] {
    // The primary mount is always one of the lens's mounts; listing it again
    // as an extra one would say nothing.
    const primary = values.systemId;
    return ((value as number[] | undefined) ?? []).filter((id) => id !== primary).sort((a, b) => a - b);
  }

  function computeChanges(): Record<string, unknown> {
    const changes: Record<string, unknown> = {};
    for (const field of fields) {
      if (field.type === "mounts") {
        const before = [...((currentValues[field.name] as number[] | undefined) ?? [])].sort((a, b) => a - b);
        const after = mountList(values[field.name]);
        if (before.join(",") !== after.join(",")) changes[field.name] = after;
        continue;
      }
      const oldVal = currentValues[field.name];
      const newVal = values[field.name];
      // Compare as strings to handle number/null coercion
      const oldStr = oldVal == null ? "" : String(oldVal);
      const newStr = newVal == null ? "" : String(newVal);
      if (oldStr !== newStr) {
        changes[field.name] = field.type === "boolean" ? Boolean(newVal) : newVal;
      }
    }
    return changes;
  }

  async function handleSubmit() {
    const changes = computeChanges();
    if (Object.keys(changes).length === 0) {
      setError("No changes were made");
      return;
    }
    if (summary.trim().length < 3) {
      setError("Please provide an edit summary (at least 3 characters)");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/edits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          entityId,
          summary: summary.trim(),
          changes,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to submit edit");
        return;
      }

      trackEvent("edit_submitted", {
        entityType,
        tier: data.pending ? "review" : "direct",
      });
      setSuccess(true);
      setSuccessMessage(
        data.pending
          ? "Sent for review. You will get an email when it is approved, and it will be credited to you on this page."
          : "Saved and credited to you."
      );
      clearTimeout(successTimerRef.current);
      successTimerRef.current = setTimeout(() => {
        setOpen(false);
        if (!data.pending) router.refresh();
      }, 2000);
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const historyUrl = `/history/${entityType}/${entityId}`;

  return (
    <div className="flex items-center gap-2">
      <Dialog open={open} onOpenChange={handleOpen}>
        <DialogTrigger
          render={<Button variant="outline" size="sm" />}
        >
          Edit
        </DialogTrigger>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          {loadingContext || isLoggedIn === null ? (
            <DialogHeader>
              <DialogTitle>Loading…</DialogTitle>
            </DialogHeader>
          ) : !isLoggedIn ? (
            <>
              <DialogHeader>
                <DialogTitle>Sign in to edit</DialogTitle>
                <DialogDescription>
                  You need an account to suggest edits. Your changes will be
                  reviewed by other editors.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Link href={`/login${returnHere}`}>
                  <Button>Sign in</Button>
                </Link>
                <Link href={`/register${returnHere}`}>
                  <Button variant="outline">Create account</Button>
                </Link>
              </DialogFooter>
            </>
          ) : success ? (
            <DialogHeader>
              <DialogTitle>Edit submitted</DialogTitle>
              <DialogDescription>
                {successMessage}
              </DialogDescription>
            </DialogHeader>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Edit this entry</DialogTitle>
                <DialogDescription>
                  Make corrections or add missing information. All edits are
                  tracked in the revision history.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                {fields.map((field) => (
                  <div key={field.name}>
                    <label htmlFor={`edit-field-${field.name}`} className="mb-1 block text-xs font-medium text-muted-foreground">
                      {field.label}
                    </label>
                    {field.type === "mounts" ? (
                      <MountsInput
                        id={`edit-field-${field.name}`}
                        selected={(values[field.name] as number[] | undefined) ?? []}
                        primary={values.systemId as number | null | undefined}
                        options={getOptions(field)}
                        onChange={(next) => setValues((v) => ({ ...v, [field.name]: next }))}
                      />
                    ) : field.type === "select" ? (
                      <select
                        id={`edit-field-${field.name}`}
                        value={String(values[field.name] ?? "")}
                        onChange={(e) =>
                          setValues((v) => ({
                            ...v,
                            [field.name]: !e.target.value
                              ? null
                              : field.options
                                ? e.target.value
                                : Number(e.target.value),
                          }))
                        }
                        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      >
                        <option value="">None</option>
                        {getOptions(field).map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : field.type === "textarea" ? (
                      <Textarea
                        id={`edit-field-${field.name}`}
                        value={String(values[field.name] ?? "")}
                        onChange={(e) =>
                          setValues((v) => ({ ...v, [field.name]: e.target.value }))
                        }
                        rows={3}
                      />
                    ) : field.type === "boolean" ? (
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          id={`edit-field-${field.name}`}
                          type="checkbox"
                          checked={Boolean(values[field.name])}
                          onChange={(e) =>
                            setValues((v) => ({ ...v, [field.name]: e.target.checked }))
                          }
                          className="rounded border-zinc-300 dark:border-zinc-600"
                        />
                        {field.label}
                      </label>
                    ) : (
                      <Input
                        id={`edit-field-${field.name}`}
                        type={field.type}
                        value={String(values[field.name] ?? "")}
                        onChange={(e) =>
                          setValues((v) => ({
                            ...v,
                            [field.name]:
                              field.type === "number" && e.target.value !== ""
                                ? Number(e.target.value)
                                : e.target.value,
                          }))
                        }
                      />
                    )}
                  </div>
                ))}

                <div>
                  <label htmlFor="edit-summary" className="mb-1 block text-xs font-medium text-muted-foreground">
                    Edit summary *
                  </label>
                  <Input
                    id="edit-summary"
                    aria-required="true"
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="Briefly describe your changes"
                    maxLength={200}
                  />
                </div>

                {error && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
                )}
              </div>

              <DialogFooter>
                <Button onClick={handleSubmit} disabled={submitting}>
                  {submitting ? "Saving..." : "Save changes"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Link
        href={historyUrl}
        className="text-xs text-muted-foreground hover:text-foreground transition-colors"
      >
        View history
      </Link>
    </div>
  );
}

/**
 * The mounts a lens was also made for, as removable chips and a select to
 * add one. A select rather than a checkbox list because there are well over
 * a hundred mounts.
 */
function MountsInput({
  id,
  selected,
  primary,
  options,
  onChange,
}: {
  id: string;
  selected: number[];
  primary: number | null | undefined;
  options: SelectOption[];
  onChange: (next: number[]) => void;
}) {
  const nameOf = (mountId: number) =>
    options.find((o) => o.value === mountId)?.label ?? `Mount ${mountId}`;
  const shown = selected.filter((mountId) => mountId !== primary);
  const addable = options.filter(
    (o) => o.value !== primary && !selected.includes(o.value as number),
  );
  return (
    <div>
      {shown.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {shown.map((mountId) => (
            <li
              key={mountId}
              className="inline-flex items-center gap-0.5 rounded-md border border-border bg-muted py-0.5 pl-2 pr-0.5 text-sm"
            >
              {nameOf(mountId)}
              <button
                type="button"
                aria-label={`Remove ${nameOf(mountId)}`}
                onClick={() => onChange(selected.filter((s) => s !== mountId))}
                className="inline-flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <XIcon className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <select
        id={id}
        value=""
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          if (e.target.value) onChange([...selected, Number(e.target.value)]);
        }}
        className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <option value="">Add a mount…</option>
        {addable.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className="mt-1 text-pretty text-xs text-muted-foreground">
        Other mounts this lens was sold for. Add them here instead of
        submitting a new entry.
      </p>
    </div>
  );
}
