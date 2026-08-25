import pino from 'pino'
import type { Logger } from '../../application/ports/logger.js'
import { opcoesDeLog } from './log-format.js'

export class PinoLogger implements Logger {
  readonly #logger: pino.Logger

  /**
   * O nível chega do `config.logLevel` no composition root. O default cai no
   * ambiente para o logger continuar construível sem container — é o que os
   * testes e o `pino.logger.test.ts` fazem.
   */
  constructor(nivel?: string) {
    this.#logger = pino(opcoesDeLog(nivel))
  }

  info(msg: string, data?: Record<string, unknown>): void {
    this.#logger.info(data ?? {}, msg)
  }

  warn(msg: string, data?: Record<string, unknown>): void {
    this.#logger.warn(data ?? {}, msg)
  }

  error(msg: string, data?: Record<string, unknown>): void {
    this.#logger.error(data ?? {}, msg)
  }

  debug(msg: string, data?: Record<string, unknown>): void {
    this.#logger.debug(data ?? {}, msg)
  }
}
