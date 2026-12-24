import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { Pool } from 'pg';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://unilms:unilms_secret@localhost:5432/unilms_db';

async function initNeon(): Promise<void> {
  const useSsl =
    DATABASE_URL.includes('sslmode=require') ||
    DATABASE_URL.includes('neon.tech') ||
    process.env.NODE_ENV === 'production';

  const sqlFilePath = path.resolve(__dirname, '../deploy/postgres/init-schemas.sql');
  const rawSql = fs.readFileSync(sqlFilePath, 'utf8');

  // Split out the optional schema-isolated DB role block (CREATE ROLE requires superuser/CREATEROLE,
  // which managed PostgreSQL providers like Neon restrict) so core schemas, tables, indexes, and
  // immutable audit log RULEs always succeed cleanly.
  const roleMarker = '-- Schema-isolated DB roles';
  const markerIdx = rawSql.indexOf(roleMarker);
  const coreSql = markerIdx >= 0 ? rawSql.slice(0, markerIdx).trim() : rawSql;
  const rolesSql = markerIdx >= 0 ? rawSql.slice(markerIdx).trim() : '';

  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: 15_000,
  });

  const client = await pool.connect();
  try {
    console.log(
      `Connecting to PostgreSQL (${useSsl ? 'SSL' : 'no-SSL'}):`,
      DATABASE_URL.replace(/:[^:@]+@/, ':***@'),
    );

    // 1. Execute all 6 schemas, tables, indexes, and append-only audit log RULEs
    await client.query(coreSql);
    console.log('✅ Core DDL executed (6 schemas, tables, indexes, and 2 immutable audit log RULEs).');

    // 2. Execute schema-isolated role creation block safely (ignore insufficient_privilege on Neon)
    if (rolesSql) {
      try {
        await client.query(rolesSql);
        console.log('✅ Schema-isolated DB roles created/verified.');
      } catch (roleErr: unknown) {
        const pgErr = roleErr as { code?: string; message?: string };
        if (pgErr.code === '42501' || (pgErr.message ?? '').toLowerCase().includes('permission')) {
          console.warn(
            `⚠️  Skipped CREATE ROLE / GRANT block due to managed DB privilege (safe on Neon): ${pgErr.message}`,
          );
        } else {
          throw roleErr;
        }
      }
    }

    // 3. Verify 6 schemas & 2 immutable rules
    const schemasRes = await client.query<{ schema_name: string }>(
      `SELECT schema_name FROM information_schema.schemata
       WHERE schema_name IN (
         'iam_schema', 'course_schema', 'assignment_schema',
         'quiz_schema', 'forum_schema', 'notification_schema'
       )
       ORDER BY schema_name`,
    );
    const rulesRes = await client.query<{ rulename: string }>(
      `SELECT rulename FROM pg_rules
       WHERE schemaname = 'iam_schema' AND tablename = 'security_audit_logs'
       ORDER BY rulename`,
    );

    console.log(
      `✅ Verified ${schemasRes.rows.length}/6 schemas:`,
      schemasRes.rows.map((r) => r.schema_name).join(', '),
    );
    console.log(
      `✅ Verified ${rulesRes.rows.length}/2 audit log immutability rules:`,
      rulesRes.rows.map((r) => r.rulename).join(', '),
    );
  } catch (err) {
    console.error('❌ Database initialization failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

void initNeon();
