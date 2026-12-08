import * as migration_20261208_171244_initial from './20261208_171244_initial'

export const migrations = [
  {
    up: migration_20261208_171244_initial.up,
    down: migration_20261208_171244_initial.down,
    name: '20261208_171244_initial',
  },
]
