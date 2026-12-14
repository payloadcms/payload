import * as migration_20261210_204523_initial from './20261210_204523_initial'

export const migrations = [
  {
    up: migration_20261210_204523_initial.up,
    down: migration_20261210_204523_initial.down,
    name: '20261210_204523_initial',
  },
]
