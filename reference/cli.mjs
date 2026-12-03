#!/usr/bin/env node
/**
 * identity-pin: fetch one pinned identity variant and verify sha256.
 * HTTPS only. A redirect that changes origin does not change the pin.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { resolveTyped, sha256Hex } from "./resolve.mjs";

const PIN_KEYS = ["origin", "document", "role", "colorway", "variant", "tag", "sha256"];

export function readPin(pin) {
  for (const key of PIN_KEYS) {
    if (typeof pin[key] !== "string" || pin[key] === "") {
      throw new Error(`pin missing ${key}`);
    }
  }
  let originUrl;
  let documentUrl;
  try {
    originUrl = new URL(pin.origin);
    documentUrl = new URL(pin.document);
  } catch {
    throw new Error("pin origin or document is not a URL");
  }
  if (originUrl.protocol !== "https:" || documentUrl.protocol !== "https:") {
    throw new Error("pin origin and document must be https");
  }
  if (pin.origin !== originUrl.origin) {
    throw new Error("pin origin must be the origin, with no path");
  }
  return pin;
}

function fileName(variant) {
  try {
    const name = basename(new URL(variant.url).pathname);
    if (name && name !== "/") return name;
  } catch {
    /* use the slot identity below */
  }
  return `${variant.id}-${variant.tag}`;
}

/**
 * @param pin identity pin
 * @param fetchImpl async (url) => { ok, status, url, json()? , bytes()? }
 * @param outDir directory for the verified bytes
 */
export async function pinAsset(pin, fetchImpl, outDir) {
  readPin(pin);
  const docRes = await fetchImpl(pin.document);
  if (!docRes.ok) throw new Error(`document ${docRes.status}`);
  if (!String(docRes.url || pin.document).startsWith("https://")) {
    throw new Error("document URL is not https");
  }
  const doc = await docRes.json();
  const resolved = resolveTyped(doc, {
    role: pin.role,
    colorway: pin.colorway,
    variantId: pin.variant,
    tag: pin.tag,
    sha256: pin.sha256,
    origin: new URL(pin.origin).origin,
    document: pin.document,
  });
  if (!resolved.ok) throw new Error(resolved.error);
  if (!String(resolved.variant.url).startsWith("https://")) throw new Error("variant URL is not https");
  const assetRes = await fetchImpl(resolved.variant.url);
  if (!assetRes.ok) throw new Error(`asset ${assetRes.status}`);
  if (!String(assetRes.url || resolved.variant.url).startsWith("https://")) {
    throw new Error("asset URL is not https");
  }
  const bytes = Buffer.from(await assetRes.bytes());
  const got = sha256Hex(bytes);
  if (got !== pin.sha256.toLowerCase()) throw new Error(`sha256 mismatch ${got}`);
  mkdirSync(outDir, { recursive: true });
  const dest = join(outDir, fileName(resolved.variant));
  writeFileSync(dest, bytes);
  return { file: dest, pin: resolved.pin, bytes };
}

async function main() {
  const args = process.argv.slice(2);
  const pinFlag = args.indexOf("--pin");
  const outFlag = args.indexOf("--out");
  if (pinFlag < 0 || outFlag < 0 || !args[pinFlag + 1] || !args[outFlag + 1]) {
    console.error("usage: identity-pin --pin <pin.json> --out <directory>");
    process.exit(2);
  }
  const pin = JSON.parse(readFileSync(args[pinFlag + 1], "utf8"));
  const result = await pinAsset(pin, async (url) => {
    const res = await fetch(url, { redirect: "follow" });
    const body = Buffer.from(await res.arrayBuffer());
    return {
      ok: res.ok,
      status: res.status,
      url: res.url,
      json: async () => JSON.parse(body.toString("utf8")),
      bytes: async () => body,
    };
  }, args[outFlag + 1]);
  console.log(result.file);
}

const invoked = process.argv[1] && process.argv[1].endsWith("cli.mjs");
if (invoked) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
