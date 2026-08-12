import { describe, expect, it } from 'vitest'
import { createLoggerSpy } from '../../../test/fakes.js'
import { logarFalhaDeWorkflow } from './on-failure.js'

describe('logarFalhaDeWorkflow', () => {
  it('RF-24: registra log de erro com runId e requestId correlacionáveis', () => {
    const logger = createLoggerSpy()

    logarFalhaDeWorkflow(logger, 'Workflow falhou')({
      event: {
        data: {
          run_id: '01J8ZQXK3MWZ9V7T2R5Y8N4P6C',
          event: { data: { requestId: 'req-1' } },
        },
      },
      error: new Error('CORE_INDISPONIVEL: 500 falha simulada'),
    })

    expect(logger.error).toHaveBeenCalledWith('Workflow falhou', {
      runId: '01J8ZQXK3MWZ9V7T2R5Y8N4P6C',
      requestId: 'req-1',
      err: 'CORE_INDISPONIVEL: 500 falha simulada',
    })
  })

  it('tolera evento original ausente sem lançar', () => {
    const logger = createLoggerSpy()

    expect(() =>
      logarFalhaDeWorkflow(logger, 'Workflow falhou')({
        event: { data: { run_id: 'run-1' } },
        error: new Error('boom'),
      })
    ).not.toThrow()

    expect(logger.error).toHaveBeenCalledWith('Workflow falhou', {
      runId: 'run-1',
      requestId: undefined,
      err: 'boom',
    })
  })
})
