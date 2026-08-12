import { ArtigoInvalidoError } from '../errors/domain.errors.js'
import {
  dataOpcional,
  exigirInteiroEntre,
  exigirTexto,
  limitarTamanho,
  limpar,
  numeroNaoNegativoOpcional,
  semUndefined,
  type Lancar,
} from '../validation/campos.js'
import { createSku, type CreateSkuInput, type Sku } from './sku.js'

export const ARTIGO_SKU_MAX_LENGTH = 60
export const NCM_DIGITOS = 8
export const ORIGEM_MERCADORIA_MIN = 0
export const ORIGEM_MERCADORIA_MAX = 8
export const AVALIACAO_NOTA_MAX = 5

const NCM = /^\d{8}$/

export interface Tag {
  readonly descricao: string
  readonly valor: string
}

/** Ver a nota em [SkuOpcionais](sku.ts): carga em trânsito, não regra nossa. */
export interface ArtigoOpcionais {
  readonly descricaoSite?: string
  readonly descritivoSite?: string
  readonly unidade?: string
  readonly vitrine1Descricao?: string
  readonly vitrine2Descricao?: string
  readonly vitrine3Descricao?: string
  readonly vitrine4Descricao?: string
  readonly marca?: string
  readonly html?: string
  readonly peso?: number
  readonly altura?: number
  readonly largura?: number
  readonly comprimento?: number
  readonly custo?: number
  readonly avaliacaoNota?: number
  readonly avaliacaoQuantidade?: number
  readonly desativacao?: string | null
}

export interface Artigo {
  readonly artigoSku: string
  readonly descricao: string
  readonly ncm: string
  readonly origemMercadoria: number
  readonly tags: readonly Tag[]
  readonly skus: readonly Sku[]
  readonly opcionais: ArtigoOpcionais
}

export interface TagInput {
  Descricao: string
  Valor: string
}

/** Shape do fio, como o cliente envia (`PascalCase`). */
export interface CreateArtigoInput {
  Artigo_Sku: string
  Descricao: string
  Ncm: string
  OrigemMercadoria: number
  Tags: TagInput[]
  Skus: CreateSkuInput[]
  DescricaoSite?: string
  DescritivoSite?: string
  Unidade?: string
  Vitrine1_Descricao?: string
  Vitrine2_Descricao?: string
  Vitrine3_Descricao?: string
  Vitrine4_Descricao?: string
  Marca?: string
  Html?: string
  Peso?: number
  Altura?: number
  Largura?: number
  Comprimento?: number
  Custo?: number
  AvaliacaoNota?: number
  AvaliacaoQuantidade?: number
  Desativacao?: string | null
}

function validarTags(
  tags: readonly TagInput[],
  lancar: Lancar
): readonly Tag[] {
  return Object.freeze(
    tags.map(({ Descricao, Valor }) => ({
      descricao: exigirTexto(Descricao, 'Tags[].Descricao', lancar),
      valor: limpar(Valor) ?? '',
    }))
  )
}

/**
 * Único caminho válido para produzir um Artigo. Valida, traduz do shape do fio
 * para a entidade e constrói os SKUs filhos — `SkuInvalidoError` sobe daqui já
 * com a chave do SKU e a do artigo pai.
 *
 * @param indice posição no lote, usada só como chave de fallback no relatório de
 *   erro quando `Artigo_Sku` está ausente
 */
export function createArtigo(input: CreateArtigoInput, indice: number): Artigo {
  const chave = limpar(input.Artigo_Sku) ?? `#${indice}`
  const lancar: Lancar = mensagem => {
    throw new ArtigoInvalidoError(mensagem, chave)
  }

  const artigoSku = limitarTamanho(
    exigirTexto(input.Artigo_Sku, 'Artigo_Sku', lancar),
    'Artigo_Sku',
    ARTIGO_SKU_MAX_LENGTH,
    lancar
  )

  const descricao = exigirTexto(input.Descricao, 'Descricao', lancar)

  const ncm = exigirTexto(input.Ncm, 'Ncm', lancar)
  if (!NCM.test(ncm)) {
    lancar(`Ncm deve ter ${NCM_DIGITOS} dígitos numéricos`)
  }

  const origemMercadoria = exigirInteiroEntre(
    input.OrigemMercadoria,
    'OrigemMercadoria',
    ORIGEM_MERCADORIA_MIN,
    ORIGEM_MERCADORIA_MAX,
    lancar
  )

  const entrada = input.Skus ?? []
  if (entrada.length === 0) {
    lancar('Artigo deve ter pelo menos um SKU')
  }

  // SKU duplicado geraria dois passos com o mesmo id, e o Inngest memoizaria o
  // segundo silenciosamente — integrando menos itens do que o cliente enviou.
  // Rejeitar aqui é melhor do que deixar o motor decidir em silêncio.
  const vistos = new Set<string>()
  for (const bruto of entrada) {
    const sku = limpar(bruto.Sku)
    if (sku === undefined) continue // INV-S01 reporta, com a chave certa
    if (vistos.has(sku)) {
      lancar(`SKU duplicado no artigo: ${sku}`)
    }
    vistos.add(sku)
  }

  const avaliacaoNota = input.AvaliacaoNota
  if (
    avaliacaoNota !== undefined &&
    avaliacaoNota !== null &&
    (!Number.isFinite(avaliacaoNota) ||
      avaliacaoNota < 0 ||
      avaliacaoNota > AVALIACAO_NOTA_MAX)
  ) {
    lancar(`AvaliacaoNota deve estar entre 0 e ${AVALIACAO_NOTA_MAX}`)
  }

  return Object.freeze({
    artigoSku,
    descricao,
    ncm,
    origemMercadoria,
    tags: validarTags(input.Tags ?? [], lancar),
    skus: Object.freeze(
      entrada.map((bruto, i) => createSku(bruto, artigoSku, i))
    ),
    opcionais: Object.freeze(
      semUndefined<ArtigoOpcionais>({
        descricaoSite: limpar(input.DescricaoSite),
        descritivoSite: limpar(input.DescritivoSite),
        unidade: limpar(input.Unidade),
        vitrine1Descricao: limpar(input.Vitrine1_Descricao),
        vitrine2Descricao: limpar(input.Vitrine2_Descricao),
        vitrine3Descricao: limpar(input.Vitrine3_Descricao),
        vitrine4Descricao: limpar(input.Vitrine4_Descricao),
        marca: limpar(input.Marca),
        html: limpar(input.Html),
        peso: numeroNaoNegativoOpcional(input.Peso, 'Peso', lancar),
        altura: numeroNaoNegativoOpcional(input.Altura, 'Altura', lancar),
        largura: numeroNaoNegativoOpcional(input.Largura, 'Largura', lancar),
        comprimento: numeroNaoNegativoOpcional(
          input.Comprimento,
          'Comprimento',
          lancar
        ),
        custo: numeroNaoNegativoOpcional(input.Custo, 'Custo', lancar),
        avaliacaoNota: avaliacaoNota ?? undefined,
        avaliacaoQuantidade: numeroNaoNegativoOpcional(
          input.AvaliacaoQuantidade,
          'AvaliacaoQuantidade',
          lancar
        ),
        desativacao: dataOpcional(input.Desativacao, 'Desativacao', lancar),
      })
    ),
  })
}

/**
 * Itens integráveis do lote: cada artigo e cada SKU é uma chamada ao core, então
 * um lote de 2 artigos com 3 SKUs cada tem 8 itens — não 2.
 *
 * Conta sobre o payload bruto, não sobre entidades: `recebidos` precisa ser
 * reportável mesmo quando a validação rejeitou tudo e não há entidade nenhuma.
 */
export function contarItensRecebidos(
  artigos: readonly CreateArtigoInput[]
): number {
  return artigos.reduce(
    (total, artigo) => total + 1 + (artigo.Skus?.length ?? 0),
    0
  )
}
