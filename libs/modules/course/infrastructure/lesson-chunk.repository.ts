import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { LessonChunkRecord } from '../domain';

@Injectable()
export class LessonChunkRepository implements OnModuleInit {
  private readonly logger = new Logger(LessonChunkRepository.name);
  private readonly memoryChunks = new Map<string, LessonChunkRecord[]>();

  constructor(@Optional() private readonly db?: DatabaseService) {}

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`
        CREATE TABLE IF NOT EXISTS course_schema.learning_module_chunks (
          chunk_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          module_id VARCHAR(128) NOT NULL,
          offering_id VARCHAR(64) NOT NULL,
          source_label VARCHAR(64) NOT NULL,
          chunk_index INTEGER NOT NULL,
          content TEXT NOT NULL,
          normalized_text TEXT NOT NULL,
          content_hash VARCHAR(64) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await this.db.query(`
        CREATE INDEX IF NOT EXISTS idx_learning_module_chunks_module
        ON course_schema.learning_module_chunks (module_id, chunk_index)
      `);
    } catch (err) {
      this.logger.warn(`learning_module_chunks table ensure failed: ${(err as Error).message}`);
    }
  }

  public async findByModuleId(moduleId: string): Promise<LessonChunkRecord[]> {
    const inMem = this.memoryChunks.get(moduleId);
    if (inMem && inMem.length > 0) {
      return [...inMem];
    }

    if (!this.db?.isAvailable()) {
      return [];
    }

    try {
      const res = await this.db.query<{
        chunk_id: string;
        module_id: string;
        offering_id: string;
        source_label: string;
        chunk_index: number;
        content: string;
        normalized_text: string;
        content_hash: string;
      }>(
        `SELECT chunk_id, module_id, offering_id, source_label, chunk_index, content, normalized_text, content_hash
         FROM course_schema.learning_module_chunks
         WHERE module_id = $1
         ORDER BY chunk_index ASC`,
        [moduleId],
      );

      const records: LessonChunkRecord[] = res.rows.map((r) => ({
        chunkId: r.chunk_id,
        moduleId: r.module_id,
        offeringId: r.offering_id,
        sourceLabel: r.source_label,
        chunkIndex: r.chunk_index,
        content: r.content,
        normalizedText: r.normalized_text,
        contentHash: r.content_hash,
      }));
      if (records.length > 0) {
        this.memoryChunks.set(moduleId, records);
      }
      return records;
    } catch (err) {
      this.logger.warn(`PG findByModuleId failed: ${(err as Error).message}`);
      return [];
    }
  }

  public async replaceChunksForModule(
    moduleId: string,
    offeringId: string,
    chunks: LessonChunkRecord[],
  ): Promise<void> {
    this.memoryChunks.set(moduleId, [...chunks]);

    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `DELETE FROM course_schema.learning_module_chunks WHERE module_id = $1`,
        [moduleId],
      );
      for (const c of chunks) {
        await this.db.query(
          `INSERT INTO course_schema.learning_module_chunks
            (chunk_id, module_id, offering_id, source_label, chunk_index, content, normalized_text, content_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            c.chunkId,
            moduleId,
            offeringId,
            c.sourceLabel,
            c.chunkIndex,
            c.content,
            c.normalizedText,
            c.contentHash,
          ],
        );
      }
    } catch (err) {
      this.logger.warn(`PG replaceChunksForModule failed: ${(err as Error).message}`);
    }
  }

  public async deleteByModuleId(moduleId: string): Promise<void> {
    this.memoryChunks.delete(moduleId);
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `DELETE FROM course_schema.learning_module_chunks WHERE module_id = $1`,
        [moduleId],
      );
    } catch (err) {
      this.logger.warn(`PG deleteByModuleId failed: ${(err as Error).message}`);
    }
  }
}
