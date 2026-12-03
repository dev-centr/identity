/**
 * Reference resolver for an Identity 1 document.
 *
 * This is the conformance implementation. It is not a generated language
 * binding and it is not a universal intermediate language.
 * Typed resolve never reads `extra` and never walks `includes`.
 */
import { createHash } from "node:crypto";

export const SPEC = "1";
export const FIXED_ROLES = ["mark", "wordmark", "lockup", "app-icon"];
export const COLORWAYS = ["full", "mono", "on-light", "on-dark"];
export const DEFAULT_COLORWAY = "full";
export const KNOWN_RELATION = "product";

const SHA = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes) {
  const data = typeof bytes === "string" ? Buffer.from(bytes) : bytes;
  return createHash("sha256").update(data).digest("hex");
}

function fail(error) {
  return { ok: false, error };
}

function isHttps(value) {
  return typeof value === "string" && value.startsWith("https://");
}

function colorwayOf(slot) {
  return typeof slot.colorway === "string" && slot.colorway !== "" ? slot.colorway : DEFAULT_COLORWAY;
}

function slots(doc) {
  return Array.isArray(doc?.resources) ? doc.resources : [];
}

function findSlot(list, role, colorway) {
  return list.find((slot) => slot && slot.role === role && colorwayOf(slot) === colorway) || null;
}

/**
 * Structural checks for a spec 1 document.
 * Unknown fields are allowed. Empty `resources` is allowed.
 * A slot with no variants is not.
 */
export function validateDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return fail("document");
  }
  if (doc.spec !== SPEC) errors.push("spec");
  if (typeof doc.name !== "string" || doc.name === "") errors.push("name");
  if (!isHttps(doc.url)) errors.push("url");
  if (!doc.use || typeof doc.use !== "object" || typeof doc.use.default !== "string" || doc.use.default === "") {
    errors.push("use.default");
  }
  if (doc.use && doc.use.note !== undefined) {
    if (!doc.use.note || typeof doc.use.note !== "object" || Array.isArray(doc.use.note)) errors.push("use.note");
  }
  if (!Array.isArray(doc.resources)) errors.push("resources");
  else {
    doc.resources.forEach((slot, index) => {
      if (!slot || typeof slot !== "object") {
        errors.push(`resources[${index}]`);
        return;
      }
      if (typeof slot.id !== "string" || slot.id === "") errors.push(`resources[${index}].id`);
      if (typeof slot.role !== "string" || slot.role === "") errors.push(`resources[${index}].role`);
      if (slot.colorway !== undefined && !COLORWAYS.includes(slot.colorway)) {
        errors.push(`resources[${index}].colorway`);
      }
      if (!Array.isArray(slot.variants) || slot.variants.length === 0) {
        errors.push(`resources[${index}].variants`);
        return;
      }
      let defaults = 0;
      slot.variants.forEach((variant, vIndex) => {
        const at = `resources[${index}].variants[${vIndex}]`;
        if (!variant || typeof variant !== "object") {
          errors.push(at);
          return;
        }
        if (typeof variant.id !== "string" || variant.id === "") errors.push(`${at}.id`);
        if (typeof variant.tag !== "string" || variant.tag === "") errors.push(`${at}.tag`);
        if (typeof variant.mediaType !== "string" || variant.mediaType === "") errors.push(`${at}.mediaType`);
        if (!isHttps(variant.url)) errors.push(`${at}.url`);
        if (typeof variant.sha256 !== "string" || !SHA.test(variant.sha256)) errors.push(`${at}.sha256`);
        if (variant.default === true) defaults += 1;
        else if (variant.default !== undefined && variant.default !== false) errors.push(`${at}.default`);
      });
      if (defaults > 1) errors.push(`resources[${index}].default`);
    });
  }
  if (doc.includes !== undefined) {
    if (!Array.isArray(doc.includes)) errors.push("includes");
    else {
      doc.includes.forEach((entry, index) => {
        const at = `includes[${index}]`;
        if (!entry || typeof entry !== "object") {
          errors.push(at);
          return;
        }
        if (typeof entry.id !== "string" || entry.id === "") errors.push(`${at}.id`);
        if (typeof entry.name !== "string" || entry.name === "") errors.push(`${at}.name`);
        if (typeof entry.relation !== "string" || entry.relation === "") errors.push(`${at}.relation`);
        if (!isHttps(entry.url)) errors.push(`${at}.url`);
      });
    }
  }
  if (doc.extra !== undefined) {
    if (!Array.isArray(doc.extra)) errors.push("extra");
    else {
      doc.extra.forEach((entry, index) => {
        const at = `extra[${index}]`;
        if (!entry || typeof entry !== "object") {
          errors.push(at);
          return;
        }
        if (typeof entry.id !== "string" || entry.id === "") errors.push(`${at}.id`);
        const named = typeof entry.name === "string" && entry.name !== "";
        const labeled = typeof entry.label === "string" && entry.label !== "";
        if (!named && !labeled) errors.push(`${at}.name`);
        if (typeof entry.mediaType !== "string" || entry.mediaType === "") errors.push(`${at}.mediaType`);
        if (!isHttps(entry.url)) errors.push(`${at}.url`);
        if (typeof entry.sha256 !== "string" || !SHA.test(entry.sha256)) errors.push(`${at}.sha256`);
        if (typeof entry.tag !== "string" || entry.tag === "") errors.push(`${at}.tag`);
      });
    }
  }
  return errors.length ? { ok: false, error: errors.join(", ") } : { ok: true };
}

/**
 * Typed resolve.
 * 1. Slot with the requested role and colorway, among fixed roles only.
 * 2. Same role, colorway `full`.
 * 3. `use.default` when that role is a fixed role, preferring colorway `full`.
 * Within the slot: `default: true`, otherwise the first variant.
 * A requested variant id or tag selects inside that same slot.
 */
export function resolveTyped(doc, request = {}) {
  const role = request.role;
  if (typeof role !== "string" || role === "") return fail("missing role");
  if (!FIXED_ROLES.includes(role)) return fail("unknown role");
  const colorway = request.colorway || DEFAULT_COLORWAY;
  const known = slots(doc).filter((slot) => slot && FIXED_ROLES.includes(slot.role));
  let slot = findSlot(known, role, colorway);
  if (!slot && colorway !== DEFAULT_COLORWAY) slot = findSlot(known, role, DEFAULT_COLORWAY);
  if (!slot) {
    const fallback = doc?.use?.default;
    if (typeof fallback === "string" && FIXED_ROLES.includes(fallback)) {
      slot = findSlot(known, fallback, DEFAULT_COLORWAY) || known.find((item) => item.role === fallback) || null;
    }
  }
  if (!slot) return fail("no slot");
  const variants = Array.isArray(slot.variants) ? slot.variants.filter(Boolean) : [];
  if (variants.length === 0) return fail("empty variants");
  let variant = null;
  if (request.variantId || request.tag) {
    variant = variants.find((item) => {
      if (request.variantId && item.id !== request.variantId) return false;
      if (request.tag && item.tag !== request.tag) return false;
      return true;
    });
    if (!variant) return fail("variant");
  } else {
    variant = variants.find((item) => item.default === true) || variants[0];
  }
  const published = String(variant.sha256 || "").toLowerCase();
  if (request.sha256 && request.sha256.toLowerCase() !== published) return fail("sha256 mismatch");
  if (request.bytes !== undefined) {
    if (sha256Hex(request.bytes) !== published) return fail("sha256 mismatch");
  }
  return {
    ok: true,
    slot,
    variant,
    variants,
    pin: {
      origin: request.origin || "",
      document: request.document || "",
      variant: variant.id,
      tag: variant.tag,
      sha256: published,
    },
  };
}

/** Catalog view: every slot, including unknown roles, and every extra entry. */
export function catalogDump(doc) {
  return {
    resources: slots(doc),
    extra: Array.isArray(doc?.extra) ? doc.extra : [],
  };
}

/**
 * Discovery walk of `includes`. A repeated document URL is a cycle.
 * Typed resolve does not call this.
 */
export function discover(doc, load, state = {}) {
  const seen = state.seen || new Set();
  if (state.url) seen.add(state.url);
  const includes = [];
  const list = Array.isArray(doc?.includes) ? doc.includes : [];
  for (const entry of list) {
    if (!entry || typeof entry.url !== "string") continue;
    if (seen.has(entry.url)) {
      return { ok: false, error: "cycle", includes, url: entry.url };
    }
    seen.add(entry.url);
    includes.push(entry);
    const child = load(entry.url);
    const nested = discover(child, load, { seen });
    if (!nested.ok) {
      return { ok: false, error: nested.error, includes: includes.concat(nested.includes || []), url: nested.url };
    }
    includes.push(...nested.includes);
  }
  return { ok: true, includes };
}

/** The pin keeps the caller's origin and document URL. A redirect does not rewrite it. */
export function pinnedIdentity(request, variant) {
  return {
    origin: request.origin,
    document: request.document,
    variant: variant.id,
    tag: variant.tag,
    sha256: String(variant.sha256 || "").toLowerCase(),
  };
}
