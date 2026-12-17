import { reportsQueryPipe } from '../reports-validation.pipe';
import { ReportExportQueryDto, ReportQueryDto } from './report-query.dto';

const parse = (type: typeof ReportQueryDto, value: Record<string, unknown>) => reportsQueryPipe.transform(value, { type: 'query', metatype: type });

describe('report query validation', () => {
  it('accepts the shared filters and turns compare into a boolean', async () => {
    const query = (await parse(ReportQueryDto, { from: '2026-12-01', to: '2026-12-31', compare: 'true' })) as ReportQueryDto;

    expect(query.compare).toBe(true);
  });

  it('rejects a malformed day, a bad branch id and unknown parameters', async () => {
    await expect(parse(ReportQueryDto, { from: '01/12/2026', to: '2026-12-31' })).rejects.toMatchObject({ response: { code: 'INVALID_FILTER' } });
    await expect(parse(ReportQueryDto, { from: '2026-12-01', to: '2026-12-31', branchId: 'x' })).rejects.toMatchObject({ response: { code: 'INVALID_FILTER' } });
    await expect(parse(ReportQueryDto, { from: '2026-12-01', to: '2026-12-31', extra: '1' })).rejects.toMatchObject({ response: { code: 'INVALID_FILTER' } });
  });

  it('needs a known format to export', async () => {
    await expect(parse(ReportExportQueryDto, { from: '2026-12-01', to: '2026-12-31', format: 'csv' })).rejects.toMatchObject({ response: { code: 'INVALID_FILTER' } });
    await expect(parse(ReportExportQueryDto, { from: '2026-12-01', to: '2026-12-31', format: 'pdf' })).resolves.toMatchObject({ format: 'pdf' });
  });
});
