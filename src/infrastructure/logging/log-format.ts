import type { LoggerOptions } from 'pino'

/**
 * Formato de log da aplicação, num lugar só.
 *
 * A aplicação emite linha por **dois** pinos independentes: o port `Logger`
 * (`PinoLogger`, que também é entregue ao cliente do Inngest) e o logger próprio
 * do Fastify, criado pelo `buildServer`. Configurar um e esquecer o outro deixa
 * metade da saída no default — que era o sintoma: `"level":30` e
 * `"time":1786587550289` nas linhas de requisição.
 *
 * Quem monta os dois com estas opções é o composition root: `presentation/` não
 * pode importar `infrastructure/`, então o `main.ts` passa as opções para o
 * `buildServer`.
 */

/**
 * O pino chama o nível de `warn`; o formato pedido é `WARNING`. Os demais
 * coincidem com o rótulo em maiúsculas, então só a exceção mora na tabela.
 */
const ROTULOS: Readonly<Record<string, string>> = {
  warn: 'WARNING',
}

export function rotuloDeNivel(rotulo: string): string {
  return ROTULOS[rotulo] ?? rotulo.toUpperCase()
}

function pad(valor: number, tamanho = 2): string {
  return String(valor).padStart(tamanho, '0')
}

/**
 * `yyyy-MM-dd HH:mm:ss.SSS`, no fuso do processo.
 *
 * Hora local, não UTC: quem lê `docker compose logs` compara com o relógio da
 * própria máquina. Como o texto não carrega offset, o fuso precisa ser
 * conhecido — o compose fixa `TZ` nos containers, senão a imagem cai em UTC e a
 * linha fica três horas atrás sem nada indicando isso.
 *
 * 24 horas. `HH`, e não o `hh` do pedido, porque `hh` sem `a.m./p.m.` tornaria
 * 13:00 indistinguível de 01:00.
 */
export function formatarInstante(data: Date): string {
  return (
    `${data.getFullYear()}-${pad(data.getMonth() + 1)}-${pad(data.getDate())} ` +
    `${pad(data.getHours())}:${pad(data.getMinutes())}:${pad(data.getSeconds())}` +
    `.${pad(data.getMilliseconds(), 3)}`
  )
}

/**
 * Opções de pino com o formato acima.
 *
 * O default por env mantém utilizável quem constrói um logger fora do container
 * (teste, script solto); no boot quem manda é `config.logLevel`.
 */
export function opcoesDeLog(
  nivel: string = process.env.LOG_LEVEL ?? 'info'
): LoggerOptions {
  return {
    level: nivel,
    formatters: {
      /**
       * Um único destino de saída (stdout), então trocar o número pelo rótulo é
       * seguro. Com `transport.targets` não seria: o pino roteia pelo campo
       * `level` numérico, e o filtro por alvo pararia de funcionar.
       */
      level: rotulo => ({ level: rotuloDeNivel(rotulo) }),
    },
    /**
     * O retorno entra cru na linha JSON — daí a vírgula e a chave. É o mesmo
     * contrato do `pino.stdTimeFunctions.isoTime`.
     */
    timestamp: () => `,"time":"${formatarInstante(new Date())}"`,
  }
}
