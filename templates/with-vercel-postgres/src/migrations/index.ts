import * as migration_20261216_183026_initial from './20261216_183026_initial'

export const migrations = [
  {
    up: migration_20261216_183026_initial.up,
    down: migration_20261216_183026_initial.down,
    name: '20261216_183026_initial',
  },
]
