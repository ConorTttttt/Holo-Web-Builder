/**
 * Content Security Policy for the OpenWeb Studio editor application.
 *
 * Applied as an HTTP header by the dev launcher and `vite preview`. The GrapesJS
 * canvas is an about:blank iframe, which inherits this policy, so it also
 * constrains anything rendered from project data (defence in depth behind the
 * project validator, docs/security/project-validation.md):
 * - no inline or remote scripts, no eval, no inline event handlers;
 * - no network requests except to the app's own origin (blocks GrapesJS
 *   telemetry, remote tracking pixels, CSS url()/@import to other hosts);
 * - no plugins, no <base>, no form submission, cannot be framed.
 *
 * 'unsafe-inline' for styles is required by GrapesJS (style attributes and
 * injected <style> elements in the canvas). It does not permit script execution,
 * and remote CSS resources are still blocked by the other directives.
 */
export const CSP_DIRECTIVES: Readonly<Record<string, string>> = {
  "default-src": "'none'",
  "script-src": "'self'",
  "style-src": "'self' 'unsafe-inline'",
  // blob: = object URLs this app creates from verified, privately stored image
  // bytes (Milestone 3). Remote images remain blocked.
  "img-src": "'self' data: blob:",
  "font-src": "'self'",
  "connect-src": "'self'",
  "frame-src": "'self'",
  "child-src": "'self'",
  "worker-src": "'none'",
  "manifest-src": "'self'",
  "media-src": "'none'",
  "object-src": "'none'",
  "base-uri": "'none'",
  "form-action": "'none'",
  "frame-ancestors": "'none'",
};

export const CONTENT_SECURITY_POLICY = Object.entries(CSP_DIRECTIVES)
  .map(([k, v]) => `${k} ${v}`)
  .join("; ");

/** Security headers for every launcher/preview response. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};
