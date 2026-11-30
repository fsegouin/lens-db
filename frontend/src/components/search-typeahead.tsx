"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { trackEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";

interface SearchResult {
  id: number;
  name: string;
  slug: string;
}

interface SearchResults {
  lenses: SearchResult[];
  cameras: SearchResult[];
  systems: SearchResult[];
  collections: SearchResult[];
  series: SearchResult[];
}

const MIN_QUERY_LENGTH = 2;

const SECTIONS: {
  key: keyof SearchResults;
  label: string;
  href: (slug: string) => string;
}[] = [
  { key: "lenses", label: "Lenses", href: (s) => `/lenses/${s}` },
  { key: "cameras", label: "Cameras", href: (s) => `/cameras/${s}` },
  { key: "systems", label: "Systems", href: (s) => `/systems/${s}` },
  { key: "collections", label: "Collections", href: (s) => `/collections/${s}` },
  { key: "series", label: "Series", href: (s) => `/lenses/series/${s}` },
];

const SECTION_RESULT_TYPE: Record<keyof SearchResults, "lens" | "camera" | "system" | "collection" | "series"> = {
  lenses: "lens",
  cameras: "camera",
  systems: "system",
  collections: "collection",
  series: "series",
};

/** Debounced global search behind the header and home page search bars. */
export function useSearchTypeahead() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  const cancelPending = useCallback(() => {
    clearTimeout(debounceRef.current);
    abortRef.current?.abort();
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  async function fetchResults(q: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(q)}`,
        { signal: controller.signal }
      );
      if (res.ok) {
        const data: SearchResults = await res.json();
        // An abort cannot stop a response whose body has already arrived.
        if (!controller.signal.aborted) setResults(data);
      }
    } catch {
      // Aborted, or a network error, which the dropdown reports like any
      // other search that ends without results.
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function handleChange(value: string) {
    const q = value.trim();
    // Cancel now rather than when the debounce fires, so a response to the
    // previous text cannot show up under the new one.
    cancelPending();
    setQuery(value);
    setResults(null);
    // Loading covers the debounce too, so the dropdown shows a search is on
    // its way. Not loading and no results means the search failed.
    setLoading(q.length >= MIN_QUERY_LENGTH);
    if (q.length >= MIN_QUERY_LENGTH) {
      debounceRef.current = setTimeout(() => fetchResults(q), 300);
    }
  }

  const reset = useCallback(() => {
    cancelPending();
    setQuery("");
    setResults(null);
    setLoading(false);
  }, [cancelPending]);

  const shouldShowDropdown = query.trim().length >= MIN_QUERY_LENGTH;

  return { query, results, loading, shouldShowDropdown, handleChange, reset };
}

export function SearchDropdown({
  source, loading, results, query, onSelect, className,
}: {
  /** Which search bar this is, for analytics. */
  source: "header" | "home";
  loading: boolean;
  results: SearchResults | null;
  query: string;
  onSelect: () => void;
  /** Positions the panel under its input. */
  className: string;
}) {
  const hasResults =
    results !== null && SECTIONS.some(({ key }) => results[key].length > 0);

  return (
    <div
      className={cn(
        "absolute mt-1 max-h-[60vh] overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900",
        className
      )}
    >
      {loading && !results && (
        <div role="status" aria-label="Loading results" className="space-y-2 px-4 py-3">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-2/3" />
        </div>
      )}

      {!loading && !results && (
        <div role="status" className="px-4 py-3 text-sm text-muted-foreground">
          Could not load suggestions. Press Enter to search.
        </div>
      )}

      {results && !hasResults && (
        <div role="status" className="px-4 py-3 text-sm text-muted-foreground">
          No results for &ldquo;{query.trim()}&rdquo;
        </div>
      )}

      {hasResults &&
        SECTIONS.map(({ key, label, href }) => {
          const items = results[key];
          if (items.length === 0) return null;
          return (
            <div key={key}>
              <div className="border-b border-zinc-100 bg-zinc-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:border-zinc-800 dark:bg-zinc-950">
                {label}
              </div>
              {items.map((item) => (
                <Link
                  key={item.id}
                  href={href(item.slug)}
                  onClick={() => {
                    trackEvent("search_result_click", {
                      query: query.trim(),
                      result_type: SECTION_RESULT_TYPE[key],
                      result_slug: item.slug,
                      source,
                    });
                    onSelect();
                  }}
                  className="block px-4 py-2 -outline-offset-2 text-sm text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  {item.name}
                </Link>
              ))}
            </div>
          );
        })}

      {(hasResults || (!loading && !results)) && (
        <Link
          href={`/search?q=${encodeURIComponent(query.trim())}`}
          onClick={() => {
            trackEvent("search_submit", { query: query.trim(), source });
            onSelect();
          }}
          className="block border-t border-zinc-100 px-4 py-2 -outline-offset-2 text-center text-sm font-medium text-muted-foreground transition-colors hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800"
        >
          View all results
        </Link>
      )}
    </div>
  );
}
