import { eventType, staticSchema } from 'inngest'
import { SINAL_RETORNO_FISCAL } from '../../application/use-cases/integrar-venda.usecase.js'
import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
import type { CreateNotaFiscalInput } from '../../domain/entities/nota-fiscal.js'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'
import type { CreateVendaInput } from '../../domain/entities/venda.js'

/**
 * Contratos de evento — a borda de entrada do adaptador de workflow, na mesma
 * categoria dos schemas TypeBox de `presentation/http/schemas/`.
 *
 * SDK v4: não existe mais `EventSchemas` no cliente. Cada evento é declarado com
 * `eventType()`, que serve simultaneamente de trigger, de tipo do `event.data` no
 * handler e de fábrica tipada para o `send()`.
 *
 * `staticSchema<T>()` e não Zod: o TypeBox da borda HTTP já é a validação de
 * runtime, e as regras de negócio moram nas factories de domínio, executadas no
 * passo `validar-payload`. Um schema Zod aqui seria uma segunda definição do
 * mesmo contrato — dois lugares para esquecer de mudar. Ver ADR-004.
 */

export interface IntegracaoProdutosEventData extends Record<string, unknown> {
  requestId: string
  callbackUrl: string
  /** Shape do fio, sem transformação: o evento carrega o que o cliente mandou. */
  artigos: CreateArtigoInput[]
}

export interface IntegracaoPrecosEventData extends Record<string, unknown> {
  requestId: string
  callbackUrl: string
  precos: CreatePrecoInput[]
}

export interface VendaEventData extends Record<string, unknown> {
  requestId: string
  callbackUrl: string
  /**
   * Duplicado do `venda.Venda_Id` de propósito.
   *
   * O `match` do `waitForEvent` compara um caminho no `data` dos **dois**
   * eventos, e o retorno fiscal não carrega a venda inteira. Sem a chave no
   * topo do payload não existe expressão que correlacione os dois, e a run
   * ficaria esperando um sinal que nunca casa.
   */
  vendaId: string
  venda: CreateVendaInput
}

/**
 * O veredito do autorizador. Não dispara função nenhuma: **acorda** a run que
 * está suspensa em `aguardar-nota-fiscal`, casada pelo `vendaId`.
 */
export interface RetornoFiscalEventData extends Record<string, unknown> {
  vendaId: string
  nota: CreateNotaFiscalInput
}

export const EVENTO_PRODUTOS = 'integracao/produtos.recebidos'
export const EVENTO_PRECOS = 'integracao/precos.recebidos'
export const EVENTO_VENDA = 'venda/recebida'

/**
 * O nome vem do use case, não daqui: quem espera o sinal é a orquestração, e
 * importar a constante é o que garante que os dois lados não divirjam — um
 * `waitForEvent` esperando `venda/nota.retornada` enquanto o webhook publica
 * `venda/nota.autorizada` não quebra nada em compilação, só deixa a run
 * pendurada até o prazo. Ver ADR-010.
 */
export const EVENTO_RETORNO_FISCAL = SINAL_RETORNO_FISCAL

export const produtosRecebidos = eventType(EVENTO_PRODUTOS, {
  schema: staticSchema<IntegracaoProdutosEventData>(),
})

export const precosRecebidos = eventType(EVENTO_PRECOS, {
  schema: staticSchema<IntegracaoPrecosEventData>(),
})

export const vendaRecebida = eventType(EVENTO_VENDA, {
  schema: staticSchema<VendaEventData>(),
})

export const retornoFiscalRecebido = eventType(EVENTO_RETORNO_FISCAL, {
  schema: staticSchema<RetornoFiscalEventData>(),
})
