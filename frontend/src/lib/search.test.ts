import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { buildSearchPatterns } from "../../../mcp-server/src/search.ts";
import { lenses } from "../db/schema.ts";
import {
  brandKey,
  buildBrandMatch,
  buildNameMatchers,
  buildNameRank,
  buildNameSearch,
  matchesNormalizedName,
  nameKey,
  normalizeName,
} from "./search.ts";

/**
 * What the search bar is expected to do, expressed as queries photographers
 * actually type against names that really exist in the database.
 *
 * Every name below is a verbatim row from production. When a case here fails,
 * the search regressed for a real search someone makes, so fix the matcher
 * rather than the expectation.
 */

function matches(query: string, name: string): boolean {
  return matchesNormalizedName(name, buildNameMatchers(query));
}

/** [query, name, should the name come back] */
type Case = [string, string, boolean];

function run(cases: Case[]) {
  for (const [query, name, expected] of cases) {
    it(`"${query}" ${expected ? "finds" : "does not find"} ${name}`, () => {
      assert.equal(matches(query, name), expected);
    });
  }
}

describe("a number inside a model designation", () => {
  // The bug this suite started from: "Fuji 617" returned nothing, because a
  // digit-leading token was anchored to a word start and 617 follows "GX".
  run([
    ["Fuji 617", "Fuji GX617 Professional", true],
    ["617", "Fuji GX617 Professional", true],
    ["fuji 617", "Fuji EBC Fujinon SWD 90mm F/5.6 (GX617)", true],
    ["617", "Fujica Panorama G617 Professional", true],
    ["gw690", "Fuji GW690III Professional", true],
    ["d850", "Nikon D850", true],
  ]);
});

describe("a number must not continue a longer number", () => {
  // The rule the anchor above exists for: a focal length is not a substring
  // match, or every 135mm lens answers a search for 35mm.
  run([
    ["35", "Canon EF 135mm F/2L USM", false],
    ["35mm", "Canon EF 135mm F/2L USM", false],
    ["200", "Canon RF 1200mm F/8L IS USM", false],
    ["8", "smc Pentax-A* 1200mm F/8 ED [IF]", true],
  ]);
});

describe("focal length and aperture", () => {
  run([
    ["50mm 1.8", "Canon RF 50mm F/1.8 STM", true],
    ["85 1.4", "Samyang AF 85mm F1.4 FE / Rokinon AF 85mm F1.4 FE", true],
    ["24-70 2.8", "Canon EF 24-70mm F/2.8L II USM", true],
    ["24–70", "Canon EF 24-70mm F/2.8L II USM", true], // en dash
    ["f/1.4", "smc Pentax-FA 50mm F/1.4 Classic", true],
    ["f2.8", "Viltrox AF 20mm F2.8", true],
    ["100mm macro", "Panasonic Lumix S 100mm F/2.8 Macro", true],
    ["EF-S 18-55", "Canon EF-S 18-55mm F/3.5-5.6 IS STM", true],
    // A prime search must not drag in every zoom whose range starts there.
    ["50mm", "Canon EF 50-200mm F/3.5-4.5", false],
  ]);
});

describe("model designations, punctuated however the maker likes", () => {
  run([
    ["xt5", "Fujifilm X-T5", true],
    ["a7iv", "Sony a7 IV", true],
    ["z9", "Nikon Z 9", true],
    ["rz67", "Mamiya RZ67 Professional", true],
    ["eos r5", "Canon EOS R5 C", true],
    // Only whitespace may sit between the characters, so this stays tight.
    ["xt5", "Canon EOS 1D X Mark III", false],
  ]);
});

describe("brands, families and mounts", () => {
  run([
    ["sigma art", "Sigma 85mm F1.2 DG Art", true],
    ["summicron", "Leica Summicron-M 28mm F/2 ASPH. [III]", true],
    ["helios 44-2", "Helios-44-2 58mm F/2", true],
    ["nikkor ai-s", "Nikon AI-S Nikkor 50mm F/1.4", true],
    ["voigtlander nokton", "Cosina Voigtlander Nokton 50mm F/1.2 Aspherical SE", true],
    ["tilt shift", "Laowa 55mm F2.8 Tilt-Shift 1X Macro", true],
    // Every word has to match, or the query means nothing.
    ["nikon 50mm", "Canon RF 50mm F/1.8 STM", false],
  ]);
});

describe("case, spacing and stray punctuation are ignored", () => {
  run([
    ["SUMMICRON", "Leica Summicron-M 28mm F/2 ASPH. [III]", true],
    ["summicron", "Leica SUMMICRON-M 35mm F/2 ASPH. \"Ara Güler\"", true],
    ["  50mm  ", "Canon RF 50mm F/1.8 STM", true],
    ["50mm.", "Canon RF 50mm F/1.8 STM", true],
  ]);
});

describe("accented names are reachable from an ASCII keyboard", () => {
  run([
    ["hermes", "Leica Summilux-M 50mm F/1.4 ASPH. \"Edition Hermès\"", true],
    ["hermès", "Leica Summilux-M 50mm F/1.4 ASPH. \"Edition Hermès\"", true],
    ["guler", "Leica M (Typ 240) \"Ara Güler\"", true],
    ["güler", "Leica M (Typ 240) \"Ara Güler\"", true],
  ]);

  it("folds accents out of stored names", () => {
    assert.equal(normalizeName("Edition Hermès"), "Edition Hermes");
    assert.equal(normalizeName("Ara Güler"), "Ara Guler");
  });
});

describe("queries that legitimately match nothing", () => {
  it("returns no matchers when every character is stripped", () => {
    // Callers must read an empty array as "no matches", never as "no filter".
    assert.deepEqual(buildNameMatchers("ニコン"), []);
    assert.deepEqual(buildNameMatchers("!!!"), []);
  });

  it("treats a missing value as no match", () => {
    // Camera search also matches on alias, which is null for most rows.
    const matchers = buildNameMatchers("nikon");
    assert.equal(matchesNormalizedName(null, matchers), false);
    assert.equal(matchesNormalizedName(undefined, matchers), false);
    assert.equal(matchesNormalizedName("", matchers), false);
  });
});

describe("known gaps", () => {
  // Real searches that come back empty today. Left as todo rather than
  // asserted, so the suite records the intent without freezing the miss.
  // Both need arabic/roman folding, which touches the 1,238 names carrying a
  // roman numeral, so it wants deciding on its own rather than in passing.
  it("'5d3' finds the 5D mark III", { todo: true }, () => {
    assert.ok(matches("5d3", "Canon EOS 5D mark III"));
  });

  it("'mark 2' finds a Mark II", { todo: true }, () => {
    assert.ok(matches("5d mark 2", "Canon EOS 5D mark II"));
  });
});

describe("the SQL and in-process matchers stay in step", () => {
  // The typeahead matches in Node against a cached index while the list pages
  // match in Postgres. They must agree, so the only permitted difference is
  // the word-guard: Postgres has no lookbehind.
  const dialect = new PgDialect();
  const QUERIES = [
    "Fuji 617", "50mm 1.8", "24-70 2.8", "xt5", "a7iv", "helios 44-2",
    "EF-S 18-55", "hermes", "f/1.4", "35mm", "sigma art", "eos r5",
  ];

  for (const query of QUERIES) {
    it(`emits the same pattern for "${query}"`, () => {
      const jsPatterns = buildNameMatchers(query).map((m) => m.source);
      const sqlPatterns = buildNameSearch(lenses.name, query).map((s) => {
        const { params } = dialect.sqlToQuery(s);
        return params[params.length - 1] as string;
      });

      assert.equal(jsPatterns.length, sqlPatterns.length);
      for (const [i, sqlPattern] of sqlPatterns.entries()) {
        assert.equal(
          jsPatterns[i],
          sqlPattern.replace("(^|[^0-9])", "(?<![0-9])"),
        );
      }
    });
  }

  it("folds accents in SQL as well as in Node", () => {
    const { sql: text } = dialect.sqlToQuery(buildNameSearch(lenses.name, "hermes")[0]);
    assert.match(text, /translate\(/);
  });
});

describe("the MCP server's copy of the matcher stays in sync", () => {
  // mcp-server/src/search.ts is a deliberate duplicate so the package stays
  // standalone. Nothing but a test stops the two drifting apart.
  const QUERIES = [
    "Fuji 617", "50mm 1.8", "24-70 2.8", "xt5", "a7iv", "helios 44-2",
    "EF-S 18-55", "hermes", "hermès", "f/1.4", "35mm", "300 f4", "ニコン",
  ];

  for (const query of QUERIES) {
    it(`agrees on "${query}"`, () => {
      const frontend = buildNameMatchers(query).map((m) =>
        m.source.replace("(?<![0-9])", "(^|[^0-9])"),
      );
      assert.deepEqual(buildSearchPatterns(query), frontend);
    });
  }
});

describe("the brand filter", () => {
  it("ignores case and accents on both sides", () => {
    assert.equal(brandKey("REVUENON"), brandKey("Revuenon"));
    assert.equal(brandKey("Voigtländer"), "voigtlander");
    const query = new PgDialect().sqlToQuery(buildBrandMatch(lenses.brand, "Voigtländer"));
    assert.match(query.sql, /^lower\(translate\(/);
    assert.equal(query.params.at(-1), "voigtlander");
  });
});

describe("the name rank", () => {
  const dialect = new PgDialect();
  const names = sql`array[${lenses.name}]`;

  it("reduces names to one key however they are punctuated", () => {
    assert.equal(nameKey("Canon AE-1"), "canonae1");
    assert.equal(nameKey("canon ae1"), nameKey("Canon AE 1"));
    assert.equal(nameKey("Voigtländer Bessa R2"), "voigtlanderbessar2");
    assert.equal(nameKey(" -/ "), "");
  });

  it("keeps two numbers apart, so a variant still starts with its model", () => {
    assert.equal(nameKey("Leica M6 0.85"), "leicam6 085");
    assert.equal(nameKey("Helios 44-2"), "helios44 2");
    assert.equal(nameKey("f/1.4"), nameKey("F1.4"));
    const model = nameKey("leica m6");
    const variant = nameKey("Leica M6 0.85");
    assert.ok(variant.startsWith(model));
    assert.doesNotMatch(variant.slice(model.length), /^[0-9]/);
  });

  it("compares names to the query's key, with and without the brand", () => {
    const { sql: text, params } = dialect.sqlToQuery(buildNameRank(lenses.brand, names, "Leica M6"));
    assert.ok(params.includes("leicam6"));
    assert.match(text, /starts_with\(/);
    assert.match(text, /unnest\(array\["lenses"\."name"\]\)/);
  });

  it("keeps a query ending in a digit from starting a longer number", () => {
    const guard = /!~ '\[0-9\]'/;
    assert.match(dialect.sqlToQuery(buildNameRank(lenses.brand, names, "m6")).sql, guard);
    assert.doesNotMatch(dialect.sqlToQuery(buildNameRank(lenses.brand, names, "nikon f")).sql, guard);
  });

  it("drops names with no letters or digits before comparing", () => {
    const { sql: text } = dialect.sqlToQuery(buildNameRank(lenses.brand, names, "Pentax"));
    assert.match(text, /as keyed\s+where n <> ''/);
  });

  it("ranks every row alike when the query has no letters or digits", () => {
    assert.equal(dialect.sqlToQuery(buildNameRank(lenses.brand, names, "--")).sql, "2");
  });
});

describe("the name rank, run in Postgres", () => {
  // The rank is SQL, so only running it shows the order it gives.
  const dialect = new PgDialect();
  const db = new PGlite();
  const ROWS: [string, string | null][] = [
    ["Leica M6", "Leica"],
    ["Leica M6 TTL", "Leica"],
    ["Leica M6 0.85", "Leica"],
    ["Mamiya M645", "Mamiya"],
    ["Summicron 50mm f/2", "Leica"],
    ["Canon AE-1", "Canon"],
    ["Canon AE-1 PROGRAM", "Canon"],
    ["Helios-44-2 58mm F/2", null],
    ["ニッコール", "Nikon"],
  ];

  before(async () => {
    await db.exec("create table lenses (name text not null, brand text)");
    for (const [name, brand] of ROWS) {
      await db.query("insert into lenses (name, brand) values ($1, $2)", [name, brand]);
    }
  });
  after(() => db.close());

  async function ranks(query: string): Promise<Record<string, number>> {
    const rank = buildNameRank(lenses.brand, sql`array[${lenses.name}]`, query);
    const { sql: text, params } = dialect.sqlToQuery(
      sql`select ${lenses.name} as name, ${rank} as rank from ${lenses}`,
    );
    const { rows } = await db.query<{ name: string; rank: number }>(text, params);
    return Object.fromEntries(rows.map((row) => [row.name, row.rank]));
  }

  it("puts the model itself first, with or without its brand", async () => {
    for (const query of ["leica m6", "m6", "Leica M6"]) {
      assert.equal((await ranks(query))["Leica M6"], 0, query);
    }
    assert.equal((await ranks("canon ae1"))["Canon AE-1"], 0);
    assert.equal((await ranks("leica summicron 50mm f/2"))["Summicron 50mm f/2"], 0);
  });

  it("ranks a model's variants as starting with it, a second number included", async () => {
    const m6 = await ranks("leica m6");
    assert.equal(m6["Leica M6 TTL"], 1);
    assert.equal(m6["Leica M6 0.85"], 1);
    assert.equal((await ranks("canon ae1"))["Canon AE-1 PROGRAM"], 1);
    assert.equal((await ranks("helios 44"))["Helios-44-2 58mm F/2"], 1);
  });

  it("does not let a query ending in a digit start a longer number", async () => {
    assert.equal((await ranks("m6"))["Mamiya M645"], 2);
  });

  it("does not rank a name with no letters or digits as the brand itself", async () => {
    assert.equal((await ranks("nikon"))["ニッコール"], 2);
  });
});
