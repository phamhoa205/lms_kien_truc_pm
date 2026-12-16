export const FORUM_EVENTS = {
  TOPIC_CREATED: 'forum.topic.created',
  TOPIC_REPLIED: 'forum.topic.replied',
} as const;

export interface ForumReplyDto {
  id: string;
  topicId: string;
  authorId: string;
  authorName: string;
  body: string;
  helpfulVotes: number;
  createdAt: string;
}

export interface ForumTopicDto {
  id: string;
  courseOfferingId: string;
  semesterId: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  tags: string[];
  isPinned: boolean;
  helpfulVotes: number;
  replies: ForumReplyDto[];
  createdAt: string;
}

export interface ForumRepliedEventPayload {
  topicId: string;
  topicTitle: string;
  topicAuthorId: string;
  courseOfferingId: string;
  replyId: string;
  replierId: string;
  replierName: string;
}
