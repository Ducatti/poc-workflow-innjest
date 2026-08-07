import {
  criarRelatorioFalhas,
  criarResultado,
  houveFalha,
  type FalhaIntegracao,
  type IntegracaoResultado,
} from '../../domain/entities/integracao-resultado.js'
import {
  createPreco,
  type CreatePrecoInput,
  type Preco,
} from '../../domain/entities/preco.js'
import {
  CODIGO_ERRO_DESCONHECIDO,
  PayloadInvalidoError,
  PrecoInvalidoError,
} from '../../domain/errors/domain.errors.js'
import type { ClientCallbackGateway } from '../ports/client-callback.gateway.js'
import type { CorePrecoGateway } from '../ports/core-preco.gateway.js'
import type { Logger } from '../ports/logger.js'
import type { StepRunner } from '../ports/step-runner.js'

export interface IntegrarPrecosInput {
  readonly requestId: string
  readonly callbackUrl: string
  readonly precos: readonly CreatePrecoInput[]
  readonly runId: string
}

type Validacao =
  | { readonly ok: true; readonly precos: readonly Preco[] }
  | { readonly ok: false; readonly falhas: readonly FalhaIntegracao[] }

export const STEP_VALIDAR = 'validar-payload'
export const STEP_CALLBACK = 'callback-falhas'

/** `chave` é a composta da tabela: `<política>:<artigo>:<sku|_>`. */
export const idDoPreco = (chave: string) => `preco:${chave}`

/**
 * Orquestra a integração de tabela de preços (UC-02).
 *
 * Mesmo desenho do [UC-01](integrar-produtos.usecase.ts), sem a hierarquia: cada
 * registro é independente, então um passo por registro e nenhuma dependência
 * entre eles.
 */
export class IntegrarPrecosUseCase {
  constructor(
    private readonly core: CorePrecoGateway,
    private readonly callback: ClientCallbackGateway,
    private readonly logger: Logger,
    private readonly agora: () => Date = () => new Date()
  ) {}

  async execute(
    input: IntegrarPrecosInput,
    steps: StepRunner
  ): Promise<IntegracaoResultado> {
    const recebidos = input.precos.length

    const validacao = await steps.run(STEP_VALIDAR, async () =>
      this.validar(input.precos)
    )

    if (!validacao.ok) {
      this.logger.warn('Payload de preços rejeitado na validação', {
        requestId: input.requestId,
        falhas: validacao.falhas.length,
      })

      const resultado = criarResultado({
        tipo: 'PRECO',
        recebidos,
        integrados: 0,
        falhas: validacao.falhas,
      })
      await this.notificar(steps, input, resultado)

      throw new PayloadInvalidoError(validacao.falhas)
    }

    const falhas: FalhaIntegracao[] = []
    let integrados = 0

    for (const preco of validacao.precos) {
      const integrado = await steps.tryRun(idDoPreco(preco.chave), async () =>
        this.core.integrarPreco(preco)
      )

      if (integrado.ok) {
        integrados++
        continue
      }

      falhas.push({
        tipo: 'PRECO',
        chave: preco.chave,
        code: integrado.failure.code,
        mensagem: integrado.failure.mensagem,
      })
    }

    const resultado = criarResultado({
      tipo: 'PRECO',
      recebidos,
      integrados,
      falhas,
    })

    if (houveFalha(resultado)) {
      await this.notificar(steps, input, resultado)
    } else {
      this.logger.info('Integração de preços concluída sem falhas', {
        requestId: input.requestId,
        integrados,
      })
    }

    return resultado
  }

  private validar(brutos: readonly CreatePrecoInput[]): Validacao {
    const precos: Preco[] = []
    const falhas: FalhaIntegracao[] = []

    for (const [indice, bruto] of brutos.entries()) {
      try {
        precos.push(createPreco(bruto, indice))
      } catch (erro) {
        falhas.push(falhaDeValidacao(erro, indice))
      }
    }

    return falhas.length > 0 ? { ok: false, falhas } : { ok: true, precos }
  }

  private async notificar(
    steps: StepRunner,
    input: IntegrarPrecosInput,
    resultado: IntegracaoResultado
  ): Promise<void> {
    await steps.run(STEP_CALLBACK, async () => {
      const relatorio = criarRelatorioFalhas({
        resultado,
        requestId: input.requestId,
        runId: input.runId,
        ocorridoEm: this.agora().toISOString(),
      })

      this.logger.warn('Notificando falhas de integração ao cliente', {
        requestId: input.requestId,
        runId: input.runId,
        status: relatorio.status,
        falhas: relatorio.falhas.length,
      })

      await this.callback.notificarFalhas(input.callbackUrl, relatorio)
    })
  }
}

function falhaDeValidacao(erro: unknown, indice: number): FalhaIntegracao {
  if (erro instanceof PrecoInvalidoError) {
    return {
      tipo: 'PRECO',
      chave: erro.chave,
      code: erro.code,
      mensagem: erro.message,
    }
  }

  return {
    tipo: 'PRECO',
    chave: `#${indice}`,
    code: CODIGO_ERRO_DESCONHECIDO,
    mensagem: erro instanceof Error ? erro.message : String(erro),
  }
}
