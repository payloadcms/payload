import * as migration_20261217_150542_initial from './20261217_150542_initial'

export const migrations = [
  {
    up: migration_20261217_150542_initial.up,
    down: migration_20261217_150542_initial.down,
    name: '20261217_150542_initial',
  },
]
