import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from './config.js'

const MINIMO = {
  CORE_BASE_URL: 'http://core:8080',
  CORE_API_KEY: 'dev-key',
  DATABASE_URL: 'postgres://poc:poc@postgres:5432/poc',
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
  })
})
