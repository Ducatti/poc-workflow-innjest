import { NonRetriableError, RetryAfterError } from 'inngest'
import { describe, expect, it } from 'vitest'
import {
  ArtigoInvalidoError,
  CallbackIndisponivelError,
  CallbackRejeitadoError,
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
  PayloadInvalidoError,
  PrecoInvalidoError,
  SkuInvalidoError,
} from '../../domain/errors/domain.errors.js'
import { toInngestError } from './error-mapper.js'

describe('toInngestError — não-retentáveis', () => {
  it.each([
    ['PayloadInvalidoError', new PayloadInvalidoError([])],
    ['ArtigoInvalidoError', new ArtigoInvalidoError('Ncm inválido', 'SKU-1')],
    ['SkuInvalidoError', new SkuInvalidoError('EAN inválido', 'S1', 'A1')],
    ['PrecoInvalidoError', new PrecoInvalidoError('PrecoVista', '1:A:_')],
    [
      'CoreRejeitouIntegracaoError',
      new CoreRejeitouIntegracaoError('422 Unprocessable'),
    ],
    ['CallbackRejeitadoError', new CallbackRejeitadoError('404 Not Found')],
  ])('%s vira NonRetriableError', (_nome, erro) => {
    expect(toInngestError(erro)).toBeInstanceOf(NonRetriableError)
  })

  it('preserva o erro original em cause, para o stack não sumir', () => {
    const original = new CoreRejeitouIntegracaoError('422')

    expect(toInngestError(original).cause).toBe(original)
  })

  it('codifica o code na mensagem, para sobreviver à serialização do passo', () => {
    const mapeado = toInngestError(new CoreRejeitouIntegracaoError('422 rejeitado'))

    expect(mapeado.message).toBe('CORE_REJEITOU_INTEGRACAO: 422 rejeitado')
  })
})

describe('toInngestError — retentáveis', () => {
  it('CoreIndisponivelError sem Retry-After vira Error comum, que retenta', () => {
    const mapeado = toInngestError(new CoreIndisponivelError('500 Internal'))

    expect(mapeado).not.toBeInstanceOf(NonRetriableError)
    expect(mapeado).not.toBeInstanceOf(RetryAfterError)
    expect(mapeado.message).toBe('CORE_INDISPONIVEL: 500 Internal')
  })

  it('preserva o nome do erro de domínio, que é o que a UI exibe', () => {
    expect(toInngestError(new CoreIndisponivelError('500')).name).toBe(
      'CoreIndisponivelError'
    )
  })

  it('RF-19: Retry-After vira RetryAfterError com o intervalo do core', () => {
    const mapeado = toInngestError(new CoreIndisponivelError('429', 5))

    expect(mapeado).toBeInstanceOf(RetryAfterError)
    expect(mapeado.message).toBe('CORE_INDISPONIVEL: 429')
  })

  it('Retry-After ausente ou zero não vira RetryAfterError', () => {
    expect(toInngestError(new CoreIndisponivelError('429', 0))).not.toBeInstanceOf(
      RetryAfterError
    )
  })

  it('CallbackIndisponivelError retenta, com código próprio', () => {
    const mapeado = toInngestError(
      new CallbackIndisponivelError('Falha de conexão com https://cliente/hooks')
    )

    expect(mapeado).not.toBeInstanceOf(NonRetriableError)
    expect(mapeado.message).toBe(
      'CALLBACK_INDISPONIVEL: Falha de conexão com https://cliente/hooks'
    )
    expect(mapeado.name).toBe('CallbackIndisponivelError')
  })

  it('a política de Retry-After vale para qualquer indisponibilidade', () => {
    expect(
      toInngestError(new CallbackIndisponivelError('429', 5))
    ).toBeInstanceOf(RetryAfterError)
  })
})

describe('toInngestError — não-domínio', () => {
  it('erro inesperado passa direto e retenta — engolir esconderia bug', () => {
    const erro = new TypeError('fetch explodiu')

    expect(toInngestError(erro)).toBe(erro)
  })

  it('valor lançado que não é Error vira Error com o texto', () => {
    const mapeado = toInngestError('string solta')

    expect(mapeado).toBeInstanceOf(Error)
    expect(mapeado.message).toBe('string solta')
  })
})
