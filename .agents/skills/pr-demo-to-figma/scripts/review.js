// Inline unchanged; call one ReviewHandoff method with (figma, INPUT).
var ReviewHandoff = (() => {
  const DATA_NAMESPACE = 'pr_demo_to_figma',
    DATA = 'review'
  const GAP = 100,
    LABEL_GAP = 24,
    ROW_GAP = 37
  const equal = (a, b) => {
    const normalized = (v) =>
      Array.isArray(v)
        ? v.map(normalized)
        : v && typeof v === 'object' && v.type === 'HUG'
          ? { type: 'HUG' }
          : v
    return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b))
  }
  const fail = (message) => {
    throw new Error(message)
  }
  const walk = (node) => {
    const result = [],
      seen = new Set(),
      pending = [node]
    while (pending.length) {
      const current = pending.pop()
      if (seen.has(current.id)) continue
      seen.add(current.id)
      result.push(current)
      pending.push(...Array.from(current.children || []).reverse())
    }
    return result
  }
  function meta(node) {
    const raw = node.getSharedPluginData(DATA_NAMESPACE, DATA)
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch {
      return fail('Invalid ownership metadata: ' + node.id)
    }
  }
  const save = (node, value) =>
    node.setSharedPluginData(DATA_NAMESPACE, DATA, JSON.stringify(value))
  const paintHash = (node, type) => {
    const paints = Array.isArray(node?.fills)
      ? node.fills.filter((p) => p.type === type && p.visible !== false)
      : []
    return paints.length === 1
      ? paints[0][type === 'VIDEO' ? 'videoHash' : 'imageHash'] || null
      : null
  }
  const slot = (node, name) => {
    const matches = (node.children || []).filter((n) => n.type === 'SLOT' && n.name === name)
    if (matches.length !== 1) fail('Expected one ' + name + ' slot on ' + node.id)
    return matches[0]
  }
  function sectionPlan(bundle) {
    if (bundle.sections === undefined) return null
    if (!Array.isArray(bundle.sections) || !bundle.sections.length)
      fail('sections must be a nonempty array')
    const available = {
      recordings: new Set(bundle.recordings.map((a) => a.id)),
      screenshots: new Set(bundle.screenshots.map((a) => a.id)),
    }
    const assigned = { recordings: new Set(), screenshots: new Set() },
      keys = new Set()
    const result = bundle.sections.map((section) => {
      if (
        typeof section.id !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(section.id) ||
        keys.has(section.id)
      )
        fail('Invalid/duplicate section ID')
      keys.add(section.id)
      if (typeof section.title !== 'string' || !section.title.trim()) fail('Section title required')
      if (
        section.overview !== undefined &&
        (typeof section.overview !== 'string' || !section.overview.trim())
      )
        fail('Section overview must be nonempty text')
      const columns = section.columns ?? 3
      if (!Number.isInteger(columns) || columns < 1 || columns > 6)
        fail('Section columns must be between 1 and 6')
      const item = { ...section, columns }
      for (const kind of ['recordings', 'screenshots']) {
        item[kind] = section[kind] ?? []
        if (!Array.isArray(item[kind])) fail('Section media references must be arrays')
        for (const id of item[kind]) {
          if (!available[kind].has(id) || assigned[kind].has(id))
            fail('Invalid/duplicate section membership: ' + id)
          assigned[kind].add(id)
        }
      }
      if (!item.recordings.length && !item.screenshots.length) fail('Empty section')
      return item
    })
    for (const kind of ['recordings', 'screenshots'])
      if (available[kind].size !== assigned[kind].size)
        fail('Incomplete section membership: ' + kind)
    return result
  }
  const sectionFlow = (id, kind) => 'section:' + id + ':row:' + kind + ':flow'
  function desiredParents(bundle) {
    const result = new Map()
    for (const section of sectionPlan(bundle) || [])
      for (const [kind, prefix] of [
        ['screenshots', 'screen'],
        ['recordings', 'video'],
      ])
        for (const id of section[kind]) result.set(prefix + ':' + id, sectionFlow(section.id, kind))
    return result
  }
  function visible(node) {
    for (let n = node; n; n = n.parent) if (n.visible === false) return false
    return true
  }
  function validate(bundle) {
    if (bundle?.schemaVersion !== 1 || !bundle.review?.id || !bundle.review?.overview)
      fail('Prepared schemaVersion 1 bundle required')
    const ids = new Set()
    for (const asset of [...bundle.recordings, ...bundle.screenshots]) {
      if (
        typeof asset.id !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(asset.id) ||
        ids.has(asset.id)
      )
        fail('Invalid/duplicate media ID')
      ids.add(asset.id)
      if (
        ![asset.width, asset.height].every((n) => Number.isFinite(n) && n > 0) ||
        !/^[a-f0-9]{64}$/.test(asset.sha256)
      )
        fail('Unverified media dimensions/hash: ' + asset.id)
    }
    sectionPlan(bundle)
  }
  async function context(figma, input, allowCreate = false) {
    validate(input.bundle)
    const page = await figma.getNodeByIdAsync(input.pageId)
    if (page?.type !== 'PAGE') fail('Review page missing')
    const id = input.bundle.review.id
    const roots = walk(page).filter((n) => {
      const m = meta(n)
      return m?.reviewId === id && m.key === 'root'
    })
    if (roots.length > 1) fail('Multiple owned roots; reconcile instead of duplicating')
    let root = input.rootId ? await figma.getNodeByIdAsync(input.rootId) : roots[0]
    if (input.rootId && !root) fail('Requested root is missing; inspect the live root')
    if (
      root &&
      (meta(root)?.key !== 'root' || meta(root)?.reviewId !== id || root.parent?.id !== page.id)
    )
      fail('Unowned/legacy root or wrong review/page; inspect before migration')
    if (root && roots[0]?.id !== root.id) fail('Root mapping disagrees with live review')
    if (!root && (!allowCreate || input.create !== true))
      fail('No owned root; explicit create:true required for a new review')
    const map = new Map()
    if (root)
      for (const node of walk(page)) {
        const m = meta(node)
        if (m?.reviewId !== id) continue
        if (map.has(m.key)) fail('Duplicate generated key: ' + m.key)
        map.set(m.key, node)
      }
    return { page, root, map, id }
  }
  async function apply(figma, input) {
    const c = await context(figma, input, true),
      bundle = input.bundle
    const conflicts = [],
      created = [],
      changed = new Set(),
      used = new Set(),
      components = {}
    const sections = sectionPlan(bundle),
      pendingMoves = [],
      misplaced = new Set(),
      retiring = new Set(),
      deferredHides = [],
      nativeNodes = new Set(),
      fixedPositions = new Set()
    if (!sections && [...c.map.keys()].some((key) => /^section:[^:]+$/.test(key)))
      fail('Preserve the existing section plan when refreshing a sectioned review')
    for (const kind of [
      'grouping',
      'inner',
      'title',
      ...(bundle.recordings.length ? ['video'] : []),
    ]) {
      const component = await figma.getNodeByIdAsync(input.components?.[kind])
      if (component?.type !== 'COMPONENT') fail('Main component missing: ' + kind)
      if (kind === 'grouping' || kind === 'inner') slot(component, 'Content')
      if (kind === 'video') slot(component, 'Media')
      components[kind] = component
    }
    if (!input.components.titlePropertyKey) fail('Native Title property key required')
    await figma.setCurrentPageAsync(c.page)
    await figma.loadFontAsync({ family: 'Inter', style: 'Regular' })
    function own(node, key) {
      save(node, { reviewId: c.id, key, baseline: {} })
      c.map.set(key, node)
      created.push(node.id)
      return node
    }
    function update(node, key, value) {
      const matches = (a, b) =>
        ['x', 'y'].includes(key) && typeof a === 'number' && typeof b === 'number'
          ? Math.abs(a - b) < 0.1
          : equal(a, b)
      const m = meta(node),
        baseline = m.baseline || (m.baseline = {})
      if (
        !Object.prototype.hasOwnProperty.call(baseline, key) ||
        matches(node[key], baseline[key]) ||
        matches(node[key], value)
      ) {
        if (!matches(node[key], value)) {
          node[key] = value
          changed.add(node.id)
        }
        baseline[key] = value
        save(node, m)
        return true
      }
      conflicts.push({
        key: m.key,
        nodeId: node.id,
        property: key,
        reason: 'Designer edit preserved',
      })
      return false
    }
    function size(node, width, height) {
      const m = meta(node),
        b = m.baseline || (m.baseline = {})
      let w = node.width,
        h = node.height
      for (const [key, value] of [
        ['width', width],
        ['height', height],
      ]) {
        if (
          !Object.prototype.hasOwnProperty.call(b, key) ||
          Math.abs(node[key] - b[key]) < 0.1 ||
          Math.abs(node[key] - value) < 0.1
        ) {
          if (key === 'width') w = value
          else h = value
          b[key] = value
        } else
          conflicts.push({
            key: m.key,
            nodeId: node.id,
            property: key,
            reason: 'Designer resize preserved',
          })
      }
      if (Math.abs(node.width - w) > 0.1 || Math.abs(node.height - h) > 0.1) {
        node.resize(w, h)
        changed.add(node.id)
      }
      save(node, m)
    }
    function get(key, parent, make) {
      used.add(key)
      let node = c.map.get(key)
      if (node) {
        const state = meta(node)
        if (node.parent?.id === parent?.id && state.relocationAxes) {
          for (const axis of state.relocationAxes) state.baseline[axis] = node[axis]
          delete state.relocationAxes
          save(node, state)
        }
        if (node.parent?.id !== parent?.id && key !== 'root') {
          misplaced.add(key)
          if (sections && /^(screen|video):[^:]+$/.test(key))
            pendingMoves.push({
              key,
              nodeId: node.id,
              destinationKey: meta(parent)?.key,
            })
          else
            conflicts.push({
              key,
              nodeId: node.id,
              reason: 'Designer reparenting preserved',
            })
        }
        return node
      }
      node = make()
      if (parent) parent.appendChild(node)
      own(node, key)
      return node
    }
    function frame(key, parent, name) {
      const n = get(key, parent, () => {
        const n = figma.createFrame()
        n.fills = []
        n.strokes = []
        n.effects = []
        n.clipsContent = false
        return n
      })
      update(n, 'name', name)
      return n
    }
    function instance(key, parent, kind, name) {
      const n = get(key, parent, () => components[kind].createInstance())
      const m = meta(n)
      if (!m.componentId) {
        m.componentId = components[kind].id
        save(n, m)
      }
      update(n, 'name', name)
      return n
    }
    async function textNode(key, parent, characters, width, body = false) {
      const n = get(key, parent, () => {
        const n = figma.createText()
        n.fontName = { family: 'Inter', style: 'Regular' }
        n.fontSize = body ? 32 : 24
        n.lineHeight = { unit: 'PIXELS', value: body ? 48 : 32 }
        n.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }]
        n.textAutoResize = 'HEIGHT'
        return n
      })
      const fonts =
        n.fontName === figma.mixed ? n.getRangeAllFontNames(0, n.characters.length) : [n.fontName]
      for (const font of fonts) await figma.loadFontAsync(font)
      update(n, 'characters', characters)
      const desired = width
      size(n, desired, n.height)
      return n
    }
    function place(node, x, y) {
      if (
        fixedPositions.has(meta(node)?.key) ||
        misplaced.has(meta(node)?.key) ||
        (node.parent?.layoutMode &&
          node.parent.layoutMode !== 'NONE' &&
          node.layoutPositioning !== 'ABSOLUTE')
      )
        return
      update(node, 'x', x)
      update(node, 'y', y)
    }
    function extent(node) {
      return {
        width: Math.max(
          1,
          ...(node.children || [])
            .filter((n) => n.visible !== false && !retiring.has(n.id))
            .map((n) => n.x + n.width),
        ),
        height: Math.max(
          1,
          ...(node.children || [])
            .filter((n) => n.visible !== false && !retiring.has(n.id))
            .map((n) => n.y + n.height),
        ),
      }
    }
    function fitFrame(node) {
      const e = extent(node)
      size(node, e.width, e.height)
    }
    function fitCard(card, content) {
      const e = extent(content)
      size(
        card,
        e.width + card.paddingLeft + card.paddingRight,
        e.height + card.paddingTop + card.paddingBottom,
      )
    }
    function nativeSafe(node) {
      const m = meta(node)
      if (m?.nativeLayout) return true
      return !['width', 'height'].some(
        (axis) =>
          m?.baseline?.[axis] !== undefined && Math.abs(node[axis] - m.baseline[axis]) > 0.1,
      )
    }
    function nativeStack(node, spacing = 0) {
      if (!nativeSafe(node)) return false
      if (!update(node, 'layoutMode', 'VERTICAL')) return false
      update(node, 'itemSpacing', spacing)
      update(node, 'layoutSizingHorizontal', 'HUG')
      update(node, 'layoutSizingVertical', 'HUG')
      nativeNodes.add(node)
      return true
    }
    function nativeSlot(node, key) {
      if (!meta(node)) {
        save(node, { reviewId: c.id, key, baseline: {} })
        c.map.set(key, node)
        changed.add(node.id)
      }
      used.add(key)
      return nativeStack(node, node.itemSpacing)
    }
    function nativeCard(card) {
      if (!nativeSafe(card)) return false
      const content = slot(card, 'Content')
      nativeSlot(content, meta(card).key + ':slot')
      return nativeStack(card, card.itemSpacing)
    }
    function mediaStack(group) {
      if (
        (group.children || []).some(
          (n) => (!meta(n) && !meta(group)?.nativeLayout) || n.layoutPositioning === 'ABSOLUTE',
        )
      )
        return false
      return nativeStack(group, LABEL_GAP)
    }
    function nativeGrid(flow, assets, columns) {
      const children = Array.from(flow.children || []),
        state = meta(flow)
      const unsafe = children.find(
        (n) =>
          meta(n)?.reviewId !== c.id ||
          n.layoutPositioning === 'ABSOLUTE' ||
          (!state.nativeLayout &&
            ['x', 'y'].some(
              (k) =>
                meta(n)?.baseline?.[k] !== undefined && Math.abs(n[k] - meta(n).baseline[k]) > 0.1,
            )),
      )
      if (unsafe || !nativeSafe(flow)) {
        conflicts.push({
          key: state.key,
          nodeId: flow.id,
          reason: 'Manual flow layout preserved; native conversion deferred',
        })
        for (const n of children.filter((n) => n.layoutPositioning === 'ABSOLUTE' && meta(n))) {
          fixedPositions.add(meta(n).key)
          conflicts.push({
            key: meta(n).key,
            nodeId: n.id,
            property: 'x',
            reason: 'Designer positioning preserved',
          })
        }
        if (flow.layoutMode === 'GRID') {
          const bounds = children.map((n) => ({ n, x: n.x, y: n.y }))
          flow.layoutMode = 'NONE'
          state.baseline.layoutMode = 'NONE'
          save(flow, state)
          for (const { n, x, y } of bounds) {
            n.x = x
            n.y = y
          }
          changed.add(flow.id)
        }
        return false
      }
      if (!update(flow, 'layoutMode', 'GRID')) return true
      const cols = Math.max(
        1,
        Math.min(
          Number.isFinite(columns) ? columns : Math.max(1, assets.length),
          Math.max(1, assets.length),
        ),
      )
      const selected = assets
        .map((a) => c.map.get((state.key.includes('screenshots') ? 'screen:' : 'video:') + a.id))
        .filter((n) => n?.parent?.id === flow.id)
      const ordered = [...children.filter((n) => !selected.includes(n)), ...selected]
      const rows = Math.max(1, Math.ceil(ordered.length / cols))
      const signature = JSON.stringify({ cols, keys: ordered.map((n) => meta(n).key) })
      if (state.gridSignature !== signature) {
        const first = flow.gridRowCount || 1
        flow.gridRowCount = Math.max(first + ordered.length, rows, 1)
        for (let i = 0; i < ordered.length; i++) ordered[i].setGridChildPosition(first + i, 0)
        flow.gridColumnCount = cols
        for (let i = 0; i < ordered.length; i++)
          ordered[i].setGridChildPosition(Math.floor(i / cols), i % cols)
        flow.gridRowCount = rows
        state.gridSignature = signature
        changed.add(flow.id)
      }
      const widths = Array.from({ length: cols }, (_, i) =>
        Math.max(
          1,
          ...ordered.filter((_, j) => j % cols === i).map((n) => n.width),
          ...assets.filter((_, j) => j % cols === i).map((a) => a.width),
        ),
      )
      update(
        flow,
        'gridColumnSizes',
        widths.map((value) => ({ type: 'FIXED', value })),
      )
      update(
        flow,
        'gridRowSizes',
        Array.from({ length: rows }, () => ({ type: 'HUG' })),
      )
      update(flow, 'gridColumnGap', GAP)
      update(flow, 'gridRowGap', GAP)
      update(flow, 'layoutSizingHorizontal', 'HUG')
      update(flow, 'layoutSizingVertical', 'HUG')
      update(flow, 'minHeight', ordered.length ? null : Math.max(1, ...assets.map((a) => a.height)))
      nativeNodes.add(flow)
      save(flow, { ...meta(flow), gridSignature: state.gridSignature })
      return true
    }
    function avoidRetained(flow, selected, x, width, height, isNew, y = 0) {
      const retained = flow.children.filter((n) => {
        const m = meta(n)
        return (m?.reviewId === c.id && !selected.has(m.key)) || (isNew && !m)
      })
      let collision
      do {
        collision = retained.find(
          (n) =>
            n.y < y + height &&
            n.y + n.height > y &&
            x < n.x + n.width + GAP &&
            x + width + GAP > n.x,
        )
        if (collision) x = collision.x + collision.width + GAP
      } while (collision)
      return x
    }
    const root = get('root', c.page, () => components.grouping.createInstance())
    c.root = root
    update(root, 'name', bundle.review.title)
    const rootSlot = slot(root, 'Content')
    async function row(key, label, build, parent = rootSlot) {
      const rowKey = key.includes(':') ? key : 'row:' + key
      const row = frame(rowKey, parent, label),
        title = instance(rowKey + ':title', row, 'title', label),
        card = instance(rowKey + ':card', row, 'inner', label + ' content')
      const m = meta(title),
        baseline = m.baseline || (m.baseline = {}),
        prop = input.components.titlePropertyKey
      const current = title.componentProperties?.[prop]?.value ?? title.properties?.[prop]
      if (
        !Object.prototype.hasOwnProperty.call(baseline, 'title') ||
        current === baseline.title ||
        current === label
      ) {
        title.setProperties({ [prop]: label })
        baseline.title = label
        save(title, m)
      } else
        conflicts.push({
          key: m.key,
          nodeId: title.id,
          property: 'Title',
          reason: 'Designer title preserved',
        })
      const content = slot(card, 'Content')
      const flow = frame(rowKey + ':flow', content, label + ' flow')
      await build(flow)
      if (!nativeNodes.has(flow) && !/:(recordings|screenshots):flow$/.test(rowKey + ':flow'))
        nativeStack(flow)
      if (row.children.every((n) => meta(n)) && nativeCard(card)) {
        const titleTextHeight = Math.max(
          0,
          ...(title.children || []).filter((n) => n.type === 'TEXT').map((n) => n.height),
        )
        update(card, 'minHeight', titleTextHeight + title.paddingTop + title.paddingBottom)
        update(row, 'layoutMode', 'HORIZONTAL')
        update(row, 'itemSpacing', ROW_GAP)
        update(row, 'layoutSizingHorizontal', 'HUG')
        update(row, 'layoutSizingVertical', 'HUG')
        update(title, 'layoutSizingHorizontal', 'FIXED')
        update(title, 'layoutSizingVertical', 'FILL')
        nativeNodes.add(row)
        return
      }
      fitFrame(flow)
      const bounds = extent(content)
      const cardWidth = bounds.width + card.paddingLeft + card.paddingRight
      const cardHeight = bounds.height + card.paddingTop + card.paddingBottom
      place(title, 0, 0)
      const titleTextHeight = Math.max(
        0,
        ...(title.children || []).filter((n) => n.type === 'TEXT').map((n) => n.height),
      )
      const height = Math.max(cardHeight, titleTextHeight + title.paddingTop + title.paddingBottom)
      size(card, cardWidth, height)
      size(title, components.title.width, card.height)
      place(card, title.width + ROW_GAP, 0)
      fitFrame(row)
    }
    await row('overview', 'Overview', async (content) => {
      const body = await textNode(
        'overview:text',
        content,
        bundle.review.overview,
        Math.max(600, bundle.screenshots[0]?.width || 1440),
        true,
      )
      place(body, 0, 0)
    })
    const assetLabel = (asset) =>
      (asset.role === 'before' ? 'Before — ' : asset.role === 'after' ? 'After — ' : '') +
      asset.label
    function arranger(flow, selected, columns) {
      let x = 0,
        y = 0,
        height = 0,
        column = 0
      return (group) => {
        if (column >= columns) {
          x = 0
          y += height + GAP
          height = 0
          column = 0
        }
        x = avoidRetained(
          flow,
          selected,
          x,
          group.width,
          group.height,
          created.includes(group.id),
          y,
        )
        place(group, x, y)
        x += group.width + GAP
        height = Math.max(height, group.height)
        column++
      }
    }
    async function mediaRows(recordings, screenshots, parent, prefix = '', columns = Infinity) {
      const rowKey = (name) => prefix + 'row:' + name,
        rowArg = (name) => (prefix ? rowKey(name) : name)
      if (recordings.length || c.map.has(rowKey('recordings')))
        await row(
          rowArg('recordings'),
          recordings.length > 1 ? 'Recordings' : 'Recording',
          async (content) => {
            const selected = new Set(recordings.map((a) => 'video:' + a.id))
            const groups = []
            for (const asset of recordings) {
              const group = frame('video:' + asset.id, content, assetLabel(asset))
              const width = screenshots[0]?.width || 1440,
                height = (width * asset.height) / asset.width
              let y = 0
              if (recordings.length > 1 || c.map.has('video:' + asset.id + ':label')) {
                const label = await textNode(
                  'video:' + asset.id + ':label',
                  group,
                  assetLabel(asset),
                  width,
                )
                place(label, 0, 0)
                y = label.height + LABEL_GAP
              }
              const card = instance(
                'video:' + asset.id + ':card',
                group,
                'video',
                assetLabel(asset),
              )
              size(card, width, height)
              place(card, 0, y)
              const mediaSlot = slot(card, 'Media')
              const key = 'video:' + asset.id + ':media'
              used.add(key)
              let target = c.map.get(key)
              if (!target) {
                if (mediaSlot.children.length !== 1)
                  fail('Video Media slot must contain one target; inspect ' + card.id)
                target = mediaSlot.children[0]
                own(target, key)
              }
              const m = meta(target)
              m.sourceSha256 = asset.sha256
              save(target, m)
              size(target, width, height)
              if (typeof target.lockAspectRatio === 'function') target.lockAspectRatio()
              if (!mediaStack(group)) fitFrame(group)
              groups.push(group)
            }
            if (
              !nativeGrid(
                content,
                recordings.map((a) => ({
                  ...a,
                  width: screenshots[0]?.width || 1440,
                  height: ((screenshots[0]?.width || 1440) * a.height) / a.width,
                })),
                columns,
              )
            ) {
              const arrange = arranger(content, selected, columns)
              for (const group of groups) arrange(group)
              fitFrame(content)
            }
          },
          parent,
        )
      if (screenshots.length || c.map.has(rowKey('screenshots')))
        await row(
          rowArg('screenshots'),
          'Screenshots',
          async (content) => {
            const selected = new Set(screenshots.map((a) => 'screen:' + a.id))
            const groups = []
            for (const asset of screenshots) {
              const group = frame('screen:' + asset.id, content, assetLabel(asset))
              const label = await textNode(
                'screen:' + asset.id + ':label',
                group,
                assetLabel(asset),
                asset.width,
              )
              place(label, 0, 0)
              const screen = frame('screen:' + asset.id + ':frame', group, assetLabel(asset))
              size(screen, asset.width, asset.height)
              place(screen, 0, label.height + LABEL_GAP)
              const image = get('screen:' + asset.id + ':image', screen, () => {
                const n = figma.createRectangle()
                n.fills = []
                n.strokes = []
                n.effects = []
                return n
              })
              update(image, 'name', asset.label)
              size(image, asset.width, asset.height)
              place(image, 0, 0)
              const m = meta(image)
              m.sourceSha256 = asset.sha256
              save(image, m)
              if (m.confirmed?.sourceSha256 !== asset.sha256) image.locked = false
              if (!mediaStack(group)) fitFrame(group)
              groups.push(group)
            }
            if (!nativeGrid(content, screenshots, columns)) {
              const arrange = arranger(content, selected, columns)
              for (const group of groups) arrange(group)
              fitFrame(content)
            }
          },
          parent,
        )
    }
    function finishGrouping(group) {
      if (!nativeCard(group)) fitCard(group, slot(group, 'Content'))
    }
    function retireLegacyRow(name) {
      const key = 'row:' + name,
        node = c.map.get(key),
        flow = c.map.get(key + ':flow')
      if (!node) return
      const manual = walk(node).some(
        (n) => !meta(n) && n.type !== 'SLOT' && n.parent?.type !== 'INSTANCE',
      )
      const title = c.map.get(key + ':title'),
        titleMeta = title && meta(title),
        titleValue =
          title?.componentProperties?.[input.components.titlePropertyKey]?.value ??
          title?.properties?.[input.components.titlePropertyKey]
      const editedTitle =
        titleMeta?.baseline?.title !== undefined && titleValue !== titleMeta.baseline.title
      if (flow?.children.length || manual || editedTitle) {
        conflicts.push({
          key,
          nodeId: node.id,
          reason: 'Legacy row with retained assets or manual content preserved',
        })
        return
      }
      for (const n of walk(node)) {
        const m = meta(n)
        if (m?.reviewId === c.id) used.add(m.key)
      }
      if (node.visible === false) return
      const state = meta(node)
      state.baseline.visible = false
      save(node, state)
      retiring.add(node.id)
      changed.add(node.id)
      deferredHides.push(node)
    }
    if (!sections) await mediaRows(bundle.recordings, bundle.screenshots, rootSlot)
    else {
      retireLegacyRow('recordings')
      retireLegacyRow('screenshots')
    }
    if (!nativeCard(root)) {
      const e = extent(rootSlot)
      const rowsHeight =
        rootSlot.children
          .filter((n) => n.visible !== false && !retiring.has(n.id))
          .reduce((sum, n) => sum + n.height, 0) +
        Math.max(
          0,
          rootSlot.children.filter((n) => n.visible !== false && !retiring.has(n.id)).length - 1,
        ) *
          rootSlot.itemSpacing
      size(
        root,
        e.width + root.paddingLeft + root.paddingRight,
        Math.max(e.height, rowsHeight) + root.paddingTop + root.paddingBottom,
      )
    }
    const sectionResults = []
    let sectionY = root.y + root.height + 160
    for (const section of sections || []) {
      if (input.sectionIds && !input.sectionIds.includes(section.id)) {
        const previous = c.map.get('section:' + section.id)
        if (!previous) fail('Build earlier sections before a scoped update')
        sectionY = Math.max(sectionY, previous.y + previous.height + 160)
        continue
      }
      const key = 'section:' + section.id,
        group = instance(key, c.page, 'grouping', section.title),
        content = slot(group, 'Content')
      await row(
        key + ':row:overview',
        section.title,
        async (flow) => {
          const body = await textNode(
            key + ':overview:text',
            flow,
            section.overview || section.title,
            Math.max(
              600,
              ...section.screenshots.map((id) => bundle.screenshots.find((a) => a.id === id).width),
            ),
            true,
          )
          place(body, 0, 0)
        },
        content,
      )
      await mediaRows(
        section.recordings.map((id) => bundle.recordings.find((a) => a.id === id)),
        section.screenshots.map((id) => bundle.screenshots.find((a) => a.id === id)),
        content,
        key + ':',
        section.columns,
      )
      finishGrouping(group)
      let collision
      const occupied = c.page.children.filter(
        (n) =>
          n.id !== group.id &&
          n.id !== root.id &&
          (!meta(n) ||
            !sections.some(
              (s) =>
                (!input.sectionIds || input.sectionIds.includes(s.id)) &&
                'section:' + s.id === meta(n)?.key,
            )),
      )
      do {
        collision = occupied.find(
          (n) =>
            sectionY < n.y + n.height + 160 &&
            sectionY + group.height + 160 > n.y &&
            root.x < n.x + n.width &&
            root.x + group.width > n.x,
        )
        if (collision) sectionY = collision.y + collision.height + 160
      } while (collision)
      place(group, root.x, sectionY)
      sectionY = group.y + group.height + 160
      sectionResults.push({
        id: section.id,
        title: section.title,
        nodeId: group.id,
      })
    }
    const retained = [...c.map]
      .filter(([key]) => !used.has(key))
      .map(([key, node]) => ({ key, nodeId: node.id }))
    for (const node of nativeNodes) {
      const state = meta(node)
      state.nativeLayout = 1
      for (const k of ['width', 'height', 'x', 'y']) delete state.baseline[k]
      save(node, state)
    }
    for (const node of deferredHides) node.visible = false
    return {
      rootId: root.id,
      pageId: c.page.id,
      sections: sectionResults,
      pendingMoves,
      createdNodeIds: created,
      mutatedNodeIds: [...changed],
      conflicts,
      retained,
      next: 'Inspect in a later call before upload.',
    }
  }
  async function relocate(figma, input) {
    const c = await context(figma, input),
      parents = desiredParents(input.bundle),
      moves = [],
      conflicts = []
    if (!input.bundle.sections) fail('Section plan required for relocation')
    await figma.setCurrentPageAsync(c.page)
    for (const [key, destinationKey] of parents) {
      const node = c.map.get(key),
        parent = c.map.get(destinationKey)
      if (!node || !parent) fail('Build section containers before relocation: ' + key)
      if (node.parent.id === parent.id) continue
      const owner = meta(node.parent)
      if (
        owner?.reviewId !== c.id ||
        !/^(?:section:[^:]+:)?row:(recordings|screenshots):flow$/.test(owner.key)
      ) {
        conflicts.push({
          key,
          nodeId: node.id,
          reason: 'Designer reparenting preserved',
        })
        continue
      }
      for (const text of walk(node).filter((n) => n.type === 'TEXT')) {
        const fonts =
          typeof text.getStyledTextSegments === 'function'
            ? text.getStyledTextSegments(['fontName']).map((s) => s.fontName)
            : [text.fontName]
        for (const font of fonts) await figma.loadFontAsync(font)
      }
      const state = meta(node)
      state.relocationAxes = ['x', 'y'].filter(
        (axis) =>
          state.baseline[axis] === undefined || Math.abs(state.baseline[axis] - node[axis]) < 0.1,
      )
      save(node, state)
      moves.push({ key, node, parent })
    }
    const mutatedNodeIds = moves.flatMap((m) => [m.node.id, m.node.parent.id, m.parent.id])
    for (const move of moves) move.parent.appendChild(move.node)
    return {
      movedKeys: moves.map((m) => m.key),
      mutatedNodeIds,
      conflicts,
      next: 'Apply after component content settles.',
    }
  }
  async function inspect(figma, input) {
    const c = await context(figma, input),
      screenshots = [],
      recordings = [],
      errors = []
    for (const [kind, assets, list] of [
      ['screen', input.bundle.screenshots, screenshots],
      ['video', input.bundle.recordings, recordings],
    ]) {
      for (const asset of assets) {
        const key = kind + ':' + asset.id + (kind === 'screen' ? ':image' : ':media')
        let node = c.map.get(key)
        if (kind === 'video') {
          const card = c.map.get('video:' + asset.id + ':card')
          if (card) {
            const media = slot(card, 'Media')
            if (media.children.length === 1) node = media.children[0]
            else errors.push(asset.id + ': ambiguous Media slot')
          }
        }
        const hash = paintHash(node, kind === 'screen' ? 'IMAGE' : 'VIDEO'),
          m = node ? meta(node) : null
        if (
          kind === 'screen' &&
          Array.isArray(node?.fills) &&
          node.fills.filter((p) => p.type === 'IMAGE' && p.visible !== false).length > 1
        )
          errors.push(asset.id + ': ambiguous screenshot fills')
        let status = hash ? 'present-unverified' : 'pending'
        if (hash && m?.confirmed?.hash === hash)
          status = m.confirmed.sourceSha256 === asset.sha256 ? 'imported' : 'replacement-pending'
        list.push({
          id: asset.id,
          label: asset.label,
          path: asset.path,
          sourceSha256: asset.sha256,
          nodeId: node?.id || null,
          hash: hash || null,
          confirmedSourceSha256: m?.confirmed?.sourceSha256 || null,
          confirmedHash: m?.confirmed?.hash || null,
          paints: Array.isArray(node?.fills) ? node.fills : [],
          status,
          width: node?.width,
          height: node?.height,
          ...(kind === 'video'
            ? {
                playback:
                  status === 'imported' && m?.confirmed?.playbackObserved
                    ? 'observed'
                    : 'unverified',
              }
            : {}),
        })
        if (!node) errors.push(asset.id + ': target missing')
      }
    }
    return {
      rootId: c.root.id,
      pageId: c.page.id,
      screenshots,
      recordings,
      errors,
    }
  }
  async function confirm(figma, input) {
    const report = await inspect(figma, input),
      c = await context(figma, input),
      validated = []
    if (report.errors.length)
      fail('Resolve target errors before confirmation: ' + report.errors.join('; '))
    for (const receipt of input.receipts || []) {
      const assets =
        receipt.kind === 'screenshot'
          ? report.screenshots
          : receipt.kind === 'recording'
            ? report.recordings
            : fail('Unknown receipt kind')
      const asset = assets.find((a) => a.id === receipt.id)
      if (
        !asset ||
        asset.sourceSha256 !== receipt.sourceSha256 ||
        !asset.hash ||
        asset.hash !== receipt.hash
      )
        fail('Receipt must match source SHA256 and live paint: ' + receipt.id)
      const node = await figma.getNodeByIdAsync(asset.nodeId)
      const m = meta(node)
      const key =
        (receipt.kind === 'screenshot' ? 'screen:' : 'video:') +
        receipt.id +
        (receipt.kind === 'screenshot' ? ':image' : ':media')
      if (m && (m.reviewId !== input.bundle.review.id || m.key !== key))
        fail('Target ownership mismatch')
      if (c.map.has(key) && c.map.get(key).id !== node.id)
        fail('Target ownership conflict; resolve the other node first')
      validated.push({
        receipt,
        node,
        m: m || {
          reviewId: input.bundle.review.id,
          key,
          baseline: {},
        },
      })
    }
    for (const { receipt, node, m } of validated) {
      m.confirmed = {
        sourceSha256: receipt.sourceSha256,
        hash: receipt.hash,
        playbackObserved: receipt.playbackObserved === true,
      }
      save(node, m)
      if (receipt.kind === 'screenshot') node.locked = true
    }
    return inspect(figma, input)
  }
  async function verify(figma, input) {
    const report = await inspect(figma, input),
      c = await context(figma, input),
      warnings = []
    const error = (message) => report.errors.push(message)
    for (const [key, node] of c.map) {
      if (!visible(node)) continue
      const kind =
        key === 'root' || /^section:[^:]+$/.test(key)
          ? 'grouping'
          : key.endsWith(':title')
            ? 'title'
            : key.startsWith('video:') && key.endsWith(':card')
              ? 'video'
              : /^(?:section:[^:]+:)?row:/.test(key) && key.endsWith(':card')
                ? 'inner'
                : null
      if (kind) {
        const main = node.type === 'INSTANCE' ? await node.getMainComponentAsync() : null
        const expected = input.components?.[kind] || meta(node)?.componentId
        if (!expected || main?.id !== expected) error(key + ': component link missing or changed')
      }
      let x = node.x,
        y = node.y,
        parent = node.parent
      while (parent && parent.type !== 'PAGE') {
        if (
          parent.clipsContent &&
          (x < -0.5 ||
            y < -0.5 ||
            x + node.width > parent.width + 0.5 ||
            y + node.height > parent.height + 0.5)
        ) {
          error(key + ': clipping bounds at ' + parent.id)
          break
        }
        x += parent.x
        y += parent.y
        parent = parent.parent
      }
    }
    for (const asset of input.bundle.screenshots) {
      const node = c.map.get('screen:' + asset.id + ':image'),
        frame = c.map.get('screen:' + asset.id + ':frame')
      if (node && !visible(node)) error(asset.id + ': planned screenshot is hidden')
      if (
        !node ||
        !frame ||
        Math.abs(node.width - asset.width) > 0.5 ||
        Math.abs(node.height - asset.height) > 0.5 ||
        Math.abs(frame.width - asset.width) > 0.5 ||
        Math.abs(frame.height - asset.height) > 0.5
      )
        error(asset.id + ': native size differs')
      if (node && frame && (node.width > frame.width + 0.5 || node.height > frame.height + 0.5))
        error(asset.id + ': image clipping/overflow')
      if (node && node.effects?.some((e) => e.type === 'DROP_SHADOW'))
        error(asset.id + ': screenshot shadow changes appearance')
    }
    for (const asset of input.bundle.recordings) {
      const item = report.recordings.find((a) => a.id === asset.id),
        card = c.map.get('video:' + asset.id + ':card')
      if (
        !item?.width ||
        !card ||
        Math.abs(item.width / item.height - asset.width / asset.height) > 0.001 ||
        Math.abs(card.width / card.height - asset.width / asset.height) > 0.001
      )
        error(asset.id + ': video aspect ratio differs')
      if (
        card &&
        item &&
        (Math.abs(card.width - item.width) > 0.5 || Math.abs(card.height - item.height) > 0.5)
      )
        error(asset.id + ': video target overflows or underfills card')
    }
    for (const [row, flow] of c.map) {
      if (!row.endsWith(':flow') || !visible(flow)) continue
      const children = flow.children || []
      for (let i = 0; i < children.length; i++)
        for (let j = i + 1; j < children.length; j++) {
          const a = children[i],
            b = children[j]
          if (meta(a)?.reviewId !== c.id || meta(b)?.reviewId !== c.id) continue
          if (
            a.x < b.x + b.width - 0.5 &&
            b.x < a.x + a.width - 0.5 &&
            a.y < b.y + b.height - 0.5 &&
            b.y < a.y + a.height - 0.5
          )
            error(row + ': generated items overlap')
        }
    }
    for (const [key, parentKey] of desiredParents(input.bundle)) {
      if (c.map.get(key)?.parent?.id !== c.map.get(parentKey)?.id)
        error(key + ': section assignment mismatch')
    }
    const sectionNodes = (sectionPlan(input.bundle) || []).map((s) => c.map.get('section:' + s.id))
    for (let i = 0; i < sectionNodes.length; i++)
      for (let j = i + 1; j < sectionNodes.length; j++) {
        const a = sectionNodes[i],
          b = sectionNodes[j]
        if (!a || !b) {
          error('Section container missing')
          continue
        }
        if (
          a.x < b.x + b.width - 0.5 &&
          b.x < a.x + a.width - 0.5 &&
          a.y < b.y + b.height - 0.5 &&
          b.y < a.y + a.height - 0.5
        )
          error('Section containers overlap')
      }
    for (const item of [...report.screenshots, ...report.recordings])
      if (item.status !== 'imported') warnings.push(item.id + ': ' + item.status)
    return {
      ...report,
      ok: report.errors.length === 0 && warnings.length === 0,
      warnings,
      scope: 'Structure and paints; inspect semantics and playback separately.',
    }
  }
  return { apply, relocate, inspect, confirm, verify }
})()
