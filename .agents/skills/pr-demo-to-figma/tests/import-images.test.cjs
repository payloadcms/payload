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
  const n = f.createFrame()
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
      previousPaints: structuredClone(target.fills),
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
  await f.setCurrentPageAsync(stage)
  stage.remove = function () {
    assert.notEqual(f.currentPage, this)
    return remove.call(this)
  }
  await api.cleanup(f, input)
  assert.equal(f.currentPage, f.page)
})

test('notes present before import validation are never adopted for cleanup', async () => {
  const { api, f, input, n } = await fixture()
  const note = f.createText()
  note.characters = 'Keep this feedback'
  n.appendChild(note)
  await assert.rejects(api.validate(f, input), /unexpected.*(content|descendant)|leaf/i)
  assert.equal(f.nodes.get(note.id), note)
  assert.equal(f.nodes.has(input.importPageId), true)
})

test('crop edits with an unchanged image hash block replacement', async () => {
  const { api, f, input, target } = await fixture()
  target.fills = [
    {
      type: 'IMAGE',
      imageHash: 'old',
      scaleMode: 'CROP',
      imageTransform: [
        [0.5, 0, 0],
        [0, 0.5, 0],
      ],
    },
  ]
  await assert.rejects(api.transfer(f, input), /paint changed/)
  assert.equal(target.fills[0].scaleMode, 'CROP')
})

test('a paint edit during later target lookup rejects the whole transfer batch', async () => {
  const { api, f, input, target } = await fixture(),
    page = f.nodes.get(input.importPageId)
  const placed = f.createFrame()
  page.appendChild(placed)
  placed.fills = [{ type: 'IMAGE', imageHash: 'new-two', scaleMode: 'FIT' }]
  const second = f.createRectangle()
  f.page.appendChild(second)
  owned(second)
  const metadata = JSON.parse(second.getSharedPluginData('pr_demo_to_figma', 'review'))
  metadata.key = 'screen:two:image'
  second.setSharedPluginData('pr_demo_to_figma', 'review', JSON.stringify(metadata))
  input.images.push({
    ...input.images[0],
    id: 'two',
    hash: 'new-two',
    placedOnNodeId: placed.id,
    targetNodeId: second.id,
  })
  input.images = (await api.validate(f, input)).images
  const lookup = f.getNodeByIdAsync
  f.getNodeByIdAsync = async (id) => {
    if (id === second.id)
      target.fills = [{ type: 'IMAGE', imageHash: 'designer', scaleMode: 'FIT' }]
    return lookup(id)
  }
  await assert.rejects(api.transfer(f, input), /paint changed/)
  assert.equal(target.fills[0].imageHash, 'designer')
  assert.equal(second.fills[0].imageHash, 'old')
})

test('retrying an already transferred image has no writes', async () => {
  const { api, f, input, target } = await fixture()
  await api.transfer(f, input)
  const paint = JSON.stringify(target.fills),
    metadata = target.getSharedPluginData('pr_demo_to_figma', 'review')
  const result = await api.transfer(f, input)
  assert.equal(result.mutatedNodeIds.length, 0)
  assert.equal(JSON.stringify(target.fills), paint)
  assert.equal(target.getSharedPluginData('pr_demo_to_figma', 'review'), metadata)
})

test('cleanup loads an inactive import page before reading its children', async () => {
  const { api, f, input } = await fixture()
  await api.transfer(f, input)
  const page = f.nodes.get(input.importPageId),
    children = page.children
  let loaded = false
  page.loadAsync = async () => {
    loaded = true
  }
  Object.defineProperty(page, 'children', {
    get() {
      assert.ok(loaded, 'unloaded page children')
      return children
    },
  })
  await api.cleanup(f, input)
  assert.equal(f.currentPage, f.page)
})

test('preparing the same run after cleanup creates a new live page', async () => {
  const { api, f, input } = await fixture()
  await api.transfer(f, input)
  await api.cleanup(f, input)
  assert.equal(
    f.root.children.some((n) => n.id === input.importPageId),
    false,
  )
  const next = await api.prepare(f, input)
  assert.notEqual(next.importPageId, input.importPageId)
  assert.ok(f.nodes.has(next.importPageId))
})
