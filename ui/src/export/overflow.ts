/**
 * Measure whether a GENERATED website (static export output, never imported source) is wider than
 * the screen at given CSS widths. Used for import review and the publish preflight.
 *
 * The measuring frame is off-screen, short-lived and `sandbox="allow-same-origin"` WITHOUT
 * `allow-scripts`: no script can run in it (and the app's CSP, which the srcdoc frame inherits,
 * forbids inline scripts anyway), but this page can read its layout. Its content is only
 * previewDocument() output: escaped markup built by the v1 generator from a validated project.
 */
import { previewDocument, type StaticSite } from "./static-site";

export const OVERFLOW_WIDTHS = [390, 768] as const;

export async function measureOverflow(site: StaticSite, widths: readonly number[] = OVERFLOW_WIDTHS): Promise<number[]> {
  const doc = previewDocument(site);
  const over: number[] = [];
  for (const w of widths) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:800px;border:0;visibility:hidden;`;
    const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
    frame.srcdoc = doc;
    document.body.append(frame);
    try {
      await loaded;
      const d = frame.contentDocument;
      if (d !== null) {
        // Let images (local data URLs only) settle their size before measuring.
        await Promise.all([...d.images].map((i) => (i.complete ? Promise.resolve() : new Promise<void>((r) => {
          i.addEventListener("load", () => r(), { once: true });
          i.addEventListener("error", () => r(), { once: true });
        }))));
        if (d.documentElement.scrollWidth > d.documentElement.clientWidth + 1) over.push(w);
      }
    } finally {
      frame.remove();
    }
  }
  return over;
}
