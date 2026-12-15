const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm')
const { fakeFigma } = require('./support/fake-figma.cjs')
function setup() {
  const c = vm.createContext({})
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../scripts/import-images.js'), 'utf8'), c)
  const f = fakeFigma(),
    input = { reviewId: 'demo', runId: 'run-one', pageId: f.page.id }
  return { api: c.ReviewImages, f, input }
}
function owned(n, hash = 'old') {
  n.fills = [{ type: 'IMAGE', imageHash: hash, scaleMode: 'FIT' }]
  n.setSharedPluginData(
    'pr_demo_to_figma',
    'review',
    JSON.stringify({
      reviewId: 'demo',
      key: 'screen:one:image',
      sourceSha256: 'a'.repeat(64),
      baseline: {},
    }),
  )
}
async function fixture() {
  const x = setup(),
    { api, f, input } = x,
    stage = await api.prepare(f, input)
  Object.assign(input, stage)
  const n = f.createRectangle()
  f.nodes.get(input.importPageId).appendChild(n)
  n.fills = [{ type: 'IMAGE', imageHash: 'new', scaleMode: 'FILL' }]
  const target = f.createRectangle()
  f.page.appendChild(target)
  owned(target)
  target.resize(1200, 800)
  input.images = [
    {
      ok: true,
      id: 'one',
      sourceSha256: 'a'.repeat(64),
      hash: 'new',
      placedOnNodeId: n.id,
      targetNodeId: target.id,
      previousHash: 'old',
    },
  ]
  const result = await api.validate(f, input)
  input.images = result.images
  return { ...x, n, target }
}
test('temporary import verifies paints, preserves target identity/size, confirms and cleans up', async () => {
  const { api, f, input, target } = await fixture(),
    id = target.id
  const transferred = await api.transfer(f, input)
  assert.equal(transferred.receipts.length, 1)
  assert.equal(target.id, id)
  assert.equal(target.width, 1200)
  assert.equal(target.height, 800)
  assert.equal(target.fills[0].imageHash, 'new')
  assert.equal(target.fills[0].scaleMode, 'FIT')
  assert.equal(target.locked, true)
  const result = await api.cleanup(f, input)
  assert.ok(result.removedNodeIds.includes(input.importPageId))
  assert.equal(f.nodes.has(input.importPageId), false)
  assert.equal(f.nodes.get(id), target)
  assert.equal(f.currentPage, f.page)
})
test('stage reuses only the matching owned run', async () => {
  const { api, f, input } = setup(),
    first = await api.prepare(f, input),
    again = await api.prepare(f, input)
  assert.equal(again.importPageId, first.importPageId)
  assert.equal(again.createdNodeIds.length, 0)
  await assert.rejects(api.prepare(f, { ...input, reviewId: 'other' }), /Ambiguous/)
})
test('changed target paints stop a transfer without overwriting designer edits', async () => {
  const { api, f, input, target } = await fixture()
  target.fills = [{ type: 'IMAGE', imageHash: 'designer', scaleMode: 'FIT' }]
  await assert.rejects(api.transfer(f, input), /changed after inspection/)
  assert.equal(target.fills[0].imageHash, 'designer')
})
test('staged hash mismatch cannot become an import receipt', async () => {
  const { api, f, input, n } = await fixture()
  n.fills = [{ type: 'IMAGE', imageHash: 'wrong', scaleMode: 'FIT' }]
  await assert.rejects(api.validate(f, input), /mismatch/)
})
test('cleanup refuses an unconfirmed target or unexpected annotations', async () => {
  const { api, f, input } = await fixture()
  await assert.rejects(api.cleanup(f, input), /Confirm target/)
  await api.transfer(f, input)
  const note = f.createText()
  note.characters = 'Keep this'
  f.nodes.get(input.importPageId).appendChild(note)
  await assert.rejects(api.cleanup(f, input), /unexpected content/)
  assert.equal(note.parent.id, input.importPageId)
})
test('cleanup preserves added descendants of a temporary import', async () => {
  const { api, f, input, n } = await fixture()
  await api.transfer(f, input)
  n.appendChild(f.createText())
  await assert.rejects(api.cleanup(f, input), /unexpected content/)
})
test('an invalid second transfer prevents mutation of the first target', async () => {
  const { api, f, input, target } = await fixture()
  input.images.push({ ...input.images[0], id: 'other' })
  await assert.rejects(api.transfer(f, input), /ownership/)
  assert.equal(target.fills[0].imageHash, 'old')
})

test('cleanup never removes the active page', async () => {
  const { api, f, input } = await fixture()
  await api.transfer(f, input)
  const stage = f.nodes.get(input.importPageId),
    remove = stage.remove
  stage.remove = function () {
    assert.notEqual(f.currentPage, this)
    return remove.call(this)
  }
  await api.cleanup(f, input)
  assert.equal(f.currentPage, f.page)
})
