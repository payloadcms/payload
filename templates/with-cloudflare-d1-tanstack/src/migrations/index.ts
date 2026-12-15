import * as migration_20261201_105105_initial from './20261201_105105_initial'

export const migrations = [
  {
    up: migration_20261201_105105_initial.up,
    down: migration_20261201_105105_initial.down,
    name: '20261201_105105_initial',
  },
]
