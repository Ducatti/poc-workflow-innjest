import 'dotenv/config'
import { opcoesDeLog } from '../infrastructure/logging/log-format.js'
import { buildServer } from '../presentation/http/server.js'
import { buildApp } from './container.js'

const app = buildApp()

// Antes de abrir a porta: sem as tabelas, a primeira venda falharia com
// `relation "venda" does not exist` num processo que subiu "sem erro".
await app.preparar()

// O Fastify tem pino próprio, separado do port `Logger`. Sem passar as opções
// aqui, as linhas de requisição sairiam no default (`"level":30`, epoch) e a
// saída do container teria dois formatos.
const server = await buildServer(app.dependencies, {
  logger: opcoesDeLog(app.config.logLevel),
})

/**
 * Shutdown ordenado: para de aceitar requisição, depois fecha o pool.
 *
 * Sem fechar o pool o processo não termina sozinho e o container morre por
 * timeout do orquestrador. Sem fechar o servidor primeiro, uma requisição em voo
 * encontra o pool já fechado.
 */
async function encerrar(sinal: string): Promise<void> {
  app.dependencies.logger.info('Encerrando', { sinal })

  try {
    await server.close()
    await app.close()
    process.exit(0)
  } catch (erro) {
    app.dependencies.logger.error('Falha no shutdown', { err: String(erro) })
    process.exit(1)
  }
}

for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, () => void encerrar(sinal))
}

await server.listen({ port: app.config.port, host: app.config.host })

app.dependencies.logger.info('Aplicação pronta', {
  porta: app.config.port,
  inngest: {
    dev: app.config.inngest.isDev,
    baseUrl: app.config.inngest.baseUrl,
    servePath: app.config.inngest.servePath,
  },
  core: app.config.core.baseUrl,
  emissorFiscal: {
    baseUrl: app.config.emissorFiscal.baseUrl,
    retornoUrl: app.config.emissorFiscal.retornoUrl,
    prazoNotaFiscal: app.config.venda.prazoNotaFiscal,
  },
})
