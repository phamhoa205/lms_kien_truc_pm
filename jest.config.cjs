/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/unit'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@unilms/building-blocks/(.*)$': '<rootDir>/libs/building-blocks/$1',
    '^@unilms/iam/(.*)$': '<rootDir>/libs/modules/iam/$1',
    '^@unilms/course/(.*)$': '<rootDir>/libs/modules/course/$1',
    '^@unilms/assignment/(.*)$': '<rootDir>/libs/modules/assignment/$1',
    '^@unilms/quiz/(.*)$': '<rootDir>/libs/modules/quiz/$1',
    '^@unilms/forum/(.*)$': '<rootDir>/libs/modules/forum/$1',
    '^@unilms/notification/(.*)$': '<rootDir>/libs/modules/notification/$1',
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.json',
      },
    ],
  },
  collectCoverageFrom: [
    'libs/modules/*/domain/**/*.ts',
    'libs/modules/*/application/**/*.ts',
    '!**/index.ts',
    'libs/modules/course/domain/index.ts',
    'libs/modules/course/application/index.ts',
    'libs/modules/assignment/domain/index.ts',
    'libs/modules/assignment/application/index.ts',
    'libs/modules/quiz/domain/index.ts',
    'libs/modules/quiz/application/index.ts',
    'libs/modules/forum/domain/index.ts',
    'libs/modules/forum/application/index.ts',
    'libs/modules/notification/domain/index.ts',
    'libs/modules/notification/application/index.ts',
  ],
  coverageDirectory: 'coverage',
  coverageThreshold: {
    global: {
      lines: 75,
      statements: 75,
    },
  },
};
