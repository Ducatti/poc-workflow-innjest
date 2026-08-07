import type { CreateArtigoInput } from '../domain/entities/artigo.js'
import type { CreatePrecoInput } from '../domain/entities/preco.js'

/**
 * Os payloads exatos do prompt (`prompts/planejamento-inicial.md`), usados como
 * fixture em toda a suíte.
 *
 * Estar aqui verbatim é o ponto: se uma mudança de schema ou de invariante
 * rejeitar o que o cliente já manda hoje, algum teste quebra. O segundo artigo é
 * o "Produto Mínimo", e é ele que prova que campo opcional é de fato opcional
 * (premissa P-06).
 */
export const ARTIGO_COMPLETO: CreateArtigoInput = {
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
  Vitrine4_Descricao: '',
  Marca: 'WizosWear',
  Peso: 0.25,
  Altura: 2.0,
  Largura: 20.0,
  Comprimento: 30.0,
  Html: '<p>Descrição rica do produto</p>',
  AvaliacaoNota: 4.5,
  AvaliacaoQuantidade: 120,
  Desativacao: null,
  Custo: 19.9,
  Tags: [
    { Descricao: 'Cor', Valor: 'Preto' },
    { Descricao: 'Tamanho', Valor: 'M' },
  ],
  Skus: [
    {
      Sku: 'SKU-001-PRETO-M',
      Sku_Pai: 'SKU-001-PRETO',
      CodigoEcommerce: 'ECOM-001-PRETO-M',
      Cor: 'Preto',
      CorSecundaria: '',
      Tamanho: 'M',
      DescricaoFiscal: 'Camiseta Básica Algodão Preto M',
      CodigoEAN: '7891234567890',
      CodigoEANTributavel: '7891234567890',
      CorHexadecimal: '#000000',
      CorHexadecimalSecundaria: '',
      Inclusao: '2026-07-20T00:00:00',
      Desativacao: null,
      Imagens: [
        { Ordem: 1, url: 'https://cdn.exemplo.com/sku-001-preto-m/1.jpg' },
        { Ordem: 2, url: 'https://cdn.exemplo.com/sku-001-preto-m/2.jpg' },
      ],
    },
  ],
}

export const ARTIGO_MINIMO: CreateArtigoInput = {
  Artigo_Sku: 'SKU-002',
  Descricao: 'Produto Mínimo',
  Ncm: '39269090',
  OrigemMercadoria: 0,
  Tags: [],
  Skus: [{ Sku: 'SKU-002-UNICO', Imagens: [] }],
}

export const PAYLOAD_PRODUTOS: CreateArtigoInput[] = [
  ARTIGO_COMPLETO,
  ARTIGO_MINIMO,
]

export const PRECO_VAREJO: CreatePrecoInput = {
  PoliticaPreco_Codigo: 1,
  PoliticaPreco_Nome: 'Tabela Varejo',
  Artigo_Sku: 'SKU-001',
  Sku: null,
  Vigencia: '2026-08-01T00:00:00',
  PrecoVista: 79.9,
  PrecoPrazo: 89.9,
  PrecoAnterior: 99.9,
  Condicao: 'Novo',
}

export const PAYLOAD_PRECOS: CreatePrecoInput[] = [PRECO_VAREJO]

/** Cópia profunda, para um teste alterar o fixture sem contaminar os outros. */
export function comArtigo(
  patch: Partial<CreateArtigoInput>,
  base: CreateArtigoInput = ARTIGO_COMPLETO
): CreateArtigoInput {
  return { ...structuredClone(base), ...patch }
}

export function comPreco(
  patch: Partial<CreatePrecoInput>,
  base: CreatePrecoInput = PRECO_VAREJO
): CreatePrecoInput {
  return { ...structuredClone(base), ...patch }
}
