/**
 * Every textual form in which a binary secret could plausibly appear in an error
 * message or log line. Used only by leak-detection checks; results are compared
 * as booleans and never printed.
 *
 * Covers: Rust `{:?}` of a byte vector (`[1, 2, 3]`, holochain_secure_primitive
 * without the `full` feature), lowercase/uppercase hex (with `full`), standard
 * and URL-safe base64 (with and without padding), and compact JSON arrays.
 * A 16-byte window of each encoding is also included so a truncated echo is
 * still detected.
 */
export function secretEncodings(secret: Uint8Array): string[] {
  const bytes = Array.from(secret);
  const buf = Buffer.from(secret);
  const hex = buf.toString("hex");
  const b64 = buf.toString("base64");
  const b64url = buf.toString("base64url");
  const full = [
    `[${bytes.join(", ")}]`,
    `[${bytes.join(",")}]`,
    hex,
    hex.toUpperCase(),
    b64,
    b64.replace(/=+$/, ""),
    b64url,
  ];
  const window = secret.length >= 16 ? secret.subarray(0, 16) : secret;
  const wBuf = Buffer.from(window);
  const partial = [Array.from(window).join(", "), wBuf.toString("hex"), wBuf.toString("base64").slice(0, 20), wBuf.toString("base64url").slice(0, 20)];
  return [...full, ...partial].filter((s) => s.length >= 16);
}
