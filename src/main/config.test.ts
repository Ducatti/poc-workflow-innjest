import { describe, expect, it } from 'vitest'
import { ConfigError, lerSementeEstoque, loadConfig } from './config.js'

const MINIMO = {
  CORE_BASE_URL: 'http://core:8080',
  CORE_API_KEY: 'dev-key',
  DATABASE_URL: 'postgres://poc:poc@postgres:5432/poc',
  FISCAL_BASE_URL: 'http://fiscal:8082',
  FISCAL_API_KEY: 'dev-key',
  FISCAL_RETORNO_URL: 'http://app:3000/integracoes/vendas/nota-fiscal',
}

describe('loadConfig', () => {
  it('aplica os defaults quando só as obrigatórias estão presentes', () => {
    const config = loadConfig(MINIMO)

    expect(config.port).toBe(3000)
    expect(config.host).toBe('0.0.0.0')
    expect(config.nodeEnv).toBe('development')
    expect(config.logLevel).toBe('info')
    expect(config.inngest).toMatchObject({
      appId: 'poc-workflow-integracao',
      isDev: true,
      baseUrl: 'http://localhost:8288',
      servePath: '/api/inngest',
    })
    expect(config.core.timeoutMs).toBe(10_000)
    expect(config.callback.timeoutMs).toBe(10_000)
    expect(config.emissorFiscal.timeoutMs).toBe(10_000)
    expect(config.venda.prazoNotaFiscal).toBe('15m')
    expect(config.database.sementeEstoque).toEqual([])
  })

  it('lista todas as obrigatórias ausentes numa única mensagem', () => {
    expect(() => loadConfig({})).toThrow(ConfigError)

    try {
      loadConfig({})
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError)
      expect((error as ConfigError).faltantes).toEqual([
        'CORE_BASE_URL',
        'CORE_API_KEY',
        'DATABASE_URL',
        'FISCAL_BASE_URL',
        'FISCAL_API_KEY',
        'FISCAL_RETORNO_URL',
      ])
      expect((error as ConfigError).message).toContain('DATABASE_URL')
    }
  })

  it('trata string vazia como ausente', () => {
    expect(() => loadConfig({ ...MINIMO, CORE_API_KEY: '   ' })).toThrow(
      ConfigError
    )
  })

  it('exige as chaves do Inngest quando INNGEST_DEV=0', () => {
    try {
      loadConfig({ ...MINIMO, INNGEST_DEV: '0' })
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as ConfigError).faltantes).toEqual([
        'INNGEST_EVENT_KEY',
        'INNGEST_SIGNING_KEY',
      ])
    }
  })

  it('aceita modo cloud quando as chaves estão presentes', () => {
    const config = loadConfig({
      ...MINIMO,
      INNGEST_DEV: '0',
      INNGEST_EVENT_KEY: 'evt',
      INNGEST_SIGNING_KEY: 'signkey',
      INNGEST_BASE_URL: 'https://inn.exemplo.com',
    })

    expect(config.inngest.isDev).toBe(false)
    expect(config.inngest.eventKey).toBe('evt')
    expect(config.inngest.signingKey).toBe('signkey')
  })

  it.each([
    ['0', false],
    ['false', false],
    ['no', false],
    ['FALSE', false],
    ['1', true],
    ['true', true],
  ])('interpreta INNGEST_DEV=%s como isDev=%s', (bruto, esperado) => {
    const config = loadConfig({
      ...MINIMO,
      INNGEST_DEV: bruto,
      INNGEST_EVENT_KEY: 'evt',
      INNGEST_SIGNING_KEY: 'signkey',
    })

    expect(config.inngest.isDev).toBe(esperado)
  })

  it('remove a barra final do CORE_BASE_URL', () => {
    const config = loadConfig({ ...MINIMO, CORE_BASE_URL: 'http://core:8080//' })

    expect(config.core.baseUrl).toBe('http://core:8080')
  })

  it.each(['0', '-1', 'abc', '1.5'])('rejeita PORT=%s', bruto => {
    expect(() => loadConfig({ ...MINIMO, PORT: bruto })).toThrow(
      /PORT deve ser um inteiro positivo/
    )
  })

  it('rejeita CORE_TIMEOUT_MS não numérico', () => {
    expect(() => loadConfig({ ...MINIMO, CORE_TIMEOUT_MS: 'dez' })).toThrow(
      /CORE_TIMEOUT_MS deve ser um inteiro positivo/
    )
  })

  it('devolve config congelada', () => {
    const config = loadConfig(MINIMO)

    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.isFrozen(config.inngest)).toBe(true)
    expect(Object.isFrozen(config.emissorFiscal)).toBe(true)
  })

  it('remove a barra final do FISCAL_BASE_URL', () => {
    const config = loadConfig({ ...MINIMO, FISCAL_BASE_URL: 'http://f:8082/' })

    expect(config.emissorFiscal.baseUrl).toBe('http://f:8082')
  })

  it('VENDA_PRAZO_NOTA é env para a demo do timeout caber num café', () => {
    const config = loadConfig({ ...MINIMO, VENDA_PRAZO_NOTA: '30s' })

    expect(config.venda.prazoNotaFiscal).toBe('30s')
  })
})

describe('lerSementeEstoque', () => {
  it('interpreta a lista `sku:quantidade`', () => {
    expect(lerSementeEstoque('SKU-A:50, SKU-B:10')).toEqual([
      { sku: 'SKU-A', quantidade: 50 },
      { sku: 'SKU-B', quantidade: 10 },
    ])
  })

  it('vazio é lista vazia — a variável é opcional', () => {
    expect(lerSementeEstoque('')).toEqual([])
    expect(lerSementeEstoque('  ,  ')).toEqual([])
  })

  it.each(['SKU-A', 'SKU-A:abc', ':10', 'SKU-A:-1'])(
    'derruba o boot em "%s" em vez de semear pela metade',
    bruto => {
      // Um seed que "não pegou" viraria SKU_SEM_ESTOQUE na primeira venda, com o
      // sintoma a três camadas de distância da causa.
      expect(() => lerSementeEstoque(bruto)).toThrow(/ESTOQUE_SEED inválido/)
    }
  )
})
