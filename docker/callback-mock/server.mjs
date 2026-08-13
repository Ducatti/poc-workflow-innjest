import { createServer } from 'node:http'
import { criarLog } from './mock-log.mjs'

/**
 * Cliente falso: recebe o callback de erro que o workflow dispara.
 *
 * Existe separado do core-mock porque são papéis opostos. O core é o **destino**
 * da integração; o cliente é quem **originou** o payload e quer saber o que falhou.
 * Juntar os dois no mesmo serviço deixava a demo confusa — o core recebendo o
 * callback do cliente.
 *
 * Além de guardar o que recebeu, confere o corpo contra o contrato de
 * specs/001-integracao-produtos-precos/contracts/callback.md. Assim a demo verifica
 * o relatório da perspectiva de quem consome, não só da de quem envia: um campo
 * renomeado aparece como `contratoOk: false` em vez de passar batido.
 *
 * Zero dependência externa (só o `mock-log.mjs` ao lado), fora de `src/`: não é
 * aplicação, não conta na cobertura.
 */

const log = criarLog('callback-mock')

const PORT = Number(process.env.PORT ?? 8081)

/** Atrasa toda resposta. Suba acima de `CALLBACK_TIMEOUT_MS` para forçar timeout. */
const DELAY_MS = Number(process.env.CALLBACK_MOCK_DELAY_MS ?? 0)

const TIPOS_INTEGRACAO = ['ARTIGO_SKU', 'PRECO', 'VENDA']
const STATUS = ['PARCIAL', 'FALHA']
const TIPOS_ITEM = ['ARTIGO', 'SKU', 'PRECO', 'VENDA', 'ITEM', 'NOTA_FISCAL']

/** Auditoria em memória, lida por `GET /_callbacks`. */
const recebidos = []

function json(res, status, corpo) {
  const texto = JSON.stringify(corpo)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(texto),
  })
  res.end(texto)
}

async function lerCorpo(req) {
  const partes = []
  for await (const parte of req) partes.push(parte)
  const bruto = Buffer.concat(partes).toString('utf8')
  try {
    return bruto === '' ? null : JSON.parse(bruto)
  } catch {
    return null
  }
}

function ehTextoPreenchido(valor) {
  return typeof valor === 'string' && valor.trim() !== ''
}

/**
 * Confere o relatório contra o contrato. Devolve a lista de problemas — vazia
 * quer dizer contrato respeitado.
 */
function conferirContrato(r) {
  const problemas = []
  const exigir = (condicao, mensagem) => {
    if (!condicao) problemas.push(mensagem)
  }

  if (r === null || typeof r !== 'object') {
    return ['corpo não é um objeto JSON']
  }

  exigir(ehTextoPreenchido(r.requestId), 'requestId ausente ou vazio')
  exigir(ehTextoPreenchido(r.runId), 'runId ausente ou vazio')
  exigir(TIPOS_INTEGRACAO.includes(r.tipo), `tipo inválido: ${r.tipo}`)
  exigir(STATUS.includes(r.status), `status inválido: ${r.status}`)
  exigir(Number.isInteger(r.recebidos), 'recebidos não é inteiro')
  exigir(Number.isInteger(r.integrados), 'integrados não é inteiro')
  exigir(
    ehTextoPreenchido(r.ocorridoEm) && !Number.isNaN(Date.parse(r.ocorridoEm)),
    'ocorridoEm não é data ISO válida'
  )

  // "Só existe relatório quando houve falha": lista vazia é violação de contrato.
  exigir(
    Array.isArray(r.falhas) && r.falhas.length > 0,
    'falhas ausente ou vazio'
  )

  // Coerência entre status e contagem, que é o que o cliente usa para decidir
  // entre reenviar tudo e corrigir itens.
  if (STATUS.includes(r.status) && Number.isInteger(r.integrados)) {
    const esperado = r.integrados === 0 ? 'FALHA' : 'PARCIAL'
    exigir(
      r.status === esperado,
      `status ${r.status} incoerente com integrados=${r.integrados} (esperado ${esperado})`
    )
  }

  for (const [i, f] of (Array.isArray(r.falhas) ? r.falhas : []).entries()) {
    exigir(TIPOS_ITEM.includes(f?.tipo), `falhas[${i}].tipo inválido: ${f?.tipo}`)
    exigir(ehTextoPreenchido(f?.chave), `falhas[${i}].chave ausente`)
    exigir(ehTextoPreenchido(f?.code), `falhas[${i}].code ausente`)
    exigir(ehTextoPreenchido(f?.mensagem), `falhas[${i}].mensagem ausente`)
    if (f?.tipo === 'SKU') {
      exigir(
        ehTextoPreenchido(f?.artigoSku),
        `falhas[${i}].artigoSku ausente num item SKU`
      )
    }
    // Item de venda sem o sequencial não é localizável no cupom: dois itens do
    // mesmo SKU ficariam indistinguíveis no relatório.
    if (f?.tipo === 'ITEM') {
      exigir(
        Number.isInteger(f?.numeroItem) && f.numeroItem >= 1,
        `falhas[${i}].numeroItem ausente ou inválido num item de venda`
      )
    }
  }

  return problemas
}

function registrar(relatorio, rota) {
  const problemas = conferirContrato(relatorio)

  recebidos.push({
    recebidoEm: new Date().toISOString(),
    rota,
    contratoOk: problemas.length === 0,
    problemas,
    relatorio,
  })

  const campos = relatorio
    ? {
        rota,
        requestId: relatorio.requestId,
        status: relatorio.status,
        integrados: `${relatorio.integrados}/${relatorio.recebidos}`,
        falhas: relatorio.falhas?.length,
      }
    : { rota }

  // Contrato violado é WARNING, não INFO: é o achado que a demo procura, e ele
  // não pode sair com a mesma cara do caminho feliz.
  if (problemas.length > 0) {
    log.warn('relatório fora do contrato', { ...campos, problemas })
  } else {
    log.info('relatório recebido', campos)
  }
}

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  const caminho = url.pathname

  if (req.method === 'GET' && caminho === '/health') {
    return json(res, 200, { status: 'ok' })
  }

  if (req.method === 'GET' && caminho === '/_callbacks') {
    // `?requestId=` deixa o comando da demo caber numa linha.
    const filtro = url.searchParams.get('requestId')
    const lista = filtro
      ? recebidos.filter(c => c.relatorio?.requestId === filtro)
      : recebidos

    return json(res, 200, {
      total: lista.length,
      contratoOk: lista.every(c => c.contratoOk),
      callbacks: lista,
    })
  }

  if (req.method === 'DELETE' && caminho === '/_callbacks') {
    recebidos.length = 0
    return json(res, 200, { limpo: true })
  }

  if (req.method !== 'POST') {
    return json(res, 404, { message: `rota não encontrada: ${req.method} ${caminho}` })
  }

  const relatorio = await lerCorpo(req)

  if (DELAY_MS > 0) {
    await new Promise(resolver => setTimeout(resolver, DELAY_MS))
  }

  switch (caminho) {
    // Caminho felizes: aceita e guarda.
    case '/callback':
      registrar(relatorio, caminho)
      return json(res, 200, { ok: true })

    // 5xx → retentável: o passo gasta as 4 tentativas e a run fica vermelha.
    case '/callback-fail':
      registrar(relatorio, caminho)
      log.warn('falha simulada', { status: 500, rota: caminho })
      return json(res, 500, { message: 'callback indisponível' })

    // 4xx → não-retentável: uma tentativa só, `CALLBACK_REJEITADO`.
    case '/callback-reject':
      registrar(relatorio, caminho)
      log.warn('rejeição simulada', { status: 400, rota: caminho })
      return json(res, 400, { message: 'relatório rejeitado pelo cliente' })

    default:
      return json(res, 404, { message: `rota não encontrada: POST ${caminho}` })
  }
})

servidor.listen(PORT, '0.0.0.0', () => {
  log.info('ouvindo', {
    porta: PORT,
    rotas: [
      'POST /callback (200)',
      'POST /callback-fail (500)',
      'POST /callback-reject (400)',
      'GET|DELETE /_callbacks',
    ],
    atrasoMs: DELAY_MS,
  })
})

for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.once(sinal, () => servidor.close(() => process.exit(0)))
}
