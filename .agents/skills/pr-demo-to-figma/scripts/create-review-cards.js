// Inline this script into use_figma after declaring REVIEW_PAGE_ID with the actual review page ID.
// It runs in the Figma Plugin API context, not Node.js.
// This call selects Components; assemble/focus the review in a later use_figma call.
const reviewPage = await figma.getNodeByIdAsync(REVIEW_PAGE_ID)
if (!reviewPage || reviewPage.type !== 'PAGE') throw new Error('Review page missing')
const componentPages = figma.root.children.filter((p) => p.name === 'Components')
if (componentPages.length > 1)
  throw new Error('Multiple Components pages exist; reconcile the destination first')
let page = componentPages[0]
const createdPageIds = []
if (!page) {
  page = figma.createPage()
  page.name = 'Components'
  createdPageIds.push(page.id)
}
if (page.id === reviewPage.id)
  throw new Error('Components must live on a separate page from the review')
await figma.setCurrentPageAsync(page)
async function ensureTitleCard({ inner, area }) {
  const name = 'PR review / Title card'
  const matches = page.findAllWithCriteria({ types: ['COMPONENT'] }).filter((n) => n.name === name)
  if (matches.length > 1)
    throw new Error('Duplicate title card components; reconcile before continuing')
  if (matches.length === 1) {
    const component = matches[0]
    const properties = Object.entries(component.componentPropertyDefinitions).filter(
      ([key, value]) => key.startsWith('Title#') && value.type === 'TEXT',
    )
    const texts = component.findAllWithCriteria({ types: ['TEXT'] })
    if (properties.length !== 1 || texts.length !== 1)
      throw new Error('Existing title card must expose one Title text property')
    return {
      reused: true,
      id: component.id,
      name: component.name,
      titlePropertyKey: properties[0][0],
      textNodeId: texts[0].id,
      textStyleId: texts[0].textStyleId,
      createdNodeIds: [],
      createdStyleIds: [],
    }
  }
  const fontName = { family: 'Inter', style: 'Regular', variationSettings: { slnt: 0, wght: 550 } }
  const fonts = await figma.listAvailableFontsAsync()
  if (
    !fonts.some((f) => f.fontName.family === fontName.family && f.fontName.style === fontName.style)
  )
    throw new Error('Inter Regular is unavailable')
  await figma.loadFontAsync(fontName)
  const styleName = 'PR review / Row title'
  const styles = (await figma.getLocalTextStylesAsync()).filter((s) => s.name === styleName)
  if (styles.length > 1) throw new Error('Duplicate row-title text styles')
  let style = styles[0]
  const createdStyleIds = []
  if (style) {
    if (
      style.fontName.family !== 'Inter' ||
      style.fontName.style !== 'Regular' ||
      style.fontName.variationSettings?.wght !== 550 ||
      style.fontSize !== 48 ||
      style.lineHeight.unit !== 'PIXELS' ||
      style.lineHeight.value !== 64 ||
      style.letterSpacing.unit !== 'PERCENT' ||
      Math.abs(style.letterSpacing.value + 1.7) > 0.001
    )
      throw new Error('Existing row-title style differs from the requested typography')
  } else {
    style = figma.createTextStyle()
    style.name = styleName
    style.fontName = fontName
    style.fontSize = 48
    style.lineHeight = { unit: 'PIXELS', value: 64 }
    style.letterSpacing = { unit: 'PERCENT', value: -1.7 }
    createdStyleIds.push(style.id)
  }
  const radiusAlias = inner.boundVariables?.topLeftRadius
  const borderAlias = inner.boundVariables?.strokeTopWeight
  if (
    !radiusAlias ||
    !borderAlias ||
    typeof inner.cornerRadius !== 'number' ||
    typeof inner.strokeWeight !== 'number'
  )
    throw new Error('Inner card has incompatible border/radius bindings')
  const radius = await figma.variables.getVariableByIdAsync(radiusAlias.id)
  const border = await figma.variables.getVariableByIdAsync(borderAlias.id)
  if (!radius || !border) throw new Error('Shared card variables missing')
  const component = figma.createComponent()
  component.name = name
  component.description =
    'A 600px review-row title card. Edit the Title property and resize height to match the row. Uses shared card background, border, radius, and row-title typography.'
  component.layoutMode = 'VERTICAL'
  component.resize(600, 400)
  component.primaryAxisSizingMode = 'FIXED'
  component.counterAxisSizingMode = 'FIXED'
  component.primaryAxisAlignItems = 'CENTER'
  component.counterAxisAlignItems = 'MIN'
  component.paddingLeft = 80
  component.paddingRight = 80
  component.paddingTop = 80
  component.paddingBottom = 80
  component.fills = inner.fills
  component.strokes = inner.strokes
  component.effects = []
  component.strokeAlign = 'INSIDE'
  component.strokesIncludedInLayout = false
  component.clipsContent = true
  component.setBoundVariable('cornerRadius', radius)
  component.setBoundVariable('strokeWeight', border)
  const titlePropertyKey = component.addComponentProperty('Title', 'TEXT', 'Title')
  const text = figma.createText()
  text.name = 'Title'
  text.fontName = fontName
  await text.setTextStyleIdAsync(style.id)
  text.characters = 'Title'
  text.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0.9 }]
  text.textAutoResize = 'HEIGHT'
  text.resize(440, 64)
  component.appendChild(text)
  text.layoutSizingHorizontal = 'FILL'
  text.layoutSizingVertical = 'HUG'
  text.componentPropertyReferences = { characters: titlePropertyKey }
  area.appendChild(component)
  return {
    reused: false,
    id: component.id,
    name: component.name,
    titlePropertyKey,
    textNodeId: text.id,
    textStyleId: style.id,
    width: component.width,
    height: component.height,
    createdNodeIds: [component.id, text.id],
    createdStyleIds,
  }
}
const componentNames = ['PR review / Inner card', 'PR review / Grouping card']
const existing = page
  .findAllWithCriteria({ types: ['COMPONENT'] })
  .filter((n) => componentNames.includes(n.name))
if (existing.length === 2) {
  const cards = componentNames.map((name) => {
    const component = existing.find((n) => n.name === name)
    if (!component || component.type !== 'COMPONENT')
      throw new Error('Reusable card component missing')
    const slot = component.children.find((n) => n.type === 'SLOT' && n.name === 'Content')
    if (!slot || slot.type !== 'SLOT') throw new Error('Existing card has no editable Content slot')
    return {
      id: component.id,
      name: component.name,
      slotId: slot.id,
      slotPropertyKey: slot.componentPropertyReferences?.slotContentId,
    }
  })
  const inner = existing.find((n) => n.id === cards[0].id)
  if (!inner || inner.type !== 'COMPONENT' || !inner.parent || inner.parent.type !== 'FRAME')
    throw new Error('Inner card component area missing')
  const area = inner.parent
  const title = await ensureTitleCard({ inner, area })
  return {
    reused: title.reused,
    baseCardsReused: true,
    createdNodeIds: [...createdPageIds, ...title.createdNodeIds],
    createdStyleIds: title.createdStyleIds,
    componentAreaId: area.id,
    componentsPageId: page.id,
    reviewPageId: reviewPage.id,
    inner: cards[0],
    grouping: cards[1],
    title,
  }
}
if (existing.length)
  throw new Error(
    'Only one review card exists; reconcile the existing component before creating another',
  )
const collections = await figma.variables.getLocalVariableCollectionsAsync()
if (collections.some((c) => c.name === 'PR review cards'))
  throw new Error('Card foundations already exist; reuse their IDs')
const collection = figma.variables.createVariableCollection('PR review cards')
const modeId = collection.modes[0].modeId
collection.renameMode(modeId, 'Default')
const variableIds = []
const makeVariable = ({ name, type, value, scopes, css }) => {
  const variable = figma.variables.createVariable(name, collection, type)
  variable.scopes = scopes
  variable.setVariableCodeSyntax('WEB', 'var(--pr-review-' + css + ')')
  variable.setValueForMode(modeId, value)
  variableIds.push(variable.id)
  return variable
}
const primitives = {}
for (const [name, value] of [
  ['gray-238', 238],
  ['gray-245', 245],
  ['white', 255],
])
  primitives[name] = makeVariable({
    name: 'primitive/' + name,
    type: 'COLOR',
    value: { r: value / 255, g: value / 255, b: value / 255, a: 1 },
    scopes: [],
    css: name,
  })
for (const value of [8, 21, 37, 80, 100, 132])
  primitives[value] = makeVariable({
    name: 'primitive/size-' + value,
    type: 'FLOAT',
    value,
    scopes: [],
    css: 'size-' + value,
  })
const semantic = {}
const specs = [
  ['card-bg', 'COLOR', 'gray-245', ['FRAME_FILL', 'SHAPE_FILL']],
  ['group-bg', 'COLOR', 'gray-238', ['FRAME_FILL', 'SHAPE_FILL']],
  ['border-color', 'COLOR', 'white', ['STROKE_COLOR']],
  ['card-radius', 'FLOAT', 80, ['CORNER_RADIUS']],
  ['group-radius', 'FLOAT', 132, ['CORNER_RADIUS']],
  ['card-border', 'FLOAT', 8, ['STROKE_FLOAT']],
  ['group-border', 'FLOAT', 21, ['STROKE_FLOAT']],
  ['card-padding', 'FLOAT', 100, ['GAP']],
  ['group-padding', 'FLOAT', 80, ['GAP']],
  ['group-gap', 'FLOAT', 37, ['GAP']],
]
for (const [name, type, primitive, scopes] of specs)
  semantic[name] = makeVariable({
    name,
    type,
    value: figma.variables.createVariableAlias(primitives[primitive]),
    scopes,
    css: name,
  })
const area = figma.createFrame()
area.layoutMode = 'HORIZONTAL'
area.primaryAxisSizingMode = 'AUTO'
area.counterAxisSizingMode = 'AUTO'
area.name = 'Reusable review cards'
area.x = 80
area.y = Math.max(
  80,
  ...page.children.filter((n) => n.id !== area.id).map((n) => n.y + n.height + 160),
)
area.itemSpacing = 160
area.paddingTop = 0
area.paddingBottom = 0
area.paddingLeft = 0
area.paddingRight = 0
area.fills = []
area.clipsContent = false
const createdNodeIds = [...createdPageIds, area.id]
const createCard = ({ name, group, width, height }) => {
  const component = figma.createComponent()
  component.name = name
  component.description = group
    ? 'Groups review cards in a padded container. Add card instances to its Content slot.'
    : 'A padded review card. Add title, recording, or screenshot content to its Content slot.'
  component.layoutMode = 'VERTICAL'
  component.resize(width, height)
  component.primaryAxisSizingMode = 'FIXED'
  component.counterAxisSizingMode = 'FIXED'
  component.clipsContent = true
  component.strokesIncludedInLayout = false
  const colorName = group ? 'group-bg' : 'card-bg'
  const radiusName = group ? 'group-radius' : 'card-radius'
  const borderName = group ? 'group-border' : 'card-border'
  const paddingName = group ? 'group-padding' : 'card-padding'
  component.fills = [
    figma.variables.setBoundVariableForPaint(
      { type: 'SOLID', color: { r: 1, g: 1, b: 1 } },
      'color',
      semantic[colorName],
    ),
  ]
  component.strokes = [
    figma.variables.setBoundVariableForPaint(
      { type: 'SOLID', color: { r: 1, g: 1, b: 1 } },
      'color',
      semantic['border-color'],
    ),
  ]
  component.strokeAlign = 'INSIDE'
  component.setBoundVariable('strokeWeight', semantic[borderName])
  component.setBoundVariable('cornerRadius', semantic[radiusName])
  for (const property of ['paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight'])
    component.setBoundVariable(property, semantic[paddingName])
  area.appendChild(component)
  const slot = component.createSlot()
  slot.name = 'Content'
  slot.layoutMode = 'VERTICAL'
  slot.fills = []
  slot.strokes = []
  slot.clipsContent = false
  slot.layoutSizingHorizontal = 'FILL'
  slot.layoutSizingVertical = 'FILL'
  if (group) slot.setBoundVariable('itemSpacing', semantic['group-gap'])
  else slot.itemSpacing = 0
  const slotKey = slot.componentPropertyReferences?.slotContentId
  if (!slotKey) throw new Error('Card content slot was not registered')
  const slotPropertyKey = slotKey
  createdNodeIds.push(component.id, slot.id)
  return {
    id: component.id,
    name: component.name,
    slotId: slot.id,
    slotPropertyKey,
    properties: component.componentPropertyDefinitions,
    width: component.width,
    height: component.height,
  }
}
const inner = createCard({ name: componentNames[0], group: false, width: 600, height: 400 })
const grouping = createCard({ name: componentNames[1], group: true, width: 1000, height: 400 })
const innerNode = await figma.getNodeByIdAsync(inner.id)
if (!innerNode || innerNode.type !== 'COMPONENT') throw new Error('Created inner card missing')
const title = await ensureTitleCard({ inner: innerNode, area })
return {
  createdNodeIds: [...createdNodeIds, ...title.createdNodeIds],
  createdStyleIds: title.createdStyleIds,
  componentsPageId: page.id,
  reviewPageId: reviewPage.id,
  collectionId: collection.id,
  createdVariableIds: variableIds,
  componentAreaId: area.id,
  inner,
  grouping,
  title,
  variableCount: variableIds.length,
  semanticVariables: Object.fromEntries(
    Object.entries(semantic).map(([name, value]) => [name, value.id]),
  ),
}
