import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// There is no DOM harness here, so these pin the source.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const typeahead = read("./search-typeahead.tsx");
const searchPage = read("../app/search/page.tsx");

test("a search cancelled while its body is parsed does not show its results", () => {
  const start = typeahead.indexOf("async function fetchResults");
  const body = typeahead.slice(start, typeahead.indexOf("function handleChange", start));
  assert.match(body, /await res\.json\(\);[\s\S]*if \(!controller\.signal\.aborted\) setResults\(/);
});

test("a failed search says so instead of closing the dropdown", () => {
  assert.ok(typeahead.includes("shouldShowDropdown = query.trim().length >= MIN_QUERY_LENGTH"));
  assert.match(typeahead, /\{!loading && !results && \(\s*<div role="status"/);
});

// "View all results" opens the search page, so a kind of result the dropdown
// offers has to be listed there too.
test("the search page lists every kind of result the dropdown offers", () => {
  const prefixes = [...typeahead.matchAll(/href: \(s\) => `([^$`]+)\$\{s\}`/g)].map((m) => m[1]);
  assert.ok(prefixes.includes("/collections/") && prefixes.includes("/lenses/series/"));
  for (const prefix of prefixes) {
    assert.ok(searchPage.includes("href={`" + prefix + "${"), `the search page links to ${prefix}`);
  }
});

// Next passes an array for /search?q=a&q=b, and an array has no trim().
test("the search page takes the first of repeated q parameters", () => {
  assert.ok(searchPage.includes("(Array.isArray(q) ? q[0] : q)?.trim()"));
});

test("pressing the focused home search input reopens its dropdown", () => {
  assert.ok(read("./HomeSearch.tsx").includes("onClick={() => setOpen(true)}"));
});

// Hydration keeps early text but fires no change event for it.
test("text typed before hydration reaches the home search dropdown", () => {
  const home = read("./HomeSearch.tsx");
  assert.match(
    home,
    /handleChange\(input\.value\);\s*if \(document\.activeElement === input\) setOpen\(true\);/
  );
  assert.ok(home.includes("useEffect(() => catchUp(), []);"));
});

test("a failed search still links to the search page", () => {
  assert.match(
    typeahead,
    /\{\(hasResults \|\| \(!loading && !results\)\) && \(\s*<Link\s+href=\{`\/search\?q=/
  );
});

test("the search page does not report a failed search as no results", () => {
  assert.match(searchPage, /catch \{\s*searchFailed = true;/);
  assert.match(searchPage, /\{searchFailed \? \([\s\S]*?\) : \(\s*<>No results found for/);
});
