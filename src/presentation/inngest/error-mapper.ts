import { NonRetriableError, RetryAfterError } from 'inngest'
import {
  DomainError,
  IndisponivelError,
} from '../../domain/errors/domain.errors.js'
import { encodeFailure } from './failure-codec.js'

/**
 * Único lugar que sabe traduzir domínio → política de retry do motor.
 *
 * Simétrico ao [error-mapper.ts do HTTP](../http/error-mapper.ts): lá o `code`
 * vira status; aqui vira "vale retentar?". O erro de domínio não conhece nenhum
 * dos dois, e é por isso que a mesma regra serve endpoint e workflow.
 *
 * A mensagem sai codificada pelo `failure-codec` para o `code` sobreviver à
 * serialização do passo (ADR-003).
 */

/** Códigos que não melhoram com nova tentativa. */
const NAO_RETENTAVEIS = new Set([
  'PAYLOAD_INVALIDO',
  'ARTIGO_INVALIDO',
  'SKU_INVALIDO',
  'PRECO_INVALIDO',
  // 4xx: o mesmo payload recebe a mesma recusa, do core ou do callback.
  'CORE_REJEITOU_INTEGRACAO',
  'CALLBACK_REJEITADO',
])

export function toInngestError(erro: unknown): Error {
  if (!(erro instanceof DomainError)) {
    // Erro inesperado retenta: pode ser transitório, e engolir esconderia bug.
    return erro instanceof Error ? erro : new Error(String(erro))
  }

  const mensagem = encodeFailure({ code: erro.code, mensagem: erro.message })

  if (NAO_RETENTAVEIS.has(erro.code)) {
    return new NonRetriableError(mensagem, { cause: erro })
  }

  // 429 com Retry-After: respeitar o intervalo informado em vez do backoff padrão.
  if (erro instanceof IndisponivelError && erro.retryAfterSegundos) {
    return new RetryAfterError(mensagem, erro.retryAfterSegundos * 1000, {
      cause: erro,
    })
  }

  const retentavel = new Error(mensagem, { cause: erro })
  // Preserva a origem na UI do Inngest, que exibe `name`.
  retentavel.name = erro.name
  return retentavel
}
