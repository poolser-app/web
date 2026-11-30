import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

export function Modal({ title, onClose, children, className, closeLabel, focusKey }: { focusKey?: string; closeLabel?: string; title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current, opener = document.activeElement, fallback = node?.closest<HTMLElement>('main');
    node?.showModal();
    return () => { node?.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true }); else fallback?.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    if (!focusKey || !dialog.current) return;
    dialog.current.scrollTop = 0; dialog.current.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [focusKey]);
  return <dialog className={className} ref={dialog} aria-labelledby={titleId} onKeyDown={event => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary, [tabindex="0"]')).filter(node => node.checkVisibility());
    const target = event.shiftKey ? controls.at(-1) : controls[0];
    if (document.activeElement === (event.shiftKey ? controls[0] : controls.at(-1))) { event.preventDefault(); target?.focus(); }
  }} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="dialog-header"><h2 id={titleId} tabIndex={focusKey ? -1 : undefined}>{title}</h2><button className="text-button" onClick={onClose}>{closeLabel ?? (title === 'Settings' ? 'Cancel' : title === 'Logs' ? 'Dismiss' : 'Done')}</button></header>{children}
  </dialog>;
}
