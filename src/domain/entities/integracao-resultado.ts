/**
 * Resultado de uma integração em lote, e o relatório que vai no callback.
 *
 * Dado plano, sem método e sem `Date` — por dois motivos. Primeiro, o mesmo do
 * [product.ts](product.ts): atravessa a serialização de um passo de workflow
 * durável e volta como objeto pelado. Segundo, `Date` viraria string no
 * round-trip e o tipo mentiria a partir do segundo replay.
 */

export type TipoIntegracao = 'ARTIGO_SKU' | 'PRECO' | 'VENDA'

/**
 * Que unidade de trabalho falhou. `ARTIGO`/`SKU`/`PRECO` são rotas do core;
 * `VENDA`, `ITEM` e `NOTA_FISCAL` são as etapas do workflow de venda — a venda
 * em si (validação e persistência), a baixa de estoque de um item, e o
 * documento fiscal.
 */
export type TipoItem =
  | 'ARTIGO'
  | 'SKU'
  | 'PRECO'
  | 'VENDA'
  | 'ITEM'
  | 'NOTA_FISCAL'

/** Só existe relatório quando houve falha, então não há status de sucesso. */
export type StatusIntegracao = 'PARCIAL' | 'FALHA'

export interface FalhaIntegracao {
  readonly tipo: TipoItem
  readonly chave: string
  /** Presente quando `tipo === 'SKU'`: o artigo pai. */
  readonly artigoSku?: string
  /** Presente quando `tipo === 'ITEM'`: o sequencial do item dentro da venda. */
  readonly numeroItem?: number
  readonly code: string
  readonly mensagem: string
}

export interface IntegracaoResultado {
  readonly tipo: TipoIntegracao
  /** Itens integráveis do lote — em `ARTIGO_SKU`, artigos **e** SKUs. */
  readonly recebidos: number
  readonly integrados: number
  readonly falhas: readonly FalhaIntegracao[]
}

export interface RelatorioFalhas {
  readonly requestId: string
  readonly runId: string
  readonly tipo: TipoIntegracao
  readonly status: StatusIntegracao
  readonly recebidos: number
  readonly integrados: number
  readonly falhas: readonly FalhaIntegracao[]
  readonly ocorridoEm: string
}

export interface CriarResultadoInput {
  tipo: TipoIntegracao
  recebidos: number
  integrados: number
  falhas: readonly FalhaIntegracao[]
}

export function criarResultado({
  tipo,
  recebidos,
  integrados,
  falhas,
}: CriarResultadoInput): IntegracaoResultado {
  return Object.freeze({
    tipo,
    recebidos,
    integrados,
    falhas: Object.freeze([...falhas]),
  })
}

export function houveFalha(resultado: IntegracaoResultado): boolean {
  return resultado.falhas.length > 0
}

/**
 * `FALHA` quando nada entrou; `PARCIAL` quando houve sucesso e falha no mesmo
 * lote. O cliente usa isso para decidir entre reenviar tudo e corrigir itens.
 */
export function statusDe(resultado: IntegracaoResultado): StatusIntegracao {
  return resultado.integrados === 0 ? 'FALHA' : 'PARCIAL'
}

export interface CriarRelatorioInput {
  resultado: IntegracaoResultado
  requestId: string
  runId: string
  /**
   * Recebido de fora em vez de `new Date()` aqui: domínio é puro, e o instante
   * precisa ser capturado dentro do passo do callback para não mudar a cada
   * replay.
   */
  ocorridoEm: string
}

export function criarRelatorioFalhas({
  resultado,
  requestId,
  runId,
  ocorridoEm,
}: CriarRelatorioInput): RelatorioFalhas {
  return Object.freeze({
    requestId,
    runId,
    tipo: resultado.tipo,
    status: statusDe(resultado),
    recebidos: resultado.recebidos,
    integrados: resultado.integrados,
    falhas: resultado.falhas,
    ocorridoEm,
  })
}
