import { describe, expect, it } from 'vitest'
import {
  criarRelatorioFalhas,
  criarResultado,
  houveFalha,
  statusDe,
  type FalhaIntegracao,
} from './integracao-resultado.js'

const FALHA: FalhaIntegracao = {
  tipo: 'SKU',
  chave: 'FAIL-001-PRETO-M',
  artigoSku: 'SKU-001',
  code: 'CORE_INDISPONIVEL',
  mensagem: '500 Internal Server Error',
}

describe('criarResultado', () => {
  it('congela o resultado e a lista de falhas', () => {
    const resultado = criarResultado({
      tipo: 'ARTIGO_SKU',
      recebidos: 4,
      integrados: 3,
      falhas: [FALHA],
    })

    expect(Object.isFrozen(resultado)).toBe(true)
    expect(Object.isFrozen(resultado.falhas)).toBe(true)
  })

  it('copia a lista, para o chamador não mutar o resultado depois', () => {
    const falhas: FalhaIntegracao[] = [FALHA]
    const resultado = criarResultado({
      tipo: 'PRECO',
      recebidos: 1,
      integrados: 0,
      falhas,
    })

    falhas.push({ ...FALHA, chave: 'outra' })

    expect(resultado.falhas).toHaveLength(1)
  })
})

describe('houveFalha', () => {
  it.each([
    [[], false],
    [[FALHA], true],
  ])('com %i falhas devolve %s', (falhas, esperado) => {
    const resultado = criarResultado({
      tipo: 'ARTIGO_SKU',
      recebidos: 2,
      integrados: 1,
      falhas: falhas as FalhaIntegracao[],
    })

    expect(houveFalha(resultado)).toBe(esperado)
  })
})

describe('statusDe', () => {
  it('é FALHA quando nada entrou', () => {
    const resultado = criarResultado({
      tipo: 'ARTIGO_SKU',
      recebidos: 4,
      integrados: 0,
      falhas: [FALHA],
    })

    expect(statusDe(resultado)).toBe('FALHA')
  })

  it('é PARCIAL quando houve sucesso e falha no mesmo lote', () => {
    const resultado = criarResultado({
      tipo: 'ARTIGO_SKU',
      recebidos: 4,
      integrados: 3,
      falhas: [FALHA],
    })

    expect(statusDe(resultado)).toBe('PARCIAL')
  })
})

describe('criarRelatorioFalhas', () => {
  it('monta o corpo do callback conforme o contrato', () => {
    const relatorio = criarRelatorioFalhas({
      resultado: criarResultado({
        tipo: 'ARTIGO_SKU',
        recebidos: 4,
        integrados: 3,
        falhas: [FALHA],
      }),
      requestId: 'req-1',
      runId: 'run-1',
      ocorridoEm: '2026-08-07T14:32:10.482Z',
    })

    expect(relatorio).toEqual({
      requestId: 'req-1',
      runId: 'run-1',
      tipo: 'ARTIGO_SKU',
      status: 'PARCIAL',
      recebidos: 4,
      integrados: 3,
      falhas: [FALHA],
      ocorridoEm: '2026-08-07T14:32:10.482Z',
    })
    expect(Object.isFrozen(relatorio)).toBe(true)
  })
})
