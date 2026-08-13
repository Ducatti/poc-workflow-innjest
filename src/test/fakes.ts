import { Inngest } from 'inngest'
import { vi } from 'vitest'
import type { ClientCallbackGateway } from '../application/ports/client-callback.gateway.js'
import type { CorePrecoGateway } from '../application/ports/core-preco.gateway.js'
import type { CoreProdutoGateway } from '../application/ports/core-produto.gateway.js'
import type { DatabaseProbe } from '../application/ports/database-probe.js'
import type {
  EnfileirarPrecosInput,
  EnfileirarProdutosInput,
  EnfileirarVendaInput,
  IntegrationQueue,
  PublicarRetornoFiscalInput,
} from '../application/ports/integration-queue.js'
import type { Logger } from '../application/ports/logger.js'
import type { ProductRepository } from '../application/ports/product.repository.js'
import type {
  EsperaExterna,
  StepFailure,
  StepRunner,
} from '../application/ports/step-runner.js'
import type {
  BaixarEstoqueInput,
  EstoqueRepository,
} from '../application/ports/estoque.repository.js'
import type {
  EmissorFiscalGateway,
  SolicitacaoAceita,
} from '../application/ports/emissor-fiscal.gateway.js'
import type { VendaRepository } from '../application/ports/venda.repository.js'
import { EnfileirarIntegracaoPrecosUseCase } from '../application/use-cases/enfileirar-integracao-precos.usecase.js'
import { EnfileirarIntegracaoProdutosUseCase } from '../application/use-cases/enfileirar-integracao-produtos.usecase.js'
import { EnfileirarVendaUseCase } from '../application/use-cases/enfileirar-venda.usecase.js'
import { GetProductUseCase } from '../application/use-cases/get-product.usecase.js'
import { ListProductsUseCase } from '../application/use-cases/list-products.usecase.js'
import { RegistrarRetornoFiscalUseCase } from '../application/use-cases/registrar-retorno-fiscal.usecase.js'
import { VerificarProntidaoUseCase } from '../application/use-cases/verificar-prontidao.usecase.js'
import type { Artigo } from '../domain/entities/artigo.js'
import type { BaixaEstoque } from '../domain/entities/estoque.js'
import type { RelatorioFalhas } from '../domain/entities/integracao-resultado.js'
import type { NotaFiscal } from '../domain/entities/nota-fiscal.js'
import type { Preco } from '../domain/entities/preco.js'
import { createProduct, type Product } from '../domain/entities/product.js'
import type { Sku } from '../domain/entities/sku.js'
import type { Venda } from '../domain/entities/venda.js'
import {
  CODIGO_ERRO_DESCONHECIDO,
  DomainError,
} from '../domain/errors/domain.errors.js'
import type {
  AppDependencies,
  InngestDependencies,
} from '../presentation/http/server.js'

/** Logger espionável — nenhuma saída, mas dá para assertar as chamadas. */
export function createLoggerSpy(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}

/** Adaptador de persistência controlável pelo teste. */
export function createProductRepositoryStub(
  products: Product[] = []
): ProductRepository {
  return {
    findAll: vi.fn(async () => products),
    findById: vi.fn(async (id: string) => products.find(p => p.id === id) ?? null),
  }
}

export const PRODUCT_FIXTURES: Product[] = [
  createProduct({ id: '1', name: 'Teclado mecânico', price: 450 }),
  createProduct({ id: '2', name: 'Monitor 27"', price: 1800 }),
]

// ─── Integração ──────────────────────────────────────────────────────────────

export interface StepRunnerSpy extends StepRunner {
  /** Ids na ordem em que foram executados. Assertar ordem é comparar strings. */
  readonly ids: string[]
  /** Esperas registradas, para assertar sinal, correlação e prazo. */
  readonly esperas: { id: string; espera: EsperaExterna }[]
}

/**
 * `StepRunner` que executa na hora e registra os ids.
 *
 * Espelha o adaptador real de propósito: chama `fn()`, captura o erro e traduz
 * para `StepFailure` pelo `code` do erro de domínio. Assim o teste programa o
 * **gateway** para falhar — como na produção — em vez de programar o runner, e a
 * conversão erro → falha fica exercitada.
 */
export interface StepRunnerSpyOptions {
  /**
   * O que o `waitFor` devolve, por id de passo. Ausente é `null` — o caminho do
   * prazo esgotado, que precisa ser tão fácil de testar quanto o feliz.
   */
  readonly sinais?: Readonly<Record<string, unknown>>
}

export function createStepRunnerSpy({
  sinais = {},
}: StepRunnerSpyOptions = {}): StepRunnerSpy {
  const ids: string[] = []
  const esperas: { id: string; espera: EsperaExterna }[] = []

  return {
    ids,
    esperas,
    async run(id, fn) {
      ids.push(id)
      return fn()
    },
    async tryRun(id, fn) {
      ids.push(id)
      try {
        return { ok: true, value: await fn() }
      } catch (erro) {
        return { ok: false, failure: falhaDe(erro) }
      }
    },
    async waitFor(id, espera) {
      ids.push(id)
      esperas.push({ id, espera })
      // `?? null` e não `undefined`: o contrato do port é `T | null`, e um
      // `undefined` vazando faria o teste passar onde a produção quebraria.
      return (sinais[id] ?? null) as never
    },
  }
}

function falhaDe(erro: unknown): StepFailure {
  if (erro instanceof DomainError) {
    return { code: erro.code, mensagem: erro.message }
  }
  return {
    code: CODIGO_ERRO_DESCONHECIDO,
    mensagem: erro instanceof Error ? erro.message : String(erro),
  }
}

export interface CoreGatewaySpy extends CoreProdutoGateway, CorePrecoGateway {
  /** Chaves recebidas, na ordem. */
  readonly artigos: string[]
  readonly skus: string[]
  readonly precos: string[]
}

/**
 * Gateway do core controlável por chave.
 *
 * @param falhas mapa `chave -> erro`. A chave é `artigoSku`, `sku` ou a chave
 *   composta do preço — a mesma que aparece no relatório de falhas, então o
 *   cenário do teste se lê como o cenário de produção.
 */
export function createCoreGatewaySpy(
  falhas: Record<string, Error> = {}
): CoreGatewaySpy {
  const artigos: string[] = []
  const skus: string[] = []
  const precos: string[] = []

  const talvezFalhar = (chave: string) => {
    const erro = falhas[chave]
    if (erro) throw erro
  }

  return {
    artigos,
    skus,
    precos,
    async integrarArtigo(artigo: Artigo) {
      artigos.push(artigo.artigoSku)
      talvezFalhar(artigo.artigoSku)
    },
    async integrarSku(sku: Sku) {
      skus.push(sku.sku)
      talvezFalhar(sku.sku)
    },
    async integrarPreco(preco: Preco) {
      precos.push(preco.chave)
      talvezFalhar(preco.chave)
    },
  }
}

export interface CallbackGatewaySpy extends ClientCallbackGateway {
  readonly chamadas: { url: string; relatorio: RelatorioFalhas }[]
}

export function createCallbackGatewaySpy(erro?: Error): CallbackGatewaySpy {
  const chamadas: { url: string; relatorio: RelatorioFalhas }[] = []

  return {
    chamadas,
    async notificarFalhas(url, relatorio) {
      chamadas.push({ url, relatorio })
      if (erro) throw erro
    },
  }
}

export interface IntegrationQueueSpy extends IntegrationQueue {
  readonly produtos: EnfileirarProdutosInput[]
  readonly precos: EnfileirarPrecosInput[]
  readonly vendas: EnfileirarVendaInput[]
  readonly retornosFiscais: PublicarRetornoFiscalInput[]
}

export function createIntegrationQueueSpy(
  eventId = 'evt-teste'
): IntegrationQueueSpy {
  const produtos: EnfileirarProdutosInput[] = []
  const precos: EnfileirarPrecosInput[] = []
  const vendas: EnfileirarVendaInput[] = []
  const retornosFiscais: PublicarRetornoFiscalInput[] = []

  return {
    produtos,
    precos,
    vendas,
    retornosFiscais,
    async enfileirarProdutos(input) {
      produtos.push(input)
      return { eventId }
    },
    async enfileirarPrecos(input) {
      precos.push(input)
      return { eventId }
    },
    async enfileirarVenda(input) {
      vendas.push(input)
      return { eventId }
    },
    async publicarRetornoFiscal(input) {
      retornosFiscais.push(input)
      return { eventId }
    },
  }
}

// ─── Venda ───────────────────────────────────────────────────────────────────

export interface VendaRepositorySpy extends VendaRepository {
  readonly salvas: Venda[]
  readonly notas: NotaFiscal[]
}

export function createVendaRepositorySpy(erro?: Error): VendaRepositorySpy {
  const salvas: Venda[] = []
  const notas: NotaFiscal[] = []

  return {
    salvas,
    notas,
    async salvar(venda) {
      if (erro) throw erro
      salvas.push(venda)
    },
    async registrarNotaFiscal(nota) {
      if (erro) throw erro
      notas.push(nota)
    },
  }
}

export interface EstoqueRepositorySpy extends EstoqueRepository {
  /** Baixas aceitas, na ordem — `sku` e `numeroItem` de cada uma. */
  readonly baixas: BaixarEstoqueInput[]
}

/**
 * @param falhas mapa `sku -> erro`. A chave é a mesma que aparece no relatório,
 *   então o cenário do teste se lê como o cenário de produção.
 * @param saldoInicial saldo devolvido antes da baixa; o "depois" é derivado.
 */
export function createEstoqueRepositorySpy(
  falhas: Record<string, Error> = {},
  saldoInicial = 100
): EstoqueRepositorySpy {
  const baixas: BaixarEstoqueInput[] = []

  return {
    baixas,
    async baixar(input): Promise<BaixaEstoque> {
      const erro = falhas[input.sku]
      if (erro) throw erro

      baixas.push(input)
      return {
        sku: input.sku,
        numeroItem: input.numeroItem,
        quantidade: input.quantidade,
        saldoAnterior: saldoInicial,
        saldoAtual: saldoInicial - input.quantidade,
        jaAplicada: false,
      }
    },
  }
}

export interface EmissorFiscalGatewaySpy extends EmissorFiscalGateway {
  readonly solicitacoes: string[]
}

export function createEmissorFiscalGatewaySpy(
  erro?: Error
): EmissorFiscalGatewaySpy {
  const solicitacoes: string[] = []

  return {
    solicitacoes,
    async solicitarEmissao(venda): Promise<SolicitacaoAceita> {
      solicitacoes.push(venda.vendaId)
      if (erro) throw erro
      return { protocolo: `ENV-${venda.vendaId}` }
    },
  }
}

export function createDatabaseProbeStub(saudavel = true): DatabaseProbe {
  return { ping: vi.fn(async () => saudavel) }
}

/** Relógio fixo, para o `ocorridoEm` do relatório ser assertável. */
export const AGORA_FIXO = new Date('2026-08-07T14:32:10.482Z')
export const agoraFixo = () => AGORA_FIXO

// ─── Grafo do adaptador HTTP ─────────────────────────────────────────────────

export const CALLBACK_URL = 'https://cliente.exemplo.com/hooks/integracao'

/**
 * Cliente e funções do Inngest para os testes de HTTP.
 *
 * Cliente real com `isDev`, sem funções: `serve()` exige os dois, e um cliente de
 * verdade garante que o handler seja registrado como em produção. Nenhum teste de
 * rota dispara evento, então não há tráfego para o servidor do Inngest.
 */
export function createInngestDepsStub(): InngestDependencies {
  return {
    client: new Inngest({ id: 'teste', isDev: true }),
    functions: [],
    servePath: '/api/inngest',
  }
}

/**
 * Grafo completo com dublês, pronto para `buildServer(deps)`.
 * Note que trocar uma dependência é passar outro objeto — não existe container
 * global para mutar.
 */
export function createAppDependencies(
  overrides: Partial<AppDependencies> = {}
): AppDependencies {
  const logger = overrides.logger ?? createLoggerSpy()
  const repository = createProductRepositoryStub(PRODUCT_FIXTURES)

  return {
    logger,
    listProducts: new ListProductsUseCase(repository, logger),
    getProduct: new GetProductUseCase(repository, logger),
    enfileirarProdutos: new EnfileirarIntegracaoProdutosUseCase(
      createIntegrationQueueSpy(),
      logger
    ),
    enfileirarPrecos: new EnfileirarIntegracaoPrecosUseCase(
      createIntegrationQueueSpy(),
      logger
    ),
    enfileirarVenda: new EnfileirarVendaUseCase(
      createIntegrationQueueSpy(),
      logger
    ),
    registrarRetornoFiscal: new RegistrarRetornoFiscalUseCase(
      createIntegrationQueueSpy(),
      logger
    ),
    verificarProntidao: new VerificarProntidaoUseCase(
      createDatabaseProbeStub(),
      logger
    ),
    inngest: createInngestDepsStub(),
    ...overrides,
  }
}

/** Grafo com um repositório específico — usado nos testes de error handler. */
export function createAppDependenciesCom(
  repository: ProductRepository,
  logger: Logger = createLoggerSpy()
): AppDependencies {
  return createAppDependencies({
    logger,
    listProducts: new ListProductsUseCase(repository, logger),
    getProduct: new GetProductUseCase(repository, logger),
  })
}
