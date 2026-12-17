export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PDF_TYPE = 'application/pdf';

/** A generated file ready to be sent as a download. */
export interface ExportFile {
  filename: string;
  contentType: string;
  content: Buffer;
}
