# Specs

Spec-Driven Development. A spec é escrita e revisada **antes** do código, e
continua sendo a fonte da verdade depois — código que divergir da spec é bug em um
dos dois.

## Estrutura

```
specs/<NNN>-<slug>/
├── spec.md          O QUE e POR QUÊ — requisitos, critérios de aceite, premissas
├── plan.md          COMO — arquitetura, ADRs, estrutura de arquivos, riscos
├── tasks.md         EM QUE ORDEM — etapas verificáveis, rastreadas aos requisitos
├── contracts/       fronteiras exatas — HTTP, eventos, APIs externas, invariantes
└── demo.md          roteiro de aceite manual (escrito na última etapa)
```

## Ordem de leitura

Chegando agora: `spec.md` → `plan.md` (seção 3, as ADRs) → `tasks.md`.
Implementando uma etapa: `tasks.md` para o passo a passo, `contracts/` para o
formato exato.

## Regras

- **Requisito tem id** (`RF-nn`, `RNF-nn`, `CA-nn`, `INV-*`) e é citado pela
  etapa que o fecha. Requisito sem etapa é buraco de planejamento; etapa sem
  requisito é escopo inventado.
- **Premissa é declarada, não escondida.** O que foi assumido por falta de
  informação vive numa tabela com o risco de estar errado e o arquivo onde a
  correção acontece.
- **Decisão com alternativa real vira ADR**, com o custo de reverter. Decisão
  óbvia não vira ADR — é só código.
- **Fora de escopo é explícito**, para não confundir "não implementado" com
  "esquecido".
- **`contracts/` fecha ambiguidade.** Se dois desenvolvedores podem ler o campo de
  formas diferentes, ele está subespecificado.
- **A spec acompanha o código.** Mudou o comportamento? Atualiza a spec no mesmo
  commit.
- **Decisão que muda vira spec nova, não reescrita da antiga.** Uma spec registra
  o que era verdade e por quê; reescrevê-la apaga o raciocínio que estava certo
  para o momento dela. A spec nova **supersede** — e a antiga ganha um aviso
  apontando para ela, como a
  [ADR-005](001-integracao-produtos-precos/plan.md#adr-005--inngest-dev-no-compose-inngest-start-documentado).
  Vale também para requisito revogado.

## Índice

| # | Spec | Status |
|---|---|---|
| 001 | [Integração de Produtos e Tabelas de Preço via Inngest](001-integracao-produtos-precos/spec.md) | ✅ Implementado e aceito |
| 002 | [Integração de Venda com emissão fiscal assíncrona](002-integracao-venda/spec.md) | ✅ Implementado e aceito |
| 003 | [Motor de workflow durável](003-motor-duravel/spec.md) | ✅ Implementado e aceito — supersede ADR-005, revoga RF-25 |
| 004 | [Implantação em produção na AWS (Kabum)](004-implantacao-aws/spec.md) | 🟡 Proposta — só catálogo; venda fora do escopo, sem banco de aplicação |
