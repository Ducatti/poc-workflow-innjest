import type { StepFailure } from '../../application/ports/step-runner.js'
import {
  CODIGOS_FALHA,
  CODIGO_ERRO_DESCONHECIDO,
} from '../../domain/errors/domain.errors.js'

/**
 * Transporta o código de erro de domínio pela fronteira de serialização do passo.
 *
 * O problema: um passo que esgota as retentativas é registrado no servidor do
 * Inngest e reaparece numa requisição posterior como `StepError` — só `name`,
 * `message` e `stack` sobrevivem. A instância de `DomainError` e o campo `code`
 * se perdem. Mas o relatório de callback precisa do `code` de cada falha.
 *
 * A solução: codificar o código na mensagem, no formato `<CODE>: <mensagem>`. É o
 * único canal que atravessa, e sai legível na UI do Inngest — que é onde a POC é
 * demonstrada. `JSON.stringify` na mensagem seria mais estruturado e ilegível
 * justamente no lugar que mais importa. Ver ADR-003.
 */

const CODIGOS = new Set<string>(CODIGOS_FALHA)

/** `CODE: mensagem`. O `[\s\S]` cobre mensagem multilinha. */
const FORMATO = /^([A-Z][A-Z0-9_]{2,63}): ([\s\S]*)$/

export function encodeFailure({ code, mensagem }: StepFailure): string {
  return `${code}: ${mensagem}`
}

/**
 * Nunca lança: um erro inesperado aqui derrubaria justamente o relatório de
 * erros. Formato irreconhecível ou código fora da lista cai em
 * `ERRO_DESCONHECIDO` com a mensagem original preservada.
 */
export function decodeFailure(erro: unknown): StepFailure {
  const bruta = mensagemDe(erro)
  const casou = FORMATO.exec(bruta)

  if (casou && CODIGOS.has(casou[1])) {
    return { code: casou[1], mensagem: casou[2] }
  }

  return { code: CODIGO_ERRO_DESCONHECIDO, mensagem: bruta }
}

function mensagemDe(erro: unknown): string {
  if (erro instanceof Error) return erro.message

  // StepError chega serializado; dependendo do caminho pode ser objeto pelado.
  if (typeof erro === 'object' && erro !== null && 'message' in erro) {
    const { message } = erro as { message: unknown }
    if (typeof message === 'string') return message
  }

  return String(erro)
}
