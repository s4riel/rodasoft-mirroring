import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { REPORT_FORMATS, type ReportFormat } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const toBoolean = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

/** The filters every report shares. A report that needs more extends this class. */
export class ReportQueryDto {
  @ApiProperty({ example: '2026-12-01', description: 'First business day (La Paz)' })
  @Matches(DAY)
  from!: string;

  @ApiProperty({ example: '2026-12-31', description: 'Last business day, included' })
  @Matches(DAY)
  to!: string;

  @ApiPropertyOptional({ description: 'One branch; without it, every branch the user may operate' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ description: 'Also compute the previous period of the same length' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  compare?: boolean;
}

export class ReportExportQueryDto extends ReportQueryDto {
  @ApiProperty({ enum: REPORT_FORMATS })
  @IsIn(REPORT_FORMATS)
  format!: ReportFormat;
}

type Constructor<T> = new (...args: never[]) => T;

/** The export variant of a report query: the same filters plus the file `format`. */
export function exportQueryOf<T extends Constructor<ReportQueryDto>>(Base: T) {
  class Exported extends (Base as unknown as Constructor<ReportQueryDto>) {
    @ApiProperty({ enum: REPORT_FORMATS })
    @IsIn(REPORT_FORMATS)
    format!: ReportFormat;
  }
  return Exported as unknown as new () => InstanceType<T> & { format: ReportFormat };
}
