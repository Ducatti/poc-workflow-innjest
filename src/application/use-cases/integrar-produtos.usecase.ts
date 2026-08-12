import {
  contarItensRecebidos,
  createArtigo,
  type Artigo,
  type CreateArtigoInput,
} from '../../domain/entities/artigo.js'
import {
  criarRelatorioFalhas,
  criarResultado,
  houveFalha,
  type FalhaIntegracao,
  type IntegracaoResultado,
} from '../../domain/entities/integracao-resultado.js'
import {
  ArtigoInvalidoError,
  CODIGO_ARTIGO_PAI_FALHOU,
  CODIGO_ERRO_DESCONHECIDO,
  PayloadInvalidoError,
  SkuInvalidoError,
} from '../../domain/errors/domain.errors.js'
import type { ClientCallbackGateway } from '../ports/client-callback.gateway.js'
import type { CoreProdutoGateway } from '../ports/core-produto.gateway.js'
import type { Logger } from '../ports/logger.js'
import type { StepRunner } from '../ports/step-runner.js'

export interface IntegrarProdutosInput {
  readonly requestId: string
  readonly callbackUrl: string
  readonly artigos: readonly CreateArtigoInput[]
  /** Id da run no motor de workflow — vai no relatório para correlacionar. */
  readonly runId: string
}

/** Resultado do passo de validação. Não lança: falha é dado, não exceção. */
type Validacao =
  | { readonly ok: true; readonly artigos: readonly Artigo[] }
  | { readonly ok: false; readonly falhas: readonly FalhaIntegracao[] }

export const STEP_VALIDAR = 'validar-payload'
export const STEP_CALLBACK = 'callback-falhas'

/** Ids derivados de chave de negócio: id instável reexecuta o passo no replay. */
export const idDoArtigo = (artigoSku: string) => `artigo:${artigoSku}`
export const idDoSku = (artigoSku: string, sku: string) =>
  `sku:${artigoSku}:${sku}`

/**
 * Orquestra a integração de artigos e seus SKUs (UC-01).
 *
 * Toda a regra de ordem mora aqui, e não no adaptador do motor de workflow: o
 * artigo vai antes dos seus SKUs, SKU de artigo que falhou não é enviado, e o
 * callback sai uma vez só, no fim, se houve falha. O `StepRunner` é o port que
 * torna isso possível sem importar o motor — ver ADR-001.
 *
 * Continua no erro por decisão explícita (ADR-007): um item ruim não bloqueia os
 * outros 499. A exceção é a validação, que falha inteira — integrar metade de um
 * lote com erro de cadastro produz um estado que ninguém pediu.
 */
export class IntegrarProdutosUseCase {
  constructor(
    private readonly core: CoreProdutoGateway,
    private readonly callback: ClientCallbackGateway,
    private readonly logger: Logger,
    /** Injetado para o relatório ser determinístico em teste. */
    private readonly agora: () => Date = () => new Date()
  ) {}

  async execute(
    input: IntegrarProdutosInput,
    steps: StepRunner
  ): Promise<IntegracaoResultado> {
    const recebidos = contarItensRecebidos(input.artigos)

    // O passo devolve o veredito em vez de lançar. Validação é pura e
    // determinística: retentar não muda o resultado, e deixá-la lançar dentro do
    // passo perderia a lista de falhas na serialização (ADR-003).
    const validacao = await steps.run(STEP_VALIDAR, async () =>
      this.validar(input.artigos)
    )

    if (!validacao.ok) {
      this.logger.warn('Payload de produtos rejeitado na validação', {
        requestId: input.requestId,
        falhas: validacao.falhas.length,
      })

      const resultado = criarResultado({
        tipo: 'ARTIGO_SKU',
        recebidos,
        integrados: 0,
        falhas: validacao.falhas,
      })
      await this.notificar(steps, input, resultado)

      // Não-retentável na borda: o payload não melhora sozinho (RF-08).
      throw new PayloadInvalidoError(validacao.falhas)
    }

    const falhas: FalhaIntegracao[] = []
    let integrados = 0

    for (const artigo of validacao.artigos) {
      const artigoIntegrado = await steps.tryRun(
        idDoArtigo(artigo.artigoSku),
        async () => this.core.integrarArtigo(artigo)
      )

      if (!artigoIntegrado.ok) {
        falhas.push({
          tipo: 'ARTIGO',
          chave: artigo.artigoSku,
          code: artigoIntegrado.failure.code,
          mensagem: artigoIntegrado.failure.mensagem,
        })
        // SKU depende do artigo: nenhum deles é enviado (RF-11). Entram no
        // relatório com código próprio para o cliente não concluir que o core os
        // rejeitou — eles não foram tentados.
        falhas.push(...this.skusOrfaos(artigo))
        continue
      }

      integrados++

      for (const sku of artigo.skus) {
        const skuIntegrado = await steps.tryRun(
          idDoSku(artigo.artigoSku, sku.sku),
          async () => this.core.integrarSku(sku)
        )

        if (skuIntegrado.ok) {
          integrados++
          continue
        }

        falhas.push({
          tipo: 'SKU',
          chave: sku.sku,
          artigoSku: artigo.artigoSku,
          code: skuIntegrado.failure.code,
          mensagem: skuIntegrado.failure.mensagem,
        })
      }
    }

    const resultado = criarResultado({
      tipo: 'ARTIGO_SKU',
      recebidos,
      integrados,
      falhas,
    })

    if (houveFalha(resultado)) {
      await this.notificar(steps, input, resultado)
    } else {
      this.logger.info('Integração de produtos concluída sem falhas', {
        requestId: input.requestId,
        integrados,
      })
    }

    return resultado
  }

  /**
   * Valida o lote inteiro acumulando falhas, em vez de parar na primeira. Um
   * lote de 500 artigos com 30 problemas de cadastro exigiria 30 ciclos de
   * correção se o relatório viesse um por vez.
   */
  private validar(brutos: readonly CreateArtigoInput[]): Validacao {
    const artigos: Artigo[] = []
    const falhas: FalhaIntegracao[] = []

    for (const [indice, bruto] of brutos.entries()) {
      try {
        artigos.push(createArtigo(bruto, indice))
      } catch (erro) {
        falhas.push(falhaDeValidacao(erro, indice))
      }
    }

    return falhas.length > 0 ? { ok: false, falhas } : { ok: true, artigos }
  }

  private skusOrfaos(artigo: Artigo): FalhaIntegracao[] {
    return artigo.skus.map(sku => ({
      tipo: 'SKU' as const,
      chave: sku.sku,
      artigoSku: artigo.artigoSku,
      code: CODIGO_ARTIGO_PAI_FALHOU,
      mensagem: `SKU não enviado: a integração do artigo ${artigo.artigoSku} falhou`,
    }))
  }

  /**
   * Passo `run` e não `tryRun`: se o callback não chega, a run precisa falhar e
   * aparecer na UI (RF-24). Engolir aqui esconderia o único sinal que o cliente
   * tinha de que algo deu errado.
   *
   * Id constante garante uma notificação por run mesmo com replays (RF-23).
   */
  private async notificar(
    steps: StepRunner,
    input: IntegrarProdutosInput,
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
  if (erro instanceof SkuInvalidoError) {
    return {
      tipo: 'SKU',
      chave: erro.chave,
      artigoSku: erro.artigoSku,
      code: erro.code,
      mensagem: erro.message,
    }
  }

  if (erro instanceof ArtigoInvalidoError) {
    return {
      tipo: 'ARTIGO',
      chave: erro.chave,
      code: erro.code,
      mensagem: erro.message,
    }
  }

  return {
    tipo: 'ARTIGO',
    chave: `#${indice}`,
    code: CODIGO_ERRO_DESCONHECIDO,
    mensagem: erro instanceof Error ? erro.message : String(erro),
  }
}
