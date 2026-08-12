import { vi } from 'vitest'

/**
 * `fetch` espionável e tipado.
 *
 * Existe porque `vi.fn(async () => resposta)` produz `mock.calls: [][]` — sem os
 * parâmetros declarados, o TypeScript não deixa inspecionar url e init, que é
 * justamente o que os testes de adaptador precisam assertar.
 */
export interface FetchSpy {
  (url: string | URL | Request, init?: RequestInit): Promise<Response>
  readonly mock: { calls: [string | URL | Request, RequestInit | undefined][] }
}

export type FetchHandler = (
  url: string,
  init: RequestInit
) => Response | Promise<Response>

export function createFetchSpy(
  handler: Response | FetchHandler
): FetchSpy & typeof fetch {
  const responder: FetchHandler =
    typeof handler === 'function' ? handler : () => handler

  return vi.fn(
    async (url: string | URL | Request, init?: RequestInit): Promise<Response> =>
      responder(String(url), init ?? {})
  ) as unknown as FetchSpy & typeof fetch
}

export interface ChamadaFetch {
  url: string
  init: RequestInit
  body: unknown
}

/** Chamada nº `indice`, com o body já desserializado. */
export function chamadaDe(spy: FetchSpy, indice = 0): ChamadaFetch {
  const chamada = spy.mock.calls[indice]
  if (!chamada) {
    throw new Error(`fetch não foi chamado ${indice + 1} vez(es)`)
  }

  const [url, init = {}] = chamada
  return {
    url: String(url),
    init,
    body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
  }
}
