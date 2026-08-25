import type {
  EsperaExterna,
  StepOutcome,
  StepRunner,
} from '../../application/ports/step-runner.js'
import { toInngestError } from './error-mapper.js'
import { decodeFailure } from './failure-codec.js'

/**
 * Ferramentas de passo do Inngest, no mínimo que este adaptador usa.
 *
 * Declarado localmente em vez de importar o tipo do SDK porque o tipo real é
 * gerado por inferência a partir do cliente e do middleware — arrastá-lo até aqui
 * amarraria a assinatura a detalhes internos, sem ganho: o que precisamos é
 * `run(id, fn)`.
 *
 * O retorno é `unknown` porque o SDK devolve `Jsonify<T>`, não `T`: o valor
 * atravessa a serialização do passo. Nossas entidades são dado plano sem `Date`
 * nem método, então o round-trip é identidade — por isso o `as T` interno é
 * seguro, e é a razão pela qual as entidades são assim (ADR-008).
 */
export interface StepTools {
  run(id: string, fn: () => Promise<unknown>): Promise<unknown>
  /**
   * `null` no timeout — o motor devolve o evento ou nada, nunca lança. É por
   * isso que o port expõe `T | null` em vez de exceção: a espera que estoura é
   * um caminho de negócio, não um defeito.
   */
  waitForEvent(
    id: string,
    opts: { event: string; match: string; timeout: string }
  ): Promise<{ data: unknown } | null>
}

/**
 * Adaptador de [StepRunner](../../application/ports/step-runner.ts) sobre
 * `step.run`.
 *
 * Duas responsabilidades, ambas de borda:
 *
 * 1. **Na entrada do passo** — traduzir erro de domínio em erro do motor, para o
 *    retry acontecer (ou não) conforme a política. Sem isso, um 422 de cadastro
 *    queimaria quatro tentativas.
 * 2. **Na saída de `tryRun`** — recuperar o código de erro que a serialização do
 *    passo apagou, para o relatório de callback ter o que reportar.
 *
 * Nenhuma regra de negócio: a ordem dos passos e o que fazer com cada falha são do
 * use case.
 */
export function toStepRunner(step: StepTools): StepRunner {
  /** Traduz erro de domínio já dentro do passo, para o motor ver a política. */
  const traduzindo = <T>(fn: () => Promise<T>) => async () => {
    try {
      return await fn()
    } catch (erro) {
      throw toInngestError(erro)
    }
  }

  return {
    async run<T>(id: string, fn: () => Promise<T>): Promise<T> {
      return (await step.run(id, traduzindo(fn))) as T
    },

    async tryRun<T>(id: string, fn: () => Promise<T>): Promise<StepOutcome<T>> {
      try {
        return { ok: true, value: (await step.run(id, traduzindo(fn))) as T }
      } catch (erro) {
        // Chegamos aqui só depois de o passo esgotar as retentativas. O erro é um
        // StepError serializado, não a instância original — daí o decode.
        return { ok: false, failure: decodeFailure(erro) }
      }
    },

    /**
     * Traduz a espera do vocabulário da aplicação para o do motor.
     *
     * Duas traduções, ambas de borda:
     *
     * - `correlacaoPor: 'vendaId'` vira `match: 'data.vendaId'`. O `match` do
     *   Inngest é uma expressão sobre o payload do evento, e conhecer esse
     *   prefixo é trabalho do adaptador — o use case só sabe qual campo
     *   identifica a run.
     * - O evento recebido vira o `data` pelado. O envelope (`name`, `id`, `ts`)
     *   é metadado do transporte e não interessa a quem esperava.
     */
    async waitFor<T>(id: string, espera: EsperaExterna): Promise<T | null> {
      const evento = await step.waitForEvent(id, {
        event: espera.sinal,
        match: `data.${espera.correlacaoPor}`,
        timeout: espera.prazo,
      })

      return evento === null || evento === undefined
        ? null
        : (evento.data as T)
    },
  }
}
