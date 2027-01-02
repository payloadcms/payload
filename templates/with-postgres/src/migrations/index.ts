import * as migration_20261216_183112_initial from './20261216_183112_initial'

export const migrations = [
  {
    up: migration_20261216_183112_initial.up,
    down: migration_20261216_183112_initial.down,
    name: '20261216_183112_initial',
  },
]
