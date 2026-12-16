import * as migration_20261216_184222_initial from './20261216_184222_initial'

export const migrations = [
  {
    up: migration_20261216_184222_initial.up,
    down: migration_20261216_184222_initial.down,
    name: '20261216_184222_initial',
  },
]
