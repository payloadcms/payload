import type { FoldersConfig, TagsConfig as Options, HierarchyConfig } from 'payload'
import type * as Payload from 'payload'

export type { FoldersConfig, TagsConfig as TagOptions } from 'payload'

export const folders: FoldersConfig = { parentFieldName: 'parent' }
export const tags: Options = { allowHasMany: false }
export const current: HierarchyConfig = {}
export const namespaced: Payload.FoldersConfig = {}
export const inline: import('payload').TagsConfig = {}

export interface OptionsWithParent extends Payload.FoldersConfig { extra?: string }
