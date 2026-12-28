import { type Logger, pino } from 'pino'
import { build, type PinoPretty, type PrettyOptions } from 'pino-pretty'

import type { Config } from '../config/types.js'

/**
 * Payload internal logger. Uses Pino.
 * This allows you to bring your own logger instance and let payload use it
 */
export type PayloadLogger = Logger

const prettyOptions: PrettyOptions = {
  colorize: true,
  ignore: 'pid,hostname',
  translateTime: 'SYS:HH:MM:ss',
}

export const prettySyncLoggerDestination: PinoPretty.PrettyStream = build({
  ...prettyOptions,
  destination: 1, // stdout
  sync: true,
})

export const defaultLoggerOptions: PinoPretty.PrettyStream = build(prettyOptions)

export const getLogger = (name = 'payload', logger?: Config['logger']): PayloadLogger => {
  // Logging can be disabled globally via the DISABLE_LOGGING environment variable
  const enabled = process.env.DISABLE_LOGGING !== 'true'

  if (!logger) {
    return pino({ enabled }, defaultLoggerOptions)
  }

  // Synchronous logger used by bin scripts
  if (logger === 'sync') {
    return pino({ enabled }, prettySyncLoggerDestination)
  }

  // Check if logger is an object
  if ('options' in logger) {
    const { destination, options } = logger

    if (!options.name) {
      options.name = name
    }

    options.enabled ??= enabled

    return pino(options, destination)
  }
  return logger
}
