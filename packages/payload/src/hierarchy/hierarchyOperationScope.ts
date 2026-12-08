import type { PayloadRequest } from '../types/index.js'

type HierarchyOperationState = {
  checkpoints: Map<number | string, { deleted: number; trashed: number; traversedTrash: number }>
  deleted: Set<string>
  trashed: Set<string>
  traversedTrash: Set<string>
}

type HierarchyContext = {
  _payloadHierarchyOperation?: HierarchyOperationState
} & PayloadRequest['context']

/**
 * Shares cascade tracking across nested Local API calls and provides cleanup callbacks
 * for the request and for failed transactions.
 */
export function beginHierarchyOperation({ req }: { req: PayloadRequest }) {
  const context: HierarchyContext = req.context
  const existing = context._payloadHierarchyOperation
  const state: HierarchyOperationState = existing ?? {
    checkpoints: new Map(),
    deleted: new Set<string>(),
    trashed: new Set<string>(),
    traversedTrash: new Set<string>(),
  }
  // Context copies for nested Local API calls must share the same completion sets.
  context._payloadHierarchyOperation = state

  return {
    close: () => {
      if (!existing) {
        delete context._payloadHierarchyOperation
        delete req.context._payloadHierarchyOperation
      }
    },
    createTrackingRollback: () => {
      const transactionID = req.transactionID
      if (!transactionID || transactionID instanceof Promise) {
        return () => undefined
      }
      // Several selected documents may share a transaction. Rollback must undo
      // all tracking from that transaction while retaining earlier committed work.
      let sizes = state.checkpoints.get(transactionID)
      if (!sizes) {
        sizes = {
          deleted: state.deleted.size,
          trashed: state.trashed.size,
          traversedTrash: state.traversedTrash.size,
        }
        state.checkpoints.set(transactionID, sizes)
      }
      const checkpoint = sizes
      return () => {
        for (const key of ['deleted', 'trashed', 'traversedTrash'] as const) {
          let index = 0
          for (const docKey of state[key]) {
            if (index++ >= checkpoint[key]) {
              state[key].delete(docKey)
            }
          }
        }
        state.checkpoints.delete(transactionID)
      }
    },
    state,
  }
}

export function getHierarchyDocumentKey({
  id,
  collectionSlug,
}: {
  collectionSlug: string
  id: number | string
}): string {
  return JSON.stringify([collectionSlug, String(id)])
}
