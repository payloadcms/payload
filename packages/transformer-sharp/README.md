# Sharp Transformer for Payload

Payload's official [file transformer](https://payloadcms.com/docs/upload/transformers) for Sharp-based image processing: upload-time resizing/format conversion (the same behavior Payload has always provided) plus opt-in request-time dynamic resizing.

## Installation

```sh
pnpm add @payloadcms/transformer-sharp
```

## Usage

Register `sharpTransformer()` on each collection that uses it. Declare names, dimensions, and shared options in `upload.imageSizes`.

```ts
import type { CollectionConfig } from 'payload'

import { sharpTransformer } from '@payloadcms/transformer-sharp'

export const Media: CollectionConfig = {
  slug: 'media',
  fields: [],
  upload: {
    imageSizes: [
      { name: 'thumbnail', width: 320, height: 240, fit: 'cover' },
      { name: 'card', width: 640, height: 480 },
    ],
    transformers: [
      sharpTransformer({
        resizeOptions: { width: 2048, height: 2048, withoutEnlargement: true },
        variants: {
          thumbnail: { format: 'webp', quality: 80 },
          card: {
            fit: 'contain',
            background: '#f5f5f5',
            position: 'bottom',
            onSmallerImage: 'retain',
          },
        },
      }),
    ],
  },
}
```

Set main-file processing options directly on the transformer. Keep `crop` and `focalPoint` on the collection. Use `variants.<name>` for Sharp processing options such as `format`, `quality`, and `onSmallerImage`. The shared `fit: 'contain'` in `imageSizes` fits within the target without padding. For padding, set `fit: 'contain'` and `background` in the Sharp override and leave the shared `fit` unset. See [Sharp variant options](https://payloadcms.com/docs/upload/transformers#sharp-variants).

Generated files are stored under each document's `variants` field.

### Dynamic (request-time) resizing

Set `dynamic: true` on the collection's Sharp transformer to enable request-time resizing. You can also pass an object to customize the limits.

Once enabled, requesting a stored image with recognized query parameters resizes it on the fly, without storing the result:

```
GET /api/media/file/photo.png?width=400
GET /api/media/file/photo.png?width=400&height=300
GET /api/media/file/photo.png?width=400&withoutEnlargement=true
```

Configure limits and defaults for these requests:

```ts
sharpTransformer({
  dynamic: {
    fit: 'cover', // default
    position: 'center', // default
    maxWidth: 4096, // default
    maxHeight: 4096, // default
    maxPixels: 16_777_216, // default
    withoutEnlargement: false, // default
  },
})
```

Resized output is not cached, and anyone who can read a file can request it at any size within these limits. Before enabling dynamic resizing on a public collection, see [Securing dynamic resizing](https://payloadcms.com/docs/upload/transformers#securing-dynamic-resizing) for how to restrict it with access control, tighten the limits, and cache the output.

### Injecting a custom Sharp build

```ts
import customSharp from 'sharp'

sharpTransformer({ sharp: customSharp })
```

See the [File Transformers](https://payloadcms.com/docs/upload/transformers) docs for the full transformer contract, access-control lifecycle, and non-goals (no caching, no CDN integration, no jobs queue).

## Migrating from Payload 3.x

If you previously configured `sharp`/`resizeOptions`/`imageSizes`/etc. directly on your Payload Config or collections, run:

```sh
npx @payloadcms/codemod --transform migrate-sharp-to-transformer
```

See the [v4 migration guide](https://payloadcms.com/docs/migration-guide/v4#sharp-moved-out-of-core-into-payloadcmstransformer-sharp) for details.
