import { PrecoInvalidoError } from '../errors/domain.errors.js'
import {
  exigirDataIso,
  exigirNumeroPositivo,
  exigirTexto,
  limpar,
  numeroPositivoOpcional,
  semUndefined,
  type Lancar,
} from '../validation/campos.js'

export interface PrecoOpcionais {
  readonly politicaPrecoNome?: string
  readonly precoPrazo?: number
  readonly precoAnterior?: number
  readonly condicao?: string
}

export interface Preco {
  readonly politicaPrecoCodigo: number
  readonly artigoSku: string
  /** `null` significa preço no nível do artigo, valendo para todos os SKUs. */
  readonly sku: string | null
  readonly vigencia: string
  readonly precoVista: number
  readonly opcionais: PrecoOpcionais
  /** Chave composta da tabela — usada como id de passo e no relatório de erro. */
  readonly chave: string
}

/** Shape do fio, como o cliente envia (`PascalCase`). */
export interface CreatePrecoInput {
  PoliticaPreco_Codigo: number
  Artigo_Sku: string
  Vigencia: string
  PrecoVista: number
  PoliticaPreco_Nome?: string
  Sku?: string | null
  PrecoPrazo?: number
  PrecoAnterior?: number
  Condicao?: string
}

export function chaveDePreco(
  politicaPrecoCodigo: number | string,
  artigoSku: string,
  sku: string | null
): string {
  return `${politicaPrecoCodigo}:${artigoSku}:${sku ?? '_'}`
}

/**
 * Único caminho válido para produzir um Preco.
 *
 * Deliberadamente **não** validado: `PrecoPrazo >= PrecoVista`. É plausível, mas
 * não está no prompt e não há exemplo que confirme — inventar a regra rejeitaria
 * promoção legítima. Fica registrado como pergunta ao negócio em
 * specs/001-integracao-produtos-precos/contracts/domain-invariants.md, não como
 * código.
 *
 * @param indice posição no lote, usada só como chave de fallback no relatório de
 *   erro quando a chave composta não pode ser montada
 */
export function createPreco(input: CreatePrecoInput, indice: number): Preco {
  const sku = limpar(input.Sku) ?? null
  const chave =
    limpar(input.Artigo_Sku) === undefined
      ? `#${indice}`
      : chaveDePreco(
          input.PoliticaPreco_Codigo ?? '?',
          input.Artigo_Sku.trim(),
          sku
        )

  const lancar: Lancar = mensagem => {
    throw new PrecoInvalidoError(mensagem, chave)
  }

  const politicaPrecoCodigo = input.PoliticaPreco_Codigo
  if (!Number.isInteger(politicaPrecoCodigo) || politicaPrecoCodigo <= 0) {
    lancar('PoliticaPreco_Codigo deve ser um inteiro maior que zero')
  }

  const artigoSku = exigirTexto(input.Artigo_Sku, 'Artigo_Sku', lancar)
  const vigencia = exigirDataIso(input.Vigencia, 'Vigencia', lancar)
  const precoVista = exigirNumeroPositivo(input.PrecoVista, 'PrecoVista', lancar)

  return Object.freeze({
    politicaPrecoCodigo,
    artigoSku,
    sku,
    vigencia,
    precoVista,
    chave: chaveDePreco(politicaPrecoCodigo, artigoSku, sku),
    opcionais: Object.freeze(
      semUndefined<PrecoOpcionais>({
        politicaPrecoNome: limpar(input.PoliticaPreco_Nome),
        precoPrazo: numeroPositivoOpcional(
          input.PrecoPrazo,
          'PrecoPrazo',
          lancar
        ),
        precoAnterior: numeroPositivoOpcional(
          input.PrecoAnterior,
          'PrecoAnterior',
          lancar
        ),
        condicao: limpar(input.Condicao),
      })
    ),
  })
}
