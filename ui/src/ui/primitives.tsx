/**
 * Design-system primitives. Styling lives in styles/components.css and uses
 * tokens only. Icons are local inline SVG (no icon fonts, no downloads).
 */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: IconName }): ReactNode {
  const cls = ["ow-btn", `ow-btn--${variant}`, size !== "md" ? `ow-btn--${size}` : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <button type="button" className={cls} {...rest}>
      {icon !== undefined ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

/** Icon-only button: a visible tooltip (title) and an accessible name are both required. */
export function IconButton({ icon, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }): ReactNode {
  return (
    <button type="button" className="ow-btn ow-btn--ghost ow-icon-btn" aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

const PATHS = {
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  desktop: "M3 4h18v12H3zM8 20h8M12 16v4",
  tablet: "M6 3h12v18H6zM11 18h2",
  mobile: "M8 3h8v18H8zM11 18h2",
  back: "M15 18l-6-6 6-6",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M19 12l-7 7-7-7",
  code: "M8 8l-5 4 5 4M16 8l5 4-5 4M14 4l-4 16",
  save: "M5 3h11l3 3v15H5zM8 3v6h8M8 21v-7h8v7",
  export: "M12 3v12M7 10l5 5 5-5M4 19h16",
  publish: "M12 21V9M7 14l5-5 5 5M4 5h16",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  layers: "M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5",
  section: "M3 5h18v14H3z",
  container: "M6 5h12v14H6z",
  heading: "M6 4v16M18 4v16M6 12h12",
  paragraph: "M4 6h16M4 10h16M4 14h16M4 18h10",
  image: "M3 5h18v14H3zM8 11a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM21 16l-5-5-9 8",
  button: "M3 8h18v8H3zM8 12h8",
  columns: "M3 5h8v14H3zM13 5h8v14h-8z",
  spacer: "M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4",
  divider: "M3 12h18",
  check: "M5 12l5 5L20 7",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  upload: "M12 15V3M7 8l5-5 5 5M4 19h16",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  info: "M12 16v-4M12 8h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  logo: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, title }: { name: IconName; title?: string }): ReactNode {
  return (
    <svg className="ow-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title === undefined} role={title === undefined ? undefined : "img"}>
      {title !== undefined ? <title>{title}</title> : null}
      <path d={PATHS[name]} />
    </svg>
  );
}

export function StatusPill({ tone, children, title }: { tone: "success" | "warning" | "danger" | "neutral"; children: ReactNode; title?: string }): ReactNode {
  return (
    <span className={`ow-pill ow-pill--${tone}`} title={title}>
      {children}
    </span>
  );
}

export function Notice({ tone, title, children }: { tone: "info" | "warning" | "danger" | "success"; title?: string; children: ReactNode }): ReactNode {
  const icon: IconName = tone === "danger" || tone === "warning" ? "alert" : tone === "success" ? "check" : "info";
  return (
    <div className={`ow-notice ow-notice--${tone}`} role={tone === "danger" ? "alert" : "note"}>
      <Icon name={icon} />
      <div>
        {title !== undefined ? <strong>{title} </strong> : null}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode }): ReactNode {
  const id = useId();
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  const describedBy = [hint !== undefined ? hintId : "", error ? errId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="ow-field">
      <label className="ow-field__label" htmlFor={id}>
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint !== undefined ? (
        <span className="ow-field__hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="ow-field__error" id={errId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Accessible modal using the native <dialog> element (focus trap, Esc to close). */
export function Dialog({ open, title, onClose, wide, full, children, footer, lockClose }: { open: boolean; title: string; onClose: () => void; wide?: boolean; full?: boolean; children: ReactNode; footer: ReactNode; lockClose?: boolean }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d === null) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`ow-dialog${wide === true ? " ow-dialog--wide" : ""}${full === true ? " ow-dialog--full" : ""}`}
      aria-labelledby={titleId}
      // Only the dialog's OWN close/cancel (Escape) closes it. An <input type="file"> fires a
      // bubbling "cancel" event when its picker is dismissed or the same file is chosen
      // again; that must not close the dialog (M5 finding; affected Import and Verify).
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        // IMP-1B: while a save is pending (or its outcome is unresolved) Escape must not dismiss
        // the dialog: the native default would close it behind the app's back.
        if (lockClose === true) {
          e.preventDefault();
          return;
        }
        onClose();
      }}
    >
      {open ? (
        <>
          <div className="ow-dialog__header">
            <h2 className="ow-dialog__title" id={titleId}>
              {title}
            </h2>
          </div>
          <div className="ow-dialog__body">{children}</div>
          <div className="ow-dialog__footer">{footer}</div>
        </>
      ) : null}
    </dialog>
  );
}
