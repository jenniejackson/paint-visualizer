/**
 * Installing as an app (PWA): registers the service worker that keeps the app
 * working offline and opening instantly, tracks when a new version is ready,
 * and keeps the browser's install prompt where the browser offers one
 * (Chrome and Edge on a computer; Safari uses Share > Add to Home Screen).
 */
import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface PwaState {
  /** A new version has downloaded and will start on reload. */
  updateReady: boolean
  /** The browser's own install prompt, when it offers one. */
  installPrompt: InstallPromptEvent | null
  installed: boolean
}

let state: PwaState = { updateReady: false, installPrompt: null, installed: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<PwaState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function usePwa(): PwaState {
  return useSyncExternalStore(subscribe, () => state)
}

/** Running from the Home Screen / as an installed app rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

/** iPhone or iPad Safari (iPadOS reports itself as a Mac, but with touch). */
export function isAppleTouch(): boolean {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

let waiting: ServiceWorker | null = null

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    set({ installPrompt: e as InstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => set({ installPrompt: null, installed: true }))

  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Only reload when the person asked for the new version.
    if (reloading || !waiting) return
    reloading = true
    location.reload()
  })

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' })
      const track = (w: ServiceWorker | null) => {
        if (!w) return
        const check = () => {
          // A first install has no controller yet: nothing to update.
          if (w.state === 'installed' && navigator.serviceWorker.controller) {
            waiting = w
            set({ updateReady: true })
          }
        }
        check()
        w.addEventListener('statechange', check)
      }
      track(reg.waiting)
      reg.addEventListener('updatefound', () => track(reg.installing))
      // Installed apps can stay open for days: look for a new version when brought back.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {})
      })
    } catch (err) {
      console.warn('Offline support is unavailable', err)
    }
  })
}

/** Switch to the new version (the page reloads; everything is already saved). */
export function applyUpdate(): void {
  if (waiting) waiting.postMessage({ type: 'skip-waiting' })
  else location.reload()
}

export async function promptInstall(): Promise<void> {
  const p = state.installPrompt
  if (!p) return
  await p.prompt()
  const { outcome } = await p.userChoice
  set({ installPrompt: null, installed: outcome === 'accepted' })
}
