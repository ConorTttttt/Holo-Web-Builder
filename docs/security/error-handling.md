# Structured error handling

Code: `shared/app-errors.ts` (used by the launcher, scripts and UI) · Tests:
`shared/app-errors.test.ts` (24), the M1 smoke test (real conductor), and
`ui/tests/e2e/launcher.spec.ts`.

## Model

```ts
interface AppError {
  code: AppErrorCode;             // closed set of 17 codes
  message: string;                // ONLY from ERROR_CATALOGUE (plain language)
  retryable: boolean;
  diagnostics?: {                 // ONLY allowlisted, typed values
    operation?: Operation;        // enum (e.g. "zome.ping")
    errorName?: KnownErrorName;   // enum of client/conductor error names
    closeCode?: number;           // integer 1000..4999
    httpStatus?: number;          // integer 100..599
  };
}
```

- `classifyError(e, op)` reads a raw error's `name` and `message` **only to choose a
  code** and to extract integer close and HTTP codes. Raw text is never copied. This is
  an allowlist design. It does not rely on regular expressions to redact secrets: there is
  nothing to redact, because no raw text is kept.
- `parseAppError(json)` rebuilds errors received from the launcher using the **local**
  catalogue, so a buggy or hostile peer cannot inject display text.
- `formatForLog(err)` is the only way errors reach logs or the terminal: code plus
  allowlisted diagnostics.
- Property reads never invoke getters or traps (hostile objects are tested).

## Evidence that secrets cannot pass the boundary

- Unit tests: 50 random 64-byte secrets embedded in the exact holochain 0.7.1
  `ZomeCallUnauthorized` format (decimal array and hex). Neither the mapped error nor its
  log line contains any encoding of the secret (decimal array, hex, base64, base64url,
  16-byte windows). Also covered: tokens, file paths, URLs and arbitrary markers in every
  error shape.
- Real conductor (M1 smoke test, every run): after revocation, a call triggers the real
  conductor error. The smoke test reports `raw conductor error contained the secret: yes;
  mapped error contains it: no`.
- Real conductor log scan: after each smoke run, `conductor.log` is checked for every
  secret and token used in that run (all encodings). None found.
- Browser (launcher suite): the launcher's log file is checked for launch links,
  `Bearer`, and `cap secret`. None found.

## Review of existing development logs (Milestone 2)

All files under `.dev/` (M1 smoke runs, Sweettest logs, conductor logs) were scanned
without printing any values. The literal "cap secret" appears nowhere. The word
"token" appears only in check names, in "rejected … invalid app authentication token"
outcomes, and in the bootstrap server's config field `auth_token_idle_timeout`. No byte
arrays of secret length appear. **No credential was found in any log.** M1 scripts never
printed raw errors, with one exception: the smoke test's final catch-all printed
`e.message`. That path never fired in recorded runs, and it is now replaced with
`formatForLog`.

Disposable credentials: the M1/M2 test conductors' keystores (synthetic agents) and cap
grants exist only in disposable run directories. Their signing keys were memory-only and
are gone. `npm run dev:clean-runs` deletes these databases and keystores (reports are
kept). The original checkout location still holds its own copies of the M1 run
directories; they are left untouched for the owner to delete with that directory.
