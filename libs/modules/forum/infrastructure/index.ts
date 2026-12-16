import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '@unilms/building-blocks/database';
import { ForumReplyEntity, ForumTopicAggregate } from '../domain';

@Injectable()
export class ForumRepository implements OnModuleInit {
  private readonly logger = new Logger(ForumRepository.name);
  private readonly topics = new Map<string, ForumTopicAggregate>();

  constructor(@Optional() private readonly db?: DatabaseService) {
    this.seedDefaults();
  }

  public async onModuleInit(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    await this.ensureForumColumns();
    await this.hydrateFromPg();
  }

  private async ensureForumColumns(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(`ALTER TABLE forum_schema.topics ADD COLUMN IF NOT EXISTS author_name VARCHAR(255) NOT NULL DEFAULT 'Thành viên ICTU'`);
      await this.db.query(`ALTER TABLE forum_schema.topics ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}'`);
      await this.db.query(`ALTER TABLE forum_schema.topics ADD COLUMN IF NOT EXISTS helpful_votes INTEGER NOT NULL DEFAULT 0`);
      await this.db.query(`ALTER TABLE forum_schema.replies ADD COLUMN IF NOT EXISTS author_name VARCHAR(255) NOT NULL DEFAULT 'Thành viên ICTU'`);
      await this.db.query(`ALTER TABLE forum_schema.replies ADD COLUMN IF NOT EXISTS helpful_votes INTEGER NOT NULL DEFAULT 0`);
    } catch (err) {
      this.logger.warn(`Forum column ensure failed: ${(err as Error).message}`);
    }
  }

  private async hydrateFromPg(): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      const tRows = await this.db.query<{
        id: string;
        course_offering_id: string;
        semester_id: string;
        author_id: string;
        author_name: string | null;
        title: string;
        body: string;
        tags: string[] | null;
        is_pinned: boolean;
        helpful_votes: number | null;
      }>(`
        SELECT id, course_offering_id, semester_id, author_id, author_name,
               title, body, tags, is_pinned, helpful_votes
        FROM forum_schema.topics
        ORDER BY created_at DESC
      `);

      if (tRows.rows.length > 0) {
        this.topics.clear();
        for (const r of tRows.rows) {
          const agg = new ForumTopicAggregate(
            r.id,
            r.course_offering_id,
            r.semester_id,
            r.author_id,
            r.author_name ?? 'Thành viên ICTU',
            r.title,
            r.body,
            Array.isArray(r.tags) ? r.tags : [],
            Boolean(r.is_pinned),
          );
          agg.helpfulVotes = Number(r.helpful_votes ?? 0);
          this.topics.set(agg.id, agg);
        }

        const repRows = await this.db.query<{
          id: string;
          topic_id: string;
          author_id: string;
          author_name: string | null;
          body: string;
          helpful_votes: number | null;
        }>(`
          SELECT id, topic_id, author_id, author_name, body, helpful_votes
          FROM forum_schema.replies
          ORDER BY created_at ASC
        `);

        for (const rep of repRows.rows) {
          const topic = this.topics.get(rep.topic_id);
          if (topic) {
            const entity = new ForumReplyEntity(
              rep.id,
              rep.topic_id,
              rep.author_id,
              rep.author_name ?? 'Thành viên ICTU',
              rep.body,
            );
            entity.helpfulVotes = Number(rep.helpful_votes ?? 0);
            topic.replies.push(entity);
          }
        }
      }

      this.logger.log(`Hydrated forum_schema: ${this.topics.size} topics.`);
    } catch (err) {
      this.logger.warn(`Forum PostgreSQL hydration skipped: ${(err as Error).message}`);
    }
  }

  private seedDefaults(): void {
    const t1 = new ForumTopicAggregate(
      'cccc1111-1111-4111-8111-111111111101',
      'SE301-HK1-2026',
      'HK1-2026',
      '22222222-2222-4222-8222-222222222201',
      'TS. Nguyễn Văn A',
      'Thảo luận: Khi nào nên tách Modular Monolith thành Microservices?',
      'Hãy phân tích ưu nhược điểm của tách 6 schema PostgreSQL trước khi tách 3 service ở Pha 2.',
      ['architecture', 'modular-monolith'],
      true,
    );
    t1.replies.push(
      new ForumReplyEntity(
        'rep-demo-1',
        t1.id,
        '33333333-3333-4333-8333-333333333301',
        'Lê Minh Tuấn',
        'Khi số lượng sinh viên tăng lên 30.000 và cần scale độc lập phân hệ Thi trực tuyến ạ!',
      ),
    );
    this.topics.set(t1.id, t1);
  }

  public listByCourse(courseOfferingId: string, tag?: string): ForumTopicAggregate[] {
    let list = Array.from(this.topics.values()).filter(
      (t) => t.courseOfferingId === courseOfferingId,
    );
    if (tag) {
      const needle = tag.toLowerCase();
      list = list.filter((t) => t.tags.some((tg) => tg.toLowerCase() === needle));
    }
    return list.sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  }

  public findById(id: string): ForumTopicAggregate | null {
    return this.topics.get(id) ?? null;
  }

  public save(topic: ForumTopicAggregate): ForumTopicAggregate {
    this.topics.set(topic.id, topic);
    if (this.db?.isAvailable()) {
      void this.persistTopic(topic);
    }
    return topic;
  }

  private async persistTopic(topic: ForumTopicAggregate): Promise<void> {
    if (!this.db?.isAvailable()) return;
    try {
      await this.db.query(
        `INSERT INTO forum_schema.topics
          (id, course_offering_id, semester_id, author_id, author_name, title, body, tags, is_pinned, helpful_votes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10)
         ON CONFLICT (id) DO UPDATE
         SET title = EXCLUDED.title,
             body = EXCLUDED.body,
             tags = EXCLUDED.tags,
             is_pinned = EXCLUDED.is_pinned,
             helpful_votes = EXCLUDED.helpful_votes`,
        [
          topic.id,
          topic.courseOfferingId,
          topic.semesterId,
          topic.authorId,
          topic.authorName,
          topic.title,
          topic.body,
          topic.tags,
          topic.isPinned,
          topic.helpfulVotes,
        ],
      );

      for (const r of topic.replies) {
        await this.db.query(
          `INSERT INTO forum_schema.replies (id, topic_id, author_id, author_name, body, helpful_votes)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET body = EXCLUDED.body, helpful_votes = EXCLUDED.helpful_votes`,
          [r.id, r.topicId, r.authorId, r.authorName, r.body, r.helpfulVotes],
        );
      }
    } catch (err) {
      this.logger.warn(`Forum PG save failed: ${(err as Error).message}`);
    }
  }

  public delete(id: string): boolean {
    const ok = this.topics.delete(id);
    if (this.db?.isAvailable()) {
      void this.db
        .query(`DELETE FROM forum_schema.topics WHERE id = $1`, [id])
        .catch((err) => this.logger.warn(`Forum PG delete failed: ${(err as Error).message}`));
    }
    return ok;
  }
}
