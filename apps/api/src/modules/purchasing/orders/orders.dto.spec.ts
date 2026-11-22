import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrderCommandDto, OrderUpdateDto, OrderWriteDto } from './orders.dto';

const UUID = '0190f2c3-7a1b-7c3d-8e4f-123456789abc';
const body = { supplierId: UUID, currency: 'BOB', branchId: UUID, expectedAt: '2030-01-10', lines: [] };
const fields = async (cls: new () => object, value: object) => (await validate(plainToInstance(cls, value))).map((error) => error.property);

describe('purchase order DTOs', () => {
  it('creates a draft without a version, but an edit must say which `updatedAt` it read', async () => {
    expect(await fields(OrderWriteDto, body)).toEqual([]);
    expect(await fields(OrderUpdateDto, body)).toEqual(['expectedUpdatedAt']);
    expect(await fields(OrderUpdateDto, { ...body, expectedUpdatedAt: '2026-11-14T15:00:00.000Z' })).toEqual([]);
    expect(await fields(OrderUpdateDto, { ...body, expectedUpdatedAt: 'yesterday' })).toEqual(['expectedUpdatedAt']);
  });

  it('submit and cancel must carry the version too', async () => {
    expect(await fields(OrderCommandDto, {})).toEqual(['expectedUpdatedAt']);
    expect(await fields(OrderCommandDto, { expectedUpdatedAt: '2026-11-14T15:00:00.000Z' })).toEqual([]);
  });
});
