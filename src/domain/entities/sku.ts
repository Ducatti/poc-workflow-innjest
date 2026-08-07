import { SkuInvalidoError } from '../errors/domain.errors.js'
import {
  dataOpcional,
  ehUrlHttp,
  exigirTexto,
  limitarTamanho,
  limpar,
  semUndefined,
  type Lancar,
} from '../validation/campos.js'

export const SKU_MAX_LENGTH = 60

const DIGITOS_EAN_VALIDOS = [8, 12, 13, 14]
const HEXADECIMAL = /^#[0-9a-fA-F]{6}$/

export interface ImagemSku {
  readonly ordem: number
  readonly url: string
}

/**
 * Campos que a aplicação não interpreta e só repassa ao core. Separados do
 * núcleo para deixar explícito o que é regra de negócio nossa e o que é carga em
 * trânsito — e para o mapper de saída não precisar enumerar quinze campos.
 */
export interface SkuOpcionais {
  readonly skuPai?: string
  readonly codigoEcommerce?: string
  readonly cor?: string
  readonly corSecundaria?: string
  readonly tamanho?: string
  readonly descricaoFiscal?: string
  readonly codigoEan?: string
  readonly codigoEanTributavel?: string
  readonly corHexadecimal?: string
  readonly corHexadecimalSecundaria?: string
  readonly inclusao?: string | null
  readonly desativacao?: string | null
}

export interface Sku {
  readonly sku: string
  /** Vem do artigo pai: no payload o SKU está aninhado e não carrega a referência. */
  readonly artigoSku: string
  readonly imagens: readonly ImagemSku[]
  readonly opcionais: SkuOpcionais
}

export interface ImagemSkuInput {
  Ordem: number
  url: string
}

/** Shape do fio, como o cliente envia (`PascalCase`). */
export interface CreateSkuInput {
  Sku: string
  Imagens: ImagemSkuInput[]
  Sku_Pai?: string
  CodigoEcommerce?: string
  Cor?: string
  CorSecundaria?: string
  Tamanho?: string
  DescricaoFiscal?: string
  CodigoEAN?: string
  CodigoEANTributavel?: string
  CorHexadecimal?: string
  CorHexadecimalSecundaria?: string
  Inclusao?: string | null
  Desativacao?: string | null
}

function eanOpcional(
  valor: string | null | undefined,
  campo: string,
  lancar: Lancar
): string | undefined {
  const limpo = limpar(valor)
  if (limpo === undefined) return undefined
  if (!/^\d+$/.test(limpo) || !DIGITOS_EAN_VALIDOS.includes(limpo.length)) {
    lancar(`${campo} deve ter ${DIGITOS_EAN_VALIDOS.join(', ')} dígitos`)
  }
  return limpo
}

function hexOpcional(
  valor: string | null | undefined,
  campo: string,
  lancar: Lancar
): string | undefined {
  const limpo = limpar(valor)
  if (limpo === undefined) return undefined
  if (!HEXADECIMAL.test(limpo)) {
    lancar(`${campo} deve ser um hexadecimal no formato #RRGGBB`)
  }
  return limpo
}

function validarImagens(
  imagens: readonly ImagemSkuInput[],
  lancar: Lancar
): readonly ImagemSku[] {
  const ordens = new Set<number>()

  return Object.freeze(
    imagens.map(({ Ordem, url }) => {
      if (!Number.isInteger(Ordem) || Ordem < 1) {
        lancar('Imagens[].Ordem deve ser um inteiro maior ou igual a 1')
      }
      if (ordens.has(Ordem)) {
        lancar(`Ordem de imagem duplicada: ${Ordem}`)
      }
      ordens.add(Ordem)

      const limpa = limpar(url)
      if (limpa === undefined || !ehUrlHttp(limpa)) {
        lancar('Imagens[].url deve ser uma URL http(s) absoluta')
      }

      return Object.freeze({ ordem: Ordem, url: limpa })
    })
  )
}

/**
 * Único caminho válido para produzir um Sku. Valida e traduz do shape do fio
 * para a entidade — a factory é validador **e** mapper, num lugar só, puro.
 *
 * @param artigoSku chave do artigo pai, exigida pelo core na rota `/SKU`
 * @param indice posição no array `Skus`, usada só como chave de fallback no
 *   relatório de erro quando o próprio `Sku` está ausente
 */
export function createSku(
  input: CreateSkuInput,
  artigoSku: string,
  indice: number
): Sku {
  const chave = limpar(input.Sku) ?? `#${indice}`
  const lancar: Lancar = mensagem => {
    throw new SkuInvalidoError(mensagem, chave, artigoSku)
  }

  const sku = limitarTamanho(
    exigirTexto(input.Sku, 'Sku', lancar),
    'Sku',
    SKU_MAX_LENGTH,
    lancar
  )

  return Object.freeze({
    sku,
    artigoSku,
    imagens: validarImagens(input.Imagens ?? [], lancar),
    opcionais: Object.freeze(
      semUndefined<SkuOpcionais>({
        skuPai: limpar(input.Sku_Pai),
        codigoEcommerce: limpar(input.CodigoEcommerce),
        cor: limpar(input.Cor),
        corSecundaria: limpar(input.CorSecundaria),
        tamanho: limpar(input.Tamanho),
        descricaoFiscal: limpar(input.DescricaoFiscal),
        codigoEan: eanOpcional(input.CodigoEAN, 'CodigoEAN', lancar),
        codigoEanTributavel: eanOpcional(
          input.CodigoEANTributavel,
          'CodigoEANTributavel',
          lancar
        ),
        corHexadecimal: hexOpcional(
          input.CorHexadecimal,
          'CorHexadecimal',
          lancar
        ),
        corHexadecimalSecundaria: hexOpcional(
          input.CorHexadecimalSecundaria,
          'CorHexadecimalSecundaria',
          lancar
        ),
        inclusao: dataOpcional(input.Inclusao, 'Inclusao', lancar),
        desativacao: dataOpcional(input.Desativacao, 'Desativacao', lancar),
      })
    ),
  })
}
