import { describe, it, expect } from 'vitest'
import type { CollectionPermission, Permissions } from '../auth/types.js'

import { sanitizePermissions } from './sanitizePermissions.js'

/* eslint-disable perfectionist/sort-objects */
describe('recursivelySanitizePermissions', () => {
  it('should sanitize a basic collection', () => {
    const permissions: CollectionPermission = {
      fields: {
        text: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
      create: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: false,
      },
      readVersions: {
        permission: true,
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions,
      },
    })

    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: true,
      create: true,
      read: true,
      update: true,
      readVersions: true,
    })
  })

  it('should sanitize a collection with where queries', () => {
    const permissions: CollectionPermission = {
      fields: {},
      create: {
        permission: true,
        where: {
          user: {
            equals: 2,
          },
        },
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: false,
      },
      readVersions: {
        permission: true,
        where: {
          user: {
            equals: 1,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      create: {
        permission: true,
        where: {
          user: {
            equals: 2,
          },
        },
      },
      fields: true,
      read: true,
      update: true,
      readVersions: {
        permission: true,
        where: {
          user: {
            equals: 1,
          },
        },
      },
    })
  })

  it('should sanitize a collection with nested fields in blocks', () => {
    const permissions: CollectionPermission = {
      create: {
        permission: true,
      },
      delete: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      fields: {
        layout: {
          create: {
            permission: true,
          },
          blocks: {
            blockWithTitle: {
              fields: {
                blockTitle: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      create: true,
      delete: true,
      fields: true,
      read: true,
      update: true,
    })
  })

  it('should sanitize a collection with nested fields in blocks without truncating', () => {
    const permissions: CollectionPermission = {
      create: {
        permission: true,
      },
      delete: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      fields: {
        layout: {
          create: {
            permission: true,
          },
          blocks: {
            blockWithTitle: {
              fields: {
                blockTitle: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: false,
                  },
                },
              },
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      create: true,
      delete: true,
      read: true,
      update: true,
      fields: {
        layout: {
          create: true,
          blocks: {
            blockWithTitle: {
              fields: {
                blockTitle: true,
                id: true,
                blockName: {
                  read: true,
                },
              },
              create: true,
              update: true,
              read: true,
            },
          },
          read: true,
          update: true,
        },
      },
    })
  })

  it('should sanitize a collection with nested fields in arrays', () => {
    const permissions: Partial<CollectionPermission> = {
      fields: {
        arrayOfText: {
          create: {
            permission: true,
          },
          fields: {
            text: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            hiddenText: {
              create: {
                permission: true,
              },
              read: {
                permission: false,
              },
              update: {
                permission: true,
              },
            },
            id: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions as CollectionPermission,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: {
        arrayOfText: {
          create: true,
          fields: {
            text: true,
            hiddenText: {
              create: true,
              update: true,
            },
            id: true,
          },
          read: true,
          update: true,
        },
      },
    })
  })

  it('should sanitize blocks with subfield named blocks', () => {
    const permissions: CollectionPermission = {
      fields: {
        content: {
          create: { permission: true },
          blocks: {
            test: {
              fields: {
                blocks: {
                  create: { permission: true },
                  fields: {
                    arrayText: {
                      create: { permission: true },
                      read: { permission: true },
                      update: { permission: true },
                    },
                    id: {
                      create: { permission: true },
                      read: { permission: true },
                      update: { permission: true },
                    },
                  },
                  read: { permission: true },
                  update: { permission: true },
                },
                id: {
                  create: { permission: true },
                  read: { permission: true },
                  update: { permission: true },
                },
                blockName: {
                  create: { permission: true },
                  read: { permission: true },
                  update: { permission: true },
                },
              },
              create: { permission: true },
              read: { permission: true },
              update: { permission: true },
            },
          },
          read: { permission: true },
          update: { permission: true },
        },
      },
      create: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: false,
      },
      readVersions: {
        permission: true,
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: true,
      create: true,
      read: true,
      update: true,
      readVersions: true,
    })
  })

  it('should sanitize a collection with nested fields in richText', () => {
    const permissions: Partial<CollectionPermission> = {
      fields: {
        text: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        richText: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions as CollectionPermission,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: true,
    })
  })

  it('ensure complex permissions are sanitized correctly', () => {
    // This tests a bug where the sanitizePermissions function would previously not correctly sanitize
    const permissions: Partial<CollectionPermission> = {
      fields: {
        GR: {
          create: {
            permission: false,
          },
          fields: {
            rt: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            aaa: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        tab1: {
          fields: {
            rt2: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            blocks2: {
              create: {
                permission: false,
              },
              blocks: {
                myBlock: {
                  fields: {
                    art: {
                      create: {
                        permission: false,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    id: {
                      create: {
                        permission: false,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    blockName: {
                      create: {
                        permission: false,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                  },
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          create: {
            permission: false,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        rt3: {
          create: {
            permission: false,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        blocks3: {
          create: {
            permission: false,
          },
          blocks: {
            myBlock: {
              fields: {
                art: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        array: {
          create: {
            permission: false,
          },
          fields: {
            art: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            id: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        arrayWithAccessFalse: {
          create: {
            permission: false,
          },
          fields: {
            art: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: false,
              },
            },
            id: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: false,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: false,
          },
        },
        blocks: {
          create: {
            permission: false,
          },
          blocks: {
            myBlock: {
              fields: {
                art: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: false,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        updatedAt: {
          create: {
            permission: false,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        createdAt: {
          create: {
            permission: false,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
      create: {
        permission: false,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: true,
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions as CollectionPermission,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: {
        GR: {
          fields: {
            rt: {
              read: true,
              update: true,
            },
            aaa: {
              read: true,
              update: true,
            },
          },
          read: true,
          update: true,
        },
        tab1: {
          fields: {
            rt2: {
              read: true,
              update: true,
            },
            blocks2: {
              blocks: {
                myBlock: {
                  fields: {
                    art: {
                      read: true,
                      update: true,
                    },
                    id: {
                      read: true,
                      update: true,
                    },
                    blockName: {
                      read: true,
                      update: true,
                    },
                  },
                  read: true,
                  update: true,
                },
              },
              read: true,
              update: true,
            },
          },
          read: true,
          update: true,
        },
        rt3: {
          read: true,
          update: true,
        },
        blocks3: {
          blocks: {
            myBlock: {
              fields: {
                art: {
                  read: true,
                  update: true,
                },
                id: {
                  read: true,
                  update: true,
                },
                blockName: {
                  read: true,
                  update: true,
                },
              },
              read: true,
              update: true,
            },
          },
          read: true,
          update: true,
        },
        array: {
          fields: {
            art: {
              read: true,
              update: true,
            },
            id: {
              read: true,
              update: true,
            },
          },
          read: true,
          update: true,
        },
        arrayWithAccessFalse: {
          fields: {
            art: {
              read: true,
            },
            id: {
              read: true,
            },
          },
          read: true,
        },
        blocks: {
          blocks: {
            myBlock: {
              fields: {
                art: {
                  read: true,
                  update: true,
                },
                id: {
                  read: true,
                  update: true,
                },
                blockName: {
                  read: true,
                  update: true,
                },
              },
              read: true,
              update: true,
            },
          },
          read: true,
          update: true,
        },
        updatedAt: {
          read: true,
          update: true,
        },
        createdAt: {
          read: true,
          update: true,
        },
      },
      read: true,
      update: true,
      delete: true,
    })
  })

  it('ensure complex permissions are sanitized correctly 2', () => {
    // This tests a bug where the sanitizePermissions function would previously not correctly sanitize
    const permissions: Partial<CollectionPermission> = {
      fields: {
        GR: {
          create: {
            permission: true,
          },
          fields: {
            rt: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            aaa: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        tab1: {
          fields: {
            rt2: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            blocks2: {
              create: {
                permission: true,
              },
              blocks: {
                myBlock: {
                  fields: {
                    art: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    id: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    blockName: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                  },
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        rt3: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        arrayWithAccessFalse: {
          create: {
            permission: false,
          },
          fields: {
            art: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: false,
              },
            },
            id: {
              create: {
                permission: false,
              },
              read: {
                permission: true,
              },
              update: {
                permission: false,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: false,
          },
        },
        blocks: {
          create: {
            permission: true,
          },
          blocks: {
            myBlock: {
              fields: {
                art: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        updatedAt: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        createdAt: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
      create: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: true,
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions as CollectionPermission,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: {
        GR: true,
        tab1: true,
        rt3: true,
        arrayWithAccessFalse: {
          fields: {
            art: {
              read: true,
            },
            id: {
              read: true,
            },
          },
          read: true,
        },
        blocks: true,
        updatedAt: true,
        createdAt: true,
      },
      create: true,
      read: true,
      update: true,
      delete: true,
    })
  })

  it('ensure complex permissions are sanitized correctly 3', () => {
    // This tests a bug where the sanitizePermissions function would previously not correctly sanitize
    const permissions: Partial<CollectionPermission> = {
      fields: {
        GR: {
          create: {
            permission: true,
          },
          fields: {
            rt: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            aaa: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        tab1: {
          fields: {
            rt2: {
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
            blocks2: {
              create: {
                permission: true,
              },
              blocks: {
                myBlock: {
                  fields: {
                    art: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    id: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                    blockName: {
                      create: {
                        permission: true,
                      },
                      read: {
                        permission: true,
                      },
                      update: {
                        permission: true,
                      },
                    },
                  },
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        rt3: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        blocks: {
          create: {
            permission: true,
          },
          blocks: {
            myBlock: {
              fields: {
                art: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                id: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
                blockName: {
                  create: {
                    permission: true,
                  },
                  read: {
                    permission: true,
                  },
                  update: {
                    permission: true,
                  },
                },
              },
              create: {
                permission: true,
              },
              read: {
                permission: true,
              },
              update: {
                permission: true,
              },
            },
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        updatedAt: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
        createdAt: {
          create: {
            permission: true,
          },
          read: {
            permission: true,
          },
          update: {
            permission: true,
          },
        },
      },
      create: {
        permission: true,
      },
      read: {
        permission: true,
      },
      update: {
        permission: true,
      },
      delete: {
        permission: true,
      },
    }

    const sanitizedPermissions = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        test: permissions as CollectionPermission,
      },
    })
    expect(sanitizedPermissions.collections?.test).toStrictEqual({
      fields: true,
      create: true,
      read: true,
      update: true,
      delete: true,
    })
  })
})

describe('sanitizePermissions', () => {
  it('should sanitize shared block nodes independently', () => {
    const block = {
      create: { permission: false },
      read: { permission: true },
      update: { permission: false },
      fields: {
        title: {
          create: { permission: false },
          read: { permission: false },
          update: { permission: true },
        },
      },
    }
    const entity = {
      create: { permission: false },
      delete: { permission: false },
      read: { permission: true },
      update: { permission: false },
      fields: {
        layout: {
          create: { permission: false },
          read: { permission: true },
          update: { permission: false },
          blocks: { article: block },
        },
      },
    }
    const permissions: Permissions = {
      canAccessAdmin: true,
      collections: { first: entity, second: entity },
      globals: { settings: entity },
    }
    const expectedEntity = {
      read: true,
      fields: {
        layout: {
          read: true,
          blocks: { article: { read: true, fields: { title: { update: true } } } },
        },
      },
    }
    const sanitized = sanitizePermissions(permissions)

    expect(sanitized).toEqual({
      canAccessAdmin: true,
      collections: { first: expectedEntity, second: expectedEntity },
      globals: { settings: expectedEntity },
    })
    expect(sanitizePermissions(permissions)).toEqual(sanitized)
  })

  it('should not mutate where objects returned by access functions', () => {
    // Access functions may return a shared constant; cleanup of the sanitized
    // output must not rewrite it, or later requests would see the cleaned copy.
    const nobody = { id: { in: [] as number[] } }
    const orClause = { or: [{ x: { equals: null } }, { y: { equals: 1 } }] }

    const sanitized = sanitizePermissions({
      canAccessAdmin: true,
      collections: {
        first: {
          read: { permission: true, where: nobody },
          update: { permission: true, where: orClause },
        },
      },
    })

    expect(nobody).toEqual({ id: { in: [] } })
    expect(orClause).toEqual({ or: [{ x: { equals: null } }, { y: { equals: 1 } }] })
    expect(sanitized.collections?.first?.update).toEqual({
      permission: true,
      where: { or: [null, { y: { equals: 1 } }] },
    })
  })

  it('should return nothing for unauthenticated user', () => {
    const permissions: Permissions = {
      canAccessAdmin: false,
      collections: {
        preferencesCollectionSlug: {
          fields: {
            user: {
              create: {
                permission: false,
              },
              read: {
                permission: false,
              },
              update: {
                permission: false,
              },
            },
          },
          create: {
            permission: false,
          },
          read: {
            permission: false,
          },
          update: {
            permission: false,
          },
          delete: {
            permission: false,
          },
        },
      },
      globals: {
        menu: {
          fields: {
            globalText: {
              create: {
                permission: false,
              },
              read: {
                permission: false,
              },
              update: {
                permission: false,
              },
            },
          },
          read: {
            permission: false,
          },
          update: {
            permission: false,
          },
        },
      },
    }

    const sanitizedPermissions = sanitizePermissions(permissions)

    expect(sanitizedPermissions).toStrictEqual({})
  })
})
