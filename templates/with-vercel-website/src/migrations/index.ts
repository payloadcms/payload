import * as migration_20261208_172022_initial from './20261208_172022_initial'

export const migrations = [
  {
    up: migration_20261208_172022_initial.up,
    down: migration_20261208_172022_initial.down,
    name: '20261208_172022_initial',
  },
]
