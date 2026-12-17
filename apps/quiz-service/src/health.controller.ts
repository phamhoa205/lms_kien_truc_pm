import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class QuizServiceHealthController {
  @Get()
  public check() {
    return {
      status: 'UP',
      service: 'unilms-quiz-service',
      phase: 'phase-2-microservice',
      timestamp: new Date().toISOString(),
    };
  }
}
