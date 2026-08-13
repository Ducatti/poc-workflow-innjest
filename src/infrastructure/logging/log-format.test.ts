import { describe, it, expect, vi } from 'vitest'
import pino from 'pino'
import { formatarInstante, opcoesDeLog, rotuloDeNivel } from './log-format.js'

describe('formatarInstante', () => {
  it('formata como yyyy-MM-dd HH:mm:ss.SSS', () => {
    // Construtor com componentes = hora local, então a asserção não depende do
    // fuso de quem roda o teste.
    const data = new Date(2026, 7, 13, 9, 5, 3, 7)

    expect(formatarInstante(data)).toBe('2026-08-13 09:05:03.007')
  })

  it('usa 24 horas, para 13h não virar 01h', () => {
    expect(formatarInstante(new Date(2026, 11, 1, 13, 0, 0, 0))).toBe(
      '2026-12-01 13:00:00.000'
    )
  })

  it('preenche milissegundo com três casas', () => {
    expect(formatarInstante(new Date(2026, 0, 2, 3, 4, 5, 60))).toBe(
      '2026-01-02 03:04:05.060'
    )
  })
})

describe('rotuloDeNivel', () => {
  it.each([
    ['trace', 'TRACE'],
    ['debug', 'DEBUG'],
    ['info', 'INFO'],
    ['error', 'ERROR'],
    ['fatal', 'FATAL'],
  ])('%s vira %s', (rotulo, esperado) => {
    expect(rotuloDeNivel(rotulo)).toBe(esperado)
  })

  it('warn vira WARNING, e não WARN', () => {
    expect(rotuloDeNivel('warn')).toBe('WARNING')
  })
})

describe('opcoesDeLog', () => {
  /** Roda um pino de verdade contra as opções e devolve a linha já parseada. */
  function emitir(
    escrever: (log: pino.Logger) => void,
    nivel = 'debug'
  ): Record<string, unknown> {
    const linhas: string[] = []
    const log = pino(opcoesDeLog(nivel), {
      write: (linha: string) => linhas.push(linha),
    })

    escrever(log)

    return JSON.parse(linhas[0] ?? '{}') as Record<string, unknown>
  }

  it.each([
    ['debug', 'DEBUG'],
    ['info', 'INFO'],
    ['warn', 'WARNING'],
    ['error', 'ERROR'],
  ] as const)('%s sai como %s, não como número', (metodo, esperado) => {
    expect(emitir(log => log[metodo]('oi')).level).toBe(esperado)
  })

  it('time sai no formato pedido, não em epoch', () => {
    expect(emitir(log => log.info('oi')).time).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/
    )
  })

  it('preserva msg e os campos de contexto', () => {
    const registro = emitir(log => log.info({ vendaId: 'V-1' }, 'venda paga'))

    expect(registro).toMatchObject({ msg: 'venda paga', vendaId: 'V-1' })
  })

  it('respeita o nível recebido', () => {
    const linhas: string[] = []
    const log = pino(opcoesDeLog('warn'), {
      write: (linha: string) => linhas.push(linha),
    })

    log.info('não deveria sair')
    log.warn('deveria sair')

    expect(linhas).toHaveLength(1)
  })

  it('cai no LOG_LEVEL do ambiente quando não recebe nível', () => {
    vi.stubEnv('LOG_LEVEL', 'trace')
    expect(opcoesDeLog().level).toBe('trace')
    vi.unstubAllEnvs()
  })

  it('cai em "info" quando não há LOG_LEVEL', () => {
    vi.stubEnv('LOG_LEVEL', undefined)
    expect(opcoesDeLog().level).toBe('info')
    vi.unstubAllEnvs()
  })
})
