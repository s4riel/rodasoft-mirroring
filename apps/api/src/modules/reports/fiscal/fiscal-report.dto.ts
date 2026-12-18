import { exportQueryOf, ReportQueryDto } from '../common/report-query.dto';

/** The cancelled and not-issued invoice reports take the shared filters (range, branch). */
export class FiscalQueryDto extends ReportQueryDto {}
export class FiscalExportQueryDto extends exportQueryOf(FiscalQueryDto) {}
