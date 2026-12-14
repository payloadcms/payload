import * as migration_20261210_204541_initial from './20261210_204541_initial'

export const migrations = [
  {
    up: migration_20261210_204541_initial.up,
    down: migration_20261210_204541_initial.down,
    name: '20261210_204541_initial',
  },
]
