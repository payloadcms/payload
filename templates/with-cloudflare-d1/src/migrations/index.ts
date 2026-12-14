import * as migration_20250929_111647 from './20250929_111647'
import * as migration_20261214_113405_row_ids from './20261214_113405_row_ids'
import * as migration_20261214_113415_v4_schema from './20261214_113415_v4_schema'

export const migrations = [
  {
    up: migration_20250929_111647.up,
    down: migration_20250929_111647.down,
    name: '20250929_111647',
  },
  {
    up: migration_20261214_113405_row_ids.up,
    down: migration_20261214_113405_row_ids.down,
    name: '20261214_113405_row_ids',
  },
  {
    up: migration_20261214_113415_v4_schema.up,
    down: migration_20261214_113415_v4_schema.down,
    name: '20261214_113415_v4_schema',
  },
]
