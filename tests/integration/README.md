# Integration Tests

Thư mục này chứa các bài kiểm thử tích hợp (Integration Tests) kết nối với PostgreSQL (6 schemas), Redis 7, RabbitMQ 3 và MinIO từ `deploy/docker-compose.yml`.

## Cách chạy hạ tầng trước khi chạy Integration Test
```bash
npm run docker:up
npm run seed
```
