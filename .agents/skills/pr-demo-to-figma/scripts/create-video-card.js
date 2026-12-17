// Inline into use_figma after declaring REVIEW_PAGE_ID.
// Optionally declare VIDEO_CARD_SIZE = { width, height } using a verified source ratio.
// Run create-review-cards.js first. This call selects Components.
const reviewPage = await figma.getNodeByIdAsync(REVIEW_PAGE_ID)
if (!reviewPage || reviewPage.type !== 'PAGE') throw new Error('Review page missing')
const pages = figma.root.children.filter((p) => p.name === 'Components')
if (pages.length !== 1 || pages[0].id === reviewPage.id)
  throw new Error('Expected a separate Components page')
const page = pages[0]
await figma.setCurrentPageAsync(page)
const name = 'PR review / Video card'
const existing = page.findAllWithCriteria({ types: ['COMPONENT'] }).filter((n) => n.name === name)
if (existing.length > 1) throw new Error('Duplicate Video Cards; reconcile before continuing')
if (existing.length) {
  const component = existing[0]
  const slots = component.children.filter((n) => n.type === 'SLOT' && n.name === 'Media')
  const target = slots.length === 1 && slots[0].children.length === 1 ? slots[0].children[0] : null
  if (
    !target ||
    !['RECTANGLE', 'FRAME'].includes(target.type) ||
    !Array.isArray(target.fills) ||
    ![target.width, target.height].every((n) => Number.isFinite(n) && n > 0)
  )
    throw new Error(
      'Repair the existing Video Card: its Media slot needs exactly one rectangle/frame fill target',
    )
  const slot = slots[0]
  const slotPropertyKey = slot.componentPropertyReferences.slotContentId
  if (!slotPropertyKey) throw new Error('Video Card Media property missing')
  return {
    reused: true,
    createdNodeIds: [],
    componentId: component.id,
    slotId: slot.id,
    slotPropertyKey,
    componentsPageId: page.id,
    reviewPageId: reviewPage.id,
    properties: component.componentPropertyDefinitions,
  }
}
const size = typeof VIDEO_CARD_SIZE === 'undefined' ? { width: 1440, height: 900 } : VIDEO_CARD_SIZE
if (![size.width, size.height].every((n) => Number.isFinite(n) && n > 0))
  throw new Error('Video Card dimensions must be positive')
const inner = page
  .findAllWithCriteria({ types: ['COMPONENT'] })
  .find((n) => n.name === 'PR review / Inner card')
if (!inner || !inner.parent || inner.parent.type !== 'FRAME')
  throw new Error('Initialize the review cards first')
const area = inner.parent
const variables = await figma.variables.getLocalVariablesAsync()
const bgAlias = inner.boundVariables?.fills?.[0]
const bg = bgAlias && variables.find((v) => v.id === bgAlias.id)
if (!bg) throw new Error('Shared card background variable missing')
const collection = await figma.variables.getVariableCollectionByIdAsync(bg.variableCollectionId)
if (!collection) throw new Error('Shared card variable collection missing')
const local = variables.filter((v) => v.variableCollectionId === collection.id)
const borderColor = local.find((v) => v.name === 'border-color' && v.resolvedType === 'COLOR')
if (!borderColor) throw new Error('Shared border color variable missing')
const createdVariableIds = []
function geometryVariable({ name, value, scope, css }) {
  let variable = local.find((v) => v.name === name)
  if (variable) {
    if (variable.resolvedType !== 'FLOAT')
      throw new Error('Incompatible geometry variable: ' + name)
    return variable
  }
  const primitiveName = 'primitive/size-' + value
  let primitive = local.find((v) => v.name === primitiveName)
  if (!primitive) {
    primitive = figma.variables.createVariable(primitiveName, collection, 'FLOAT')
    primitive.scopes = []
    primitive.setVariableCodeSyntax('WEB', 'var(--pr-review-size-' + value + ')')
    for (const mode of collection.modes) primitive.setValueForMode(mode.modeId, value)
    local.push(primitive)
    createdVariableIds.push(primitive.id)
  } else if (primitive.resolvedType !== 'FLOAT') throw new Error('Incompatible geometry primitive')
  variable = figma.variables.createVariable(name, collection, 'FLOAT')
  variable.scopes = [scope]
  variable.setVariableCodeSyntax('WEB', 'var(--pr-review-' + css + ')')
  for (const mode of collection.modes)
    variable.setValueForMode(mode.modeId, figma.variables.createVariableAlias(primitive))
  local.push(variable)
  createdVariableIds.push(variable.id)
  return variable
}
const radius = geometryVariable({
  name: 'video-radius',
  value: 24,
  scope: 'CORNER_RADIUS',
  css: 'video-radius',
})
const border = geometryVariable({
  name: 'video-border',
  value: 4,
  scope: 'STROKE_FLOAT',
  css: 'video-border',
})
const component = figma.createComponent()
component.name = name
component.description =
  'Reusable recording card. Size each instance to its source aspect ratio and replace its Recording fill with the matching video.'
component.layoutMode = 'VERTICAL'
component.resize(size.width, size.height)
component.primaryAxisSizingMode = 'FIXED'
component.counterAxisSizingMode = 'FIXED'
component.paddingTop = 0
component.paddingRight = 0
component.paddingBottom = 0
component.paddingLeft = 0
component.itemSpacing = 0
component.fills = [
  figma.variables.setBoundVariableForPaint(
    { type: 'SOLID', color: { r: 1, g: 1, b: 1 } },
    'color',
    bg,
  ),
]
component.strokes = [
  figma.variables.setBoundVariableForPaint(
    { type: 'SOLID', color: { r: 1, g: 1, b: 1 } },
    'color',
    borderColor,
  ),
]
component.strokeAlign = 'OUTSIDE'
component.strokesIncludedInLayout = false
component.setBoundVariable('cornerRadius', radius)
component.setBoundVariable('strokeWeight', border)
component.clipsContent = true
component.effects = []
component.lockAspectRatio()
area.appendChild(component)
const slot = component.createSlot()
slot.name = 'Media'
slot.layoutMode = 'VERTICAL'
slot.resize(size.width, size.height)
slot.layoutSizingHorizontal = 'FILL'
slot.layoutSizingVertical = 'FILL'
slot.paddingTop = 0
slot.paddingRight = 0
slot.paddingBottom = 0
slot.paddingLeft = 0
slot.itemSpacing = 0
slot.fills = []
slot.strokes = []
slot.clipsContent = false
const slotPropertyKey = slot.componentPropertyReferences.slotContentId
component.editComponentProperty(slotPropertyKey, {
  description:
    'One recording. Replace Recording fill using Place image/video or its Fill swatch. A newly inserted video needs its aspect ratio locked to fit proportionally.',
  slotSettings: {
    stretchChildOnInsert: true,
    displayEmptyByDefault: true,
    minChildren: 1,
    maxChildren: 1,
  },
})
const target = figma.createRectangle()
target.name = 'Recording fill (pending)'
target.resize(size.width, size.height)
target.fills = [
  figma.variables.setBoundVariableForPaint(
    { type: 'SOLID', color: { r: 1, g: 1, b: 1 } },
    'color',
    bg,
  ),
]
target.strokes = []
target.effects = []
slot.appendChild(target)
target.layoutSizingHorizontal = 'FILL'
target.layoutSizingVertical = 'FILL'
target.lockAspectRatio()
return {
  reused: false,
  createdNodeIds: [component.id, slot.id, target.id],
  mutatedNodeIds: [area.id],
  createdVariableIds,
  componentId: component.id,
  slotId: slot.id,
  slotPropertyKey,
  targetId: target.id,
  componentsPageId: page.id,
  reviewPageId: reviewPage.id,
  width: component.width,
  height: component.height,
  properties: component.componentPropertyDefinitions,
}
