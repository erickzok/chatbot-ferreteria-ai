import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true, // la suite oficial de validación de checkpointers usa globals estilo Jest
    include: ['tests/**/*.test.js'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false, // las pruebas de integración comparten la base de datos de pruebas
    env: { NODE_ENV: 'test', MYSQL_DATABASE: 'ferreteria_test', META_APP_SECRET: 'secreto-de-prueba', META_VERIFY_TOKEN: 'token-de-verificacion', META_PAGE_ACCESS_TOKEN: 'token-de-pagina-falso' },
  },
});
