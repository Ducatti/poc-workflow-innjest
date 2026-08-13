/**
 * Ambiente lido e validado uma vez, no boot, com falha alta.
 *
 * Antes havia um `port: 3000` no código do main. Com Inngest, core e banco
 * entrando, adivinhar valor de env em runtime deixa de ser aceitável: variável
 * ausente precisa derrubar o processo na largada, não produzir um `undefined`
 * que só aparece na primeira chamada ao core.
 */

export class ConfigError extends Error {
  constructor(readonly faltantes: readonly string[]) {
    super(
      `Variáveis de ambiente obrigatórias ausentes: ${faltantes.join(', ')}`
    )
    this.name = 'ConfigError'
  }
}

export interface InngestConfig {
  readonly appId: string
  readonly isDev: boolean
  readonly baseUrl: string
  readonly servePath: string
  readonly eventKey?: string
  readonly signingKey?: string
}

export interface CoreConfig {
  readonly baseUrl: string
  readonly apiKey: string
  readonly timeoutMs: number
}

export interface CallbackConfig {
  readonly timeoutMs: number
}

export interface SementeEstoque {
  readonly sku: string
  readonly quantidade: number
}

export interface DatabaseConfig {
  readonly url: string
  /** Estoque inicial da demonstração. Vazio em produção. */
  readonly sementeEstoque: readonly SementeEstoque[]
}

export interface EmissorFiscalConfig {
  readonly baseUrl: string
  readonly apiKey: string
  readonly timeoutMs: number
  /** URL desta aplicação para onde o emissor devolve o veredito. */
  readonly retornoUrl: string
}

export interface VendaConfig {
  /**
   * Prazo de espera pelo autorizador, no formato do `ms` (`'30s'`, `'15m'`).
   *
   * É env e não constante porque a demonstração do caminho de contingência
   * precisa dele curto — esperar quinze minutos para ver o timeout acontecer
   * não é uma demo, é uma pausa para o café.
   */
  readonly prazoNotaFiscal: string
}

export interface AppConfig {
  readonly port: number
  readonly host: string
  readonly nodeEnv: string
  readonly logLevel: string
  readonly inngest: InngestConfig
  readonly core: CoreConfig
  readonly callback: CallbackConfig
  readonly database: DatabaseConfig
  readonly emissorFiscal: EmissorFiscalConfig
  readonly venda: VendaConfig
}

type Env = Record<string, string | undefined>

const DEFAULTS = {
  PORT: '3000',
  HOST: '0.0.0.0',
  NODE_ENV: 'development',
  LOG_LEVEL: 'info',
  INNGEST_APP_ID: 'poc-workflow-integracao',
  INNGEST_DEV: '1',
  INNGEST_BASE_URL: 'http://localhost:8288',
  INNGEST_SERVE_PATH: '/api/inngest',
  CORE_TIMEOUT_MS: '10000',
  CALLBACK_TIMEOUT_MS: '10000',
  FISCAL_TIMEOUT_MS: '10000',
  VENDA_PRAZO_NOTA: '15m',
  ESTOQUE_SEED: '',
} as const satisfies Env

function texto(env: Env, chave: keyof typeof DEFAULTS): string {
  const valor = env[chave]?.trim()
  return valor !== undefined && valor !== '' ? valor : DEFAULTS[chave]
}

function inteiro(env: Env, chave: keyof typeof DEFAULTS): number {
  const bruto = texto(env, chave)
  const valor = Number(bruto)
  if (!Number.isInteger(valor) || valor <= 0) {
    throw new Error(`${chave} deve ser um inteiro positivo (recebido: ${bruto})`)
  }
  return valor
}

/** `'0'`, `'false'` e `'no'` são falso; qualquer outro valor preenchido é verdadeiro. */
function booleano(env: Env, chave: keyof typeof DEFAULTS): boolean {
  return !['0', 'false', 'no'].includes(texto(env, chave).toLowerCase())
}

/**
 * `ESTOQUE_SEED=SKU-A:50,SKU-B:10` → `[{ sku: 'SKU-A', quantidade: 50 }, …]`.
 *
 * Entrada malformada derruba o boot em vez de ser ignorada em silêncio: um seed
 * que "não pegou" viraria `SKU_SEM_ESTOQUE` na primeira venda da demo, com o
 * sintoma a três camadas de distância da causa.
 */
export function lerSementeEstoque(bruto: string): readonly SementeEstoque[] {
  return bruto
    .split(',')
    .map(parte => parte.trim())
    .filter(parte => parte !== '')
    .map(parte => {
      const [sku, quantidade] = parte.split(':')
      const valor = Number(quantidade)

      if (!sku?.trim() || !Number.isFinite(valor) || valor < 0) {
        throw new Error(
          `ESTOQUE_SEED inválido em "${parte}" (esperado <sku>:<quantidade>)`
        )
      }

      return { sku: sku.trim(), quantidade: valor }
    })
}

/**
 * Acumula tudo que falta antes de lançar. Descobrir as três variáveis ausentes
 * numa mensagem é melhor do que em três restarts.
 */
export function loadConfig(env: Env = process.env): AppConfig {
  const isDev = booleano(env, 'INNGEST_DEV')

  const obrigatorias = [
    'CORE_BASE_URL',
    'CORE_API_KEY',
    'DATABASE_URL',
    'FISCAL_BASE_URL',
    'FISCAL_API_KEY',
    // Sem ela o emissor não sabe para onde devolver a nota, e toda run ficaria
    // suspensa até o prazo — a falha mais cara de diagnosticar deste workflow.
    'FISCAL_RETORNO_URL',
  ]
  // Em modo cloud o SDK v4 exige as chaves; em dev o servidor local dispensa.
  if (!isDev) {
    obrigatorias.push('INNGEST_EVENT_KEY', 'INNGEST_SIGNING_KEY')
  }

  const faltantes = obrigatorias.filter(chave => {
    const valor = env[chave]
    return valor === undefined || valor.trim() === ''
  })
  if (faltantes.length > 0) {
    throw new ConfigError(faltantes)
  }

  return Object.freeze({
    port: inteiro(env, 'PORT'),
    host: texto(env, 'HOST'),
    nodeEnv: texto(env, 'NODE_ENV'),
    logLevel: texto(env, 'LOG_LEVEL'),
    inngest: Object.freeze({
      appId: texto(env, 'INNGEST_APP_ID'),
      isDev,
      baseUrl: texto(env, 'INNGEST_BASE_URL'),
      servePath: texto(env, 'INNGEST_SERVE_PATH'),
      eventKey: env.INNGEST_EVENT_KEY?.trim() || undefined,
      signingKey: env.INNGEST_SIGNING_KEY?.trim() || undefined,
    }),
    core: Object.freeze({
      baseUrl: env.CORE_BASE_URL!.trim().replace(/\/+$/, ''),
      apiKey: env.CORE_API_KEY!.trim(),
      timeoutMs: inteiro(env, 'CORE_TIMEOUT_MS'),
    }),
    callback: Object.freeze({
      timeoutMs: inteiro(env, 'CALLBACK_TIMEOUT_MS'),
    }),
    database: Object.freeze({
      url: env.DATABASE_URL!.trim(),
      sementeEstoque: Object.freeze(
        lerSementeEstoque(texto(env, 'ESTOQUE_SEED'))
      ),
    }),
    emissorFiscal: Object.freeze({
      baseUrl: env.FISCAL_BASE_URL!.trim().replace(/\/+$/, ''),
      apiKey: env.FISCAL_API_KEY!.trim(),
      timeoutMs: inteiro(env, 'FISCAL_TIMEOUT_MS'),
      retornoUrl: env.FISCAL_RETORNO_URL!.trim(),
    }),
    venda: Object.freeze({
      prazoNotaFiscal: texto(env, 'VENDA_PRAZO_NOTA'),
    }),
  })
}
