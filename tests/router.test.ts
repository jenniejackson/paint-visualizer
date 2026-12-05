import { describe, expect, it } from 'vitest'
import { hrefFor, parseHash } from '../src/app/router'

describe('router', () => {
  it('parses and builds routes', () => {
    expect(parseHash('')).toEqual({ name: 'home' })
    expect(parseHash('#/room/abc')).toEqual({ name: 'project', projectId: 'abc', photoId: undefined })
    expect(parseHash('#/room/abc/photo/xyz')).toEqual({ name: 'project', projectId: 'abc', photoId: 'xyz' })
    expect(hrefFor({ name: 'project', projectId: 'a b', photoId: 'c' })).toBe('#/room/a%20b/photo/c')
    expect(parseHash(hrefFor({ name: 'project', projectId: 'a b' }))).toMatchObject({ projectId: 'a b' })
  })
})
