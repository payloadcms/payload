import * as migration_20261216_183050_initial from './20261216_183050_initial'

export const migrations = [
  {
    up: migration_20261216_183050_initial.up,
    down: migration_20261216_183050_initial.down,
    name: '20261216_183050_initial',
  },
]
