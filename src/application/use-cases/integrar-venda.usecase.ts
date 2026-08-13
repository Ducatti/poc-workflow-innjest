import {
  criarRelatorioFalhas,
  criarResultado,
  houveFalha,
  type FalhaIntegracao,
  type IntegracaoResultado,
} from '../../domain/entities/integracao-resultado.js'
import {
  createNotaFiscal,
  foiAutorizada,
  resumoDaNota,
  type CreateNotaFiscalInput,
  type NotaFiscal,
} from '../../domain/entities/nota-fiscal.js'
import {
  contarEtapasDaVenda,
  createVenda,
  type CreateVendaInput,
  type Venda,
} from '../../domain/entities/venda.js'
import {
  CODIGO_ERRO_DESCONHECIDO,
  CODIGO_NOTA_FISCAL_NAO_EMITIDA,
  NotaFiscalInvalidaError,
  NotaFiscalNaoRetornouError,
  NotaFiscalRejeitadaError,
  VendaInvalidaError,
} from '../../domain/errors/domain.errors.js'
import type { ClientCallbackGateway } from '../ports/client-callback.gateway.js'
import type { EmissorFiscalGateway } from '../ports/emissor-fiscal.gateway.js'
import type { EstoqueRepository } from '../ports/estoque.repository.js'
import type { Logger } from '../ports/logger.js'
import type { StepRunner } from '../ports/step-runner.js'
import type { VendaRepository } from '../ports/venda.repository.js'

export interface IntegrarVendaInput {
  readonly requestId: string
  readonly callbackUrl: string
  readonly venda: CreateVendaInput
  /** Id da run no motor de workflow — vai no relatório para correlacionar. */
  readonly runId: string
}

/**
 * Nome do sinal que carrega o veredito do autorizador fiscal.
 *
 * Declarado aqui, e não no adaptador do motor, porque quem espera é este use
 * case: o nome é parte da orquestração, do mesmo jeito que a ordem dos passos.
 * O adaptador (`presentation/inngest/events.ts`) importa esta constante para
 * montar o `eventType`, então os dois lados não têm como divergir — ver ADR-010.
 */
export const SINAL_RETORNO_FISCAL = 'venda/nota.retornada'

/** Campo que correlaciona a run com o sinal. Presente nos dois eventos. */
export const CORRELACAO_VENDA = 'vendaId'

/** Prazo padrão de espera pelo autorizador. Sobrescrito por env na demo. */
export const PRAZO_NOTA_FISCAL = '15m'

export const STEP_VALIDAR_VENDA = 'validar-venda'
export const STEP_PERSISTIR_VENDA = 'persistir-venda'
export const STEP_SOLICITAR_NOTA = 'solicitar-nota-fiscal'
export const STEP_AGUARDAR_NOTA = 'aguardar-nota-fiscal'
export const STEP_REGISTRAR_NOTA = 'registrar-nota-fiscal'
export const STEP_CALLBACK_VENDA = 'callback-falhas'

/** Id derivado de chave de negócio: id instável rebaixaria o estoque no replay. */
export const idDaBaixa = (numeroItem: number, sku: string) =>
  `estoque:${numeroItem}:${sku}`

/** O payload do sinal externo, como o adaptador o entrega. */
export interface RetornoFiscal {
  readonly vendaId: string
  readonly nota: CreateNotaFiscalInput
}

export interface IntegrarVendaResultado extends IntegracaoResultado {
  readonly vendaId: string
  readonly notaFiscal: string | null
}

/**
 * Orquestra a venda: persistir, emitir documento fiscal e baixar estoque (UC-03).
 *
 * O que este workflow tem e os dois anteriores não: uma **espera**. O passo
 * `aguardar-nota-fiscal` suspende a run até o autorizador devolver o veredito,
 * sem processo ocupado no meio e sobrevivendo a restart do container. É a
 * diferença entre orquestrar um sistema assíncrono e ficar em `while` com
 * `setTimeout`.
 *
 * A ordem não é arbitrária, cada aresta é uma regra:
 *
 * 1. `validar-venda` — invariantes antes de tocar em banco ou emissor.
 * 2. `persistir-venda` — a venda existe no banco **antes** de virar documento
 *    fiscal. Se o emissor autorizar e nós não tivermos gravado, existe uma NFe
 *    no mundo sem venda correspondente aqui — o pior estado possível.
 * 3. `solicitar-nota-fiscal` — dispara a emissão e devolve na hora.
 * 4. `aguardar-nota-fiscal` — suspende até o sinal correlacionado por `vendaId`.
 * 5. `registrar-nota-fiscal` — grava o veredito, autorizado ou não.
 * 6. `estoque:<n>:<sku>` — só depois de autorizada (RF-42). Baixar estoque de
 *    venda que a SEFAZ recusou some com mercadoria que continua na prateleira.
 *
 * Falha de item **não** aborta o laço (ADR-007, herdado): um SKU sem cadastro de
 * estoque não deve impedir a baixa dos outros nove itens da mesma venda.
 */
export class IntegrarVendaUseCase {
  constructor(
    private readonly vendas: VendaRepository,
    private readonly estoque: EstoqueRepository,
    private readonly emissor: EmissorFiscalGateway,
    private readonly callback: ClientCallbackGateway,
    private readonly logger: Logger,
    /** Injetado para o relatório ser determinístico em teste. */
    private readonly agora: () => Date = () => new Date(),
    private readonly prazoNotaFiscal: string = PRAZO_NOTA_FISCAL
  ) {}

  async execute(
    input: IntegrarVendaInput,
    steps: StepRunner
  ): Promise<IntegrarVendaResultado> {
    const recebidos = contarEtapasDaVenda(input.venda)

    // Como no workflow de produtos, o passo devolve o veredito em vez de lançar:
    // validação é pura, retentar não muda o resultado, e deixá-la lançar dentro
    // do passo perderia a causa na serialização (ADR-003).
    const validacao = await steps.run(STEP_VALIDAR_VENDA, async () =>
      this.validar(input.venda)
    )

    if (!validacao.ok) {
      this.logger.warn('Venda rejeitada na validação', {
        requestId: input.requestId,
        mensagem: validacao.falha.mensagem,
      })

      await this.encerrarComFalha(steps, input, {
        recebidos,
        integrados: 0,
        falhas: [validacao.falha],
      })

      // Não-retentável na borda: o payload não melhora sozinho.
      throw new VendaInvalidaError(validacao.falha.mensagem, validacao.falha.chave)
    }

    const venda = validacao.venda
    const falhas: FalhaIntegracao[] = []
    let integrados = 0

    // `run` e não `tryRun`: sem a venda gravada não faz sentido emitir nota.
    await steps.run(STEP_PERSISTIR_VENDA, async () => {
      await this.vendas.salvar(venda)
      return { vendaId: venda.vendaId, itens: venda.itens.length }
    })
    integrados++

    await steps.run(STEP_SOLICITAR_NOTA, async () => {
      const { protocolo } = await this.emissor.solicitarEmissao(venda)
      this.logger.info('Emissão de documento fiscal solicitada', {
        requestId: input.requestId,
        vendaId: venda.vendaId,
        protocolo,
      })
      return { protocolo, solicitadaEm: this.agora().toISOString() }
    })

    const nota = await this.aguardarNota(steps, venda)

    if (nota === null) {
      // Prazo esgotado. A venda está gravada e sem documento fiscal — estado que
      // existe de verdade no varejo (contingência) e que o cliente precisa
      // conhecer para decidir entre reemitir e cancelar.
      const erro = new NotaFiscalNaoRetornouError(
        venda.vendaId,
        this.prazoNotaFiscal
      )

      this.logger.error('Autorizador fiscal não retornou no prazo', {
        requestId: input.requestId,
        vendaId: venda.vendaId,
        prazo: this.prazoNotaFiscal,
      })

      await this.encerrarComFalha(steps, input, {
        recebidos,
        integrados,
        falhas: [
          {
            tipo: 'NOTA_FISCAL',
            chave: venda.vendaId,
            code: erro.code,
            mensagem: erro.message,
          },
          ...this.itensSemBaixa(venda, erro.code),
        ],
      })

      throw erro
    }

    await steps.run(STEP_REGISTRAR_NOTA, async () => {
      await this.vendas.registrarNotaFiscal(nota)
      return { status: nota.status, chaveAcesso: nota.chaveAcesso }
    })

    if (!foiAutorizada(nota)) {
      const erro = new NotaFiscalRejeitadaError(
        venda.vendaId,
        nota.motivo ?? 'sem motivo informado',
        nota.opcionais.codigoStatus
      )

      this.logger.warn('Documento fiscal rejeitado', {
        requestId: input.requestId,
        vendaId: venda.vendaId,
        codigoStatus: nota.opcionais.codigoStatus,
        motivo: nota.motivo,
      })

      // Rejeição é dado de negócio, não falha de sistema: a run termina verde,
      // com o relatório no callback. Pintar de vermelho toda venda que a SEFAZ
      // recusa treinaria o plantão a ignorar a UI.
      return this.encerrar(steps, input, venda, nota, {
        recebidos,
        // A nota foi registrada, mas não foi "integrada": o documento não
        // existe. Contá-la aqui faria o relatório dizer que deu certo em parte.
        integrados,
        falhas: [
          {
            tipo: 'NOTA_FISCAL',
            chave: venda.vendaId,
            code: erro.code,
            mensagem: erro.message,
          },
          ...this.itensSemBaixa(venda, erro.code),
        ],
      })
    }

    integrados++

    for (const item of venda.itens) {
      const baixa = await steps.tryRun(
        idDaBaixa(item.numeroItem, item.sku),
        async () =>
          this.estoque.baixar({
            sku: item.sku,
            quantidade: item.quantidade,
            vendaId: venda.vendaId,
            numeroItem: item.numeroItem,
          })
      )

      if (baixa.ok) {
        integrados++
        continue
      }

      falhas.push({
        tipo: 'ITEM',
        chave: item.sku,
        numeroItem: item.numeroItem,
        code: baixa.failure.code,
        mensagem: baixa.failure.mensagem,
      })
    }

    return this.encerrar(steps, input, venda, nota, {
      recebidos,
      integrados,
      falhas,
    })
  }

  /**
   * Suspende a run até o autorizador devolver o veredito desta venda.
   *
   * O sinal chega como dado bruto de fora — quem o publica é o webhook, que já
   * validou a forma, mas o evento também pode ter sido republicado à mão. Por
   * isso a factory de domínio roda de novo aqui: é barato e fecha a porta.
   */
  private async aguardarNota(
    steps: StepRunner,
    venda: Venda
  ): Promise<NotaFiscal | null> {
    const retorno = await steps.waitFor<RetornoFiscal>(STEP_AGUARDAR_NOTA, {
      sinal: SINAL_RETORNO_FISCAL,
      correlacaoPor: CORRELACAO_VENDA,
      prazo: this.prazoNotaFiscal,
    })

    if (retorno === null) return null

    const nota = createNotaFiscal(retorno.nota)

    // A correlação do motor casa `data.vendaId`, que é o campo do **topo** do
    // evento; a nota carrega o dela aninhado. Num sinal publicado à mão os dois
    // podem discordar — e como a persistência grava por `nota.vendaId`, o
    // documento acabaria numa venda que não é esta.
    if (nota.vendaId !== venda.vendaId) {
      throw new NotaFiscalInvalidaError(
        `Retorno fiscal correlacionado à venda ${venda.vendaId} traz Venda_Id ${nota.vendaId}`,
        venda.vendaId
      )
    }

    return nota
  }

  private validar(bruta: CreateVendaInput): Validacao {
    try {
      return { ok: true, venda: createVenda(bruta) }
    } catch (erro) {
      return { ok: false, falha: falhaDeValidacao(erro) }
    }
  }

  /**
   * Itens que não tiveram baixa porque não houve documento fiscal autorizado.
   *
   * Existem no relatório com código próprio pelo mesmo motivo do
   * `ARTIGO_PAI_FALHOU` no workflow de produtos: sem eles, o cliente veria uma
   * venda "com falha" sem saber quais itens continuam contando como estoque.
   */
  private itensSemBaixa(venda: Venda, causa: string): FalhaIntegracao[] {
    return venda.itens.map(item => ({
      tipo: 'ITEM' as const,
      chave: item.sku,
      numeroItem: item.numeroItem,
      code: CODIGO_NOTA_FISCAL_NAO_EMITIDA,
      mensagem: `Estoque não baixado: a venda ${venda.vendaId} não tem documento fiscal autorizado (${causa})`,
    }))
  }

  private async encerrar(
    steps: StepRunner,
    input: IntegrarVendaInput,
    venda: Venda,
    nota: NotaFiscal,
    parcial: { recebidos: number; integrados: number; falhas: FalhaIntegracao[] }
  ): Promise<IntegrarVendaResultado> {
    const resultado = criarResultado({ tipo: 'VENDA', ...parcial })

    if (houveFalha(resultado)) {
      await this.notificar(steps, input, resultado)
    } else {
      this.logger.info('Venda integrada sem falhas', {
        requestId: input.requestId,
        vendaId: venda.vendaId,
        chaveAcesso: nota.chaveAcesso,
      })
    }

    return {
      ...resultado,
      vendaId: venda.vendaId,
      notaFiscal: resumoDaNota(nota),
    }
  }

  /** Caminho de falha em que ainda não há nota: valida e prazo esgotado. */
  private async encerrarComFalha(
    steps: StepRunner,
    input: IntegrarVendaInput,
    parcial: { recebidos: number; integrados: number; falhas: FalhaIntegracao[] }
  ): Promise<void> {
    await this.notificar(steps, input, criarResultado({ tipo: 'VENDA', ...parcial }))
  }

  /**
   * Passo `run` e não `tryRun`: se o callback não chega, a run precisa falhar e
   * aparecer na UI. Id constante garante uma notificação por run, mesmo com
   * replays.
   */
  private async notificar(
    steps: StepRunner,
    input: IntegrarVendaInput,
    resultado: IntegracaoResultado
  ): Promise<void> {
    await steps.run(STEP_CALLBACK_VENDA, async () => {
      const relatorio = criarRelatorioFalhas({
        resultado,
        requestId: input.requestId,
        runId: input.runId,
        ocorridoEm: this.agora().toISOString(),
      })

      this.logger.warn('Notificando falhas de venda ao cliente', {
        requestId: input.requestId,
        runId: input.runId,
        status: relatorio.status,
        falhas: relatorio.falhas.length,
      })

      await this.callback.notificarFalhas(input.callbackUrl, relatorio)
    })
  }
}

/** Resultado do passo de validação. Não lança: falha é dado, não exceção. */
type Validacao =
  | { readonly ok: true; readonly venda: Venda }
  | { readonly ok: false; readonly falha: FalhaIntegracao }

function falhaDeValidacao(erro: unknown): FalhaIntegracao {
  if (erro instanceof VendaInvalidaError) {
    return {
      tipo: 'VENDA',
      chave: erro.chave,
      code: erro.code,
      mensagem: erro.message,
    }
  }

  return {
    tipo: 'VENDA',
    chave: '#desconhecida',
    code: CODIGO_ERRO_DESCONHECIDO,
    mensagem: erro instanceof Error ? erro.message : String(erro),
  }
}
