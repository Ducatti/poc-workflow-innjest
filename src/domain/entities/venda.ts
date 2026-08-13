import { VendaInvalidaError } from '../errors/domain.errors.js'
import {
  exigirDataIso,
  exigirNumeroPositivo,
  exigirTexto,
  limitarTamanho,
  limpar,
  semUndefined,
  type Lancar,
} from '../validation/campos.js'
import {
  arredondarMoeda,
  equivalente,
  somarMoeda,
} from '../validation/dinheiro.js'

export const VENDA_ID_MAX_LENGTH = 60
export const SKU_MAX_LENGTH = 60

/** Diferença aceita entre o total da venda e a soma dos pagamentos. */
export const TOLERANCIA_PAGAMENTO = 0.01

/**
 * Formas de pagamento aceitas. Lista fechada porque o mapper fiscal traduz cada
 * uma para o `tPag` da NFe — uma forma desconhecida viraria documento fiscal
 * inválido lá na frente, e é melhor recusar na validação.
 */
export const FORMAS_PAGAMENTO = [
  'DINHEIRO',
  'CHEQUE',
  'CREDITO',
  'DEBITO',
  'VALE',
  'PIX',
  'OUTRO',
] as const

export type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number]

/** Ver a nota em [SkuOpcionais](sku.ts): carga em trânsito, não regra nossa. */
export interface ItemVendaOpcionais {
  readonly ncm?: string
  readonly cfop?: string
  readonly unidadeComercial?: string
  readonly codigoEan?: string
}

export interface ItemVenda {
  /** Sequencial dentro da venda. É a chave do item — vira id de passo. */
  readonly numeroItem: number
  readonly sku: string
  readonly artigoSku: string
  readonly descricao: string
  readonly quantidade: number
  readonly valorUnitario: number
  readonly valorDesconto: number
  /** Derivado: `quantidade * valorUnitario - valorDesconto`. */
  readonly valorTotal: number
  readonly opcionais: ItemVendaOpcionais
}

export interface PagamentoVendaOpcionais {
  readonly parcelas?: number
  readonly autorizacao?: string
  readonly bandeira?: string
}

export interface PagamentoVenda {
  readonly forma: FormaPagamento
  readonly valor: number
  readonly opcionais: PagamentoVendaOpcionais
}

export interface ClienteVenda {
  readonly documento?: string
  readonly nome?: string
}

export interface VendaOpcionais {
  readonly cliente?: ClienteVenda
  readonly observacao?: string
}

export interface Venda {
  /** Chave de negócio: id de passo, chave de idempotência e correlação do retorno fiscal. */
  readonly vendaId: string
  readonly lojaId: string
  readonly pdvId: string
  readonly emitidaEm: string
  readonly itens: readonly ItemVenda[]
  readonly pagamentos: readonly PagamentoVenda[]
  /** Derivados, todos arredondados em duas casas. */
  readonly valorBruto: number
  readonly valorDesconto: number
  readonly valorTotal: number
  readonly opcionais: VendaOpcionais
}

// ─── Shape do fio, como o PDV envia (`PascalCase`) ───────────────────────────

export interface CreateItemVendaInput {
  NumeroItem: number
  Sku: string
  Artigo_Sku: string
  Descricao: string
  Quantidade: number
  ValorUnitario: number
  ValorDesconto?: number
  Ncm?: string
  Cfop?: string
  UnidadeComercial?: string
  CodigoEAN?: string
}

export interface CreatePagamentoVendaInput {
  Forma: string
  Valor: number
  Parcelas?: number
  Autorizacao?: string
  Bandeira?: string
}

export interface CreateClienteVendaInput {
  Documento?: string
  Nome?: string
}

export interface CreateVendaInput {
  Venda_Id: string
  Loja_Id: string
  Pdv_Id: string
  EmitidaEm: string
  Itens: CreateItemVendaInput[]
  Pagamentos: CreatePagamentoVendaInput[]
  Cliente?: CreateClienteVendaInput
  Observacao?: string
}

function validarItens(
  entrada: readonly CreateItemVendaInput[],
  lancar: Lancar
): readonly ItemVenda[] {
  if (entrada.length === 0) {
    lancar('Venda deve ter pelo menos um item')
  }

  // Número de item duplicado geraria dois passos de baixa com o mesmo id, e o
  // motor memoizaria o segundo em silêncio — baixando menos estoque do que a
  // venda consumiu. Mesmo raciocínio da INV-A07 em artigo.ts.
  const vistos = new Set<number>()

  return Object.freeze(
    entrada.map(bruto => {
      const numeroItem = bruto.NumeroItem
      if (!Number.isInteger(numeroItem) || numeroItem < 1) {
        lancar('Itens[].NumeroItem deve ser um inteiro maior ou igual a 1')
      }
      if (vistos.has(numeroItem)) {
        lancar(`NumeroItem duplicado na venda: ${numeroItem}`)
      }
      vistos.add(numeroItem)

      const rotulo = `Itens[${numeroItem}]`

      const sku = limitarTamanho(
        exigirTexto(bruto.Sku, `${rotulo}.Sku`, lancar),
        `${rotulo}.Sku`,
        SKU_MAX_LENGTH,
        lancar
      )

      const quantidade = exigirNumeroPositivo(
        bruto.Quantidade,
        `${rotulo}.Quantidade`,
        lancar
      )
      const valorUnitario = exigirNumeroPositivo(
        bruto.ValorUnitario,
        `${rotulo}.ValorUnitario`,
        lancar
      )

      const valorDesconto = arredondarMoeda(bruto.ValorDesconto ?? 0)
      if (!Number.isFinite(valorDesconto) || valorDesconto < 0) {
        lancar(`${rotulo}.ValorDesconto deve ser um número não negativo`)
      }

      const valorBruto = arredondarMoeda(quantidade * valorUnitario)
      if (valorDesconto > valorBruto) {
        lancar(
          `${rotulo}.ValorDesconto não pode ser maior que o valor bruto do item`
        )
      }

      return Object.freeze({
        numeroItem,
        sku,
        artigoSku: exigirTexto(
          bruto.Artigo_Sku,
          `${rotulo}.Artigo_Sku`,
          lancar
        ),
        descricao: exigirTexto(bruto.Descricao, `${rotulo}.Descricao`, lancar),
        quantidade,
        valorUnitario,
        valorDesconto,
        valorTotal: arredondarMoeda(valorBruto - valorDesconto),
        opcionais: Object.freeze(
          semUndefined<ItemVendaOpcionais>({
            ncm: limpar(bruto.Ncm),
            cfop: limpar(bruto.Cfop),
            unidadeComercial: limpar(bruto.UnidadeComercial),
            codigoEan: limpar(bruto.CodigoEAN),
          })
        ),
      })
    })
  )
}

function validarPagamentos(
  entrada: readonly CreatePagamentoVendaInput[],
  lancar: Lancar
): readonly PagamentoVenda[] {
  if (entrada.length === 0) {
    lancar('Venda deve ter pelo menos uma forma de pagamento')
  }

  return Object.freeze(
    entrada.map((bruto, indice) => {
      const rotulo = `Pagamentos[${indice}]`
      const forma = limpar(bruto.Forma)?.toUpperCase()

      if (forma === undefined || !ehFormaPagamento(forma)) {
        lancar(
          `${rotulo}.Forma deve ser uma de: ${FORMAS_PAGAMENTO.join(', ')}`
        )
      }

      const parcelas = bruto.Parcelas
      if (
        parcelas !== undefined &&
        parcelas !== null &&
        (!Number.isInteger(parcelas) || parcelas < 1)
      ) {
        lancar(`${rotulo}.Parcelas deve ser um inteiro maior ou igual a 1`)
      }

      return Object.freeze({
        forma,
        valor: arredondarMoeda(
          exigirNumeroPositivo(bruto.Valor, `${rotulo}.Valor`, lancar)
        ),
        opcionais: Object.freeze(
          semUndefined<PagamentoVendaOpcionais>({
            parcelas: parcelas ?? undefined,
            autorizacao: limpar(bruto.Autorizacao),
            bandeira: limpar(bruto.Bandeira),
          })
        ),
      })
    })
  )
}

function ehFormaPagamento(valor: string): valor is FormaPagamento {
  return (FORMAS_PAGAMENTO as readonly string[]).includes(valor)
}

function clienteOpcional(
  bruto: CreateClienteVendaInput | undefined
): ClienteVenda | undefined {
  if (bruto === undefined) return undefined

  const cliente = semUndefined<ClienteVenda>({
    documento: limpar(bruto.Documento),
    nome: limpar(bruto.Nome),
  })

  // Consumidor não identificado é o caso normal no PDV: `Cliente: {}` não deve
  // virar um objeto vazio no documento fiscal.
  return Object.keys(cliente).length === 0 ? undefined : Object.freeze(cliente)
}

/**
 * Único caminho válido para produzir uma Venda. Valida, traduz do shape do fio
 * para a entidade e **deriva** os totais.
 *
 * Totais derivados e não recebidos por decisão explícita (ADR-011): o PDV manda
 * quantidade, preço e desconto, e um total enviado que discorda dos itens é uma
 * ambiguidade sem resposta certa — qual dos dois vale? A coerência é conferida
 * contra os pagamentos, que é o número que o caixa de fato recebeu.
 *
 * Diferente da validação de produtos, aqui **não** se acumulam falhas: uma venda
 * é uma unidade indivisível. Metade de uma venda persistida não é um estado que
 * alguém pediu, e a primeira invariante violada já basta para recusar.
 */
export function createVenda(input: CreateVendaInput): Venda {
  const chave = limpar(input.Venda_Id) ?? '#sem-id'
  const lancar: Lancar = mensagem => {
    throw new VendaInvalidaError(mensagem, chave)
  }

  const vendaId = limitarTamanho(
    exigirTexto(input.Venda_Id, 'Venda_Id', lancar),
    'Venda_Id',
    VENDA_ID_MAX_LENGTH,
    lancar
  )

  const lojaId = exigirTexto(input.Loja_Id, 'Loja_Id', lancar)
  const pdvId = exigirTexto(input.Pdv_Id, 'Pdv_Id', lancar)
  const emitidaEm = exigirDataIso(input.EmitidaEm, 'EmitidaEm', lancar)

  const itens = validarItens(input.Itens ?? [], lancar)
  const pagamentos = validarPagamentos(input.Pagamentos ?? [], lancar)

  const valorBruto = somarMoeda(
    itens.map(item => arredondarMoeda(item.quantidade * item.valorUnitario))
  )
  const valorDesconto = somarMoeda(itens.map(item => item.valorDesconto))
  const valorTotal = somarMoeda(itens.map(item => item.valorTotal))
  const valorPago = somarMoeda(pagamentos.map(pagamento => pagamento.valor))

  // A conferência que importa: o documento fiscal declara o que foi pago, e uma
  // venda em que o caixa não fecha com os itens não pode virar NFe.
  if (!equivalente(valorPago, valorTotal, TOLERANCIA_PAGAMENTO)) {
    lancar(
      `Soma dos pagamentos (${valorPago.toFixed(2)}) diverge do total da venda ` +
        `(${valorTotal.toFixed(2)})`
    )
  }

  return Object.freeze({
    vendaId,
    lojaId,
    pdvId,
    emitidaEm,
    itens,
    pagamentos,
    valorBruto,
    valorDesconto,
    valorTotal,
    opcionais: Object.freeze(
      semUndefined<VendaOpcionais>({
        cliente: clienteOpcional(input.Cliente),
        observacao: limpar(input.Observacao),
      })
    ),
  })
}

/**
 * Etapas de negócio que o relatório conta: persistir a venda, obter a nota e
 * baixar o estoque de cada item.
 *
 * Conta sobre o payload bruto, não sobre a entidade: `recebidos` precisa ser
 * reportável mesmo quando a validação rejeitou a venda inteira.
 */
export function contarEtapasDaVenda(input: CreateVendaInput): number {
  return 2 + (input.Itens?.length ?? 0)
}
