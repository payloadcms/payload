/**
 * Puts the tabs named in `order` first, in that order.
 * Tabs that are not named keep their default order and come after them.
 */
export const sortSidebarTabs = <T extends { slug: string }>({
  order,
  tabs,
}: {
  order?: string[]
  tabs: T[]
}): T[] => {
  if (!order?.length) {
    return tabs
  }

  const getPosition = (slug: string): number => {
    const index = order.indexOf(slug)
    return index === -1 ? order.length : index
  }

  // Array.prototype.sort is stable, so tabs with the same position keep their default order
  return [...tabs].sort((a, b) => getPosition(a.slug) - getPosition(b.slug))
}
