import { describe, it, expect } from 'vitest'
import type { FalhaIntegracao } from '../entities/integracao-resultado.js'
import {
  ArtigoInvalidoError,
  CODIGOS_FALHA,
  CODIGO_ARTIGO_PAI_FALHOU,
  CODIGO_ERRO_DESCONHECIDO,
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
  DomainError,
  InvalidProductError,
  PayloadInvalidoError,
  PrecoInvalidoError,
  ProductNotFoundError,
  SkuInvalidoError,
} from './domain.errors.js'

describe('erros de domínio', () => {
  it('ProductNotFoundError carrega o id e um code estável', () => {
    const error = new ProductNotFoundError('42')

    expect(error).toBeInstanceOf(DomainError)
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('PRODUCT_NOT_FOUND')
    expect(error.productId).toBe('42')
    expect(error.message).toBe('Produto 42 não encontrado')
    expect(error.name).toBe('ProductNotFoundError')
  })

  it('InvalidProductError preserva a mensagem recebida', () => {
    const error = new InvalidProductError('price deve ser maior que zero')

    expect(error.code).toBe('INVALID_PRODUCT')
    expect(error.message).toBe('price deve ser maior que zero')
    expect(error.name).toBe('InvalidProductError')
  })

  it('nenhum erro de domínio expõe statusCode — HTTP é decidido na borda', () => {
    for (const error of [
      new ProductNotFoundError('1'),
      new InvalidProductError('x'),
      new ArtigoInvalidoError('x', 'SKU-1'),
      new SkuInvalidoError('x', 'SKU-1-M', 'SKU-1'),
      new PrecoInvalidoError('x', '1:SKU-1:_'),
      new PayloadInvalidoError([]),
      new CoreIndisponivelError('x'),
      new CoreRejeitouIntegracaoError('x'),
    ]) {
      expect(error).not.toHaveProperty('statusCode')
    }
  })
})

describe('erros de integração', () => {
  it('ArtigoInvalidoError carrega a chave do item', () => {
    const error = new ArtigoInvalidoError('Ncm inválido', 'SKU-001')

    expect(error).toBeInstanceOf(DomainError)
    expect(error.code).toBe('ARTIGO_INVALIDO')
    expect(error.chave).toBe('SKU-001')
    expect(error.name).toBe('ArtigoInvalidoError')
  })

  it('SkuInvalidoError carrega a chave e o artigo pai', () => {
    const error = new SkuInvalidoError('EAN inválido', 'SKU-1-M', 'SKU-1')

    expect(error.code).toBe('SKU_INVALIDO')
    expect(error.chave).toBe('SKU-1-M')
    expect(error.artigoSku).toBe('SKU-1')
  })

  it('PrecoInvalidoError carrega a chave composta', () => {
    const error = new PrecoInvalidoError('Vigencia inválida', '1:SKU-1:_')

    expect(error.code).toBe('PRECO_INVALIDO')
    expect(error.chave).toBe('1:SKU-1:_')
  })

  it('PayloadInvalidoError carrega todas as falhas e conta na mensagem', () => {
    const falhas: FalhaIntegracao[] = [
      { tipo: 'ARTIGO', chave: 'A', code: 'ARTIGO_INVALIDO', mensagem: 'x' },
      { tipo: 'SKU', chave: 'B', code: 'SKU_INVALIDO', mensagem: 'y' },
    ]
    const error = new PayloadInvalidoError(falhas)

    expect(error.code).toBe('PAYLOAD_INVALIDO')
    expect(error.falhas).toHaveLength(2)
    expect(error.message).toBe('Payload inválido: 2 itens rejeitados na validação')
  })

  it('PayloadInvalidoError singulariza a mensagem com um item', () => {
    const error = new PayloadInvalidoError([
      { tipo: 'ARTIGO', chave: 'A', code: 'ARTIGO_INVALIDO', mensagem: 'x' },
    ])

    expect(error.message).toBe('Payload inválido: 1 item rejeitados na validação')
  })

  it('CoreIndisponivelError propaga o Retry-After quando existe', () => {
    expect(new CoreIndisponivelError('429', 5).retryAfterSegundos).toBe(5)
    expect(new CoreIndisponivelError('500').retryAfterSegundos).toBeUndefined()
  })

  it('CoreRejeitouIntegracaoError tem code próprio, distinto de indisponível', () => {
    expect(new CoreRejeitouIntegracaoError('422').code).toBe(
      'CORE_REJEITOU_INTEGRACAO'
    )
    expect(new CoreIndisponivelError('500').code).toBe('CORE_INDISPONIVEL')
  })
})

describe('CODIGOS_FALHA', () => {
  it('cobre o code de todo erro de integração lançável', () => {
    const lancaveis = [
      new ArtigoInvalidoError('x', 'a'),
      new SkuInvalidoError('x', 'a', 'b'),
      new PrecoInvalidoError('x', 'a'),
      new PayloadInvalidoError([]),
      new CoreIndisponivelError('x'),
      new CoreRejeitouIntegracaoError('x'),
    ]

    for (const error of lancaveis) {
      expect(CODIGOS_FALHA).toContain(error.code)
    }
  })

  it('inclui os dois códigos que não vêm de erro lançado', () => {
    expect(CODIGOS_FALHA).toContain(CODIGO_ARTIGO_PAI_FALHOU)
    expect(CODIGOS_FALHA).toContain(CODIGO_ERRO_DESCONHECIDO)
  })

  it('não tem código repetido', () => {
    expect(new Set(CODIGOS_FALHA).size).toBe(CODIGOS_FALHA.length)
  })
})
