import * as migration_20261210_200825_initial from './20261210_200825_initial'

export const migrations = [
  {
    up: migration_20261210_200825_initial.up,
    down: migration_20261210_200825_initial.down,
    name: '20261210_200825_initial',
  },
]
