import { createServer } from 'node:http'
import { criarLog } from './mock-log.mjs'

/**
 * Core falso para a POC.
 *
 * Implementa exatamente as premissas P-01 a P-05 da spec: um item por
 * requisição, autenticação por `X-API-Key`, corpo de erro `{ message }`. Isso
 * quer dizer que a POC verifica o adaptador contra a **premissa**, não contra o
 * core real — confirmar o contrato antes do go-live.
 *
 * Falha determinística por prefixo de chave, o que torna os cenários de retry
 * reproduzíveis sem tocar em código: basta mandar um SKU chamado `FAIL-001` no
 * payload.
 *
 * Só o core. Quem recebe o callback do cliente é o `callback-mock` — papéis
 * opostos (destino da integração vs. quem originou o payload) em serviços
 * separados. Rotas de apoio: `GET|DELETE /_requests`.
 *
 * Zero dependência externa (só o `mock-log.mjs` ao lado), fora de `src/`: não é
 * aplicação, não conta na cobertura e não passa pelo lint de camadas.
 */

const log = criarLog('core-mock')

const PORT = Number(process.env.PORT ?? 8080)
const API_KEY = process.env.CORE_API_KEY ?? 'dev-key'
const DELAY_MS = Number(process.env.CORE_MOCK_DELAY_MS ?? 0)

const ROTAS = {
  '/api/IntegracaoProduto/Artigo': 'Artigo_Sku',
  '/api/IntegracaoProduto/SKU': 'Sku',
  '/api/IntegracaoProduto/Preco': 'Artigo_Sku',
}

/** Prefixo na chave → resposta. Ordem importa: o primeiro que casar ganha. */
const GATILHOS = [
  {
    marca: 'FAIL-',
    status: 500,
    corpo: { message: 'falha simulada' },
    headers: {},
  },
  {
    marca: 'REJECT-',
    status: 422,
    corpo: { message: 'payload rejeitado' },
    headers: {},
  },
  {
    marca: 'THROTTLE-',
    status: 429,
    corpo: { message: 'rate limit simulado' },
    headers: { 'retry-after': '5' },
  },
]

/** Auditoria em memória, lida por `GET /_requests` para conferir CA-01 e CA-05. */
const recebidas = []

function json(res, status, corpo, headers = {}) {
  const texto = JSON.stringify(corpo)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(texto),
    ...headers,
  })
  res.end(texto)
}

async function lerCorpo(req) {
  const partes = []
  for await (const parte of req) partes.push(parte)
  const bruto = Buffer.concat(partes).toString('utf8')
  try {
    return bruto === '' ? {} : JSON.parse(bruto)
  } catch {
    return null
  }
}

function chaveDe(corpo, campo, caminho) {
  if (caminho.endsWith('/Preco')) {
    const sku = corpo.Sku ?? '_'
    return `${corpo.PoliticaPreco_Codigo}:${corpo.Artigo_Sku}:${sku}`
  }
  return String(corpo[campo] ?? '')
}

const servidor = createServer(async (req, res) => {
  const caminho = new URL(req.url, `http://${req.headers.host}`).pathname

  if (req.method === 'GET' && caminho === '/health') {
    return json(res, 200, { status: 'ok' })
  }

  if (req.method === 'GET' && caminho === '/_requests') {
    return json(res, 200, { total: recebidas.length, requests: recebidas })
  }

  if (req.method === 'DELETE' && caminho === '/_requests') {
    recebidas.length = 0
    return json(res, 200, { limpo: true })
  }

  const campoChave = ROTAS[caminho]
  if (req.method !== 'POST' || !campoChave) {
    return json(res, 404, { message: `rota não encontrada: ${req.method} ${caminho}` })
  }

  if (req.headers['x-api-key'] !== API_KEY) {
    return json(res, 401, { message: 'X-API-Key inválida' })
  }

  const corpo = await lerCorpo(req)
  if (corpo === null) {
    return json(res, 400, { message: 'corpo não é JSON válido' })
  }
  if (Array.isArray(corpo)) {
    // A premissa é um item por requisição. Recusar em voz alta é melhor do que
    // aceitar em silêncio e esconder que o adaptador mudou de forma.
    return json(res, 400, {
      message: 'esperado um único item por requisição (premissa P-01/P-02/P-03)',
    })
  }

  const chave = chaveDe(corpo, campoChave, caminho)
  recebidas.push({ rota: caminho, chave, em: new Date().toISOString() })

  if (DELAY_MS > 0) {
    await new Promise(resolver => setTimeout(resolver, DELAY_MS))
  }

  const gatilho = GATILHOS.find(({ marca }) => chave.includes(marca))
  if (gatilho) {
    log.warn(`falha simulada pelo gatilho ${gatilho.marca}`, {
      status: gatilho.status,
      rota: caminho,
      chave,
    })
    return json(res, gatilho.status, gatilho.corpo, gatilho.headers)
  }

  log.info('item integrado', { status: 200, rota: caminho, chave })
  return json(res, 200, { ok: true, recebido: chave })
})

servidor.listen(PORT, '0.0.0.0', () => {
  log.info('ouvindo', {
    porta: PORT,
    gatilhos: GATILHOS.map(g => g.marca),
    atrasoMs: DELAY_MS,
  })
})

for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.once(sinal, () => servidor.close(() => process.exit(0)))
}
