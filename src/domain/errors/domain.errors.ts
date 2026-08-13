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
  // ─── Venda (spec 002) ──────────────────────────────────────────────────────
  'VENDA_INVALIDA',
  'NOTA_FISCAL_INVALIDA',
  'NOTA_FISCAL_REJEITADA',
  'NOTA_FISCAL_NAO_RETORNOU',
  'EMISSOR_INDISPONIVEL',
  'EMISSOR_REJEITOU_EMISSAO',
  'ESTOQUE_INSUFICIENTE',
  'SKU_SEM_ESTOQUE',
  'BANCO_INDISPONIVEL',
  'BANCO_CONFLITO',
  'NOTA_FISCAL_NAO_EMITIDA',
  'ERRO_DESCONHECIDO',
] as const

export type CodigoFalha = (typeof CODIGOS_FALHA)[number]

/**
 * Não é erro lançado: nenhum SKU de um artigo que falhou chega a ser enviado
 * (RF-11). Existe como código para o cliente não concluir que o core rejeitou o
 * SKU — ele não foi tentado, e a causa raiz está na mesma lista de falhas.
 */
export const CODIGO_ARTIGO_PAI_FALHOU: CodigoFalha = 'ARTIGO_PAI_FALHOU'

/**
 * Simétrico do anterior, no workflow de venda: item cujo estoque **não** foi
 * baixado porque a nota não chegou a ser autorizada. Sem estoque não tem baixa,
 * e sem código próprio o cliente concluiria que o banco recusou o movimento.
 */
export const CODIGO_NOTA_FISCAL_NAO_EMITIDA: CodigoFalha =
  'NOTA_FISCAL_NAO_EMITIDA'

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

// ─── Venda (spec 002) ────────────────────────────────────────────────────────

/**
 * A venda não passou nas invariantes. Diferente do lote de produtos, aqui a
 * falha é única: uma venda é indivisível, então não há lista de falhas a
 * acumular — a primeira invariante violada já recusa o documento inteiro.
 */
export class VendaInvalidaError extends DomainError {
  readonly code = 'VENDA_INVALIDA'

  constructor(
    message: string,
    readonly chave: string
  ) {
    super(message)
  }
}

/** O retorno do autorizador fiscal não bate com o contrato de nota fiscal. */
export class NotaFiscalInvalidaError extends DomainError {
  readonly code = 'NOTA_FISCAL_INVALIDA'

  constructor(
    message: string,
    readonly chave: string
  ) {
    super(message)
  }
}

/**
 * A SEFAZ (ou o emissor) recusou o documento. Não é falha de sistema: é
 * resposta de negócio, e retentar manda o mesmo XML e recebe a mesma recusa.
 */
export class NotaFiscalRejeitadaError extends DomainError {
  readonly code = 'NOTA_FISCAL_REJEITADA'

  constructor(
    readonly chave: string,
    readonly motivo: string,
    readonly codigoStatus?: string
  ) {
    super(
      `Nota fiscal da venda ${chave} rejeitada${codigoStatus ? ` (${codigoStatus})` : ''}: ${motivo}`
    )
  }
}

/**
 * O prazo de espera pelo retorno do autorizador esgotou.
 *
 * Não-retentável: reexecutar o passo não faz o autorizador responder mais
 * rápido, e a run precisa terminar reportando a venda sem documento fiscal em
 * vez de ficar pendurada.
 */
export class NotaFiscalNaoRetornouError extends DomainError {
  readonly code = 'NOTA_FISCAL_NAO_RETORNOU'

  constructor(
    readonly chave: string,
    readonly prazo: string
  ) {
    super(
      `O autorizador fiscal não retornou a nota da venda ${chave} em ${prazo}`
    )
  }
}

/** O serviço de emissão não respondeu (5xx, timeout, DNS, conexão recusada). */
export class EmissorFiscalIndisponivelError extends IndisponivelError {
  readonly code = 'EMISSOR_INDISPONIVEL'
}

/** O serviço de emissão recusou a solicitação (4xx que não 408/429). */
export class EmissorFiscalRejeitouError extends DomainError {
  readonly code = 'EMISSOR_REJEITOU_EMISSAO'

  constructor(message: string) {
    super(message)
  }
}

/**
 * Saldo menor do que a venda consumiu. Não-retentável: o número não sobe
 * sozinho, e a correção é reposição ou ajuste de inventário — trabalho humano.
 */
export class EstoqueInsuficienteError extends DomainError {
  readonly code = 'ESTOQUE_INSUFICIENTE'

  constructor(
    readonly sku: string,
    readonly solicitado: number,
    readonly disponivel: number
  ) {
    super(
      `Estoque insuficiente para ${sku}: solicitado ${solicitado}, disponível ${disponivel}`
    )
  }
}

/**
 * O SKU vendido não existe no controle de estoque — cadastro faltando, não
 * saldo zerado. Distinto de `EstoqueInsuficienteError` de propósito: a ação
 * corretiva é outra, e um relatório que confunde as duas manda o operador
 * repor um item que nunca foi cadastrado.
 */
export class SkuSemEstoqueError extends DomainError {
  readonly code = 'SKU_SEM_ESTOQUE'

  constructor(readonly sku: string) {
    super(`SKU ${sku} não está cadastrado no controle de estoque`)
  }
}

/**
 * O banco não respondeu. Transitório por natureza — failover, pool esgotado,
 * rede — então vale retentar, e é o motor que espera.
 */
export class BancoIndisponivelError extends IndisponivelError {
  readonly code = 'BANCO_INDISPONIVEL'
}

/**
 * O banco recusou o dado: chave duplicada, FK órfã, `NOT NULL` violado.
 *
 * Separado de `BancoIndisponivelError` porque a diferença é a política de
 * retry, não a origem. Uma violação de integridade é **determinística** —
 * retentar manda o mesmo dado e recebe a mesma recusa. Tratá-la como
 * indisponibilidade queima quatro tentativas e ainda reporta "banco fora do ar"
 * para um banco perfeitamente saudável, mandando o plantão investigar a coisa
 * errada.
 *
 * Foi exatamente o que aconteceu na demo: o emissor falso reiniciou, reemitiu
 * uma chave de acesso já usada, e o índice único recusou.
 */
export class BancoConflitoError extends DomainError {
  readonly code = 'BANCO_CONFLITO'

  constructor(message: string) {
    super(message)
  }
}
