import { UserAggregate } from './user.entity';

export const USER_REPOSITORY_TOKEN = Symbol('UNILMS_IAM_USER_REPOSITORY');

export interface IUserRepository {
  findByEmail(email: string): Promise<UserAggregate | null>;
  findBySsoSub(ssoSub: string): Promise<UserAggregate | null>;
  findById(id: string): Promise<UserAggregate | null>;
  findAll(): Promise<UserAggregate[]>;
  save(user: UserAggregate): Promise<void>;
}
