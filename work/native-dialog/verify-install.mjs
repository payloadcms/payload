import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tarball = fileURLToPath(
  new URL('./faceless-ui-modal-native-dialog-6fe4d41.tgz', import.meta.url),
)
const archive = readFileSync(tarball)
const sha256 = createHash('sha256').update(archive).digest('hex')
const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64')
const packed = (entry) => execFileSync('tar', ['-xOf', tarball, entry])
const entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).trim().split('\n')
const files = entries.filter((entry) => entry.startsWith('package/dist/') && !entry.endsWith('/'))
const manifest = JSON.parse(packed('package/package.json'))
assert.equal(manifest.name, '@faceless-ui/modal')
assert.equal(manifest.version, '3.0.2')
assert.equal(manifest.dependencies['focus-trap'], undefined)
assert.equal(manifest.dependencies.tabbable, undefined)
assert.equal(manifest.dependencies['body-scroll-lock'], '4.0.0-beta.0')
assert(packed('package/dist/asModal/index.js').includes('dialog.showModal()'))
assert(packed('package/dist/asModal/index.js').includes('dialog.show()'))
const lock = readFileSync(root + 'pnpm-lock.yaml', 'utf8')
assert(lock.includes(integrity))
assert(!lock.includes("'@faceless-ui/modal@3.0.2'"))
assert(!lock.includes('focus-trap@'))
const consumers = ['ui', 'richtext-lexical', 'plugin-import-export'].map((name) => {
  const directory = realpathSync(root + 'packages/' + name + '/node_modules/@faceless-ui/modal')
  assert(directory.includes('@faceless-ui+modal@file+work+native-dialog+'))
  for (const entry of files) {
    assert.deepEqual(readFileSync(directory + '/' + entry.slice('package/'.length)), packed(entry))
  }
  assert.deepEqual(JSON.parse(readFileSync(directory + '/package.json')), manifest)
  return { package: name, resolvedDirectory: directory, matchingPackedFiles: files.length }
})
console.log(
  JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      tarball,
      sha256,
      integrity,
      dependencies: manifest.dependencies,
      consumers,
    },
    null,
    2,
  ),
)
