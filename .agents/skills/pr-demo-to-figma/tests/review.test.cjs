const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { fakeFigma } = require('./support/fake-figma.cjs')
function runtime() {
  const context = vm.createContext({})
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../scripts/review.js'), 'utf8'), context)
  return context.ReviewHandoff
}
function fixture() {
  const f = fakeFigma()
  const bundle = {
    schemaVersion: 1,
    review: { id: 'feature', title: 'Example', overview: 'Save an option.' },
    recordings: [
      {
        id: 'flow',
        label: 'Save flow',
        width: 1600,
        height: 1000,
        sha256: 'a'.repeat(64),
        path: '/tmp/flow.mp4',
      },
    ],
    screenshots: [
      {
        id: 'opening',
        label: 'Opening',
        width: 1200,
        height: 800,
        sha256: 'b'.repeat(64),
        path: '/tmp/screen.png',
      },
    ],
  }
  return {
    f,
    bundle,
    input: {
      pageId: f.page.id,
      create: true,
      components: f.components,
      bundle,
    },
  }
}
const find = (root, key) =>
  [root, ...root.findAll(() => true)].find((n) => {
    try {
      return JSON.parse(n.getSharedPluginData('pr_demo_to_figma', 'review')).key === key
    } catch {
      return false
    }
  })

test('assembly uses linked cards, native screen size and source-ratio video; rerun is stable', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  assert.equal(root.type, 'INSTANCE')
  const screen = find(root, 'screen:opening:image'),
    video = find(root, 'video:flow:card')
  assert.equal(screen.width, 1200)
  assert.equal(screen.height, 800)
  assert.equal(video.width / video.height, 1.6)
  assert.equal(video.width, 1200)
  assert.equal(find(root, 'row:overview:title').properties.Title, 'Overview')
  assert.equal(find(root, 'row:recordings:title').properties.Title, 'Recording')
  const ids = [root, ...root.findAll(() => true)].map((n) => n.id).sort()
  const again = await api.apply(f, input)
  assert.equal(again.rootId, result.rootId)
  assert.deepEqual([root, ...root.findAll(() => true)].map((n) => n.id).sort(), ids)
  const report = await api.verify(f, { ...input, rootId: root.id })
  assert.equal(report.screenshots[0].status, 'pending')
  assert.equal(report.recordings[0].status, 'pending')
  assert.equal(report.recordings[0].playback, 'unverified')
  assert.deepEqual(Array.from(report.errors), [])
})

test('refresh preserves text, manual layers, component styling and node identity', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const overview = find(root, 'overview:text'),
    image = find(root, 'screen:opening:image')
  overview.characters = 'Designer explanation'
  const note = f.createText()
  note.characters = 'Please check spacing'
  root.appendChild(note)
  f.nodes.get(f.components.inner).cornerRadius = 123
  bundle.review.overview = 'Updated generated explanation'
  const refreshed = await api.apply(f, input)
  assert.equal(overview.characters, 'Designer explanation')
  assert.ok(refreshed.conflicts.some((c) => c.key === 'overview:text'))
  assert.equal(note.parent, root)
  assert.equal(find(root, 'screen:opening:image').id, image.id)
  assert.equal(f.nodes.get(f.components.inner).cornerRadius, 123)
})

test('upload confirmation requires matching source and live paint; replaced bytes stay pending', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const image = find(root, 'screen:opening:image')
  image.fills = [{ type: 'IMAGE', imageHash: 'actual-image', scaleMode: 'FIT' }]
  let state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.screenshots[0].status, 'present-unverified')
  await assert.rejects(
    api.confirm(f, {
      ...input,
      rootId: root.id,
      receipts: [
        {
          kind: 'screenshot',
          id: 'opening',
          sourceSha256: bundle.screenshots[0].sha256,
          hash: 'wrong',
        },
      ],
    }),
    /paint/i,
  )
  await api.confirm(f, {
    ...input,
    rootId: root.id,
    receipts: [
      {
        kind: 'screenshot',
        id: 'opening',
        sourceSha256: bundle.screenshots[0].sha256,
        hash: 'actual-image',
      },
    ],
  })
  state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.screenshots[0].status, 'imported')
  assert.equal(image.locked, true)
  bundle.screenshots[0].sha256 = 'c'.repeat(64)
  await api.apply(f, input)
  state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.screenshots[0].status, 'replacement-pending')
  assert.equal(image.fills[0].imageHash, 'actual-image')
  assert.equal(image.locked, false)
})

test('manual native video survives rerun and stale receipts; playback remains separate', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const media = find(root, 'video:flow:media')
  media.fills = [{ type: 'VIDEO', videoHash: 'native-video', scaleMode: 'FIT' }]
  await api.apply(f, input)
  let state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.recordings[0].status, 'present-unverified')
  await api.confirm(f, {
    ...input,
    rootId: root.id,
    receipts: [
      {
        kind: 'recording',
        id: 'flow',
        sourceSha256: bundle.recordings[0].sha256,
        hash: 'native-video',
      },
    ],
  })
  state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.recordings[0].status, 'imported')
  assert.equal(state.recordings[0].playback, 'unverified')
  bundle.recordings[0].sha256 = 'd'.repeat(64)
  await api.apply(f, input)
  assert.equal(
    (await api.inspect(f, { ...input, rootId: root.id })).recordings[0].status,
    'replacement-pending',
  )
  media.fills = [{ type: 'VIDEO', videoHash: 'new-manual-video', scaleMode: 'FIT' }]
  await api.apply(f, input)
  assert.equal(
    (await api.inspect(f, { ...input, rootId: root.id })).recordings[0].status,
    'present-unverified',
  )
  assert.equal(media.fills[0].videoHash, 'new-manual-video')
})

test('multiple clips fit independently; obsolete content is retained and reported', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  bundle.recordings.push({
    ...bundle.recordings[0],
    id: 'portrait',
    label: 'Other flow',
    width: 800,
    height: 1200,
  })
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  assert.equal(find(root, 'row:recordings:title').properties.Title, 'Recordings')
  const card = find(root, 'video:portrait:card')
  assert.ok(Math.abs(card.width / card.height - 2 / 3) < 0.001)
  assert.equal(find(root, 'video:portrait').parent.type, 'FRAME')
  assert.ok(
    find(root, 'video:portrait').x > find(root, 'video:flow').x + find(root, 'video:flow').width,
  )
  bundle.recordings.pop()
  const refresh = await api.apply(f, input)
  assert.ok(refresh.retained.some((x) => x.key === 'video:portrait:card'))
  assert.equal(find(root, 'video:portrait:card').id, card.id)
  const report = await api.verify(f, { ...input, rootId: root.id })
  assert.deepEqual(Array.from(report.errors), [])
})

test('a moved generated item is preserved and overlap is reported', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  bundle.screenshots.push({
    ...bundle.screenshots[0],
    id: 'result',
    label: 'Result',
  })
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const group = find(root, 'screen:result')
  group.layoutPositioning = 'ABSOLUTE'
  group.x = 20
  const refresh = await api.apply(f, input)
  assert.equal(group.x, 20)
  assert.ok(refresh.conflicts.some((c) => c.key === 'screen:result' && c.property === 'x'))
  assert.ok(
    (await api.verify(f, { ...input, rootId: root.id })).errors.some((e) => e.includes('overlap')),
  )
})

test('verification catches missing links, resizing, clipping and empty hashes without mutating', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const image = find(root, 'screen:opening:image'),
    frame = image.parent
  image.fills = [{ type: 'IMAGE', imageHash: '', scaleMode: 'FIT' }]
  image.resize(100, 100)
  frame.resize(20, 20)
  find(root, 'video:flow:card').mainComponent = null
  const before = JSON.stringify(
    [...f.nodes].map(([id, n]) => [
      id,
      n.width,
      n.height,
      n.getSharedPluginData('pr_demo_to_figma', 'review'),
    ]),
  )
  const report = await api.verify(f, { ...input, rootId: root.id })
  assert.ok(report.errors.some((e) => e.includes('native size')))
  assert.ok(report.errors.some((e) => e.includes('clipp')))
  assert.ok(report.errors.some((e) => e.includes('component')))
  assert.equal(
    JSON.stringify(
      [...f.nodes].map(([id, n]) => [
        id,
        n.width,
        n.height,
        n.getSharedPluginData('pr_demo_to_figma', 'review'),
      ]),
    ),
    before,
  )
})

test('refuses unowned roots, duplicate owned roots and omitted create intent', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const unowned = f.createFrame()
  f.page.appendChild(unowned)
  await assert.rejects(api.apply(f, { ...input, rootId: unowned.id }), /owned|legacy/i)
  await assert.rejects(api.apply(f, { ...input, create: false }), /create/i)
  const first = await api.apply(f, input),
    root = f.nodes.get(first.rootId)
  const duplicate = f.createFrame()
  duplicate.setSharedPluginData(
    'pr_demo_to_figma',
    'review',
    root.getSharedPluginData('pr_demo_to_figma', 'review'),
  )
  f.page.appendChild(duplicate)
  await assert.rejects(api.apply(f, input), /multiple|duplicate/i)
})

test('rejects confirmation into an ambiguous native media slot', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const media = find(root, 'video:flow:media')
  media.fills = [{ type: 'VIDEO', videoHash: 'native-video' }]
  media.parent.appendChild(f.createRectangle())
  await assert.rejects(
    api.confirm(f, {
      ...input,
      rootId: root.id,
      receipts: [
        {
          kind: 'recording',
          id: 'flow',
          sourceSha256: bundle.recordings[0].sha256,
          hash: 'native-video',
        },
      ],
    }),
    /ambiguous/i,
  )
})

test('verification checks clipping through transparent intermediate ancestors', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  find(root, 'screen:opening:image').x = 5000
  const report = await api.verify(f, { ...input, rootId: root.id })
  assert.ok(report.errors.some((e) => e.includes('clipping')))
})

test('settled native slot replacement resolves the new child before confirmation', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const old = find(root, 'video:flow:media'),
    slot = old.parent
  slot.children.splice(0)
  old.parent = null
  const actual = f.createRectangle()
  actual.resize(old.width, old.height)
  actual.fills = [{ type: 'VIDEO', videoHash: 'new-video' }]
  slot.appendChild(actual)
  const state = await api.inspect(f, { ...input, rootId: root.id })
  assert.equal(state.recordings[0].nodeId, actual.id)
  await api.confirm(f, {
    ...input,
    rootId: root.id,
    receipts: [
      {
        kind: 'recording',
        id: 'flow',
        sourceSha256: bundle.recordings[0].sha256,
        hash: 'new-video',
      },
    ],
  })
  assert.equal(
    (await api.inspect(f, { ...input, rootId: root.id })).recordings[0].status,
    'imported',
  )
})

test('removing the first asset retains it without overlapping surviving screens or clips', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  bundle.screenshots.push({
    ...bundle.screenshots[0],
    id: 'result',
    label: 'Result',
  })
  bundle.recordings.push({
    ...bundle.recordings[0],
    id: 'alternative',
    label: 'Alternative',
  })
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const originalScreen = find(root, 'screen:opening'),
    originalClip = find(root, 'video:flow')
  bundle.screenshots.shift()
  bundle.recordings.shift()
  await api.apply(f, input)
  assert.equal(originalScreen.parent, find(root, 'screen:result').parent)
  assert.equal(originalClip.parent, find(root, 'video:alternative').parent)
  const checked = await api.verify(f, { ...input, rootId: root.id })
  assert.deepEqual(Array.from(checked.errors), [])
})

test('detached main-component instances are structural errors', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  find(root, 'row:screenshots:card').type = 'FRAME'
  const checked = await api.verify(f, { ...input, rootId: root.id })
  assert.ok(checked.errors.some((e) => e.includes('component')))
})

test('new assets reserve space occupied by designer notes', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const result = await api.apply(f, input),
    root = f.nodes.get(result.rootId)
  const note = f.createText()
  note.characters = 'Keep room for another state'
  note.layoutPositioning = 'ABSOLUTE'
  note.x = 1300
  note.y = 0
  find(root, 'row:screenshots:flow').appendChild(note)
  bundle.screenshots.push({
    ...bundle.screenshots[0],
    id: 'result',
    label: 'Result',
  })
  await api.apply(f, input)
  assert.equal(note.x, 1300)
  assert.equal(note.y, 0)
  assert.ok(find(root, 'screen:result').x >= note.x + note.width)
})

test('a stale explicit root ID cannot duplicate a discovered owned review', async () => {
  const api = runtime(),
    { f, input } = fixture()
  const first = await api.apply(f, input)
  await assert.rejects(api.apply(f, { ...input, rootId: 'stale-root-id' }), /root.*missing|stale/i)
  assert.equal(f.page.children.length, 1)
  assert.equal(f.page.children[0].id, first.rootId)
})

test('screenshot-only refresh can verify a retained video card without a video input ID', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const first = await api.apply(f, input)
  bundle.recordings = []
  delete input.components.video
  await api.apply(f, input)
  const checked = await api.verify(f, { ...input, rootId: first.rootId })
  assert.deepEqual(Array.from(checked.errors), [])
})

function sectionFixture() {
  const state = fixture(),
    { bundle } = state
  bundle.screenshots.push(
    ...['details', 'saved', 'alternative'].map((id) => ({
      ...bundle.screenshots[0],
      id,
      label: id,
      sourceRecordingId: 'flow',
    })),
  )
  bundle.recordings.push({
    ...bundle.recordings[0],
    id: 'supplement',
    label: 'Supplemental clip',
  })
  bundle.sections = [
    {
      id: 'choose-save',
      title: 'Choose and save',
      overview: 'Choose an option and save it.',
      recordings: ['flow', 'supplement'],
      screenshots: ['opening', 'details', 'saved'],
      columns: 2,
    },
    {
      id: 'alternatives',
      title: 'Other choices',
      overview: 'Review another option.',
      recordings: [],
      screenshots: ['alternative'],
      columns: 2,
    },
  ]
  return state
}

test('sections follow the supplied media relationships and wrap native-size screens', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const result = await api.apply(f, input),
    page = f.page
  assert.equal(result.sections.length, 2)
  const first = find(page, 'section:choose-save'),
    second = find(page, 'section:alternatives')
  assert.equal(first.parent, page)
  assert.ok(second.y >= first.y + first.height)
  assert.equal(
    find(page, 'screen:opening').parent,
    find(page, 'section:choose-save:row:screenshots:flow'),
  )
  assert.equal(
    find(page, 'screen:alternative').parent,
    find(page, 'section:alternatives:row:screenshots:flow'),
  )
  assert.equal(find(page, 'video:flow').parent, find(page, 'video:supplement').parent)
  assert.equal(find(page, 'screen:saved').x, 0)
  assert.ok(find(page, 'screen:saved').y > 0)
  assert.equal(find(page, 'screen:saved:image').width, 1200)
  assert.equal(find(page, 'screen:saved:image').height, 800)
  const ids = [...f.nodes.keys()]
  const again = await api.apply(f, { ...input, rootId: result.rootId })
  assert.equal(again.createdNodeIds.length, 0)
  assert.deepEqual([...f.nodes.keys()], ids)
  assert.deepEqual(
    Array.from((await api.verify(f, { ...input, rootId: result.rootId })).errors),
    [],
  )
})

test('section validation rejects ambiguous or incomplete membership before changing the canvas', async () => {
  for (const change of [
    (sections) => sections[0].screenshots.push('unknown'),
    (sections) => delete sections[0].id,
    (sections) => sections[1].screenshots.push('opening'),
    (sections) => sections[0].screenshots.pop(),
    (sections) => (sections[0].columns = 0),
    (sections) => (sections[1].id = sections[0].id),
  ]) {
    const api = runtime(),
      { f, input, bundle } = sectionFixture()
    change(bundle.sections)
    await assert.rejects(api.apply(f, input), /section|column|membership/i)
    assert.equal(f.page.children.length, 0)
  }
})

test('explicit regrouping moves existing assets with fills, confirmations and annotations intact', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input),
    root = f.nodes.get(first.rootId)
  const image = find(root, 'screen:opening:image'),
    group = find(root, 'screen:opening')
  image.fills = [{ type: 'IMAGE', imageHash: 'kept-image', scaleMode: 'FIT' }]
  await api.confirm(f, {
    ...input,
    rootId: root.id,
    receipts: [
      {
        kind: 'screenshot',
        id: 'opening',
        sourceSha256: bundle.screenshots[0].sha256,
        hash: 'kept-image',
      },
    ],
  })
  const note = f.createText()
  note.characters = 'Designer feedback'
  group.appendChild(note)
  bundle.sections = sections
  const scaffold = await api.apply(f, { ...input, rootId: root.id })
  assert.ok(scaffold.pendingMoves.length > 0)
  const moved = await api.relocate(f, { ...input, rootId: root.id })
  assert.equal(moved.conflicts.length, 0)
  await api.apply(f, { ...input, rootId: root.id })
  assert.equal(find(f.page, 'screen:opening:image'), image)
  assert.equal(note.parent, group)
  assert.equal(image.fills[0].imageHash, 'kept-image')
  assert.equal(find(root, 'row:screenshots').visible, false)
  assert.equal(
    (await api.inspect(f, { ...input, rootId: root.id })).screenshots[0].status,
    'imported',
  )
  assert.deepEqual(Array.from((await api.verify(f, { ...input, rootId: root.id })).errors), [])
})

test('regrouping preserves manual reparenting and manual content on legacy rows', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input),
    root = f.nodes.get(first.rootId)
  const flow = find(root, 'row:screenshots:flow'),
    note = f.createText()
  note.characters = 'Keep this note'
  flow.appendChild(note)
  const custom = f.createFrame()
  f.page.appendChild(custom)
  const imageGroup = find(root, 'screen:opening')
  custom.appendChild(imageGroup)
  bundle.sections = sections
  await api.apply(f, { ...input, rootId: root.id })
  const moved = await api.relocate(f, { ...input, rootId: root.id })
  assert.ok(moved.conflicts.some((c) => c.key === 'screen:opening'))
  const result = await api.apply(f, { ...input, rootId: root.id })
  assert.equal(imageGroup.parent, custom)
  assert.equal(note.parent, flow)
  assert.notEqual(find(root, 'row:screenshots').visible, false)
  assert.ok(result.conflicts.some((c) => c.reason.includes('manual content')))
  assert.ok(
    (await api.verify(f, { ...input, rootId: root.id })).errors.some((e) =>
      e.includes('section assignment'),
    ),
  )
})

test('retiring an empty legacy flow keeps designer content elsewhere in its row visible', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input),
    root = f.nodes.get(first.rootId),
    row = find(root, 'row:screenshots')
  const note = f.createText()
  note.characters = 'Feedback in the margin'
  row.appendChild(note)
  bundle.sections = sections
  await api.apply(f, { ...input, rootId: root.id })
  await api.relocate(f, { ...input, rootId: root.id })
  await api.apply(f, { ...input, rootId: root.id })
  assert.notEqual(row.visible, false)
  assert.equal(note.parent, row)
})

test('native reparent coordinate resets do not look like designer edits after relocation', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input)
  const prototype = Object.getPrototypeOf(f.page),
    append = prototype.appendChild
  prototype.appendChild = function (node) {
    const moved = !!node.parent
    append.call(this, node)
    if (moved) {
      node.x = 0
      node.y = 0
    }
  }
  bundle.sections = sections
  await api.apply(f, { ...input, rootId: first.rootId })
  await api.relocate(f, { ...input, rootId: first.rootId })
  const done = await api.apply(f, { ...input, rootId: first.rootId })
  assert.ok(!done.conflicts.some((c) => c.property === 'x' || c.property === 'y'))
  assert.ok(find(f.page, 'screen:details').x > 0)
  assert.ok(find(f.page, 'screen:saved').y > 0)
})

test('tree discovery follows settled child links when findAll returns stale aliases', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  const first = await api.apply(f, input)
  f.page.findAll = () => f.page.children.flatMap((n) => [n, n, n])
  const report = await api.verify(f, { ...input, rootId: first.rootId })
  assert.deepEqual(Array.from(report.errors), [])
  assert.equal(report.screenshots.length, 4)
  assert.equal((await api.apply(f, { ...input, rootId: first.rootId })).createdNodeIds.length, 0)
})

test('retired native rows commit ownership before hiding and need no later metadata writes', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input),
    root = f.nodes.get(first.rootId)
  const row = find(root, 'row:screenshots'),
    write = row.setSharedPluginData
  row.setSharedPluginData = function (...args) {
    assert.notEqual(this.visible, false, 'cannot write hidden native row')
    return write.apply(this, args)
  }
  bundle.sections = sections
  await api.apply(f, { ...input, rootId: root.id })
  await api.relocate(f, { ...input, rootId: root.id })
  await api.apply(f, { ...input, rootId: root.id })
  assert.equal(row.visible, false)
  await api.apply(f, { ...input, rootId: root.id })
})

test('Figma coordinate rounding is not reported as a designer move', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  const first = await api.apply(f, input),
    section = find(f.page, 'section:alternatives')
  const state = JSON.parse(section.getSharedPluginData('pr_demo_to_figma', 'review'))
  state.baseline.y += 0.0005
  section.y = Math.fround(state.baseline.y)
  section.setSharedPluginData('pr_demo_to_figma', 'review', JSON.stringify(state))
  const repeat = await api.apply(f, { ...input, rootId: first.rootId })
  assert.ok(!repeat.conflicts.some((c) => c.property === 'y'))
})

test('row titles with multiple lines do not cause repeated card resizing', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  f.nodes.get(f.components.title).children[0].height = 200
  const first = await api.apply(f, input)
  const repeat = await api.apply(f, { ...input, rootId: first.rootId })
  assert.equal(repeat.mutatedNodeIds.length, 0)
})

test('native layout reflows a changed caption without another renderer run', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  await api.apply(f, input)
  const flow = find(f.page, 'section:choose-save:row:screenshots:flow')
  const group = find(f.page, 'screen:opening')
  const row = find(f.page, 'section:choose-save:row:screenshots')
  const title = find(f.page, 'section:choose-save:row:screenshots:title')
  assert.equal(flow.layoutMode, 'GRID')
  assert.equal(flow.gridColumnCount, 2)
  assert.equal(group.layoutMode, 'VERTICAL')
  assert.equal(row.layoutMode, 'HORIZONTAL')
  assert.equal(row.layoutSizingVertical, 'HUG')
  assert.equal(title.layoutSizingVertical, 'FILL')
  const caption = find(f.page, 'screen:opening:label'),
    imageFrame = find(f.page, 'screen:opening:frame')
  const nextRow = find(f.page, 'screen:saved'),
    oldY = nextRow.y,
    oldFrameY = imageFrame.y
  caption.resize(caption.width, caption.height + 160)
  assert.equal(imageFrame.y, oldFrameY + 160)
  assert.ok(nextRow.y > oldY)
  assert.equal(find(f.page, 'screen:opening:image').width, 1200)
})

test('native grid changes column counts and membership without replacing media', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture()
  const first = await api.apply(f, input),
    image = find(f.page, 'screen:opening:image')
  image.fills = [{ type: 'IMAGE', imageHash: 'same-pixels', scaleMode: 'FIT' }]
  bundle.sections[0].columns = 1
  const refresh = await api.apply(f, { ...input, rootId: first.rootId })
  assert.equal(find(f.page, 'section:choose-save:row:screenshots:flow').gridColumnCount, 1)
  assert.ok(find(f.page, 'screen:details').y > find(f.page, 'screen:opening').y)
  assert.equal(find(f.page, 'screen:opening:image'), image)
  assert.equal(image.fills[0].imageHash, 'same-pixels')
  assert.equal(refresh.createdNodeIds.length, 0)
  assert.equal((await api.apply(f, { ...input, rootId: first.rootId })).mutatedNodeIds.length, 0)
})

test('empty native destinations reserve media width before a separate relocation', async () => {
  const api = runtime(),
    { f, input, bundle } = sectionFixture(),
    sections = bundle.sections
  delete bundle.sections
  const first = await api.apply(f, input)
  bundle.sections = sections
  const scaffold = await api.apply(f, { ...input, rootId: first.rootId })
  const flow = find(f.page, 'section:choose-save:row:screenshots:flow')
  assert.ok(scaffold.pendingMoves.length > 0)
  assert.ok(flow.width >= 2500)
  assert.ok(flow.height >= 800)
})

test('legacy manual resize is preserved during native layout migration', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  await api.apply(f, input)
  const flow = find(f.page, 'section:choose-save:row:screenshots:flow')
  const state = JSON.parse(flow.getSharedPluginData('pr_demo_to_figma', 'review'))
  delete state.nativeLayout
  state.baseline.width = flow.width
  state.baseline.height = flow.height
  flow.setSharedPluginData('pr_demo_to_figma', 'review', JSON.stringify(state))
  flow.layoutMode = 'NONE'
  flow.resize(flow.width + 200, flow.height)
  const width = flow.width
  const result = await api.apply(f, input)
  assert.equal(flow.width, width)
  assert.equal(flow.layoutMode, 'NONE')
  assert.ok(result.conflicts.some((c) => c.reason.includes('native conversion deferred')))
})

test('native Hug track readback values do not count as designer edits', async () => {
  const api = runtime(),
    { f, input } = sectionFixture()
  await api.apply(f, input)
  const flow = find(f.page, 'section:choose-save:row:screenshots:flow')
  flow.gridRowSizes = flow.gridRowSizes.map((t) => ({ ...t, value: 1 }))
  const state = JSON.parse(flow.getSharedPluginData('pr_demo_to_figma', 'review'))
  state.baseline.minHeight = 0
  flow.minHeight = null
  flow.setSharedPluginData('pr_demo_to_figma', 'review', JSON.stringify(state))
  const again = await api.apply(f, input)
  assert.equal(again.conflicts.length, 0)
  assert.equal(again.mutatedNodeIds.length, 0)
})

test('inspection exposes confirmed source and actual paint evidence for upload reuse', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  const first = await api.apply(f, input)
  const image = find(f.page, 'screen:opening:image')
  image.fills = [{ type: 'IMAGE', imageHash: 'pixels', scaleMode: 'FIT' }]
  await api.confirm(f, {
    ...input,
    receipts: [
      {
        kind: 'screenshot',
        id: 'opening',
        sourceSha256: bundle.screenshots[0].sha256,
        hash: 'pixels',
      },
    ],
  })
  let state = (await api.inspect(f, input)).screenshots[0]
  assert.equal(state.confirmedHash, state.hash)
  assert.equal(state.confirmedSourceSha256, state.sourceSha256)
  assert.equal(state.status, 'imported')
  image.fills = [{ type: 'IMAGE', imageHash: 'designer', scaleMode: 'FIT' }]
  state = (await api.inspect(f, input)).screenshots[0]
  assert.equal(state.status, 'present-unverified')
  assert.notEqual(state.confirmedHash, state.hash)
})

test('inspection rejects multiple image fills and exposes the complete prior paint', async () => {
  const api = runtime(),
    { f, input } = fixture()
  await api.apply(f, input)
  const image = find(f.page, 'screen:opening:image')
  image.fills = [
    { type: 'IMAGE', imageHash: 'old', scaleMode: 'CROP', opacity: 0.5 },
    { type: 'IMAGE', imageHash: 'extra', scaleMode: 'FIT' },
  ]
  const report = await api.inspect(f, input)
  assert.ok(report.errors.some((e) => e.includes('ambiguous screenshot')))
  assert.equal(JSON.stringify(report.screenshots[0].paints), JSON.stringify(image.fills))
})

test('hidden selected screenshots fail verification while preserving the designer visibility edit', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  bundle.recordings = []
  await api.apply(f, input)
  const image = find(f.page, 'screen:opening:image')
  image.fills = [{ type: 'IMAGE', imageHash: 'pixels', scaleMode: 'FIT' }]
  await api.confirm(f, {
    ...input,
    receipts: [
      {
        kind: 'screenshot',
        id: 'opening',
        sourceSha256: bundle.screenshots[0].sha256,
        hash: 'pixels',
      },
    ],
  })
  assert.equal((await api.verify(f, input)).ok, true)
  const group = find(f.page, 'screen:opening')
  group.visible = false
  const report = await api.verify(f, input)
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((e) => e.includes('opening') && e.includes('hidden')))
  assert.equal(group.visible, false)
})

test('a scoped section update does not grow into an unselected section', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  bundle.recordings = []
  bundle.screenshots.push({ ...bundle.screenshots[0], id: 'second' })
  bundle.sections = [
    { id: 'first', title: 'First', recordings: [], screenshots: ['opening'], columns: 1 },
    { id: 'second', title: 'Second', recordings: [], screenshots: ['second'], columns: 1 },
  ]
  await api.apply(f, input)
  const untouched = find(f.page, 'section:second'),
    oldY = untouched.y
  bundle.screenshots.push({ ...bundle.screenshots[0], id: 'third' })
  bundle.sections[0].screenshots.push('third')
  await api.apply(f, { ...input, sectionIds: ['first'] })
  assert.equal(untouched.y, oldY)
  assert.ok(!(await api.verify(f, input)).errors.includes('Section containers overlap'))
  await api.apply(f, input)
  assert.ok(find(f.page, 'section:first').y < untouched.y)
})

test('confirming a replacement video cannot duplicate a retained target owner', async () => {
  const api = runtime(),
    { f, input, bundle } = fixture()
  await api.apply(f, input)
  const old = find(f.page, 'video:flow:media'),
    slot = old.parent
  f.page.appendChild(old)
  const replacement = f.createRectangle()
  replacement.resize(old.width, old.height)
  replacement.fills = [{ type: 'VIDEO', videoHash: 'new-video' }]
  slot.appendChild(replacement)
  const receipts = [
    { kind: 'recording', id: 'flow', sourceSha256: bundle.recordings[0].sha256, hash: 'new-video' },
  ]
  await assert.rejects(api.confirm(f, { ...input, receipts }), /ownership/i)
  assert.equal(replacement.getSharedPluginData('pr_demo_to_figma', 'review'), '')
  old.remove()
  await api.confirm(f, { ...input, receipts })
  assert.equal((await api.inspect(f, input)).recordings[0].status, 'imported')
})

test('reusing video components requires one usable default media target', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../scripts/create-video-card.js'), 'utf8')
  for (const count of [0, 2]) {
    const f = fakeFigma(),
      page = f.root.children[1],
      video = f.nodes.get(f.components.video),
      slot = video.children[0]
    page.name = 'Components'
    video.name = 'PR review / Video card'
    slot.componentPropertyReferences = { slotContentId: 'Media' }
    while (slot.children.length) slot.children[0].remove()
    for (let i = 0; i < count; i++) slot.appendChild(f.createRectangle())
    page.findAllWithCriteria = ({ types }) => page.findAll((n) => types.includes(n.type))
    await assert.rejects(
      vm.runInNewContext('(async()=>{' + source + '})()', { figma: f, REVIEW_PAGE_ID: f.page.id }),
      /Media.*(target|child)|repair/i,
    )
  }
  const f = fakeFigma(),
    page = f.root.children[1],
    video = f.nodes.get(f.components.video),
    slot = video.children[0]
  page.name = 'Components'
  video.name = 'PR review / Video card'
  slot.componentPropertyReferences = { slotContentId: 'Media' }
  page.findAllWithCriteria = ({ types }) => page.findAll((n) => types.includes(n.type))
  assert.equal(
    (
      await vm.runInNewContext('(async()=>{' + source + '})()', {
        figma: f,
        REVIEW_PAGE_ID: f.page.id,
      })
    ).reused,
    true,
  )
})
