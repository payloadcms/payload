import * as migration_20261210_200806_initial from './20261210_200806_initial'

export const migrations = [
  {
    up: migration_20261210_200806_initial.up,
    down: migration_20261210_200806_initial.down,
    name: '20261210_200806_initial',
  },
]
