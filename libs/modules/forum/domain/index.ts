import { AggregateRoot, BaseEntity } from '@unilms/building-blocks/domain';

export class ForumReplyEntity extends BaseEntity<string> {
  public helpfulVotes = 0;

  constructor(
    id: string,
    public readonly topicId: string,
    public readonly authorId: string,
    public readonly authorName: string,
    public readonly body: string,
  ) {
    super(id);
  }
}

export class ForumTopicAggregate extends AggregateRoot<string> {
  public helpfulVotes = 0;
  public readonly replies: ForumReplyEntity[] = [];

  constructor(
    id: string,
    public readonly courseOfferingId: string,
    public readonly semesterId: string,
    public readonly authorId: string,
    public readonly authorName: string,
    public title: string,
    public body: string,
    public tags: string[] = [],
    public isPinned = false,
  ) {
    super(id);
  }
}
