import { describe, expect, it } from 'vitest'
import { comPreco, PRECO_VAREJO } from '../../test/payloads.js'
import { PrecoInvalidoError } from '../errors/domain.errors.js'
import { chaveDePreco, createPreco } from './preco.js'

describe('createPreco — caminho felizes', () => {
  it('aceita o payload de preço do prompt', () => {
    const preco = createPreco(PRECO_VAREJO, 0)

    expect(preco.politicaPrecoCodigo).toBe(1)
    expect(preco.artigoSku).toBe('SKU-001')
    expect(preco.sku).toBeNull()
    expect(preco.vigencia).toBe('2026-08-01T00:00:00')
    expect(preco.precoVista).toBe(79.9)
    expect(preco.opcionais).toEqual({
      politicaPrecoNome: 'Tabela Varejo',
      precoPrazo: 89.9,
      precoAnterior: 99.9,
      condicao: 'Novo',
    })
  })

  it('monta a chave composta com _ quando Sku é null', () => {
    expect(createPreco(PRECO_VAREJO, 0).chave).toBe('1:SKU-001:_')
  })

  it('monta a chave composta com o Sku quando informado', () => {
    expect(createPreco(comPreco({ Sku: 'SKU-001-PRETO-M' }), 0).chave).toBe(
      '1:SKU-001:SKU-001-PRETO-M'
    )
  })

  it('aceita preço mínimo — só os obrigatórios', () => {
    const preco = createPreco(
      {
        PoliticaPreco_Codigo: 2,
        Artigo_Sku: 'SKU-009',
        Vigencia: '2026-01-01',
        PrecoVista: 10,
      },
      0
    )

    expect(preco.sku).toBeNull()
    expect(preco.opcionais).toEqual({})
  })

  it('trata Sku vazio como nulo', () => {
    expect(createPreco(comPreco({ Sku: '  ' }), 0).sku).toBeNull()
  })

  it('devolve entidade congelada', () => {
    const preco = createPreco(PRECO_VAREJO, 0)

    expect(Object.isFrozen(preco)).toBe(true)
    expect(Object.isFrozen(preco.opcionais)).toBe(true)
  })

  it('aceita PrecoPrazo menor que PrecoVista — promoção não é erro', () => {
    const preco = createPreco(
      comPreco({ PrecoVista: 100, PrecoPrazo: 50 }),
      0
    )

    expect(preco.opcionais.precoPrazo).toBe(50)
  })
})

describe('createPreco — invariantes', () => {
  const rejeita = (
    patch: Parameters<typeof comPreco>[0],
    mensagem: RegExp,
    indice = 0
  ) => {
    expect(() => createPreco(comPreco(patch), indice)).toThrow(PrecoInvalidoError)
    expect(() => createPreco(comPreco(patch), indice)).toThrow(mensagem)
  }

  it.each([0, -1, 1.5])(
    'INV-P01: PoliticaPreco_Codigo inválido (%s)',
    codigo => {
      rejeita(
        { PoliticaPreco_Codigo: codigo },
        /PoliticaPreco_Codigo deve ser um inteiro maior que zero/
      )
    }
  )

  it('INV-P02: Artigo_Sku vazio', () => {
    rejeita({ Artigo_Sku: '  ' }, /Artigo_Sku é obrigatório/)
  })

  it.each(['01/08/2026', 'ontem', ''])(
    'INV-P03: Vigencia inválida (%s)',
    Vigencia => {
      rejeita({ Vigencia }, /Vigencia/)
    }
  )

  it.each([0, -5])('INV-P04: PrecoVista inválido (%s)', PrecoVista => {
    rejeita({ PrecoVista }, /PrecoVista deve ser maior que zero/)
  })

  it('INV-P04: PrecoVista ausente', () => {
    rejeita(
      { PrecoVista: undefined as unknown as number },
      /PrecoVista é obrigatório/
    )
  })

  it('INV-P05: PrecoPrazo zero', () => {
    rejeita({ PrecoPrazo: 0 }, /PrecoPrazo deve ser maior que zero/)
  })

  it('INV-P06: PrecoAnterior negativo', () => {
    rejeita({ PrecoAnterior: -1 }, /PrecoAnterior deve ser maior que zero/)
  })

  it('carrega a chave composta no erro quando Artigo_Sku existe', () => {
    try {
      createPreco(comPreco({ PrecoVista: 0 }), 0)
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as PrecoInvalidoError).chave).toBe('1:SKU-001:_')
      expect((error as PrecoInvalidoError).code).toBe('PRECO_INVALIDO')
    }
  })

  it('usa a posição como chave quando Artigo_Sku está ausente', () => {
    try {
      createPreco(comPreco({ Artigo_Sku: '' }), 5)
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as PrecoInvalidoError).chave).toBe('#5')
    }
  })
})

describe('chaveDePreco', () => {
  it('usa _ no lugar do Sku nulo', () => {
    expect(chaveDePreco(3, 'A', null)).toBe('3:A:_')
    expect(chaveDePreco(3, 'A', 'B')).toBe('3:A:B')
  })
})
