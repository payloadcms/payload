import type { ServerProps } from '../../config/types.js'

export type UploadToolbarActionsClientProps = {}

export type UploadToolbarActionsServerPropsOnly = {} & ServerProps

export type UploadToolbarActionsServerProps = UploadToolbarActionsClientProps &
  UploadToolbarActionsServerPropsOnly
