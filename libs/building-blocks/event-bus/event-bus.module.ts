import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EVENT_BUS_TOKEN, IEventBus } from './event-bus.interface';
import { InMemoryEventBus } from './in-memory-event-bus';
import { OutboxService } from './outbox.service';
import { RabbitMqEventBus } from './rabbitmq-event-bus';

@Global()
@Module({
  providers: [
    OutboxService,
    {
      provide: EVENT_BUS_TOKEN,
      inject: [ConfigService],
      useFactory: (config: ConfigService): IEventBus => {
        const driver = config.get<string>('EVENT_BUS_DRIVER', 'memory').toLowerCase();
        const logger = new Logger('EventBusModule');

        if (driver === 'rabbitmq') {
          const url = config.get<string>(
            'RABBITMQ_URL',
            'amqp://unilms:unilms_rabbit_secret@localhost:5672/unilms',
          );
          logger.log('EventBus initialized with RabbitMQ driver (Phase 2 ready).');
          return new RabbitMqEventBus(url);
        }

        logger.log('EventBus initialized with In-Memory driver (Phase 1 Modular Monolith).');
        return new InMemoryEventBus();
      },
    },
  ],
  exports: [EVENT_BUS_TOKEN, OutboxService],
})
export class EventBusModule {}
