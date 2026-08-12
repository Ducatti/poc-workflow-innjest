import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
    env: { LOG_LEVEL: 'silent' },
    // O SDK do Inngest é grande e o primeiro `buildServer` de um arquivo paga o
    // carregamento dele. Com o default de 5s/10s o hook estoura por tempo de
    // import, não por lentidão de teste.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/test/**',
        'src/main/main.ts',
        'src/main/tokens.ts',
        'src/application/ports/**',
      ],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
})
