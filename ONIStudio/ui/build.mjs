import { readdir, unlink } from 'node:fs/promises'
import { build } from 'vite'

// Only retire old hashed entrypoints after a successful build. WebView2's host
// packages the entire output directory, including bundles left by previous builds.
const result = await build()
const outputs = [result].flat().flatMap(bundle => bundle.output)
const current = new Set(outputs.map(item => item.fileName))
const assets = new URL('./dist/assets/', import.meta.url)
for (const entry of await readdir(assets, {withFileTypes: true})) {
  if (entry.isFile() && /^index-[\w-]{8}\.(js|css)$/.test(entry.name) && !current.has(`assets/${entry.name}`)) {
    await unlink(new URL(entry.name, assets))
  }
}
