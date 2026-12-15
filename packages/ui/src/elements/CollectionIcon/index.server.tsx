import type { ImportMap, SanitizedCollectionConfig } from 'payload'

import { dequal } from 'dequal'
import { parsePayloadComponent } from 'payload/shared'

import type { CollectionIcons, IconVariants } from './index.js'

import { RenderServerComponent } from '../RenderServerComponent/index.js'

export function getCollectionIcons({
  collections,
  importMap,
}: {
  collections: SanitizedCollectionConfig[]
  importMap: ImportMap
}): CollectionIcons {
  const icons: CollectionIcons = new Map()
  // Keep configured props (including serverProps) local to this request.
  const cache = new Map<
    string,
    { clientProps?: object; serverProps?: object; variants: IconVariants }[]
  >()

  for (const { slug, admin, hierarchy } of collections) {
    const component = admin.components?.Icon
    if (!component) {
      continue
    }

    // Sanitization supplies these defaults for hierarchy collections.
    if (
      component === '@payloadcms/ui#DiagramIcon' ||
      component === '@payloadcms/ui#FolderIcon' ||
      component === '@payloadcms/ui#TagIcon'
    ) {
      icons.set(slug, component)
      continue
    }

    const { exportName, path } = parsePayloadComponent(component)
    const key = `${path}#${exportName}`
    const entries = cache.get(key) ?? []
    const { clientProps, serverProps } = typeof component === 'string' ? {} : component
    let variants = entries.find(
      (entry) => dequal(entry.clientProps, clientProps) && dequal(entry.serverProps, serverProps),
    )?.variants
    if (!variants) {
      variants = {
        default: RenderServerComponent({
          clientProps: { size: 24, sizeVariant: 'default' },
          Component: component,
          importMap,
        }),
      }
      entries.push({ clientProps, serverProps, variants })
      cache.set(key, entries)
    }

    // Only hierarchy trees request the small variant.
    if (hierarchy && !('small' in variants)) {
      variants.small = RenderServerComponent({
        clientProps: { size: 16, sizeVariant: 'small' },
        Component: component,
        importMap,
      })
    }
    icons.set(slug, variants)
  }

  return icons
}
