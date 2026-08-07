import { describe, expect, it } from 'vitest'
import {
  ARTIGO_COMPLETO,
  ARTIGO_MINIMO,
  comArtigo,
} from '../../test/payloads.js'
import { ArtigoInvalidoError } from '../errors/domain.errors.js'
import {
  ARTIGO_SKU_MAX_LENGTH,
  contarItensRecebidos,
  createArtigo,
} from './artigo.js'

describe('createArtigo — caminho felizes', () => {
  it('aceita o artigo completo do prompt e traduz para camelCase', () => {
    const artigo = createArtigo(ARTIGO_COMPLETO, 0)

    expect(artigo.artigoSku).toBe('SKU-001')
    expect(artigo.descricao).toBe('Camiseta Básica Algodão')
    expect(artigo.ncm).toBe('61091000')
    expect(artigo.origemMercadoria).toBe(0)
    expect(artigo.tags).toEqual([
      { descricao: 'Cor', valor: 'Preto' },
      { descricao: 'Tamanho', valor: 'M' },
    ])
    expect(artigo.skus).toHaveLength(1)
    expect(artigo.skus[0].sku).toBe('SKU-001-PRETO-M')
    expect(artigo.opcionais).toMatchObject({
      descricaoSite: 'Camiseta Básica',
      marca: 'WizosWear',
      peso: 0.25,
      custo: 19.9,
      avaliacaoNota: 4.5,
      avaliacaoQuantidade: 120,
      desativacao: null,
    })
  })

  it('aceita o "Produto Mínimo" — campo opcional é de fato opcional (P-06)', () => {
    const artigo = createArtigo(ARTIGO_MINIMO, 1)

    expect(artigo.artigoSku).toBe('SKU-002')
    expect(artigo.tags).toEqual([])
    expect(artigo.skus[0].imagens).toEqual([])
    expect(artigo.opcionais).toEqual({})
  })

  it('trata string vazia em opcional como ausente, não como valor', () => {
    const artigo = createArtigo(ARTIGO_COMPLETO, 0)

    // Vitrine4_Descricao vem como "" no payload do prompt
    expect('vitrine4Descricao' in artigo.opcionais).toBe(false)
    expect(artigo.opcionais.vitrine3Descricao).toBe('Masculino')
  })

  it('preserva Desativacao: null como valor explícito', () => {
    expect(createArtigo(ARTIGO_COMPLETO, 0).opcionais.desativacao).toBeNull()
    expect(
      'desativacao' in createArtigo(ARTIGO_MINIMO, 0).opcionais
    ).toBe(false)
  })

  it('propaga o artigoSku para cada SKU filho', () => {
    const artigo = createArtigo(
      comArtigo({
        Skus: [
          { Sku: 'A', Imagens: [] },
          { Sku: 'B', Imagens: [] },
        ],
      }),
      0
    )

    expect(artigo.skus.map(s => s.artigoSku)).toEqual(['SKU-001', 'SKU-001'])
  })

  it('devolve entidade congelada', () => {
    const artigo = createArtigo(ARTIGO_MINIMO, 0)

    expect(Object.isFrozen(artigo)).toBe(true)
    expect(Object.isFrozen(artigo.skus)).toBe(true)
    expect(Object.isFrozen(artigo.opcionais)).toBe(true)
  })

  it('faz trim das chaves', () => {
    const artigo = createArtigo(comArtigo({ Artigo_Sku: '  SKU-001  ' }), 0)

    expect(artigo.artigoSku).toBe('SKU-001')
  })
})

describe('createArtigo — invariantes', () => {
  const rejeita = (
    patch: Parameters<typeof comArtigo>[0],
    mensagem: RegExp,
    indice = 0
  ) => {
    expect(() => createArtigo(comArtigo(patch), indice)).toThrow(
      ArtigoInvalidoError
    )
    expect(() => createArtigo(comArtigo(patch), indice)).toThrow(mensagem)
  }

  it('INV-A01: Artigo_Sku vazio', () => {
    rejeita({ Artigo_Sku: '   ' }, /Artigo_Sku é obrigatório/)
  })

  it('INV-A02: Artigo_Sku acima do limite', () => {
    rejeita(
      { Artigo_Sku: 'X'.repeat(ARTIGO_SKU_MAX_LENGTH + 1) },
      /no máximo 60 caracteres/
    )
  })

  it('INV-A03: Descricao vazia', () => {
    rejeita({ Descricao: '' }, /Descricao é obrigatório/)
  })

  it.each(['6109100', '610910000', '6109100a', 'abcdefgh'])(
    'INV-A04: Ncm inválido (%s)',
    Ncm => {
      rejeita({ Ncm }, /Ncm deve ter 8 dígitos numéricos/)
    }
  )

  it.each([-1, 9, 1.5])('INV-A05: OrigemMercadoria inválida (%s)', origem => {
    rejeita(
      { OrigemMercadoria: origem },
      /OrigemMercadoria deve ser um inteiro entre 0 e 8/
    )
  })

  it.each([0, 8])('INV-A05: aceita OrigemMercadoria %s', origem => {
    expect(
      createArtigo(comArtigo({ OrigemMercadoria: origem }), 0)
        .origemMercadoria
    ).toBe(origem)
  })

  it('INV-A06: artigo sem SKU', () => {
    rejeita({ Skus: [] }, /pelo menos um SKU/)
  })

  it('INV-A07: SKU duplicado no artigo', () => {
    rejeita(
      {
        Skus: [
          { Sku: 'DUP', Imagens: [] },
          { Sku: 'DUP', Imagens: [] },
        ],
      },
      /SKU duplicado no artigo: DUP/
    )
  })

  it.each(['Peso', 'Altura', 'Largura', 'Comprimento', 'Custo'] as const)(
    'INV-A08: %s negativo',
    campo => {
      rejeita({ [campo]: -1 }, new RegExp(`${campo} deve ser um número não negativo`))
    }
  )

  it('INV-A08: aceita zero', () => {
    expect(createArtigo(comArtigo({ Peso: 0 }), 0).opcionais.peso).toBe(0)
  })

  it.each([-0.1, 5.1])('INV-A09: AvaliacaoNota fora de 0..5 (%s)', nota => {
    rejeita({ AvaliacaoNota: nota }, /AvaliacaoNota deve estar entre 0 e 5/)
  })

  it('INV-A10: Desativacao com data inválida', () => {
    rejeita({ Desativacao: '20/07/2026' }, /Desativacao deve ser uma data ISO/)
  })

  it('usa a posição no lote como chave quando Artigo_Sku está ausente', () => {
    try {
      createArtigo(comArtigo({ Artigo_Sku: '' }), 7)
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as ArtigoInvalidoError).chave).toBe('#7')
      expect((error as ArtigoInvalidoError).code).toBe('ARTIGO_INVALIDO')
    }
  })

  it('usa Artigo_Sku como chave quando ele está presente', () => {
    try {
      createArtigo(comArtigo({ Ncm: 'x' }), 3)
      expect.unreachable('deveria ter lançado')
    } catch (error) {
      expect((error as ArtigoInvalidoError).chave).toBe('SKU-001')
    }
  })

  it('exige Descricao nas Tags', () => {
    rejeita(
      { Tags: [{ Descricao: '', Valor: 'Preto' }] },
      /Tags\[\]\.Descricao é obrigatório/
    )
  })

  it('aceita Valor de tag vazio', () => {
    const artigo = createArtigo(
      comArtigo({ Tags: [{ Descricao: 'Cor', Valor: '' }] }),
      0
    )

    expect(artigo.tags).toEqual([{ descricao: 'Cor', valor: '' }])
  })
})

describe('contarItensRecebidos', () => {
  it('conta artigos e SKUs, porque cada um é uma chamada ao core', () => {
    expect(contarItensRecebidos([ARTIGO_COMPLETO, ARTIGO_MINIMO])).toBe(4)
  })

  it('conta sobre o payload bruto, mesmo que a validação vá rejeitá-lo', () => {
    const invalido = comArtigo({
      Ncm: 'x',
      Skus: [
        { Sku: 'A', Imagens: [] },
        { Sku: 'B', Imagens: [] },
      ],
    })

    expect(contarItensRecebidos([invalido])).toBe(3)
  })

  it('tolera Skus ausente', () => {
    expect(
      contarItensRecebidos([{ Artigo_Sku: 'X' } as typeof ARTIGO_MINIMO])
    ).toBe(1)
  })

  it('devolve zero para lote vazio', () => {
    expect(contarItensRecebidos([])).toBe(0)
  })
})
