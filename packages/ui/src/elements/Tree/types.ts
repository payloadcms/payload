export type TreePosition = {
  ancestorContinues: boolean[]
  indent: number
  isLastRendered: boolean
  isLastSibling: boolean
}

export type TreeRowLayout = 'connected' | 'floating'

export type TreeRowVariant = 'continuation' | 'default' | 'group'
