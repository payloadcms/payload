/** Collections can share document IDs, and existing data can repeat the same upload. */
export function getUploadRowIDs({
  rows,
}: {
  rows: { collection?: string; id: number | string }[]
}) {
  const occurrences = new Map<string, number>()
  return rows.map(({ id, collection }) => {
    const identity = JSON.stringify([collection, id])
    const occurrence = occurrences.get(identity) ?? 0
    occurrences.set(identity, occurrence + 1)
    return `${identity}:${occurrence}`
  })
}
