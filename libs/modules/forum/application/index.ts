import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EVENT_BUS_TOKEN, IEventBus } from '@unilms/building-blocks/event-bus';
import { JwtUserPayload } from '@unilms/building-blocks/security';
import {
  FORUM_EVENTS,
  ForumRepliedEventPayload,
  ForumTopicDto,
} from '../contracts';
import { ForumReplyEntity, ForumTopicAggregate } from '../domain';
import { ForumRepository } from '../infrastructure';

@Injectable()
export class ForumService {
  constructor(
    private readonly repo: ForumRepository,
    @Inject(EVENT_BUS_TOKEN)
    private readonly eventBus: IEventBus,
  ) {}

  public listTopics(courseOfferingId: string, tag?: string): ForumTopicDto[] {
    return this.repo.listByCourse(courseOfferingId, tag).map((t) => this.toDto(t));
  }

  public async createTopic(
    user: JwtUserPayload,
    input: {
      courseOfferingId: string;
      semesterId: string;
      title: string;
      body: string;
      tags?: string[];
    },
  ): Promise<ForumTopicDto> {
    const topic = new ForumTopicAggregate(
      randomUUID(),
      input.courseOfferingId,
      input.semesterId,
      user.sub,
      user.fullName,
      input.title,
      input.body,
      input.tags ?? [],
      false,
    );
    this.repo.save(topic);

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: FORUM_EVENTS.TOPIC_CREATED,
      aggregateId: topic.id,
      occurredAt: new Date().toISOString(),
      payload: {
        topicId: topic.id,
        courseOfferingId: topic.courseOfferingId,
        title: topic.title,
      },
    });

    return this.toDto(topic);
  }

  public async addReply(
    topicId: string,
    user: JwtUserPayload,
    body: string,
  ): Promise<ForumTopicDto> {
    const topic = this.repo.findById(topicId);
    if (!topic) throw new NotFoundException(`Topic '${topicId}' not found.`);

    const reply = new ForumReplyEntity(
      randomUUID(),
      topic.id,
      user.sub,
      user.fullName,
      body,
    );
    topic.replies.push(reply);
    this.repo.save(topic);

    const payload: ForumRepliedEventPayload = {
      topicId: topic.id,
      topicTitle: topic.title,
      topicAuthorId: topic.authorId,
      courseOfferingId: topic.courseOfferingId,
      replyId: reply.id,
      replierId: user.sub,
      replierName: user.fullName,
    };

    await this.eventBus.publish({
      eventId: randomUUID(),
      eventName: FORUM_EVENTS.TOPIC_REPLIED,
      aggregateId: topic.id,
      occurredAt: new Date().toISOString(),
      payload,
    });

    return this.toDto(topic);
  }

  public upvoteTopic(topicId: string): ForumTopicDto {
    const topic = this.repo.findById(topicId);
    if (!topic) throw new NotFoundException(`Topic '${topicId}' not found.`);
    topic.helpfulVotes += 1;
    this.repo.save(topic);
    return this.toDto(topic);
  }

  public togglePin(topicId: string, isPinned: boolean): ForumTopicDto {
    const topic = this.repo.findById(topicId);
    if (!topic) throw new NotFoundException(`Topic '${topicId}' not found.`);
    topic.isPinned = isPinned;
    this.repo.save(topic);
    return this.toDto(topic);
  }

  public deleteTopic(topicId: string): { deleted: boolean } {
    return { deleted: this.repo.delete(topicId) };
  }

  private toDto(t: ForumTopicAggregate): ForumTopicDto {
    return {
      id: t.id,
      courseOfferingId: t.courseOfferingId,
      semesterId: t.semesterId,
      authorId: t.authorId,
      authorName: t.authorName,
      title: t.title,
      body: t.body,
      tags: [...t.tags],
      isPinned: t.isPinned,
      helpfulVotes: t.helpfulVotes,
      createdAt: t.createdAt.toISOString(),
      replies: t.replies.map((r) => ({
        id: r.id,
        topicId: r.topicId,
        authorId: r.authorId,
        authorName: r.authorName,
        body: r.body,
        helpfulVotes: r.helpfulVotes,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }
}
