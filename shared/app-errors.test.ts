import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  APP_ERROR_CODES,
  ERROR_CATALOGUE,
  appError,
  classifyError,
  formatForLog,
  parseAppError,
  safeDiagnostics,
  type AppError,
} from "./app-errors.ts";
import { secretEncodings } from "../scripts/lib/secret-encodings.ts";

/** Realistic raw errors as produced by holochain 0.7.1 / @holochain/client 0.21.1. */
function holochainError(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

function unauthorizedMessage(secret: Uint8Array, hexForm: boolean): string {
  const rendered = hexForm ? Buffer.from(secret).toString("hex") : `[${Array.from(secret).join(", ")}]`;
  // Format string from holochain-0.7.1/src/conductor/api/api_external/app_interface.rs:105
  return `Call was not authorized with reason BadCapGrant, cap secret Some(${rendered}) to call the function ping in zome site_builder`;
}

const everyVisibleString = (e: AppError): string => JSON.stringify(e) + "\n" + formatForLog(e);

describe("error boundary: sensitive values never pass through", () => {
  it("strips a capability secret (Debug decimal-array form) from a zome_call_unauthorized error", () => {
    for (let i = 0; i < 50; i++) {
      const secret = randomBytes(64);
      const raw = holochainError("zome_call_unauthorized", unauthorizedMessage(secret, false));
      expect(secretEncodings(secret).some((x) => raw.message.includes(x))).toBe(true); // fixture is meaningful
      const mapped = classifyError(raw, "zome.ping");
      expect(mapped.code).toBe("CAPABILITY_REJECTED");
      const out = everyVisibleString(mapped);
      for (const enc of secretEncodings(secret)) expect(out).not.toContain(enc);
    }
  });

  it("strips a capability secret (hex form) and never copies raw text", () => {
    const secret = randomBytes(64);
    const raw = holochainError("zome_call_unauthorized", unauthorizedMessage(secret, true));
    const out = everyVisibleString(classifyError(raw, "zome.ping"));
    for (const enc of secretEncodings(secret)) expect(out).not.toContain(enc);
    expect(out).not.toContain("cap secret");
    expect(out).not.toContain("site_builder");
  });

  it("does not leak tokens, paths, URLs or arbitrary text from any error shape", () => {
    const token = randomBytes(32);
    const marker = `SENSITIVE-${randomBytes(8).toString("hex")}`;
    const inputs: unknown[] = [
      holochainError("InvalidTokenError", `could not connect to ws://127.0.0.1:1234 due to an invalid app authentication token ${token.toString("base64")} ${marker}`),
      holochainError("ConnectionError", `could not connect to Holochain Conductor API at ws://127.0.0.1:9 - ${marker} /home/user/.dev/r/x`),
      holochainError("ribosome_error", `Wasm runtime error: ${marker} passphrase=${token.toString("hex")}`),
      new TypeError(`${marker} ${Array.from(token).join(", ")}`),
      { name: marker, message: marker },
      { name: "HolochainError", message: marker, stack: marker },
      marker,
      42,
      null,
      undefined,
      Object.create(null),
    ];
    for (const input of inputs) {
      const out = everyVisibleString(classifyError(input, "app.connect"));
      expect(out).not.toContain(marker);
      for (const enc of secretEncodings(token)) expect(out).not.toContain(enc);
      expect(out).not.toMatch(/127\.0\.0\.1|\/home\/|ws:\/\//);
    }
  });

  it("does not invoke getters or throw on hostile error objects", () => {
    const hostile = {
      get message(): string {
        throw new Error("getter must not be fatal");
      },
      name: "TypeError",
    };
    expect(() => classifyError(hostile, "app.connect")).not.toThrow();
    const proxy = new Proxy({}, { get: () => { throw new Error("trap"); }, getOwnPropertyDescriptor: () => { throw new Error("trap"); } });
    expect(classifyError(proxy, "app.connect").code).toBe("INTERNAL");
  });

  it("messages come only from the fixed catalogue", () => {
    for (const code of APP_ERROR_CODES) expect(appError(code).message).toBe(ERROR_CATALOGUE[code].message);
  });
});

describe("classification", () => {
  it.each([
    [holochainError("InvalidTokenError", "… invalid app authentication token - close code 1005"), "AUTH_REJECTED"],
    [holochainError("zome_call_unauthorized", "Call was not authorized with reason BadCapGrant, cap secret None …"), "CAPABILITY_REJECTED"],
    [holochainError("ribosome_error", "Wasm error … OVERSIZED: message exceeds 256 bytes"), "OVERSIZED"],
    [new Error("Request timed out in 30000 ms: app_info"), "TIMEOUT"],
    [holochainError("ConnectionError", "… Unexpected server response: 400"), "ORIGIN_REJECTED"],
    [new Error("connect ECONNREFUSED 127.0.0.1:1"), "CONDUCTOR_UNAVAILABLE"],
    [holochainError("ClientClosedWithPendingRequests", "client closed with pending requests - close event code: 1005, request id: 0"), "NETWORK"],
    [new Error("something unexpected"), "INTERNAL"],
  ] as const)("maps %s → %s", (e, code) => {
    expect(classifyError(e, "app.connect").code).toBe(code);
  });

  it("extracts only typed integer diagnostics", () => {
    const e = classifyError(holochainError("ClientClosedWithPendingRequests", "client closed with pending requests - close event code: 1005, request id: 0"), "app.connect");
    expect(e.diagnostics).toEqual({ operation: "app.connect", errorName: "ClientClosedWithPendingRequests", closeCode: 1005 });
  });
});

describe("parseAppError (untrusted inbound JSON)", () => {
  it("rebuilds the message from the local catalogue, ignoring supplied text", () => {
    const e = parseAppError({ code: "TIMEOUT", message: "<img src=x onerror=alert(1)> click here", retryable: false });
    expect(e).toEqual(appError("TIMEOUT"));
  });
  it("maps unknown codes to INTERNAL and drops non-allowlisted diagnostics", () => {
    const e = parseAppError({ code: "PWNED", diagnostics: { operation: "rm -rf", errorName: "x", closeCode: 1e9, httpStatus: 404, extra: "secret" } });
    expect(e.code).toBe("INTERNAL");
    expect(e.diagnostics).toEqual({ httpStatus: 404 });
  });
  it("rejects prototype-pollution shaped input without side effects", () => {
    const evil = JSON.parse('{"code":"TIMEOUT","__proto__":{"polluted":true},"diagnostics":{"__proto__":{"polluted":true}}}') as unknown;
    parseAppError(evil);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
  it.each([null, undefined, 1, "TIMEOUT", [], true])("handles %s", (v) => {
    expect(parseAppError(v).code).toBe("INTERNAL");
  });
  it("safeDiagnostics enforces ranges", () => {
    expect(safeDiagnostics({ closeCode: 999, httpStatus: 600 })).toBeUndefined();
    expect(safeDiagnostics({ closeCode: 1.5 })).toBeUndefined();
  });
});

describe("Milestone 3 persistence error mapping", () => {
  const ribosome = (message: string) => ({ name: "ribosome_error", message });
  it.each([
    ["Guest(\"STALE: expected parent is not the latest revision\")", "STALE_REVISION"],
    ["Guest(\"NOT_FOUND: website not found on this agent's source chain\")", "NOT_FOUND"],
    ["Guest(\"UNSUPPORTED_MEDIA: not a valid PNG, JPEG, WebP or GIF image\")", "UNSUPPORTED_MEDIA"],
    ["Guest(\"OVERSIZED: project JSON exceeds 262144 bytes\")", "OVERSIZED"],
    ["Guest(\"INVALID: name must be 1-120 characters\")", "INVALID_INPUT"],
    ["SourceChainError(HeadMoved([...], [...], Some(ActionHash(uhCkk...)), ...))", "CONFLICT"],
    ["Attempted to commit a bundle to the source chain, but the source chain head has moved since the bundle began. Bundle head: Some(uhCkk…), Current head: …", "CONFLICT"],
    ["WorkflowError(InvalidCommit(\"asset digest does not match\"))", "VALIDATION_FAILED"],
  ])("%s → %s, with no raw text copied", (message, code) => {
    const e = classifyError(ribosome(message), "zome.save_revision");
    expect(e.code).toBe(code);
    expect(JSON.stringify(e)).not.toMatch(/expected parent|source chain|HeadMoved|uhCkk|262144|digest|Bundle head/);
  });
  it("every new code has a plain-language catalogue message", () => {
    for (const c of ["STALE_REVISION", "CONFLICT", "SAVE_OUTCOME_UNKNOWN", "UNSUPPORTED_MEDIA", "DNA_MISMATCH"] as const) {
      expect(appError(c).message.length).toBeGreaterThan(20);
    }
    expect(appError("SAVE_OUTCOME_UNKNOWN").retryable).toBe(true);
    expect(appError("STALE_REVISION").retryable).toBe(false);
  });
});
