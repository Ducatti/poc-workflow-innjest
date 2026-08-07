/**
 * Port: verificar que o banco responde.
 *
 * Nesta fase é o único uso do Postgres: nenhum dos dois workflows lê ou escreve
 * nele (decisão registrada na spec — o banco atende workflows futuros). Existe
 * para manter o encanamento verificado — credencial, rede, DNS do compose — em
 * vez de descobrir na primeira migration que o `DATABASE_URL` estava errado
 * desde o começo.
 *
 * Não lança: banco fora do ar é `false`, não exceção. Quem chama é o readiness,
 * e um probe que estoura viraria 500 onde 503 é a resposta correta.
 */
export interface DatabaseProbe {
  ping(): Promise<boolean>
}
