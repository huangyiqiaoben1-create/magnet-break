// Tiny DOM helpers used by the menus. No framework — the UI is plain DOM.

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;

/**
 * Create an element. `onclick`-style keys starting with "on" become event
 * listeners; `html` sets innerHTML; everything else becomes an attribute.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'html') {
      node.innerHTML = String(v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class' || k === 'className') {
      node.className = String(v);
    } else if (k === 'style') {
      node.style.cssText = String(v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

// ---- scroll preservation -------------------------------------------------------
// `clear()` rebuilds wipe scrollable descendants and clamp their scrollTop to 0.
// Snapshot scroll offsets before teardown and restore them on the next microtask,
// after the synchronous re-render has re-created matching elements.

interface ScrollSnap { self: boolean; cls: string; idx: number; top: number }

const scrollKey = (h: Element): string =>
  `${h.tagName}.${typeof (h as HTMLElement).className === 'string' ? (h as HTMLElement).className : ''}`;

const isScrollable = (h: Element): h is HTMLElement =>
  h instanceof HTMLElement && h.scrollHeight > h.clientHeight + 2;

const eachScrollable = (root: Element, fn: (h: HTMLElement) => void): void => {
  for (const c of Array.from(root.children)) {
    if (isScrollable(c)) fn(c);
    eachScrollable(c, fn);
  }
};

export function clear(node: Element, preserveScroll = true): void {
  const snaps: ScrollSnap[] = [];
  const ancestorSnaps: { el: HTMLElement; top: number }[] = [];
  if (preserveScroll) {
    // Clearing a subtree collapses the scrollHeight of scrollable ANCESTORS
    // (e.g. .arm-body), clamping their scrollTop to 0. Ancestors are never
    // recreated by this clear, so snapshot them by reference.
    for (let p = node.parentElement; p; p = p.parentElement) {
      if (isScrollable(p) && (p as HTMLElement).scrollTop > 0) {
        ancestorSnaps.push({ el: p as HTMLElement, top: (p as HTMLElement).scrollTop });
      }
    }
  }
  if (preserveScroll && isScrollable(node) && (node as HTMLElement).scrollTop > 0) {
    snaps.push({ self: true, cls: '', idx: -1, top: (node as HTMLElement).scrollTop });
  }
  const counters = new Map<string, number>();
  if (preserveScroll) eachScrollable(node, (h) => {
    const cls = scrollKey(h);
    const idx = counters.get(cls) ?? 0;
    counters.set(cls, idx + 1);
    if (h.scrollTop > 0) snaps.push({ self: false, cls, idx, top: h.scrollTop });
  });
  while (node.firstChild) node.removeChild(node.firstChild);
  if (!snaps.length && !ancestorSnaps.length) return;
  const restoreAncestors = () => {
    for (const a of ancestorSnaps) {
      if (a.el.isConnected) a.el.scrollTop = a.top;
    }
  };
  queueMicrotask(() => {
    restoreAncestors();
    if (!node.isConnected) return;
    const self = snaps.find((s) => s.self);
    if (self && isScrollable(node)) (node as HTMLElement).scrollTop = self.top;
    const seen = new Map<string, number>();
    const wanted = new Map(snaps.filter((s) => !s.self).map((s) => [`${s.cls}#${s.idx}`, s.top]));
    eachScrollable(node, (h) => {
      const cls = scrollKey(h);
      const idx = seen.get(cls) ?? 0;
      seen.set(cls, idx + 1);
      const top = wanted.get(`${cls}#${idx}`);
      if (top != null) h.scrollTop = top;
    });
    // If the re-render is asynchronous the microtask may run before the new
    // content exists; retry once on the next frame.
    requestAnimationFrame(restoreAncestors);
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

export const hexCss = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

export const fmtTime = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
};

/** Human readable label for a KeyboardEvent.code / mouse code. */
export function bindingLabel(code: string): string {
  if (!code) return '—';
  if (code.startsWith('Mouse')) return `MOUSE ${Number(code.slice(5)) + 1}`;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft') return 'L-SHIFT';
  if (code === 'ShiftRight') return 'R-SHIFT';
  if (code === 'ControlLeft') return 'L-CTRL';
  if (code === 'ControlRight') return 'R-CTRL';
  if (code === 'AltLeft') return 'L-ALT';
  if (code === 'AltRight') return 'R-ALT';
  if (code === 'Space') return 'SPACE';
  if (code === 'Escape') return 'ESC';
  if (code === 'Tab') return 'TAB';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  return code.toUpperCase();
}

/** Small transient notification inside the UI root. */
export function toast(root: HTMLElement, text: string, kind: 'info' | 'warn' | 'good' = 'info'): void {
  let host = root.querySelector<HTMLElement>('.ui-toasts');
  if (!host) {
    host = el('div', { class: 'ui-toasts' });
    root.appendChild(host);
  }
  const t = el('div', { class: `ui-toast ${kind}` }, text);
  host.appendChild(t);
  window.setTimeout(() => t.classList.add('out'), 2200);
  window.setTimeout(() => t.remove(), 2700);
}
