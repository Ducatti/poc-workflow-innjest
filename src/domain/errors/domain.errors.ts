import type { FalhaIntegracao } from '../entities/integracao-resultado.js'

/**
 * Erros de domínio não conhecem HTTP. Quem traduz `code` em status é o
 * adaptador de entrada — ver presentation/http/error-mapper.ts. Quem traduz
 * `code` em "vale retentar?" é presentation/inngest/error-mapper.ts.
 * Assim a mesma regra de negócio serve HTTP, worker, CLI ou fila.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string

  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

export class ProductNotFoundError extends DomainError {
  readonly code = 'PRODUCT_NOT_FOUND'

  constructor(readonly productId: string) {
    super(`Produto ${productId} não encontrado`)
  }
}

export class InvalidProductError extends DomainError {
  readonly code = 'INVALID_PRODUCT'

  constructor(message: string) {
    super(message)
  }
}

/**
 * Códigos que podem aparecer no relatório de callback.
 *
 * A lista é fechada de propósito: o codec que atravessa a serialização do passo
 * (presentation/inngest/failure-codec.ts) valida contra ela, então um código
 * novo esquecido aqui aparece como `ERRO_DESCONHECIDO` no relatório em vez de
 * passar batido.
 */
export const CODIGOS_FALHA = [
  'ARTIGO_INVALIDO',
  'SKU_INVALIDO',
  'PRECO_INVALIDO',
  'PAYLOAD_INVALIDO',
  'CORE_INDISPONIVEL',
  'CORE_REJEITOU_INTEGRACAO',
  'CALLBACK_INDISPONIVEL',
  'CALLBACK_REJEITADO',
  'ARTIGO_PAI_FALHOU',
  'ERRO_DESCONHECIDO',
] as const

export type CodigoFalha = (typeof CODIGOS_FALHA)[number]

/**
 * Não é erro lançado: nenhum SKU de um artigo que falhou chega a ser enviado
 * (RF-11). Existe como código para o cliente não concluir que o core rejeitou o
 * SKU — ele não foi tentado, e a causa raiz está na mesma lista de falhas.
 */
export const CODIGO_ARTIGO_PAI_FALHOU: CodigoFalha = 'ARTIGO_PAI_FALHOU'

/** Fallback do codec quando a mensagem do passo não traz código reconhecível. */
export const CODIGO_ERRO_DESCONHECIDO: CodigoFalha = 'ERRO_DESCONHECIDO'

/**
 * Erros de validação carregam `chave` porque o relatório de callback precisa
 * dizer *qual* item falhou. Quando a chave de negócio está ausente (é
 * justamente o que a invariante pegou), a chave é a posição no lote (`#2`).
 */
export class ArtigoInvalidoError extends DomainError {
  readonly code = 'ARTIGO_INVALIDO'

  constructor(
    message: string,
    readonly chave: string
  ) {
    super(message)
  }
}

export class SkuInvalidoError extends DomainError {
  readonly code = 'SKU_INVALIDO'

  constructor(
    message: string,
    readonly chave: string,
    readonly artigoSku: string
  ) {
    super(message)
  }
}

export class PrecoInvalidoError extends DomainError {
  readonly code = 'PRECO_INVALIDO'

  constructor(
    message: string,
    readonly chave: string
  ) {
    super(message)
  }
}

/**
 * Validação falha inteira, nunca pela metade: integrar parte de um lote com
 * erro de cadastro produz um estado que ninguém pediu. Carrega todas as falhas
 * para o cliente corrigir num ciclo só.
 */
export class PayloadInvalidoError extends DomainError {
  readonly code = 'PAYLOAD_INVALIDO'

  constructor(readonly falhas: readonly FalhaIntegracao[]) {
    super(
      `Payload inválido: ${falhas.length} ${falhas.length === 1 ? 'item' : 'itens'} rejeitados na validação`
    )
  }
}

/**
 * Condição transitória de um serviço externo (5xx, 429, timeout, conexão
 * recusada). Vale retentar — é o que dá sentido ao retry do workflow.
 *
 * A base existe para a borda decidir "vale retentar?" e ler o `Retry-After` sem
 * precisar saber **qual** serviço falhou. Já o `code` distingue: um alerta que diz
 * `CORE_INDISPONIVEL` quando foi o callback do cliente que caiu manda o plantão
 * investigar o sistema errado.
 */
export abstract class IndisponivelError extends DomainError {
  constructor(
    message: string,
    /** Do header `Retry-After` num 429; vira `RetryAfterError` na borda. */
    readonly retryAfterSegundos?: number
  ) {
    super(message)
  }
}

export class CoreIndisponivelError extends IndisponivelError {
  readonly code = 'CORE_INDISPONIVEL'
}

/** O callback do cliente não respondeu (5xx, timeout, DNS, conexão recusada). */
export class CallbackIndisponivelError extends IndisponivelError {
  readonly code = 'CALLBACK_INDISPONIVEL'
}

/**
 * O core recusou o item (4xx que não 408/429). Retentar manda o mesmo payload e
 * recebe a mesma recusa, então o erro é marcado como não-retentável e o passo
 * encerra na primeira tentativa.
 */
export class CoreRejeitouIntegracaoError extends DomainError {
  readonly code = 'CORE_REJEITOU_INTEGRACAO'

  constructor(message: string) {
    super(message)
  }
}

/**
 * O callback do cliente respondeu 4xx: a URL ou o formato está errado, e nova
 * tentativa recebe a mesma recusa.
 */
export class CallbackRejeitadoError extends DomainError {
  readonly code = 'CALLBACK_REJEITADO'

  constructor(message: string) {
    super(message)
  }
}
