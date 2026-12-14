import type { HierarchyConfig as FoldersConfig, HierarchyConfig as Options, HierarchyConfig } from 'payload'
import type * as Payload from 'payload'

export type { HierarchyConfig as FoldersConfig, HierarchyConfig as TagOptions } from 'payload'

export const folders: FoldersConfig = { parentFieldName: 'parent' }
export const tags: Options = { allowHasMany: false }
export const current: HierarchyConfig = {}
export const namespaced: Payload.HierarchyConfig = {}
export const inline: import('payload').HierarchyConfig = {}

export interface OptionsWithParent extends Payload.HierarchyConfig { extra?: string }
