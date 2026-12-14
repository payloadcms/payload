import * as migration_20261210_200842_initial from './20261210_200842_initial'

export const migrations = [
  {
    up: migration_20261210_200842_initial.up,
    down: migration_20261210_200842_initial.down,
    name: '20261210_200842_initial',
  },
]
