/**
 * Build step for installing as an app: after the build, writes dist/sw.js
 * (src/pwa/sw.js plus this build's file list and version).
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Plugin, ResolvedConfig } from 'vite'

/** Files fetched only when needed (large or rarely used): saved on first use, not at install. */
const ON_DEMAND = [/\.wasm$/, /heic2any-/, /^lab\.html$/, /lab[-.]/, /\.map$/]

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

export function pwaPlugin(): Plugin {
  let config: ResolvedConfig
  return {
    name: 'paint-visualizer-pwa',
    apply: 'build',
    configResolved(c) { config = c },
    closeBundle() {
      const out = config.build.outDir
      const files = walk(out).map((p) => relative(out, p).split(sep).join('/')).filter((f) => f !== 'sw.js').sort()
      const precache = files.filter((f) => !ON_DEMAND.some((re) => re.test(f)))
      const hash = createHash('sha256')
      for (const f of files) hash.update(f).update(readFileSync(join(out, f)))
      const build = { version: hash.digest('hex').slice(0, 12), precache: ['./', ...precache], all: files }
      const source = readFileSync(join(config.root, 'src/pwa/sw.js'), 'utf8')
      writeFileSync(join(out, 'sw.js'), `self.__BUILD__ = ${JSON.stringify(build)}\n${source}`)
    },
  }
}
