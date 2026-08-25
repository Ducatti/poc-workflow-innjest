/**
 * Formato de log dos mocks — o mesmo do app.
 *
 * Os mocks escreviam `[core-mock] 200 /rota chave=X`: sem nível, sem instante.
 * Numa saída única de `docker compose logs`, meia dúzia de serviços em formatos
 * diferentes obriga a ler cada linha para saber de onde veio e quando.
 *
 * Um arquivo só, e não uma cópia por mock, porque o valor está em os três
 * saírem **iguais** ao app — três cópias divergem na primeira mudança. É o que
 * faz o `build.context` dos mocks ser `./docker` em vez do diretório de cada um.
 *
 * Espelha `src/infrastructure/logging/log-format.ts`. Não dá para importar de lá:
 * é TypeScript compilado noutra imagem, e o mock é zero-dependência de propósito.
 */

const ROTULOS = { warn: 'WARNING' }

function pad(valor, tamanho = 2) {
  return String(valor).padStart(tamanho, '0')
}

/** `yyyy-MM-dd HH:mm:ss.SSS`, no fuso do container (`TZ` no compose). */
export function formatarInstante(data) {
  return (
    `${data.getFullYear()}-${pad(data.getMonth() + 1)}-${pad(data.getDate())} ` +
    `${pad(data.getHours())}:${pad(data.getMinutes())}:${pad(data.getSeconds())}` +
    `.${pad(data.getMilliseconds(), 3)}`
  )
}

/**
 * `criarLog('core-mock')` → `{ info, warn, error }`, cada um
 * `(msg, campos?) => void`.
 *
 * `msg` por último no JSON, como o pino faz: o olho acha a mensagem sempre na
 * mesma ponta da linha, independentemente de quantos campos vieram antes.
 */
export function criarLog(nome) {
  const emitir = (nivel, msg, campos) =>
    console.log(
      JSON.stringify({
        level: ROTULOS[nivel] ?? nivel.toUpperCase(),
        time: formatarInstante(new Date()),
        name: nome,
        ...campos,
        msg,
      })
    )

  return {
    info: (msg, campos) => emitir('info', msg, campos),
    warn: (msg, campos) => emitir('warn', msg, campos),
    error: (msg, campos) => emitir('error', msg, campos),
  }
}
