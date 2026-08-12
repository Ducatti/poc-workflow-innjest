import { describe, expect, it, vi } from 'vitest'
import type { DatabaseProbe } from '../ports/database-probe.js'
import { createDatabaseProbeStub, createLoggerSpy } from '../../test/fakes.js'
import { VerificarProntidaoUseCase } from './verificar-prontidao.usecase.js'

describe('VerificarProntidaoUseCase', () => {
  it('está pronto quando o banco responde', async () => {
    const useCase = new VerificarProntidaoUseCase(
      createDatabaseProbeStub(true),
      createLoggerSpy()
    )

    await expect(useCase.execute()).resolves.toEqual({
      pronto: true,
      checks: { postgres: 'up' },
    })
  })

  it('não está pronto quando o banco não responde', async () => {
    const logger = createLoggerSpy()
    const useCase = new VerificarProntidaoUseCase(
      createDatabaseProbeStub(false),
      logger
    )

    await expect(useCase.execute()).resolves.toEqual({
      pronto: false,
      checks: { postgres: 'down' },
    })
    expect(logger.warn).toHaveBeenCalledWith('Readiness: postgres não respondeu')
  })

  it('propaga a rejeição do probe — o contrato do port é não lançar', async () => {
    // Guarda contra um adaptador que esqueça de capturar: se isto virar 500 em
    // produção, o teste explica onde consertar (no adaptador, não aqui).
    const probe: DatabaseProbe = {
      ping: vi.fn(async () => {
        throw new Error('pool fechado')
      }),
    }
    const useCase = new VerificarProntidaoUseCase(probe, createLoggerSpy())

    await expect(useCase.execute()).rejects.toThrow('pool fechado')
  })
})
