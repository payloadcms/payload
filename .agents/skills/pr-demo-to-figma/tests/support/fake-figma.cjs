// Stateful boundary fake, not an implementation of Figma's rendering engine.
// Exercises persistent nodes/paints/ownership. Live slots/layout/upload remain acceptance tests.
function fakeFigma() {
  let serial = 0
  const nodes = new Map()
  let dirty = true,
    busy = false
  const defaults = {
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    layoutMode: 'NONE',
    layoutSizingHorizontal: 'FIXED',
    layoutSizingVertical: 'FIXED',
    layoutPositioning: 'AUTO',
    itemSpacing: 0,
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    minWidth: 0,
    minHeight: 0,
    visible: true,
    gridColumnCount: 1,
    gridRowCount: 1,
    gridColumnGap: 0,
    gridRowGap: 0,
    gridColumnSizes: [],
    gridRowSizes: [],
    gridRowAnchorIndex: 0,
    gridColumnAnchorIndex: 0,
  }
  // A small sizing model for contract tests, backed by separate live acceptance.
  function flush() {
    if (!dirty || busy) return
    busy = true
    for (let pass = 0; pass < 12; pass++)
      for (const n of [...nodes.values()].reverse()) {
        const p = n._p,
          kids = n.children.filter(
            (c) => c._p.visible !== false && c._p.layoutPositioning !== 'ABSOLUTE',
          )
        if (p.layoutMode === 'NONE') continue
        let w = 0,
          h = 0
        if (p.layoutMode === 'GRID') {
          const cols = p.gridColumnCount,
            rows = p.gridRowCount
          const widths = Array.from({ length: cols }, (_, i) =>
            p.gridColumnSizes[i]?.type === 'FIXED'
              ? p.gridColumnSizes[i].value
              : Math.max(
                  1,
                  ...kids.filter((c) => c._p.gridColumnAnchorIndex === i).map((c) => c._p.width),
                ),
          )
          const heights = Array.from({ length: rows }, (_, i) =>
            p.gridRowSizes[i]?.type === 'FIXED'
              ? p.gridRowSizes[i].value
              : Math.max(
                  0,
                  ...kids.filter((c) => c._p.gridRowAnchorIndex === i).map((c) => c._p.height),
                ),
          )
          for (const c of kids) {
            c._p.x =
              widths.slice(0, c._p.gridColumnAnchorIndex).reduce((a, b) => a + b, 0) +
              c._p.gridColumnAnchorIndex * p.gridColumnGap
            c._p.y =
              heights.slice(0, c._p.gridRowAnchorIndex).reduce((a, b) => a + b, 0) +
              c._p.gridRowAnchorIndex * p.gridRowGap
          }
          w = widths.reduce((a, b) => a + b, 0) + (cols - 1) * p.gridColumnGap
          h = heights.reduce((a, b) => a + b, 0) + (rows - 1) * p.gridRowGap
        } else {
          const vertical = p.layoutMode === 'VERTICAL'
          let cursor = 0
          for (const c of kids) {
            c._p.x = p.paddingLeft + (vertical ? 0 : cursor)
            c._p.y = p.paddingTop + (vertical ? cursor : 0)
            cursor += (vertical ? c._p.height : c._p.width) + p.itemSpacing
            w = Math.max(w, c._p.x + c._p.width - p.paddingLeft)
            h = Math.max(h, c._p.y + c._p.height - p.paddingTop)
          }
        }
        if (p.layoutSizingHorizontal === 'HUG')
          p.width = Math.max(1, p.minWidth || 0, w + p.paddingLeft + p.paddingRight)
        if (p.layoutSizingVertical === 'HUG')
          p.height = Math.max(1, p.minHeight || 0, h + p.paddingTop + p.paddingBottom)
        for (const c of kids) {
          if (c._p.layoutSizingHorizontal === 'FILL')
            c._p.width = Math.max(1, p.width - p.paddingLeft - p.paddingRight)
          if (c._p.layoutSizingVertical === 'FILL')
            c._p.height = Math.max(1, p.height - p.paddingTop - p.paddingBottom)
        }
      }
    dirty = false
    busy = false
  }
  class Node {
    constructor(type) {
      this._p = { ...defaults, gridColumnSizes: [], gridRowSizes: [] }
      for (const k of Object.keys(defaults))
        Object.defineProperty(this, k, {
          configurable: true,
          enumerable: true,
          get() {
            flush()
            return this._p[k]
          },
          set(v) {
            this._p[k] = v
            dirty = true
          },
        })
      Object.assign(this, {
        id: String(++serial),
        type,
        name: type,
        children: [],
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        fills: [],
        strokes: [],
        effects: [],
        layoutMode: 'NONE',
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        itemSpacing: 0,
        characters: '',
        fontName: { family: 'Inter', style: 'Regular' },
        data: {},
        properties: {},
      })
      nodes.set(this.id, this)
    }
    appendChild(n) {
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
      if (this.layoutMode === 'GRID') {
        const occupied = new Set(
          this.children.map((c) => c.gridRowAnchorIndex + ':' + c.gridColumnAnchorIndex),
        )
        let index = 0
        while (
          occupied.has(
            Math.floor(index / this.gridColumnCount) + ':' + (index % this.gridColumnCount),
          )
        )
          index++
        n.gridRowAnchorIndex = Math.floor(index / this.gridColumnCount)
        n.gridColumnAnchorIndex = index % this.gridColumnCount
        if (n.gridRowAnchorIndex >= this.gridRowCount) this.gridRowCount = n.gridRowAnchorIndex + 1
      }
      this.children.push(n)
      n.parent = this
      dirty = true
    }
    layout() {
      dirty = true
      flush()
    }
    setGridChildPosition(row, col) {
      if (row >= this.parent.gridRowCount || col >= this.parent.gridColumnCount)
        throw new Error('Grid cell out of range')
      if (
        this.parent.children.some(
          (n) => n !== this && n.gridRowAnchorIndex === row && n.gridColumnAnchorIndex === col,
        )
      )
        throw new Error('Occupied grid cell')
      this.gridRowAnchorIndex = row
      this.gridColumnAnchorIndex = col
    }
    remove() {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
      for (const n of [this, ...this.findAll(() => true)]) nodes.delete(n.id)
      dirty = true
    }
    resize(w, h) {
      this.width = w
      this.height = h
      this.layoutSizingHorizontal = 'FIXED'
      this.layoutSizingVertical = 'FIXED'
      for (const n of this.children.filter((n) => n.type === 'SLOT')) {
        n.width = w - this.paddingLeft - this.paddingRight
        n.height = h - this.paddingTop - this.paddingBottom
        n.x = this.paddingLeft
        n.y = this.paddingTop
      }
      this.parent?.layout()
    }
    findAll(fn) {
      return this.children.flatMap((n) => [...(fn(n) ? [n] : []), ...n.findAll(fn)])
    }
    getPluginData() {
      throw new Error('getPluginData is unsupported by the MCP bridge')
    }
    setPluginData() {
      throw new Error('setPluginData is unsupported by the MCP bridge')
    }
    getSharedPluginData(namespace, k) {
      return this.data[namespace + ':' + k] || ''
    }
    setSharedPluginData(namespace, k, v) {
      this.data[namespace + ':' + k] = v
    }
    async loadAsync() {}
    async getMainComponentAsync() {
      return this.mainComponent
    }
    lockAspectRatio() {
      this.ratioLocked = true
    }
    setProperties(p) {
      Object.assign(this.properties, p)
      this.children
        .filter((n) => n.type === 'TEXT')
        .forEach((n) => (n.characters = p.Title ?? n.characters))
    }
    createInstance() {
      const clone = (source) => {
        const n = new Node(source.type === 'COMPONENT' ? 'INSTANCE' : source.type)
        for (const k of [
          'name',
          'width',
          'height',
          'x',
          'y',
          'layoutMode',
          'layoutSizingHorizontal',
          'layoutSizingVertical',
          'layoutPositioning',
          'minWidth',
          'minHeight',
          'paddingTop',
          'paddingRight',
          'paddingBottom',
          'paddingLeft',
          'itemSpacing',
          'cornerRadius',
          'characters',
          'clipsContent',
        ])
          n[k] = source[k]
        n.fills = structuredClone(source.fills)
        n.data = { ...source.data }
        source.children.forEach((c) => n.appendChild(clone(c)))
        return n
      }
      const n = clone(this)
      n.mainComponent = this
      return n
    }
  }
  const page = new Node('PAGE'),
    componentPage = new Node('PAGE')
  const make = (name, slot, pad) => {
    const c = new Node('COMPONENT')
    c.name = name
    c.paddingTop = c.paddingRight = c.paddingBottom = c.paddingLeft = pad
    c.cornerRadius = 80
    c.layoutMode = 'VERTICAL'
    c.clipsContent = true
    if (slot) {
      const s = new Node('SLOT')
      s.name = slot
      s.layoutMode = 'VERTICAL'
      s.layoutSizingHorizontal = 'FILL'
      s.layoutSizingVertical = 'FILL'
      if (name === 'Grouping') s.itemSpacing = 37
      c.appendChild(s)
    } else {
      c.appendChild(new Node('TEXT'))
    }
    componentPage.appendChild(c)
    return c.id
  }
  const components = {
    grouping: make('Grouping', 'Content', 80),
    inner: make('Inner', 'Content', 100),
    title: make('Title', null, 80),
    video: make('Video', 'Media', 0),
    titlePropertyKey: 'Title',
  }
  const video = nodes.get(components.video),
    target = new Node('RECTANGLE')
  target.name = 'Recording fill (pending)'
  video.children[0].appendChild(target)
  const document = { type: 'DOCUMENT', children: [page, componentPage] }
  page.parent = document
  componentPage.parent = document
  const f = {
    nodes,
    page,
    components,
    root: document,
    mixed: Symbol('mixed'),
    getNodeByIdAsync: async (id) => nodes.get(id) || null,
    setCurrentPageAsync: async (p) => {
      f.currentPage = p
    },
    loadFontAsync: async () => {},
    createFrame: () => new Node('FRAME'),
    createPage: () => {
      const p = new Node('PAGE')
      f.root.children.push(p)
      p.parent = f.root
      return p
    },
    createRectangle: () => new Node('RECTANGLE'),
    createText: () => new Node('TEXT'),
  }
  return f
}
module.exports = { fakeFigma }
