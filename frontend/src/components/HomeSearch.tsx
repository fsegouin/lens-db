"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import Form from "next/form";
import { Search } from "lucide-react";
import { SearchDropdown, useSearchTypeahead } from "@/components/search-typeahead";
import { trackEvent } from "@/lib/analytics";
import { onPress } from "@/lib/on-press";

/**
 * The home page search bar. Underneath the dropdown it is a GET form: it works
 * before JavaScript loads, and gives crawlers a real search endpoint to
 * follow. The input is uncontrolled so hydration keeps what was typed early.
 */
export default function HomeSearch() {
  const { query, results, loading, shouldShowDropdown, handleChange } = useSearchTypeahead();
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const showDropdown = open && shouldShowDropdown;

  // Text typed before hydration fired no change or focus event here, so the
  // dropdown, the only clickable way to search, has to be told about it.
  const catchUp = useEffectEvent(() => {
    const input = inputRef.current;
    if (!input?.value) return;
    handleChange(input.value);
    if (document.activeElement === input) setOpen(true);
  });
  useEffect(() => catchUp(), []);

  // A press outside closes the dropdown. Blur alone cannot decide this: Safari
  // does not focus a clicked link, so blur would close the dropdown before the
  // click on a result lands.
  useEffect(() => {
    if (!open) return;
    return onPress((target) => {
      if (!formRef.current?.contains(target)) setOpen(false);
    });
  }, [open]);

  return (
    <Form
      ref={formRef}
      action="/search"
      role="search"
      className="relative mx-auto max-w-xl"
      onSubmit={() => {
        const q = inputRef.current?.value.trim();
        if (q) trackEvent("search_submit", { query: q, source: "home" });
        setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !showDropdown) return;
        // Escape also clears a search input; the first press only closes the
        // dropdown. Focusing the input opens it, so close it afterwards.
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(false);
      }}
      onBlur={(e) => {
        // Tabbing past the last result. No relatedTarget means a press, which
        // the listener above handles.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <label htmlFor="hero-search" className="sr-only">
        Search lenses, cameras and mounts
      </label>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        id="hero-search"
        name="q"
        type="search"
        // The browser's own history list would cover the dropdown.
        autoComplete="off"
        onFocus={() => setOpen(true)}
        // Escape leaves the input focused, so a press on it must reopen too.
        onClick={() => setOpen(true)}
        onChange={(e) => {
          handleChange(e.target.value);
          setOpen(true);
        }}
        placeholder="Try “Summicron 35”, “Nikon F3” or “Micro Four Thirds”"
        className="h-11 w-full rounded-lg border border-border bg-background pr-3 pl-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />

      {showDropdown && (
        <SearchDropdown
          source="home"
          loading={loading}
          results={results}
          query={query}
          onSelect={() => setOpen(false)}
          // Below the sticky header (z-50), so it scrolls under it. Shorter than
          // the header's, because this bar sits lower on the screen.
          className="inset-x-0 top-full z-40 max-h-[50vh] text-left"
        />
      )}
    </Form>
  );
}
