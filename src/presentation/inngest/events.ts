import { eventType, staticSchema } from 'inngest'
import type { CreateArtigoInput } from '../../domain/entities/artigo.js'
import type { CreatePrecoInput } from '../../domain/entities/preco.js'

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

export const EVENTO_PRODUTOS = 'integracao/produtos.recebidos'
export const EVENTO_PRECOS = 'integracao/precos.recebidos'

export const produtosRecebidos = eventType(EVENTO_PRODUTOS, {
  schema: staticSchema<IntegracaoProdutosEventData>(),
})

export const precosRecebidos = eventType(EVENTO_PRECOS, {
  schema: staticSchema<IntegracaoPrecosEventData>(),
})
