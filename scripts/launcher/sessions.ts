/**
 * Launch links and browser sessions for the development launcher.
 *
 * - A launch secret is 32 random bytes, single use, valid for 120 s. It is shown
 *   only on the launcher's own terminal (in the URL fragment, which browsers do
 *   not send to servers or in Referer headers) and is never written to a file.
 * - Exchanging it creates a session token (32 random bytes). Only its SHA-256 is
 *   kept, in memory. One session at a time: a new session ends the previous one.
 * - Sessions end on idle timeout, absolute timeout, explicit end, or launcher exit.
 * - Repeated bad launch secrets burn the current launch link.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const LAUNCH_TTL_MS = 120_000;
export const SESSION_IDLE_MS = 30 * 60_000;
export const SESSION_MAX_MS = 12 * 60 * 60_000;
export const MAX_BAD_LAUNCH_ATTEMPTS = 10;

const digest = (s: string): Buffer => createHash("sha256").update(s, "utf8").digest();
const newToken = (): string => randomBytes(32).toString("base64url");

interface Pending {
  hash: Buffer;
  expiresAt: number;
}
interface Session {
  hash: Buffer;
  createdAt: number;
  lastUsed: number;
}

export type SessionCheck = "valid" | "missing" | "expired";

export class SessionStore {
  private pending: Pending | null = null;
  private session: Session | null = null;
  private badAttempts = 0;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Create a new single-use launch secret (replaces any unused one). */
  issueLaunchSecret(): string {
    const secret = newToken();
    this.pending = { hash: digest(secret), expiresAt: this.now() + LAUNCH_TTL_MS };
    this.badAttempts = 0;
    return secret;
  }

  /** Exchange a launch secret for a session token, or null. Consumes the secret. */
  exchange(secret: string): string | null {
    const p = this.pending;
    if (p === null) return null;
    if (this.now() > p.expiresAt) {
      this.pending = null;
      return null;
    }
    if (!timingSafeEqual(p.hash, digest(secret))) {
      this.badAttempts++;
      if (this.badAttempts >= MAX_BAD_LAUNCH_ATTEMPTS) this.pending = null;
      return null;
    }
    this.pending = null;
    const token = newToken();
    const t = this.now();
    this.session = { hash: digest(token), createdAt: t, lastUsed: t };
    return token;
  }

  check(token: string | undefined): SessionCheck {
    const s = this.session;
    if (token === undefined || s === null) return "missing";
    if (!timingSafeEqual(s.hash, digest(token))) return "missing";
    const t = this.now();
    if (t - s.lastUsed > SESSION_IDLE_MS || t - s.createdAt > SESSION_MAX_MS) {
      this.session = null;
      return "expired";
    }
    s.lastUsed = t;
    return "valid";
  }

  end(): void {
    this.session = null;
  }

  endAll(): void {
    this.session = null;
    this.pending = null;
  }
}
