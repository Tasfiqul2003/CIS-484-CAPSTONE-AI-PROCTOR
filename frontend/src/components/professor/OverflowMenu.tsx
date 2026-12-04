import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

export type MenuItem = { label: string; onSelect?: () => void; href?: string; icon?: ReactNode; danger?: boolean; download?: boolean };

/** A "•••" button with a small menu of secondary actions. Escape or a click elsewhere closes it;
 *  arrow keys move between items; focus returns to the button. */
export default function OverflowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const first = wrap.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
    const away = (event: MouseEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const close = (refocus = true) => { setOpen(false); if (refocus) button.current?.focus(); };
  const onKey = (event: React.KeyboardEvent) => {
    const all = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") { event.preventDefault(); close(); }
    else if (event.key === "ArrowDown") { event.preventDefault(); all[(at + 1) % all.length]?.focus(); }
    else if (event.key === "ArrowUp") { event.preventDefault(); all[(at - 1 + all.length) % all.length]?.focus(); }
    else if (event.key === "Tab") setOpen(false);
  };

  return <div className="pr-menu-wrap" ref={wrap} onKeyDown={open ? onKey : undefined}>
    <button ref={button} type="button" className="pr-icon-btn" aria-label={label} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(value => !value)}>
      <MoreHorizontal size={18} aria-hidden="true" />
    </button>
    {open && <div className="pr-menu" role="menu" id={id} aria-label={label}>
      {items.map(item => item.href
        ? <a key={item.label} role="menuitem" href={item.href} className={item.danger ? "is-danger" : undefined}
            download={item.download || undefined} onClick={() => close(false)}>{item.icon}{item.label}</a>
        : <button key={item.label} type="button" role="menuitem" className={item.danger ? "is-danger" : undefined}
            onClick={() => { close(); item.onSelect?.(); }}>{item.icon}{item.label}</button>)}
    </div>}
  </div>;
}
