// Browser/platform glue: service worker updates, storage persistence, share & download.

// ---------- Service worker & updates ----------

/**
 * Registers the service worker. A new version installs in the background and waits;
 * `onUpdate` is called so the UI can show "Neue Version – neu laden". Nothing is
 * activated without the user's tap, so a running session (and pending writes) is
 * never swapped out underneath.
 */
export function registerSW(onUpdate: (apply: () => void) => void, beforeReload: () => Promise<void>) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const base = import.meta.env.BASE_URL;
  let requested = false, reloading = false;

  const offer = (w: ServiceWorker) =>
    onUpdate(() => {
      requested = true;
      w.postMessage({ type: 'SKIP_WAITING' });
    });

  // Reload only after the user tapped the banner – not when the very first
  // service worker takes control (clients.claim on first install).
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (!requested || reloading) return;
    reloading = true;
    await beforeReload(); // flush IndexedDB writes before the page goes away
    location.reload();
  });

  navigator.serviceWorker
    .register(base + 'sw.js', { scope: base, updateViaCache: 'none' })
    .then((reg) => {
      const hadController = !!navigator.serviceWorker.controller;
      if (reg.waiting && hadController) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          // Only an *update* if a previous version controls this page; first install needs no banner.
          if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
        });
      });
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      setInterval(check, 30 * 60 * 1000);
    })
    .catch(() => {});
}

// ---------- Storage persistence ----------

export type PersistState = 'granted' | 'denied' | 'unsupported';

export async function ensurePersistence(): Promise<PersistState> {
  const s = navigator.storage;
  if (!s || !s.persist || !s.persisted) return 'unsupported';
  try {
    if (await s.persisted()) return 'granted';
    return (await s.persist()) ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

// ---------- Share & download ----------

export function canShareFiles(): boolean {
  try {
    const f = new File(['x'], 'x.csv', { type: 'text/csv' });
    return !!navigator.canShare && navigator.canShare({ files: [f] });
  } catch {
    return false;
  }
}

export function download(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Opens the Android share sheet. Returns false if the user cancelled. */
export async function shareFile(name: string, data: string, type: string): Promise<boolean> {
  const file = new File([data], name, { type });
  try {
    await navigator.share({ files: [file], title: name });
    return true;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false;
    throw e;
  }
}

// ---------- Launch mode ----------

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** True when started from the "Strich einsprechen" shortcut. Removes the flag from the URL. */
export function takeSpeakFlag(): boolean {
  const u = new URL(location.href);
  if (u.searchParams.get('speak') !== '1') return false;
  u.searchParams.delete('speak');
  history.replaceState(null, '', u.pathname + u.search + u.hash);
  return true;
}
