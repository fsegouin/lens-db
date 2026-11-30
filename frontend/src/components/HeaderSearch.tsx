"use client";

import { useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSearch } from "@/components/search-context";
import { SearchDropdown, useSearchTypeahead } from "@/components/search-typeahead";
import { trackEvent } from "@/lib/analytics";
import { onPress } from "@/lib/on-press";

function useHeaderSearch() {
  const { open, setOpen } = useSearch();
  const { reset, ...typeahead } = useSearchTypeahead();
  const { query } = typeahead;
  const router = useRouter();

  const handleClose = useCallback(() => {
    setOpen(false);
    reset();
  }, [setOpen, reset]);

  // For the whole search area, so Escape also works from a result.
  function handleEscape(e: React.KeyboardEvent) {
    if (e.key === "Escape") handleClose();
  }

  // For the input only: Enter on a result has to follow its link.
  function handleEnter(e: React.KeyboardEvent) {
    if (e.key === "Enter" && query.trim()) {
      const q = query.trim();
      trackEvent("search_submit", { query: q, source: "header" });
      handleClose();
      router.push(`/search?q=${encodeURIComponent(q)}`);
    }
  }

  return { open, setOpen, ...typeahead, handleClose, handleEscape, handleEnter };
}

/** Search icon button + mobile overlay */
export default function HeaderSearch() {
  const {
    open, setOpen, query, results, loading, shouldShowDropdown,
    handleChange, handleClose, handleEscape, handleEnter,
  } = useHeaderSearch();
  const inputRef = useRef<HTMLInputElement>(null);

  const handleOpen = useCallback(() => {
    setOpen(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [setOpen]);

  // Close on click outside (check both mobile overlay and desktop expanded search)
  useEffect(() => {
    if (!open) return;
    return onPress((target) => {
      const searchElements = document.querySelectorAll("[data-search-area]");
      const insideAny = Array.from(searchElements).some((el) => el.contains(target));
      if (!insideAny) {
        handleClose();
      }
    });
  }, [open, handleClose]);

  // Keyboard shortcut: "/" to open search
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !open &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        handleOpen();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, handleOpen]);

  return (
    <div data-search-area onKeyDown={handleEscape} className="relative h-9 w-9">
      <AnimatePresence mode="wait" initial={false}>
        {open ? (
          /* Mobile-only full-width overlay — desktop uses HeaderSearchExpanded in nav area */
          <motion.div
            key="search-input"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-x-0 top-0 z-50 h-16 border-b border-border bg-background px-4 sm:px-6 lg:hidden"
          >
            <div className="relative mx-auto flex h-full max-w-7xl items-center">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                type="text"
                aria-label="Search"
                value={query}
                onChange={(e) => handleChange(e.target.value)}
                onKeyDown={handleEnter}
                placeholder="Search lenses, cameras, systems..."
                className="h-9 w-full pl-9"
              />

            {shouldShowDropdown && (
              <SearchDropdown
                source="header"
                loading={loading}
                results={results}
                query={query}
                onSelect={handleClose}
                className="top-full left-0 right-0 z-50"
              />
            )}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="search-icon"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ duration: 0.12 }}
          >
            <Button variant="ghost" size="icon" className="h-9 w-9" onClick={handleOpen} aria-label="Search">
              <Search className="h-4 w-4" />
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Expanded search bar rendered in the nav area on desktop (replaces nav links) */
export function HeaderSearchExpanded() {
  const {
    open, query, results, loading, shouldShowDropdown,
    handleChange, handleClose, handleEscape, handleEnter,
  } = useHeaderSearch();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [open]);

  return (
    <div data-search-area onKeyDown={handleEscape} className="relative mx-auto hidden flex-1 px-8 lg:block">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: "easeOut" }}
        className="relative mx-auto max-w-lg"
      >
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="text"
          aria-label="Search"
          value={query}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleEnter}
          placeholder="Search lenses, cameras, systems..."
          className="h-9 w-full pl-9"
        />

        {shouldShowDropdown && (
          <SearchDropdown
            source="header"
            loading={loading}
            results={results}
            query={query}
            onSelect={handleClose}
            className="inset-x-0 top-full z-50"
          />
        )}
      </motion.div>
    </div>
  );
}
