// Tareas de preparación reutilizables por los scripts (migrar, sembrar, indexar) y por las pruebas.
import { runMigrations } from '../../src/infrastructure/mysql/migrator.js';
import { getPool } from '../../src/infrastructure/mysql/pool.js';
import { ensureCollections, countEntities, COLLECTIONS } from '../../src/infrastructure/milvus/client.js';
import { PRODUCTS, FAQS } from '../../src/data/catalog.js';
import { faqRepository } from '../../src/repositories/misc.js';
import { productRepository } from '../../src/repositories/productRepository.js';
import { knowledgeService } from '../../src/services/knowledgeService.js';
import { catalogService } from '../../src/services/catalogService.js';

export async function migrate(logger) {
  return runMigrations({ logger });
}

/**
 * Inserta/actualiza el catálogo y las FAQ del examen. El stock NO se pisa en cada arranque
 * (los pedidos lo descuentan); usar resetStock=true para volver a los valores del enunciado.
 */
export async function seed({ resetStock = false, logger = console } = {}, db = getPool()) {
  for (const p of PRODUCTS) {
    await db.execute(
      `INSERT INTO products (sku, name, description, unit_label, unit_label_plural, search_terms, price, stock, image_file)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), unit_label = VALUES(unit_label),
         unit_label_plural = VALUES(unit_label_plural), search_terms = VALUES(search_terms), price = VALUES(price),
         image_file = VALUES(image_file) ${resetStock ? ', stock = VALUES(stock), messenger_attachment_id = NULL' : ''}`,
      [p.sku, p.name, p.description, p.unitLabel, p.unitLabelPlural, p.searchTerms, p.price, p.stock, p.imageFile],
    );
  }
  for (const f of FAQS) await faqRepository.upsert({ ...f, source: 'seed' }, db);
  logger.info({ products: PRODUCTS.length, faqs: FAQS.length, resetStock }, 'Datos semilla aplicados');
}

/** Crea las colecciones de Milvus e indexa lo que falte (o todo con full=true). */
export async function ingest({ full = false, logger = console } = {}) {
  await ensureCollections(logger);
  const products = await productRepository.listActive();
  const productCount = await countEntities(COLLECTIONS.products);
  let indexedProducts = 0;
  if (full || productCount < products.length) indexedProducts = await catalogService.index(products);

  const faqCount = await countEntities(COLLECTIONS.faq);
  const allFaqs = await faqRepository.listAll();
  const faqs = full || faqCount < allFaqs.length ? allFaqs : await faqRepository.listNotIndexed();
  const indexedFaqs = await knowledgeService.index(faqs);
  logger.info({ indexedProducts, indexedFaqs }, 'Ingesta en Milvus completada');
  return { indexedProducts, indexedFaqs };
}
