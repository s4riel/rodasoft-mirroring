import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { AcceptInvitationInput, MailProvider, MailTestInput, SaveMailSettings, InviteUserInput, SaveBranchInput, SaveRoleInput, UpdateBranchInput, UpdateCompanyInput, UpdateMembershipInput, UpdateNumberingInput, UpdateRoleInput } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { blankToNull, lower, trim } from './settings-validation';

const nullable = () => ValidateIf((_, value) => value !== null && value !== undefined);

export class UpdateCompanyDto implements UpdateCompanyInput {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(160) legalName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(160) tradeName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Matches(/^\d{5,15}$/, { message: 'nit must be 5 to 15 digits' }) nit?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(40) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsEmail() @MaxLength(160) email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(240) address?: string | null;
}

export class SaveBranchDto implements SaveBranchInput {
  @ApiProperty() @IsInt() @Min(0) @Max(9999) code!: number;
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @IsString() @Matches(/^[A-Z0-9]{1,4}$/, { message: 'shortCode must be 1 to 4 capital letters or digits' }) shortCode?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(240) address?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(40) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @Matches(/^-?\d{1,3}(\.\d{1,6})?$/, { message: 'latitude must be a decimal' }) latitude?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @Matches(/^-?\d{1,3}(\.\d{1,6})?$/, { message: 'longitude must be a decimal' }) longitude?: string | null;
}

export class UpdateBranchDto implements UpdateBranchInput {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @IsString() @Matches(/^[A-Z0-9]{1,4}$/, { message: 'shortCode must be 1 to 4 capital letters or digits' }) shortCode?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(240) address?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(80) city?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(40) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @Matches(/^-?\d{1,3}(\.\d{1,6})?$/, { message: 'latitude must be a decimal' }) latitude?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @Matches(/^-?\d{1,3}(\.\d{1,6})?$/, { message: 'longitude must be a decimal' }) longitude?: string | null;
}

export class InviteUserDto implements InviteUserInput {
  @ApiProperty() @Transform(lower) @IsEmail() @MaxLength(160) email!: string;
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty() @IsUUID() roleId!: string;
  @ApiProperty() @IsBoolean() allBranches!: boolean;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) branchIds!: string[];
}

export class UpdateMembershipDto implements UpdateMembershipInput {
  @ApiPropertyOptional() @IsOptional() @IsUUID() roleId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() allBranches?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) branchIds?: string[];
}

export class SaveRoleDto implements SaveRoleInput {
  @ApiProperty() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(60) name!: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(240) description?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() copyFromRoleId?: string;
}

export class UpdateRoleDto implements UpdateRoleInput {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(60) name?: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(240) description?: string | null;
}

export class SetRolePermissionsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) permissions!: string[];
}

export class AcceptInvitationDto implements AcceptInvitationInput {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) token!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) password?: string;
}

export class UpdateNumberingDto implements UpdateNumberingInput {
  @ApiPropertyOptional() @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(10) prefix?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(12) padding?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) next?: number;
}

export class UpdateParametersDto {
  @ApiPropertyOptional() @IsOptional() @IsObject() values?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) reset?: string[];
}

export class SaveMailSettingsDto implements SaveMailSettings {
  @ApiProperty({ enum: ['SMTP', 'RESEND'] }) @IsIn(['SMTP', 'RESEND']) provider!: MailProvider;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(120) fromName!: string;
  @ApiProperty() @Transform(trim) @IsString() @MaxLength(160) fromEmail!: string;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(160) replyTo?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(255) smtpHost?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullable() @IsInt() smtpPort?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() smtpSecure?: boolean;
  @ApiPropertyOptional({ nullable: true }) @nullable() @Transform(blankToNull) @IsString() @MaxLength(255) smtpUser?: string | null;
  /** Empty or missing keeps the stored password. */
  @ApiPropertyOptional({ nullable: true }) @nullable() @IsString() @MaxLength(500) smtpPassword?: string | null;
  /** Empty or missing keeps the stored API key. */
  @ApiPropertyOptional({ nullable: true }) @nullable() @IsString() @MaxLength(500) apiKey?: string | null;
}

export class MailTestDto implements MailTestInput {
  @ApiProperty() @Transform(lower) @IsEmail() @MaxLength(160) to!: string;
}
