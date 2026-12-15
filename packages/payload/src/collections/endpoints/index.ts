import type { Endpoint } from '../../config/types.js'

import { wrapInternalEndpoints } from '../../utilities/wrapInternalEndpoints.js'
import { countHandler } from './count.js'
import { createHandler } from './create.js'
import { deleteHandler } from './delete.js'
import { deleteByIDHandler } from './deleteByID.js'
import { docAccessHandler } from './docAccess.js'
import { duplicateHandler } from './duplicate.js'
import { findHandler } from './find.js'
import { findByIDHandler } from './findByID.js'
// import { findDistinctHandler } from './findDistinct.js'
import { findVersionByIDHandler } from './findVersionByID.js'
import { findVersionsHandler } from './findVersions.js'
import { renameFileHandler } from './renameFile.js'
import { restoreFileVersionHandler } from './restoreFileVersion.js'
import { restoreVersionHandler } from './restoreVersion.js'
import { updateHandler } from './update.js'
import { updateByIDHandler } from './updateByID.js'
import { validateByIDHandler, validateHandler } from './validate.js'

export const restoreFileVersionEndpoint: Endpoint = {
  handler: restoreFileVersionHandler,
  method: 'post',
  path: '/versions/:id/restore-file',
}

export const duplicateEndpoint: Endpoint = {
  handler: duplicateHandler,
  method: 'post',
  path: '/:id/duplicate',
}

export const defaultCollectionEndpoints: Endpoint[] = [
  ...wrapInternalEndpoints([
    {
      handler: countHandler,
      method: 'get',
      path: '/count',
    },
    {
      handler: createHandler,
      method: 'post',
      path: '/',
    },
    {
      handler: deleteHandler,
      method: 'delete',
      path: '/',
    },
    {
      handler: deleteByIDHandler,
      method: 'delete',
      path: '/:id',
    },
    {
      handler: docAccessHandler,
      method: 'post',
      path: '/access/:id?',
    },
    {
      handler: validateHandler,
      method: 'post',
      path: '/validate',
    },
    {
      handler: validateByIDHandler,
      method: 'post',
      path: '/:id/validate',
    },
    {
      handler: findVersionsHandler,
      method: 'get',
      path: '/versions',
    },
    // Might be uncommented in the future
    // {
    //   handler: findDistinctHandler,
    //   method: 'get',
    //   path: '/distinct',
    // },
    duplicateEndpoint,
    {
      handler: findHandler,
      method: 'get',
      path: '/',
    },
    {
      handler: findByIDHandler,
      method: 'get',
      path: '/:id',
    },
    {
      handler: findVersionByIDHandler,
      method: 'get',
      path: '/versions/:id',
    },
    {
      handler: restoreVersionHandler,
      method: 'post',
      path: '/versions/:id',
    },
    {
      handler: renameFileHandler,
      method: 'post',
      path: '/:id/rename',
    },
    {
      handler: updateHandler,
      method: 'patch',
      path: '/',
    },
    {
      handler: updateByIDHandler,
      method: 'patch',
      path: '/:id',
    },
  ]),
]
