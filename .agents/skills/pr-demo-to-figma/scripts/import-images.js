// Inline unchanged in use_figma, then return await ReviewImages.prepare/validate/transfer/cleanup(figma, INPUT).
// The connector supplies upload URLs; upload-images.py sends the original PNGs.
var ReviewImages = (() => {
  const NS = 'pr_demo_to_figma',
    KEY = 'image_import'
  const read = (n) => {
    const s = n?.getSharedPluginData(NS, KEY)
    return s ? JSON.parse(s) : null
  }
  const owned = (n) => {
    const s = n?.getSharedPluginData(NS, 'review')
    return s ? JSON.parse(s) : null
  }
  const walk = (n) => [n, ...Array.from(n.children || []).flatMap(walk)]
  const hash = (n) =>
    Array.isArray(n?.fills) ? n.fills.filter((p) => p.type === 'IMAGE' && p.visible !== false) : []
  const fail = (message) => {
    throw new Error(message)
  }
  const canonical = (value) =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
  async function importPage(figma, input, select = true) {
    const page = await figma.getNodeByIdAsync(input.importPageId),
      m = read(page)
    if (page?.type !== 'PAGE' || m?.runId !== input.runId || m?.reviewId !== input.reviewId)
      fail('Import page ownership mismatch')
    if (select) await figma.setCurrentPageAsync(page)
    else await page.loadAsync()
    return page
  }
  function leafImport(n) {
    return ['FRAME', 'RECTANGLE'].includes(n?.type) && !(n.children || []).length
  }
  async function prepare(figma, input) {
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(input.runId) || !input.reviewId)
      fail('Run and review IDs required')
    const previous = figma.root.children.filter((p) => read(p)?.runId === input.runId)
    if (previous.length) {
      if (previous.length !== 1 || read(previous[0]).reviewId !== input.reviewId)
        fail('Ambiguous import run')
      return { importPageId: previous[0].id, createdNodeIds: [], mutatedNodeIds: [] }
    }
    const page = figma.createPage()
    page.name = 'Image import — ' + input.runId
    page.setSharedPluginData(
      NS,
      KEY,
      JSON.stringify({ runId: input.runId, reviewId: input.reviewId }),
    )
    return { importPageId: page.id, createdNodeIds: [page.id], mutatedNodeIds: [] }
  }
  async function validate(figma, input) {
    const page = await importPage(figma, input),
      images = [],
      seen = new Set()
    for (const image of input.images || []) {
      if (!image.ok) continue
      if (seen.has(image.id)) fail('Duplicate import image')
      seen.add(image.id)
      const n = await figma.getNodeByIdAsync(image.placedOnNodeId),
        paints = hash(n)
      if (n?.parent?.id !== page.id || paints.length !== 1 || paints[0].imageHash !== image.hash)
        fail('Imported image/response mismatch: ' + image.id)
      // The connector attests only its placement node. Never adopt arbitrary descendants.
      if (!leafImport(n)) fail('Import page contains unexpected content; preserve it')
      images.push({
        ...image,
        paints: JSON.parse(JSON.stringify(paints)),
        importedDescendantIds: [n.id],
      })
    }
    if (!images.length) fail('No successful uploads to validate')
    return { images, createdNodeIds: [], mutatedNodeIds: [] }
  }
  function checkTarget({ input, image, n }) {
    const m = owned(n)
    if (
      m?.reviewId !== input.reviewId ||
      m?.key !== 'screen:' + image.id + ':image' ||
      m.sourceSha256 !== image.sourceSha256
    )
      fail('Target/source ownership mismatch: ' + image.id)
    let ancestor = n
    while (ancestor && ancestor.type !== 'PAGE') ancestor = ancestor.parent
    if (ancestor?.id !== input.pageId) fail('Target belongs to another page')
    const current = n.fills,
      previous = image.previousPaints ?? (image.previousHash ? null : [])
    const desired = image.paints.map((p) => ({ ...p, scaleMode: 'FIT' }))
    if (!same(current, previous) && !same(current, desired))
      fail('Target paint changed after inspection: ' + image.id)
    return m
  }
  async function transfer(figma, input) {
    const page = await figma.getNodeByIdAsync(input.pageId)
    if (page?.type !== 'PAGE') fail('Review page missing')
    await figma.setCurrentPageAsync(page)
    const pending = [],
      seen = new Set()
    for (const image of input.images || []) {
      if (seen.has(image.id)) fail('Duplicate image transfer')
      seen.add(image.id)
      if (
        !image.ok ||
        !same(image.importedDescendantIds, [image.placedOnNodeId]) ||
        image.paints?.length !== 1 ||
        image.paints[0].type !== 'IMAGE' ||
        image.paints[0].imageHash !== image.hash
      )
        fail('Validated import receipt required')
      const n = await figma.getNodeByIdAsync(image.targetNodeId)
      checkTarget({ input, image, n })
      pending.push({ image, n })
    }
    // Lookups yield. Recheck the entire batch synchronously before the first write.
    const validated = pending.map(({ image, n }) => ({
        image,
        n,
        m: checkTarget({ input, image, n }),
      })),
      mutated = []
    for (const { image, n, m } of validated) {
      let changed = false
      const desired = image.paints.map((p) => ({ ...p, scaleMode: 'FIT' }))
      if (!same(n.fills, desired)) {
        n.fills = desired
        changed = true
      }
      if (m.confirmed?.sourceSha256 !== image.sourceSha256 || m.confirmed?.hash !== image.hash) {
        m.confirmed = {
          sourceSha256: image.sourceSha256,
          hash: image.hash,
          playbackObserved: false,
        }
        n.setSharedPluginData(NS, 'review', JSON.stringify(m))
        changed = true
      }
      if (n.locked !== true) {
        n.locked = true
        changed = true
      }
      if (changed) mutated.push(n.id)
    }
    return {
      receipts: pending.map(({ image }) => ({
        kind: 'screenshot',
        id: image.id,
        sourceSha256: image.sourceSha256,
        hash: image.hash,
      })),
      createdNodeIds: [],
      mutatedNodeIds: mutated,
    }
  }
  async function cleanup(figma, input) {
    const review = await figma.getNodeByIdAsync(input.pageId)
    if (review?.type !== 'PAGE' || review.id === input.importPageId)
      fail('Review page required for cleanup')
    await figma.setCurrentPageAsync(review)
    const page = await importPage(figma, input, false),
      expected = new Set()
    for (const image of input.images || []) {
      if (!same(image.importedDescendantIds, [image.placedOnNodeId]))
        fail('Import ownership is ambiguous; preserve it')
      expected.add(image.placedOnNodeId)
      const target = await figma.getNodeByIdAsync(image.targetNodeId),
        m = owned(target)
      if (
        m?.reviewId !== input.reviewId ||
        m.key !== 'screen:' + image.id + ':image' ||
        m.confirmed?.sourceSha256 !== image.sourceSha256 ||
        m.confirmed?.hash !== image.hash ||
        hash(target)[0]?.imageHash !== image.hash
      )
        fail('Confirm target before removing imports: ' + image.id)
      const n = await figma.getNodeByIdAsync(image.placedOnNodeId)
      if (!leafImport(n)) fail('Import page contains unexpected content; preserve it')
      if (n.parent?.id !== page.id || !same(hash(n), image.paints))
        fail('Imported content changed; preserve import page')
    }
    const actual = walk(page)
      .slice(1)
      .map((n) => n.id)
    if (!expected.size || actual.length !== expected.size || actual.some((id) => !expected.has(id)))
      fail('Import page contains unexpected content; preserve it')
    const id = page.id
    page.remove()
    return { removedNodeIds: [id, ...actual], createdNodeIds: [], mutatedNodeIds: [] }
  }
  return { prepare, validate, transfer, cleanup }
})()
