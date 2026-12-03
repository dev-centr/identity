/**
 * Conformance suite for Identity spec 1.
 * Fixtures are the documents. expected.json is the resolver result for each case.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pinAsset } from "../reference/cli.mjs";
import { catalogDump, discover, resolveTyped, sha256Hex, validateDocument } from "../reference/resolve.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(root, "conformance", "fixtures");
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    console.log(`ok ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadDir(dir) {
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => [name.replace(/\.json$/, ""), readJson(join(dir, name))]),
  );
}

const valid = loadDir(join(fixtureRoot, "valid"));
const invalid = loadDir(join(fixtureRoot, "invalid"));
const expected = readJson(join(root, "conformance", "expected.json"));

for (const name of expected.valid) {
  const result = validateDocument(valid[name]);
  check(`valid ${name}`, result.ok === true, result.error);
}

for (const name of expected.invalid) {
  const result = validateDocument(invalid[name]);
  check(`invalid ${name}`, result.ok === false, "document was accepted");
}

for (const case_ of expected.resolve) {
  const doc = valid[case_.document];
  const result = resolveTyped(doc, case_.request);
  if (!case_.ok) {
    check(case_.name, result.ok === false, "resolver succeeded");
    continue;
  }
  const variantOk = result.ok && result.variant && result.variant.id === case_.variant;
  const rotation = case_.rotation;
  const rotationOk = !rotation || (result.ok && result.variants.map((item) => item.id).join(",") === rotation.join(","));
  check(case_.name, variantOk && rotationOk, result.ok ? result.variant.id : result.error);
}

const catalogCase = expected.catalog;
const dumped = catalogDump(valid[catalogCase.document]);
const dumpedIds = dumped.resources.map((slot) => slot.id).concat(dumped.extra.map((entry) => entry.id));
check(
  "catalog dump keeps unknown roles and extra",
  catalogCase.ids.every((id) => dumpedIds.includes(id)),
  dumpedIds.join(","),
);
const typed = resolveTyped(valid[catalogCase.document], { role: "mark", colorway: "full" });
check(
  "typed resolve ignores extra and unknown roles",
  typed.ok && typed.variant.id === catalogCase.typedVariant && !typed.variants.some((item) => item.id === "poster"),
  typed.ok ? typed.variant.id : typed.error,
);

const parent = valid[expected.knownPin.document];
const child = valid[expected.knownPin.child];
const known = resolveTyped(parent, expected.knownPin.request);
const childVariant = child.resources[0].variants[0].id;
check(
  "known pin does not walk includes",
  known.ok === false && childVariant === expected.knownPin.childVariant,
  known.ok ? known.variant.id : known.error,
);

const docs = new Map(Object.entries(valid).map(([name, doc]) => [expected.discovery.urls[name], doc]));
const startName = expected.discovery.start;
const found = discover(valid[startName], (url) => docs.get(url), { url: expected.discovery.urls[startName] });
check(
  "discovery returns includes",
  found.ok && found.includes.map((entry) => entry.id).join(",") === expected.discovery.ids.join(","),
  found.ok ? found.includes.map((entry) => entry.id).join(",") : found.error,
);

const cycle = discover(valid[expected.cycle.start], (url) => docs.get(url), {
  url: expected.discovery.urls[expected.cycle.start],
});
check("discovery guards a cycle", cycle.ok === false && cycle.error === "cycle", cycle.error);

const hashDoc = valid[expected.hash.document];
const mismatch = resolveTyped(hashDoc, {
  role: "mark",
  colorway: "full",
  bytes: expected.hash.wrongBytes,
});
check("sha256 mismatch fails", mismatch.ok === false && mismatch.error === "sha256 mismatch", mismatch.error);
const match = resolveTyped(hashDoc, {
  role: "mark",
  colorway: "full",
  bytes: expected.hash.bytes,
});
check("sha256 match keeps the variant", match.ok && match.variant.sha256 === sha256Hex(expected.hash.bytes));

const empty = resolveTyped(invalid["empty-variants"], { role: "mark", colorway: "full" });
check("empty variants fails", empty.ok === false && empty.error === "empty variants", empty.error);

const company = readJson(join(root, "examples", "company", "identity.json"));
const ledger = readJson(join(root, "examples", "company", "ledger.json"));
const lantern = readJson(join(root, "examples", "company", "lantern.json"));
const childPrints = new Set();
for (const child of [ledger, lantern]) {
  for (const slot of child.resources) {
    for (const variant of slot.variants) {
      childPrints.add(variant.url);
      childPrints.add(variant.sha256);
    }
  }
}
let embedded = false;
for (const slot of company.resources) {
  for (const variant of slot.variants) {
    if (childPrints.has(variant.url) || childPrints.has(variant.sha256)) embedded = true;
  }
}
check("parent document does not embed child bytes", embedded === false && company.includes.length === 2);

for (const example of ["person/identity.json", "company/identity.json", "company/ledger.json", "company/lantern.json", "variants/identity.json", "catalog/identity.json"]) {
  const doc = readJson(join(root, "examples", example));
  const result = validateDocument(doc);
  check(`example ${example}`, result.ok, result.error);
}

const pin = expected.cli.pin;
const bytes = Buffer.from(expected.hash.bytes);
const fakeFetch = async (url) => {
  if (url === pin.document) {
    return {
      ok: true,
      status: 200,
      url: "https://redirect.example/identity.json",
      json: async () => hashDoc,
      bytes: async () => Buffer.from("{}"),
    };
  }
  return {
    ok: true,
    status: 200,
    url: "https://cdn.example/mark.svg",
    json: async () => ({}),
    bytes: async () => bytes,
  };
};
const outDir = join(root, "conformance", "out");
try {
  const written = await pinAsset(pin, fakeFetch, outDir);
  const samePin = written.pin.origin === pin.origin && written.pin.document === pin.document && written.pin.sha256 === pin.sha256;
  check("cli writes the pinned bytes and keeps the pin", samePin && sha256Hex(readFileSync(written.file)) === pin.sha256);
} catch (err) {
  check("cli writes the pinned bytes and keeps the pin", false, err instanceof Error ? err.message : String(err));
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("conformance passed");
