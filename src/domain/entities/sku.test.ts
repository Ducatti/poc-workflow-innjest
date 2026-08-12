import { describe, expect, it } from 'vitest'
import { ARTIGO_COMPLETO } from '../../test/payloads.js'
import { SkuInvalidoError } from '../errors/domain.errors.js'
import { createSku, SKU_MAX_LENGTH, type CreateSkuInput } from './sku.js'

const SKU_BASE = ARTIGO_COMPLETO.Skus[0]

function com(patch: Partial<CreateSkuInput>): CreateSkuInput {
  return { ...structuredClone(SKU_BASE), ...patch }
}

const criar = (patch: Partial<CreateSkuInput> = {}, indice = 0) =>
  createSku(com(patch), 'SKU-001', indice)

describe('createSku — caminho felizes', () => {
  it('aceita o SKU completo do prompt e traduz para camelCase', () => {
    const sku = criar()

    expect(sku.sku).toBe('SKU-001-PRETO-M')
    expect(sku.artigoSku).toBe('SKU-001')
    expect(sku.imagens).toEqual([
      { ordem: 1, url: 'https://cdn.exemplo.com/sku-001-preto-m/1.jpg' },
      { ordem: 2, url: 'https://cdn.exemplo.com/sku-001-preto-m/2.jpg' },
    ])
    expect(sku.opcionais).toMatchObject({
      skuPai: 'SKU-001-PRETO',
      codigoEcommerce: 'ECOM-001-PRETO-M',
      cor: 'Preto',
      tamanho: 'M',
      codigoEan: '7891234567890',
      corHexadecimal: '#000000',
      inclusao: '2026-07-20T00:00:00',
      desativacao: null,
    })
  })

  it('aceita SKU mínimo — só Sku e Imagens vazio', () => {
    const sku = createSku({ Sku: 'SKU-002-UNICO', Imagens: [] }, 'SKU-002', 0)

    expect(sku.sku).toBe('SKU-002-UNICO')
    expect(sku.imagens).toEqual([])
    expect(sku.opcionais).toEqual({})
  })

  it('trata "" em opcional como ausente (CorSecundaria do prompt)', () => {
    const sku = criar()

    expect('corSecundaria' in sku.opcionais).toBe(false)
    expect('corHexadecimalSecundaria' in sku.opcionais).toBe(false)
  })

  it('aceita Imagens ausente', () => {
    const sku = createSku(
      { Sku: 'X' } as CreateSkuInput,
      'SKU-001',
      0
    )

    expect(sku.imagens).toEqual([])
  })

  it('devolve entidade congelada', () => {
    const sku = criar()

    expect(Object.isFrozen(sku)).toBe(true)
    expect(Object.isFrozen(sku.imagens)).toBe(true)
    expect(Object.isFrozen(sku.imagens[0])).toBe(true)
  })
})

describe('createSku — invariantes', () => {
  const rejeita = (patch: Partial<CreateSkuInput>, mensagem: RegExp) => {
    expect(() => criar(patch)).toThrow(SkuInvalidoError)
    expect(() => criar(patch)).toThrow(mensagem)
  }

  it('INV-S01: Sku vazio', () => {
    rejeita({ Sku: '  ' }, /Sku é obrigatório/)
  })

  it('INV-S02: Sku acima do limite', () => {
    rejeita({ Sku: 'X'.repeat(SKU_MAX_LENGTH + 1) }, /no máximo 60 caracteres/)
  })

  it.each(['1234567', '789123456789012', '789abc1234567'])(
    'INV-S03: CodigoEAN inválido (%s)',
    CodigoEAN => {
      rejeita({ CodigoEAN }, /CodigoEAN deve ter 8, 12, 13, 14 dígitos/)
    }
  )

  it.each(['12345678', '123456789012', '1234567890123', '12345678901234'])(
    'INV-S03: aceita EAN de %s',
    CodigoEAN => {
      expect(criar({ CodigoEAN }).opcionais.codigoEan).toBe(CodigoEAN)
    }
  )

  it('INV-S03: valida CodigoEANTributavel separadamente', () => {
    rejeita({ CodigoEANTributavel: '123' }, /CodigoEANTributavel deve ter/)
  })

  it.each(['000000', '#00000', '#GGGGGG', '#0000000'])(
    'INV-S04: CorHexadecimal inválida (%s)',
    CorHexadecimal => {
      rejeita({ CorHexadecimal }, /formato #RRGGBB/)
    }
  )

  it('INV-S04: valida CorHexadecimalSecundaria separadamente', () => {
    rejeita({ CorHexadecimalSecundaria: 'azul' }, /CorHexadecimalSecundaria/)
  })

  it.each([0, -1, 1.5])('INV-S05: Ordem inválida (%s)', Ordem => {
    rejeita(
      { Imagens: [{ Ordem, url: 'https://x.com/a.jpg' }] },
      /Ordem deve ser um inteiro maior ou igual a 1/
    )
  })

  it.each(['/relativa.jpg', 'ftp://x.com/a.jpg', 'nao-e-url', ''])(
    'INV-S06: url inválida (%s)',
    url => {
      rejeita({ Imagens: [{ Ordem: 1, url }] }, /URL http\(s\) absoluta/)
    }
  )

  it('INV-S07: Ordem duplicada', () => {
    rejeita(
      {
        Imagens: [
          { Ordem: 1, url: 'https://x.com/a.jpg' },
          { Ordem: 1, url: 'https://x.com/b.jpg' },
        ],
      },
      /Ordem de imagem duplicada: 1/
    )
  })

  it.each(['Inclusao', 'Desativacao'] as const)(
    'INV-S08: %s com data inválida',
    campo => {
      rejeita({ [campo]: '20-07-2026' }, new RegExp(`${campo} deve ser uma data ISO`))
    }
  )

  it('INV-S08: aceita data sem timezone, como no prompt', () => {
    expect(criar({ Inclusao: '2026-07-20T00:00:00' }).opcionais.inclusao).toBe(
      '2026-07-20T00:00:00'
    )
  })

  it('INV-S08: aceita data só com dia', () => {
    expect(criar({ Inclusao: '2026-07-20' }).opcionais.inclusao).toBe(
      '2026-07-20'
    )
  })

  it('carrega chave, artigoSku e code no erro', () => {
    try {
      criar({ CodigoEAN: '1' })
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      const falha = error as SkuInvalidoError
      expect(falha.chave).toBe('SKU-001-PRETO-M')
      expect(falha.artigoSku).toBe('SKU-001')
      expect(falha.code).toBe('SKU_INVALIDO')
    }
  })

  it('usa a posição como chave quando Sku está ausente', () => {
    try {
      criar({ Sku: '' }, 4)
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as SkuInvalidoError).chave).toBe('#4')
    }
  })
})
