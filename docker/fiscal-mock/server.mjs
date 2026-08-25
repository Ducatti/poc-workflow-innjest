import { createServer } from 'node:http'
import { criarLog } from './mock-log.mjs'

/**
 * Autorizador fiscal falso: o terceiro lado da integração.
 *
 * É o serviço que torna a POC honesta. Um mock que respondesse a nota na mesma
 * requisição provaria a coisa errada — o ponto do workflow de venda é
 * justamente que a autorização volta **depois**, por outro canal, e que a run
 * fica suspensa até lá sem processo ocupado.
 *
 * Por isso o fluxo tem duas pernas:
 *
 *   1. `POST /api/nfe/emitir` responde **202** com um protocolo de recebimento;
 *   2. `FISCAL_MOCK_DELAY_MS` depois, faz `POST` na `RetornoUrl` que veio no
 *      corpo, com o veredito.
 *
 * Falha determinística por prefixo do `Venda_Id`, para os cenários de retry e
 * contingência serem reproduzíveis sem tocar em código:
 *
 * | Prefixo | O que acontece |
 * |---|---|
 * | `FAIL-`     | 500 na perna 1 → `EMISSOR_INDISPONIVEL`, 4 tentativas |
 * | `REJECT-`   | 422 na perna 1 → `EMISSOR_REJEITOU_EMISSAO`, 1 tentativa |
 * | `DENEGAR-`  | 202 na perna 1, e a perna 2 devolve `REJEITADA` (cStat 539) |
 * | `SUMIR-`    | 202 na perna 1, e a perna 2 **nunca acontece** → prazo esgota |
 *
 * Rotas de apoio: `GET|DELETE /_notas`.
 *
 * Zero dependência externa (só o `mock-log.mjs` ao lado), fora de `src/`: não é
 * aplicação, não conta na cobertura e não passa pelo lint de camadas.
 */

const log = criarLog('fiscal-mock')

const PORT = Number(process.env.PORT ?? 8082)
const API_KEY = process.env.FISCAL_API_KEY ?? 'dev-key'

/** Quanto a "SEFAZ" demora. É a janela em que a run fica suspensa. */
const DELAY_MS = Number(process.env.FISCAL_MOCK_DELAY_MS ?? 3000)

/** Emite o XML junto com o veredito. Desligue se o payload incomodar. */
const COM_XML = process.env.FISCAL_MOCK_XML !== '0'

const ROTA_EMISSAO = '/api/nfe/emitir'

/** Dados do emitente, copiados de docs/exemplo-nota-fiscal.xml. */
const EMITENTE = {
  cnpj: '07870440001110',
  nome: 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
  fantasia: 'NK STORE LTDA',
  uf: '35',
  municipio: '3550308',
  modelo: '65',
  serie: '30',
}

const GATILHOS = [
  { marca: 'FAIL-', status: 500, corpo: { message: 'emissor indisponível' } },
  { marca: 'REJECT-', status: 422, corpo: { message: 'solicitação recusada' } },
]

/** Auditoria em memória, lida por `GET /_notas`. */
const emitidas = []

/**
 * Numeração da NFe, semeada pelo relógio — **não** por `1`.
 *
 * Um autorizador de verdade nunca reemite uma chave de acesso, e o índice único
 * de `nota_fiscal` do app recusa duplicata. Com a sequência começando em 1, um
 * `docker compose restart fiscal-mock` no meio da demo reemitia a chave da venda
 * anterior e a run seguinte morria com `BANCO_CONFLITO` — sintoma real, causa
 * artificial. Semear pelo relógio custa uma linha e elimina a colisão.
 */
let sequencia = Number(String(Date.now()).slice(-7))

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
    return bruto === '' ? {} : JSON.parse(bruto)
  } catch {
    return null
  }
}

/**
 * Dígito verificador da chave de acesso: módulo 11 com pesos 2..9 da direita
 * para a esquerda. Está aqui porque uma chave com DV errado é rejeitada por
 * qualquer validador de verdade — e a POC deveria ser trocável pelo autorizador
 * real sem mexer no consumidor.
 */
function digitoVerificador(chave43) {
  let peso = 2
  let soma = 0

  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += Number(chave43[i]) * peso
    peso = peso === 9 ? 2 : peso + 1
  }

  const resto = soma % 11
  return resto === 0 || resto === 1 ? '0' : String(11 - resto)
}

function pad(valor, tamanho) {
  return String(valor).padStart(tamanho, '0')
}

/**
 * Monta os 44 dígitos no layout oficial:
 * cUF(2) AAMM(4) CNPJ(14) mod(2) serie(3) nNF(9) tpEmis(1) cNF(8) DV(1).
 */
function montarChaveAcesso(numero, agora) {
  const aamm = `${pad(agora.getFullYear() % 100, 2)}${pad(agora.getMonth() + 1, 2)}`
  const codigoNumerico = pad((numero * 7919) % 100_000_000, 8)

  const base =
    EMITENTE.uf +
    aamm +
    EMITENTE.cnpj +
    EMITENTE.modelo +
    pad(EMITENTE.serie, 3) +
    pad(numero, 9) +
    '1' +
    codigoNumerico

  return base + digitoVerificador(base)
}

function escapar(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function moeda(valor) {
  return Number(valor ?? 0).toFixed(2)
}

/**
 * XML no formato de `docs/exemplo-nota-fiscal.xml`, com os dados da venda.
 *
 * Não é assinado nem completo — não há certificado nem intenção de emitir
 * documento válido. Serve para o consumidor exercitar o campo `Xml`: ele
 * trafega no evento, é persistido e nunca interpretado por nós.
 */
function montarXml(venda, chave, numero, protocolo, autorizadaEm) {
  const itens = (venda.Itens ?? [])
    .map(
      item => `      <det nItem="${item.NumeroItem}">
        <prod>
          <cProd>${escapar(item.Sku)}</cProd>
          <xProd>${escapar(item.Descricao)}</xProd>
          <NCM>${escapar(item.Ncm ?? '00000000')}</NCM>
          <CFOP>${escapar(item.Cfop ?? '5102')}</CFOP>
          <uCom>${escapar(item.UnidadeComercial ?? 'UN')}</uCom>
          <qCom>${Number(item.Quantidade).toFixed(4)}</qCom>
          <vUnCom>${moeda(item.ValorUnitario)}</vUnCom>
          <vProd>${moeda(item.ValorTotal ?? item.Quantidade * item.ValorUnitario)}</vProd>
          <vDesc>${moeda(item.ValorDesconto)}</vDesc>
          <indTot>1</indTot>
        </prod>
      </det>`
    )
    .join('\n')

  const pagamentos = (venda.Pagamentos ?? [])
    .map(
      pagamento => `        <detPag>
          <tPag>${escapar(pagamento.TipoPagamento ?? '99')}</tPag>
          <vPag>${moeda(pagamento.Valor)}</vPag>
        </detPag>`
    )
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">
  <NFe>
    <infNFe Id="NFe${chave}" versao="4.00">
      <ide>
        <cUF>${EMITENTE.uf}</cUF>
        <natOp>VENDA</natOp>
        <mod>${EMITENTE.modelo}</mod>
        <serie>${EMITENTE.serie}</serie>
        <nNF>${numero}</nNF>
        <dhEmi>${autorizadaEm}</dhEmi>
        <tpNF>1</tpNF>
        <cMunFG>${EMITENTE.municipio}</cMunFG>
        <tpAmb>2</tpAmb>
        <indFinal>1</indFinal>
        <indPres>1</indPres>
      </ide>
      <emit>
        <CNPJ>${EMITENTE.cnpj}</CNPJ>
        <xNome>${EMITENTE.nome}</xNome>
        <xFant>${EMITENTE.fantasia}</xFant>
      </emit>
${itens}
      <total>
        <ICMSTot>
          <vProd>${moeda(venda.ValorBruto)}</vProd>
          <vDesc>${moeda(venda.ValorDesconto)}</vDesc>
          <vNF>${moeda(venda.ValorTotal)}</vNF>
        </ICMSTot>
      </total>
      <pag>
${pagamentos}
      </pag>
    </infNFe>
  </NFe>
  <protNFe versao="4.00">
    <infProt>
      <tpAmb>2</tpAmb>
      <chNFe>${chave}</chNFe>
      <dhRecbto>${autorizadaEm}</dhRecbto>
      <nProt>${protocolo}</nProt>
      <cStat>100</cStat>
      <xMotivo>Autorizado o uso da NF-e</xMotivo>
    </infProt>
  </protNFe>
</nfeProc>`
}

function montarVeredito(venda) {
  const vendaId = String(venda.Venda_Id ?? '')
  const agora = new Date()
  const autorizadaEm = agora.toISOString()

  if (vendaId.includes('DENEGAR-')) {
    return {
      Venda_Id: vendaId,
      Status: 'REJEITADA',
      CodigoStatus: '539',
      Motivo: 'Duplicidade de NF-e com diferenca na chave de acesso',
    }
  }

  const numero = sequencia++
  const chave = montarChaveAcesso(numero, agora)
  const protocolo = `1352${pad(numero, 11)}`

  return {
    Venda_Id: vendaId,
    Status: 'AUTORIZADA',
    ChaveAcesso: chave,
    Protocolo: protocolo,
    Modelo: Number(EMITENTE.modelo),
    Serie: Number(EMITENTE.serie),
    Numero: numero,
    AutorizadaEm: autorizadaEm,
    CodigoStatus: '100',
    QrCode:
      'https://www.homologacao.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/' +
      `Paginas/ConsultaQRCode.aspx?p=${chave}|2|2`,
    UrlConsulta:
      'https://www.homologacao.nfce.fazenda.sp.gov.br/NFCeConsultaPublica',
    ...(COM_XML
      ? { Xml: montarXml(venda, chave, numero, protocolo, autorizadaEm) }
      : {}),
  }
}

/**
 * A segunda perna. Erro aqui é logado e nada mais: o autorizador real também
 * não desfaz uma autorização porque o webhook do cliente caiu, e a run tem o
 * prazo dela para lidar com isso.
 */
async function devolverVeredito(venda, retornoUrl) {
  const veredito = montarVeredito(venda)

  try {
    const resposta = await fetch(retornoUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(veredito),
    })

    emitidas.push({
      vendaId: veredito.Venda_Id,
      status: veredito.Status,
      chaveAcesso: veredito.ChaveAcesso ?? null,
      retornoUrl,
      httpRetorno: resposta.status,
      em: new Date().toISOString(),
    })

    log.info(`veredito devolvido: ${veredito.Status}`, {
      vendaId: veredito.Venda_Id,
      chaveAcesso: veredito.ChaveAcesso ?? null,
      httpRetorno: resposta.status,
    })
  } catch (erro) {
    log.error('falha ao devolver o veredito', {
      vendaId: veredito.Venda_Id,
      erro: erro.message,
    })
  }
}

const servidor = createServer(async (req, res) => {
  const caminho = new URL(req.url, `http://${req.headers.host}`).pathname

  if (req.method === 'GET' && caminho === '/health') {
    return json(res, 200, { status: 'ok' })
  }

  if (req.method === 'GET' && caminho === '/_notas') {
    return json(res, 200, { total: emitidas.length, notas: emitidas })
  }

  if (req.method === 'DELETE' && caminho === '/_notas') {
    emitidas.length = 0
    return json(res, 200, { limpo: true })
  }

  if (req.method !== 'POST' || caminho !== ROTA_EMISSAO) {
    return json(res, 404, {
      message: `rota não encontrada: ${req.method} ${caminho}`,
    })
  }

  if (req.headers['x-api-key'] !== API_KEY) {
    return json(res, 401, { message: 'X-API-Key inválida' })
  }

  const venda = await lerCorpo(req)
  if (venda === null) {
    return json(res, 400, { message: 'corpo não é JSON válido' })
  }

  const vendaId = String(venda.Venda_Id ?? '')
  const retornoUrl = venda.RetornoUrl

  if (!vendaId || !retornoUrl) {
    return json(res, 400, { message: 'Venda_Id e RetornoUrl são obrigatórios' })
  }

  const gatilho = GATILHOS.find(({ marca }) => vendaId.includes(marca))
  if (gatilho) {
    log.warn(`emissão recusada pelo gatilho ${gatilho.marca}`, {
      status: gatilho.status,
      vendaId,
    })
    return json(res, gatilho.status, gatilho.corpo)
  }

  const protocoloEnvio = `ENV-${pad(sequencia, 6)}-${vendaId}`
  log.info('emissão aceita', {
    status: 202,
    vendaId,
    protocolo: protocoloEnvio,
    autorizaEmMs: DELAY_MS,
  })
  json(res, 202, {
    Protocolo: protocoloEnvio,
    RecebidoEm: new Date().toISOString(),
  })

  // O nome do gatilho é o comportamento: a nota some, e a run espera até o
  // prazo. É o caminho de contingência do varejo, e ele existe.
  if (vendaId.includes('SUMIR-')) {
    log.warn('não haverá retorno (gatilho SUMIR-)', { vendaId })
    return
  }

  setTimeout(() => void devolverVeredito(venda, retornoUrl), DELAY_MS)
})

servidor.listen(PORT, '0.0.0.0', () => {
  // O atraso sai no boot de propósito: é como a demo confere que o
  // `FISCAL_MOCK_DELAY_MS=… docker compose up -d` pegou.
  log.info('ouvindo', {
    porta: PORT,
    atrasoAutorizacaoMs: DELAY_MS,
    comXml: COM_XML,
    gatilhos: [...GATILHOS.map(g => g.marca), 'DENEGAR-', 'SUMIR-'],
  })
})

for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.once(sinal, () => servidor.close(() => process.exit(0)))
}
