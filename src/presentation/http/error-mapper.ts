import { DomainError } from '../../domain/errors/domain.errors.js'
import type { ErrorResponse } from './schemas/product.schemas.js'

/**
 * Único lugar que sabe traduzir domínio -> HTTP.
 * Código de domínio ausente aqui cai em 500 de propósito: é melhor um erro
 * ruidoso do que um status inventado silenciosamente.
 */
const STATUS_BY_DOMAIN_CODE: Readonly<Record<string, number>> = {
  PRODUCT_NOT_FOUND: 404,
  INVALID_PRODUCT: 400,

  // Erros de validação de integração. Chegam a esta borda só se algum caminho
  // síncrono os levantar — no fluxo normal eles acontecem dentro do workflow e
  // viram callback, não resposta HTTP.
  PAYLOAD_INVALIDO: 400,
  ARTIGO_INVALIDO: 400,
  SKU_INVALIDO: 400,
  PRECO_INVALIDO: 400,

  // 502 e não 500: o problema é do core, não desta aplicação. Um 500 aqui faria
  // o alerta apontar para o time errado.
  CORE_INDISPONIVEL: 502,
  CORE_REJEITOU_INTEGRACAO: 502,

  // Venda (spec 002). `VENDA_INVALIDA` chega aqui pelo caminho síncrono da
  // ingestão; `NOTA_FISCAL_INVALIDA`, pelo webhook do autorizador — e é o
  // 400 dele que faz o emissor corrigir o retorno em vez de deixar a run
  // pendurada até o prazo.
  VENDA_INVALIDA: 400,
  NOTA_FISCAL_INVALIDA: 400,

  // 409: o pedido está correto, o estado é que não permite. Repetir a mesma
  // requisição não resolve — repor estoque, sim.
  ESTOQUE_INSUFICIENTE: 409,
  SKU_SEM_ESTOQUE: 409,

  EMISSOR_INDISPONIVEL: 502,
  EMISSOR_REJEITOU_EMISSAO: 502,

  // 503 e não 500: é indisponibilidade temporária de dependência, e o cliente
  // pode tentar de novo.
  BANCO_INDISPONIVEL: 503,
  // 409: o banco recusou o dado. Repetir a mesma requisição recebe a mesma
  // recusa — quem precisa mudar é o dado.
  BANCO_CONFLITO: 409,
}

export interface MappedError {
  statusCode: number
  body: ErrorResponse
}

export function mapDomainError(error: unknown): MappedError | null {
  if (!(error instanceof DomainError)) return null

  const statusCode = STATUS_BY_DOMAIN_CODE[error.code]
  if (statusCode === undefined) return null

  return {
    statusCode,
    body: { error: { statusCode, message: error.message } },
  }
}

/**
 * Erros que o próprio Fastify levanta antes do handler (params fora do
 * schema, body inválido) já vêm com statusCode < 500 e mensagem segura.
 */
export function mapClientError(error: unknown): MappedError | null {
  if (typeof error !== 'object' || error === null) return null

  const { statusCode, message } = error as {
    statusCode?: unknown
    message?: unknown
  }
  if (typeof statusCode !== 'number' || statusCode >= 500) return null
  if (typeof message !== 'string') return null

  return { statusCode, body: { error: { statusCode, message } } }
}

export function internalError(): MappedError {
  return {
    statusCode: 500,
    body: { error: { statusCode: 500, message: 'Internal Server Error' } },
  }
}
