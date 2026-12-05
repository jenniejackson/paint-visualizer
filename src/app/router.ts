/** Tiny hash router: works on GitHub Pages with no server config. */
import { useSyncExternalStore } from 'react'

export type Route =
  | { name: 'home' }
  | { name: 'project'; projectId: string; photoId?: string }

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent)
  if (parts[0] === 'room' && parts[1]) {
    return { name: 'project', projectId: parts[1], photoId: parts[2] === 'photo' ? parts[3] : undefined }
  }
  return { name: 'home' }
}

export function hrefFor(route: Route): string {
  if (route.name === 'project') {
    const base = `#/room/${encodeURIComponent(route.projectId)}`
    return route.photoId ? `${base}/photo/${encodeURIComponent(route.photoId)}` : base
  }
  return '#/'
}

export function navigate(route: Route, replace = false): void {
  const href = hrefFor(route)
  if (replace) history.replaceState(null, '', href)
  else history.pushState(null, '', href)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parseHash(hash)
}
