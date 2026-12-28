import type { FormState } from 'payload'

/** Follow a field through saved array and block rows, including nested rows that moved. */
export const createRowPathMapper = ({
  editedPaths,
  incomingState,
  previousState,
}: {
  editedPaths?: Set<string>
  incomingState: FormState
  previousState: FormState
}) => {
  const incomingRowIndexesByPath = new Map<string, Map<string, number>>()

  return (path: string): string | undefined => {
    const segments = path.split('.')
    const incomingSegments = [...segments]

    for (const [index, segment] of segments.entries()) {
      if (index === 0 || !/^\d+$/.test(segment)) {
        continue
      }

      const currentArrayPath = segments.slice(0, index).join('.')
      // Local additions, removals and moves already use the editor's row order.
      if (editedPaths?.has(currentArrayPath)) {
        break
      }

      const incomingArrayPath = incomingSegments.slice(0, index).join('.')
      const incomingRows = incomingState[incomingArrayPath]?.rows

      if (!Array.isArray(incomingRows)) {
        continue
      }

      const currentRow = previousState[currentArrayPath]?.rows?.[Number(segment)]

      if (!currentRow) {
        return undefined
      }

      let incomingRowIndexes = incomingRowIndexesByPath.get(incomingArrayPath)

      if (!incomingRowIndexes) {
        incomingRowIndexes = new Map(incomingRows.map((row, rowIndex) => [row.id, rowIndex]))
        incomingRowIndexesByPath.set(incomingArrayPath, incomingRowIndexes)
      }

      const incomingRowIndex = incomingRowIndexes.get(currentRow.id)

      if (
        incomingRowIndex === undefined ||
        incomingRows[incomingRowIndex]?.blockType !== currentRow.blockType
      ) {
        return undefined
      }

      incomingSegments[index] = String(incomingRowIndex)
    }

    return incomingSegments.join('.')
  }
}
