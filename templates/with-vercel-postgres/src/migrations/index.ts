import * as migration_20261208_171214_initial from './20261208_171214_initial'

export const migrations = [
  {
    up: migration_20261208_171214_initial.up,
    down: migration_20261208_171214_initial.down,
    name: '20261208_171214_initial',
  },
]
