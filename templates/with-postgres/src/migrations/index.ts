import * as migration_20261208_172041_initial from './20261208_172041_initial'

export const migrations = [
  {
    up: migration_20261208_172041_initial.up,
    down: migration_20261208_172041_initial.down,
    name: '20261208_172041_initial',
  },
]
