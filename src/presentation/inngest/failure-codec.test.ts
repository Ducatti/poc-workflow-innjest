import { describe, expect, it } from 'vitest'
import {
  CODIGOS_FALHA,
  CoreIndisponivelError,
} from '../../domain/errors/domain.errors.js'
import { decodeFailure, encodeFailure } from './failure-codec.js'

describe('encodeFailure / decodeFailure', () => {
  it.each(CODIGOS_FALHA)('faz round-trip do código %s', code => {
    const falha = { code, mensagem: 'detalhe da falha' }

    expect(decodeFailure(new Error(encodeFailure(falha)))).toEqual(falha)
  })

  it('sai legível — é a mensagem que aparece na UI do Inngest', () => {
    expect(
      encodeFailure({ code: 'CORE_INDISPONIVEL', mensagem: '500 falha simulada' })
    ).toBe('CORE_INDISPONIVEL: 500 falha simulada')
  })

  it('preserva mensagem multilinha', () => {
    const mensagem = '422 Unprocessable\n{"erro":"campo x"}\nfim'

    expect(
      decodeFailure(new Error(encodeFailure({ code: 'SKU_INVALIDO', mensagem })))
    ).toEqual({ code: 'SKU_INVALIDO', mensagem })
  })

  it('preserva mensagem com dois-pontos no meio', () => {
    const mensagem = 'GET http://core:8080/x: recusado'

    expect(
      decodeFailure(
        new Error(encodeFailure({ code: 'CORE_INDISPONIVEL', mensagem }))
      )
    ).toEqual({ code: 'CORE_INDISPONIVEL', mensagem })
  })

  it('mensagem vazia continua decodificável', () => {
    expect(
      decodeFailure(new Error(encodeFailure({ code: 'SKU_INVALIDO', mensagem: '' })))
    ).toEqual({ code: 'SKU_INVALIDO', mensagem: '' })
  })
})

describe('decodeFailure — entradas que não vieram do codec', () => {
  it('mensagem sem prefixo cai em ERRO_DESCONHECIDO, preservando o texto', () => {
    expect(decodeFailure(new Error('socket hang up'))).toEqual({
      code: 'ERRO_DESCONHECIDO',
      mensagem: 'socket hang up',
    })
  })

  it('código fora da lista conhecida não é aceito', () => {
    // Guarda contra código novo esquecido em CODIGOS_FALHA: aparece como
    // desconhecido no relatório, em vez de passar batido.
    expect(decodeFailure(new Error('CODIGO_NOVO: detalhe'))).toEqual({
      code: 'ERRO_DESCONHECIDO',
      mensagem: 'CODIGO_NOVO: detalhe',
    })
  })

  it('prefixo minúsculo não é confundido com código', () => {
    expect(decodeFailure(new Error('erro: algo')).code).toBe('ERRO_DESCONHECIDO')
  })

  it('lê StepError serializado — objeto pelado com message', () => {
    // É a forma que atravessa a fronteira do passo depois de um replay.
    const serializado = {
      name: 'CoreIndisponivelError',
      message: 'CORE_INDISPONIVEL: 500 falha simulada',
      stack: 'irrelevante',
    }

    expect(decodeFailure(serializado)).toEqual({
      code: 'CORE_INDISPONIVEL',
      mensagem: '500 falha simulada',
    })
  })

  it.each([undefined, null, 42, 'texto solto', { sem: 'message' }])(
    'nunca lança, mesmo com %o',
    entrada => {
      expect(() => decodeFailure(entrada)).not.toThrow()
      expect(decodeFailure(entrada).code).toBe('ERRO_DESCONHECIDO')
    }
  )

  it('objeto com message não-string cai no fallback', () => {
    expect(decodeFailure({ message: 42 }).code).toBe('ERRO_DESCONHECIDO')
  })

  it('recupera o código de um erro de domínio codificado', () => {
    const erro = new CoreIndisponivelError('503 Service Unavailable')

    expect(
      decodeFailure(new Error(encodeFailure({ code: erro.code, mensagem: erro.message })))
    ).toEqual({ code: 'CORE_INDISPONIVEL', mensagem: '503 Service Unavailable' })
  })
})
