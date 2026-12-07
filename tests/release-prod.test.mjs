import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { updateReadmeDownloads } from '../scripts/release-prod.mjs'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const base =
  'https://github.com/AtomicBot-ai/Atomic-Chat/releases/download/v9.8.7/Atomic.Chat_9.8.7_'
const downloads = {
  macos: base + 'universal.dmg',
  windows: base + 'x64-setup.exe',
  linux: base + 'amd64.AppImage',
}

test('only the three desktop badge URLs change and a retry is a no-op', () => {
  const updated = updateReadmeDownloads(readme, downloads)
  let restored = updated
  for (const url of Object.values(downloads)) {
    const assetSuffix = url.split('_').at(-1)
    const oldURL = [...readme.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .find((href) => href.endsWith(assetSuffix))
    assert.ok(oldURL)
    assert.ok(updated.includes(`href="${url}"`))
    restored = restored.replace(`href="${url}"`, `href="${oldURL}"`)
  }
  assert.equal(restored, readme)
  assert.equal(updateReadmeDownloads(updated, downloads), updated)
})

test('missing and duplicate desktop badges fail before writing', () => {
  for (const invalid of [
    readme.replace('Download for Linux', 'Linux'),
    readme + readme,
  ]) {
    assert.throws(
      () => updateReadmeDownloads(invalid, downloads),
      /expected one Download/
    )
  }
})
