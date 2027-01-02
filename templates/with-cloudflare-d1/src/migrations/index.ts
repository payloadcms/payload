import * as migration_20261211_185001_initial from './20261211_185001_initial'

export const migrations = [
  {
    up: migration_20261211_185001_initial.up,
    down: migration_20261211_185001_initial.down,
    name: '20261211_185001_initial',
  },
]
