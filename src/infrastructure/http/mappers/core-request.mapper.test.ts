import { describe, expect, it } from 'vitest'
import { createArtigo } from '../../../domain/entities/artigo.js'
import { createPreco } from '../../../domain/entities/preco.js'
import {
  ARTIGO_COMPLETO,
  ARTIGO_MINIMO,
  comPreco,
  PRECO_VAREJO,
} from '../../../test/payloads.js'
import {
  paraArtigoRequest,
  paraPrecoRequest,
  paraSkuRequest,
} from './core-request.mapper.js'

describe('paraArtigoRequest', () => {
  it('P-01: não envia o array Skus — os SKUs têm rota própria', () => {
    const request = paraArtigoRequest(createArtigo(ARTIGO_COMPLETO, 0))

    expect('Skus' in request).toBe(false)
  })

  it('reconstrói o corpo do artigo com os nomes do fio', () => {
    const request = paraArtigoRequest(createArtigo(ARTIGO_COMPLETO, 0))

    expect(request).toEqual({
      Artigo_Sku: 'SKU-001',
      Descricao: 'Camiseta Básica Algodão',
      DescricaoSite: 'Camiseta Básica',
      DescritivoSite: 'Camiseta 100% algodão, gola redonda',
      Ncm: '61091000',
      Unidade: 'UN',
      OrigemMercadoria: 0,
      Vitrine1_Descricao: 'Vestuário',
      Vitrine2_Descricao: 'Camisetas',
      Vitrine3_Descricao: 'Masculino',
      Marca: 'WizosWear',
      Peso: 0.25,
      Altura: 2,
      Largura: 20,
      Comprimento: 30,
      Html: '<p>Descrição rica do produto</p>',
      AvaliacaoNota: 4.5,
      AvaliacaoQuantidade: 120,
      Desativacao: null,
      Custo: 19.9,
      Tags: [
        { Descricao: 'Cor', Valor: 'Preto' },
        { Descricao: 'Tamanho', Valor: 'M' },
      ],
    })
  })

  it('omite opcional ausente em vez de mandar null', () => {
    const request = paraArtigoRequest(createArtigo(ARTIGO_MINIMO, 0))

    expect(request).toEqual({
      Artigo_Sku: 'SKU-002',
      Descricao: 'Produto Mínimo',
      Ncm: '39269090',
      OrigemMercadoria: 0,
      Tags: [],
    })
    // Mandar null onde o cliente não mandou nada apagaria cadastro num core que
    // trate null como "limpar o valor".
    expect('Marca' in request).toBe(false)
    expect('Desativacao' in request).toBe(false)
  })

  it('preserva Desativacao: null explícito do cliente', () => {
    expect(paraArtigoRequest(createArtigo(ARTIGO_COMPLETO, 0)).Desativacao).toBeNull()
  })

  it('omite Vitrine4_Descricao, que vem como "" no payload', () => {
    const request = paraArtigoRequest(createArtigo(ARTIGO_COMPLETO, 0))

    expect('Vitrine4_Descricao' in request).toBe(false)
  })
})

describe('paraSkuRequest', () => {
  it('P-02: acrescenta Artigo_Sku, que o SKU aninhado não carrega', () => {
    const artigo = createArtigo(ARTIGO_COMPLETO, 0)

    const request = paraSkuRequest(artigo.skus[0])

    expect(request.Artigo_Sku).toBe('SKU-001')
    expect(request.Sku).toBe('SKU-001-PRETO-M')
  })

  it('reconstrói o corpo do SKU com os nomes do fio', () => {
    const artigo = createArtigo(ARTIGO_COMPLETO, 0)

    expect(paraSkuRequest(artigo.skus[0])).toEqual({
      Artigo_Sku: 'SKU-001',
      Sku: 'SKU-001-PRETO-M',
      Sku_Pai: 'SKU-001-PRETO',
      CodigoEcommerce: 'ECOM-001-PRETO-M',
      Cor: 'Preto',
      Tamanho: 'M',
      DescricaoFiscal: 'Camiseta Básica Algodão Preto M',
      CodigoEAN: '7891234567890',
      CodigoEANTributavel: '7891234567890',
      CorHexadecimal: '#000000',
      Inclusao: '2026-07-20T00:00:00',
      Desativacao: null,
      Imagens: [
        { Ordem: 1, url: 'https://cdn.exemplo.com/sku-001-preto-m/1.jpg' },
        { Ordem: 2, url: 'https://cdn.exemplo.com/sku-001-preto-m/2.jpg' },
      ],
    })
  })

  it('SKU mínimo vira corpo mínimo', () => {
    const artigo = createArtigo(ARTIGO_MINIMO, 0)

    expect(paraSkuRequest(artigo.skus[0])).toEqual({
      Artigo_Sku: 'SKU-002',
      Sku: 'SKU-002-UNICO',
      Imagens: [],
    })
  })
})

describe('paraPrecoRequest', () => {
  it('reconstrói o corpo do preço com os nomes do fio', () => {
    expect(paraPrecoRequest(createPreco(PRECO_VAREJO, 0))).toEqual({
      PoliticaPreco_Codigo: 1,
      PoliticaPreco_Nome: 'Tabela Varejo',
      Artigo_Sku: 'SKU-001',
      Sku: null,
      Vigencia: '2026-08-01T00:00:00',
      PrecoVista: 79.9,
      PrecoPrazo: 89.9,
      PrecoAnterior: 99.9,
      Condicao: 'Novo',
    })
  })

  it('Sku: null é significativo e vai no corpo', () => {
    expect(paraPrecoRequest(createPreco(PRECO_VAREJO, 0)).Sku).toBeNull()
  })

  it('preserva o Sku quando informado', () => {
    const preco = createPreco(comPreco({ Sku: 'SKU-001-PRETO-M' }), 0)

    expect(paraPrecoRequest(preco).Sku).toBe('SKU-001-PRETO-M')
  })

  it('omite opcional ausente', () => {
    const preco = createPreco(
      {
        PoliticaPreco_Codigo: 2,
        Artigo_Sku: 'SKU-009',
        Vigencia: '2026-01-01',
        PrecoVista: 10,
      },
      0
    )

    expect(paraPrecoRequest(preco)).toEqual({
      PoliticaPreco_Codigo: 2,
      Artigo_Sku: 'SKU-009',
      Sku: null,
      Vigencia: '2026-01-01',
      PrecoVista: 10,
    })
  })
})
