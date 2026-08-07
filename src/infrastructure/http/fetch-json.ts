import {
  CallbackIndisponivelError,
  CallbackRejeitadoError,
  CoreIndisponivelError,
  CoreRejeitouIntegracaoError,
  type DomainError,
} from '../../domain/errors/domain.errors.js'

/**
 * `POST` de JSON com timeout e tradução de status para erro de domínio.
 *
 * Esta tradução é o que faz o retry do workflow valer a pena. Sem ela, ou tudo
 * retenta — e um 422 de cadastro queima quatro tentativas — ou nada retenta, e um
 * deploy do core derruba o lote inteiro.
 *
 * A tabela completa está em
 * specs/001-integracao-produtos-precos/contracts/core-api.md.
 */

/** Corpo de erro do core entra truncado: HTML de erro de 200KB não vira log de 200KB. */
export const MAX_CORPO_ERRO = 500

/** 408 e 429 são 4xx, mas transitórios: valem retentativa. */
const STATUS_TRANSITORIOS = new Set([408, 429])

/**
 * Que erros lançar. Recebido por parâmetro porque a **política** de retry é a
 * mesma para core e callback, mas o **código** não pode ser: um alerta dizendo
 * `CORE_INDISPONIVEL` quando foi o callback do cliente que caiu manda o plantão
 * investigar o sistema errado.
 */
export interface ErrosDeTransporte {
  indisponivel(mensagem: string, retryAfterSegundos?: number): DomainError
  rejeitado(mensagem: string): DomainError
}

export const ERROS_DO_CORE: ErrosDeTransporte = {
  indisponivel: (mensagem, retryAfter) =>
    new CoreIndisponivelError(mensagem, retryAfter),
  rejeitado: mensagem => new CoreRejeitouIntegracaoError(mensagem),
}

export const ERROS_DO_CALLBACK: ErrosDeTransporte = {
  indisponivel: (mensagem, retryAfter) =>
    new CallbackIndisponivelError(mensagem, retryAfter),
  rejeitado: mensagem => new CallbackRejeitadoError(mensagem),
}

export interface PostJsonOptions {
  url: string
  body: unknown
  timeoutMs: number
  erros: ErrosDeTransporte
  headers?: Readonly<Record<string, string>>
  /** Injetável para teste; em produção é o `fetch` global do Node 22. */
  fetchImpl?: typeof fetch
}

export async function postJson({
  url,
  body,
  timeoutMs,
  erros,
  headers = {},
  fetchImpl = fetch,
}: PostJsonOptions): Promise<void> {
  let resposta: Response

  try {
    resposta = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (erro) {
    // Timeout, DNS, ECONNREFUSED, socket resetado: nem chegou ao destino.
    // `AbortSignal.timeout` rejeita com TimeoutError, não AbortError.
    throw erros.indisponivel(
      `Falha de conexão com ${url}: ${erro instanceof Error ? erro.message : String(erro)}`
    )
  }

  if (resposta.ok) return

  const detalhe = await corpoTruncado(resposta)
  const mensagem = `${resposta.status} ${resposta.statusText || ''}`.trim()
  const completa = detalhe === '' ? mensagem : `${mensagem} — ${detalhe}`

  if (resposta.status >= 500 || STATUS_TRANSITORIOS.has(resposta.status)) {
    throw erros.indisponivel(completa, retryAfterEm(resposta))
  }

  // 4xx: o payload não melhora sozinho. Encerra o passo na primeira tentativa.
  throw erros.rejeitado(completa)
}

async function corpoTruncado(resposta: Response): Promise<string> {
  try {
    const texto = await resposta.text()
    return texto.length > MAX_CORPO_ERRO
      ? `${texto.slice(0, MAX_CORPO_ERRO)}…`
      : texto
  } catch {
    // Corpo ilegível não deve mascarar o status, que é a informação que importa.
    return ''
  }
}

/**
 * `Retry-After` em segundos ou como HTTP-date. Valor inválido devolve
 * `undefined` e o motor usa o backoff padrão — melhor do que inventar um atraso.
 */
export function retryAfterEm(
  resposta: Response,
  agora: () => number = Date.now
): number | undefined {
  const bruto = resposta.headers.get('retry-after')?.trim()
  if (!bruto) return undefined

  const segundos = Number(bruto)
  if (Number.isFinite(segundos)) {
    return segundos > 0 ? Math.ceil(segundos) : undefined
  }

  const instante = Date.parse(bruto)
  if (Number.isNaN(instante)) return undefined

  const espera = Math.ceil((instante - agora()) / 1000)
  return espera > 0 ? espera : undefined
}
