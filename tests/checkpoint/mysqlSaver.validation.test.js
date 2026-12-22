// Suite OFICIAL de LangGraph para validar checkpointers personalizados, aplicada al MySQLSaver.
import { validate } from '@langchain/langgraph-checkpoint-validation';
import { MySQLSaver } from '../../src/agent/persistence/MySQLSaver.js';
import { prepareTestDatabase, testPool } from '../helpers/db.js';

let pool;

validate({
  checkpointerName: 'MySQLSaver',
  beforeAllTimeout: 120_000,
  async beforeAll() {
    await prepareTestDatabase();
  },
  async createCheckpointer() {
    pool = testPool();
    // Estado aislado por instancia: se limpian las tablas al crear cada checkpointer.
    await pool.query('DELETE FROM lg_checkpoint_writes');
    await pool.query('DELETE FROM lg_checkpoints');
    await pool.query('DELETE FROM lg_checkpoint_blobs');
    return new MySQLSaver(pool);
  },
  async destroyCheckpointer() {
    await pool.end();
  },
});
