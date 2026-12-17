import { type CompanySettingKey, COMPANY_SETTING_DEFAULTS, settingOrDefault, validateSettingValue } from './company-settings';

/** How the Parameters screen edits a setting (HU-CFG, "Parámetros"). */
export type SettingControl = 'switch' | 'integer' | 'money' | 'select' | 'multi' | 'intList' | 'text' | 'readonly';

export interface SettingOption {
  value: string;
  /** Spanish label. */
  label: string;
}

export interface SettingMeta {
  /** Spanish label. */
  label: string;
  /** Spanish help line under the label. */
  help: string;
  control: SettingControl;
  /** `select` and `multi`: the accepted values. */
  options?: readonly SettingOption[];
  /** `integer` and `money`: an empty value means "no limit" (stored as the default, null). */
  nullable?: boolean;
  /** `readonly`: the screen that owns the setting. */
  managedIn?: { label: string; route: string };
  /** Values the system still refuses, so the editor does not offer them. */
  unsupported?: readonly unknown[];
}

/** Sections of the Parameters screen, in order: the setting key prefix and its Spanish title. */
export const SETTING_SECTIONS: readonly { prefix: string; title: string }[] = [
  { prefix: 'inventory', title: 'Inventario' },
  { prefix: 'sales', title: 'Ventas y POS' },
  { prefix: 'crm', title: 'CRM' },
  { prefix: 'invoicing', title: 'Facturación' },
  { prefix: 'purchasing', title: 'Compras' },
  { prefix: 'accounting', title: 'Contabilidad' },
  { prefix: 'settings', title: 'Configuración' },
  { prefix: 'auth', title: 'Acceso y seguridad' },
];

/** Section of a setting: `transfers.*` and `adjustments.*` belong to Inventory. */
export function settingSection(key: CompanySettingKey): string {
  const prefix = key.split('.')[0] as string;
  return prefix === 'transfers' || prefix === 'adjustments' ? 'inventory' : prefix;
}

const opt = (...pairs: [string, string][]): SettingOption[] => pairs.map(([value, label]) => ({ value, label }));

export const COMPANY_SETTING_META: Readonly<Record<CompanySettingKey, SettingMeta>> = {
  'inventory.skuPrefix': { label: 'Prefijo del SKU interno', help: 'Texto con el que empiezan los códigos internos de los productos nuevos.', control: 'text' },
  'inventory.allowNegativeStock': { label: 'Permitir stock negativo', help: 'Si está activo, un movimiento puede dejar un almacén por debajo de cero.', control: 'switch' },
  'inventory.import.maxRows': { label: 'Filas máximas por importación', help: 'Máximo de filas que acepta una importación de productos desde Excel.', control: 'integer' },
  'inventory.import.createMissingBrands': { label: 'Crear las marcas que no existan al importar', help: 'Todavía no está disponible.', control: 'switch', unsupported: [true] },
  'inventory.equivalences.requireApproval': { label: 'Aprobar equivalencias', help: 'Si está activo, un vínculo de equivalencia no cuenta hasta que alguien lo apruebe.', control: 'switch' },
  'transfers.maxLines': { label: 'Líneas máximas por transferencia', help: 'Cantidad máxima de productos distintos en una transferencia.', control: 'integer' },
  'adjustments.approvalThresholdValue': { label: 'Ajustes que necesitan aprobación (desde Bs)', help: 'Un ajuste de inventario por encima de este valor necesita aprobación. Vacío: nunca se pide.', control: 'money', nullable: true },
  'sales.roundingMode': { label: 'Redondeo del total de la venta', help: 'Cómo se redondea el total que paga el cliente.', control: 'select', options: opt(['NONE', 'Sin redondeo'], ['INTEGER', 'Al boliviano entero'], ['HALF_BOLIVIANO', 'A 0,50 Bs']) },
  'sales.allowMixedPayment': { label: 'Permitir pago mixto', help: 'Una venta se puede pagar con más de un método.', control: 'switch' },
  'sales.quoteValidityDays': { label: 'Vigencia de una cotización (días)', help: 'Días que una cotización sigue vigente desde que se emite.', control: 'integer' },
  'sales.allowPartialDispatch': { label: 'Permitir despacho parcial', help: 'Un pedido se puede despachar y facturar por partes.', control: 'switch' },
  'sales.cancellationWindowDays': { label: 'Plazo para anular una venta (días)', help: 'Días después de la venta en que aún se puede anular. Vacío: sin límite.', control: 'integer', nullable: true },
  'sales.cashExpenseApprovalLimit': { label: 'Egresos de caja que necesitan aprobación (desde Bs)', help: 'Un egreso de caja por encima de este valor necesita aprobación. Vacío: nunca se pide.', control: 'money', nullable: true },
  'sales.cashDifferenceTolerance': { label: 'Tolerancia de diferencia de caja (Bs)', help: 'Una diferencia mayor a este monto, a favor o en contra, pasa a revisión de Contabilidad. 0,00: cualquier diferencia.', control: 'money' },
  'sales.returnApprovalLimit': { label: 'Devoluciones que necesitan aprobación (desde Bs)', help: 'Una devolución por encima de este valor necesita aprobación. Vacío: nunca se pide.', control: 'money', nullable: true },
  'sales.returnWindowDays': { label: 'Plazo para devolver una venta (días)', help: 'Días después de la venta en que aún se puede devolver. Vacío: sin límite.', control: 'integer', nullable: true },
  'sales.nitVerification': { label: 'Verificación del NIT', help: 'Cómo se comprueba el NIT del cliente antes de facturar.', control: 'select', options: opt(['FORMAT', 'Solo el formato'], ['SIAT', 'En línea con el SIN']) },
  'sales.receiptFormat': { label: 'Papel del comprobante', help: 'Tamaño en que se imprime el comprobante de venta.', control: 'select', options: opt(['TICKET_80MM', 'Ticket de 80 mm'], ['LETTER', 'Hoja carta']) },
  'sales.qrConfirmTimeoutSeconds': { label: 'Espera del pago con QR (segundos)', help: 'Segundos que el sistema espera al cliente antes de cancelar un pago con QR.', control: 'integer' },
  'sales.cardPaymentEnabled': { label: 'Cobrar con tarjeta', help: 'Apágalo si la empresa no tiene terminal de tarjeta.', control: 'switch' },
  'sales.bulkPriceRequiresApproval': { label: 'Aprobar cambios masivos de precios', help: 'Todavía no está disponible.', control: 'switch', unsupported: [true] },
  'sales.creditTermDays': { label: 'Plazos de crédito del POS (días)', help: 'Plazos que ofrece el POS en una venta a crédito, separados por coma.', control: 'intList' },
  'sales.blockCreditWhenOverdue': { label: 'Bloquear el crédito con saldo vencido', help: 'El POS rechaza una venta a crédito a un cliente con saldo vencido.', control: 'switch' },
  'crm.visibility': { label: 'Visibilidad de clientes y oportunidades', help: 'Si cada vendedor ve todo o solo lo que tiene asignado.', control: 'select', options: opt(['ALL', 'Todos ven todo'], ['OWN', 'Cada vendedor ve lo suyo']) },
  'crm.opportunityStages': { label: 'Etapas abiertas del tablero', help: 'Etapas que muestra el tablero de oportunidades. Ganada y Perdida siempre se muestran.', control: 'multi', options: opt(['PROSPECT', 'Prospecto'], ['QUOTED', 'Cotizado'], ['NEGOTIATION', 'Negociación']) },
  'crm.stageProbabilities': { label: 'Probabilidad por etapa', help: 'Probabilidad de ganar que lleva cada etapa abierta.', control: 'readonly', managedIn: { label: 'CRM', route: '/crm' } },
  'crm.reminderChannels': { label: 'Canales del recordatorio', help: 'Por dónde le llega al vendedor el recordatorio de una actividad.', control: 'multi', options: opt(['IN_APP', 'En el ERP'], ['EMAIL', 'Por correo']) },
  'crm.opportunitySuggestThreshold': { label: 'Cotización que sugiere una oportunidad (Bs)', help: 'Una cotización por encima de este total sugiere crear una oportunidad.', control: 'money' },
  'invoicing.autoIssueOnSale': { label: 'Facturar al completar la venta', help: 'Al completar una venta se intenta emitir su factura. Apagado: se factura a mano.', control: 'switch' },
  'invoicing.statusCheckMinutes': { label: 'Revisión de la conexión con el SIAT (minutos)', help: 'Cada cuántos minutos se revisa la conexión con el SIAT.', control: 'integer' },
  'invoicing.sendingTimeoutMinutes': { label: 'Espera de una factura en envío (minutos)', help: 'Pasado este tiempo, una factura que quedó en envío se puede emitir otra vez.', control: 'integer' },
  'invoicing.allowNitException': { label: 'Permitir facturar con NIT sin verificar', help: 'Una factura se puede emitir con un NIT sin verificar después de una aprobación.', control: 'switch' },
  'invoicing.siatGateway': { label: 'Conexión con el SIAT', help: 'Simulada hasta que exista la conexión real.', control: 'select', options: opt(['SIMULATED', 'Simulada'], ['SOAP', 'Real (SOAP)']), unsupported: ['SOAP'] },
  'invoicing.simulatorMode': { label: 'Estado del SIAT simulado', help: 'Interruptor de pruebas y demostraciones: simula que el SIAT responde o no.', control: 'select', options: opt(['ONLINE', 'En línea'], ['OFFLINE', 'Sin conexión']) },
  'invoicing.allowPriceAdjustmentNotes': { label: 'Notas de crédito por ajuste de precio', help: 'Permite una nota de crédito sin devolución, para ajustar un precio.', control: 'switch' },
  'invoicing.cufdWarnHours': { label: 'Aviso de CUFD por vencer (horas)', help: 'Horas antes del vencimiento de un CUIS o CUFD en que el sistema avisa.', control: 'integer' },
  'invoicing.vatBookFormat': { label: 'Formato de los libros IVA', help: 'Columnas del libro de compras y ventas del SIN.', control: 'select', options: opt(['SIN_LCV', 'Libro de Compras y Ventas del SIN']) },
  'invoicing.vatBookExportFormats': { label: 'Formatos de exportación de los libros IVA', help: 'Archivos en que se puede exportar un libro IVA.', control: 'multi', options: opt(['XLSX', 'Excel (.xlsx)'], ['CSV', 'CSV']) },
  'invoicing.signatureWarnDays': { label: 'Aviso de firma por vencer (días)', help: 'Días antes del vencimiento de la firma digital o del token del SIAT en que el ERP avisa.', control: 'integer' },
  'invoicing.requireHomologation': { label: 'Exigir homologación de productos', help: 'Un producto sin código SIN espera en vez de usar el código por defecto.', control: 'switch' },
  'invoicing.documentSectors': { label: 'Sectores de documento SIN', help: 'Códigos de sector que factura la empresa, separados por coma: 1 compra-venta, 24 notas de crédito y débito.', control: 'intList' },
  'purchasing.approvalThreshold': { label: 'Órdenes de compra sin aprobación (hasta Bs)', help: 'Una orden por debajo de este total no necesita aprobación. Vacío: toda orden se aprueba.', control: 'money', nullable: true },
  'purchasing.usdExchangeRate': { label: 'Tipo de cambio de respaldo (Bs por USD)', help: 'Solo se usa cuando la empresa aún no registró ningún tipo de cambio en Impuestos y monedas.', control: 'money' },
  'purchasing.updateCostOnReceipt': { label: 'Actualizar el costo al recibir', help: 'Una recepción nacional recalcula el costo promedio ponderado del producto.', control: 'switch' },
  'purchasing.apportionmentBasis': { label: 'Prorrateo de gastos de importación', help: 'Base con la que se reparten los gastos de una importación entre sus productos.', control: 'select', options: opt(['FOB_VALUE', 'Valor FOB'], ['WEIGHT', 'Peso'], ['QUANTITY', 'Cantidad']) },
  'purchasing.apportionmentScope': { label: 'Productos que reciben el prorrateo', help: 'A qué productos del expediente se reparten los gastos.', control: 'select', options: opt(['ALL_PRODUCTS', 'Todos los productos'], ['RECEIVED_ONLY', 'Solo los recibidos']) },
  'purchasing.allowPartialPayments': { label: 'Permitir pagos parciales', help: 'Un pago puede cubrir parte de una factura y varias facturas a la vez.', control: 'switch' },
  'purchasing.dueSoonDays': { label: 'Días para "Por vencer"', help: 'Días antes del vencimiento en que un documento pasa a "Por vencer".', control: 'integer' },
  'accounting.fiscalYearEnd': { label: 'Cierre de la gestión', help: 'Día y mes en que termina la gestión fiscal.', control: 'readonly', managedIn: { label: 'Contabilidad › Gestiones', route: '/accounting/fiscal-years' } },
  'accounting.accountCodeMask': { label: 'Máscara de las cuentas', help: 'Dígitos por nivel del código de cuenta.', control: 'readonly', managedIn: { label: 'Contabilidad › Plan de cuentas', route: '/accounting/accounts' } },
  'accounting.posPostingMode': { label: 'Contabilización del POS', help: 'Un asiento por documento o un resumen diario por sucursal.', control: 'select', options: opt(['PER_DOCUMENT', 'Un asiento por documento'], ['DAILY_SUMMARY', 'Resumen diario']), unsupported: ['DAILY_SUMMARY'] },
  'accounting.closeRequiresVatPeriod': { label: 'Exigir el período IVA cerrado para cerrar el mes', help: 'Apagado: solo se muestra una advertencia.', control: 'switch' },
  'accounting.manualEntryApprovalThreshold': { label: 'Asientos manuales que necesitan aprobación (desde Bs)', help: 'Un asiento manual por encima de este total necesita aprobación. Vacío: ninguno.', control: 'money', nullable: true },
  'accounting.startDate': { label: 'Inicio de la contabilidad', help: 'Se fija al contabilizar el asiento de apertura.', control: 'readonly', managedIn: { label: 'Contabilidad › Apertura', route: '/accounting/opening' } },
  'accounting.itRate': { label: 'Alícuota del IT (%)', help: 'Porcentaje del Impuesto a las Transacciones sobre el total facturado. Confírmalo con tu contador.', control: 'money' },
  'accounting.itfRate': { label: 'Alícuota del ITF (%)', help: 'Porcentaje del Impuesto a las Transacciones Financieras que se sugiere sobre los movimientos en dólares. Confírmalo con tu contador.', control: 'money' },
  'accounting.banks.matchDays': { label: 'Días de tolerancia en la conciliación', help: 'Días de diferencia entre la fecha del extracto y la del libro para sugerir una conciliación.', control: 'integer' },
  'accounting.closeRequiresBankReconciliation': { label: 'Exigir los bancos conciliados para cerrar el mes', help: 'Apagado: solo se muestra una advertencia.', control: 'switch' },
  'accounting.closeRequiresDepreciation': { label: 'Exigir la depreciación del mes para cerrar el mes', help: 'Apagado: solo se muestra una advertencia.', control: 'switch' },
  'accounting.receivables.allowPartial': { label: 'Permitir cobros parciales', help: 'Un cobro puede pagar solo una parte de un documento. Apagado: cada documento se cobra completo.', control: 'switch' },
  'accounting.statement.emailSubject': { label: 'Asunto del estado de cuenta', help: 'Asunto del correo con el que se envía el estado de cuenta al cliente.', control: 'text' },
  'accounting.signatures.legalRepName': { label: 'Representante legal (nombre)', help: 'Aparece en el bloque de firmas de los estados financieros y del libro de Inventarios y Balances.', control: 'text' },
  'accounting.signatures.legalRepId': { label: 'Representante legal (C.I.)', help: 'Cédula de identidad del representante legal.', control: 'text' },
  'accounting.signatures.accountantName': { label: 'Contador (nombre)', help: 'Nombre del contador que firma los estados financieros.', control: 'text' },
  'accounting.signatures.accountantRegistration': { label: 'Contador (matrícula profesional)', help: 'Matrícula del contador en el Colegio de Contadores.', control: 'text' },
  'accounting.iueRate': { label: 'Alícuota del IUE (%)', help: 'Porcentaje del Impuesto sobre las Utilidades de las Empresas sobre la utilidad imponible. Confírmalo con tu contador.', control: 'money' },
  'accounting.withholdingGoodsIueRate': { label: 'Retención por compra de bienes sin factura: IUE (%)', help: 'Porcentaje del IUE que se retiene al pagar bienes sin factura. Confírmalo con tu contador.', control: 'money' },
  'accounting.withholdingGoodsItRate': { label: 'Retención por compra de bienes sin factura: IT (%)', help: 'Porcentaje del IT que se retiene al pagar bienes sin factura. Confírmalo con tu contador.', control: 'money' },
  'accounting.withholdingServicesIueRate': { label: 'Retención por servicios sin factura: IUE (%)', help: 'Porcentaje del IUE que se retiene al pagar servicios sin factura. Confírmalo con tu contador.', control: 'money' },
  'accounting.withholdingServicesItRate': { label: 'Retención por servicios sin factura: IT (%)', help: 'Porcentaje del IT que se retiene al pagar servicios sin factura. Confírmalo con tu contador.', control: 'money' },
  'accounting.taxReminderDays': { label: 'Aviso de vencimiento tributario (días)', help: 'Días antes del vencimiento de una declaración en que se envía el recordatorio por correo.', control: 'integer' },
  'accounting.bankingThreshold': { label: 'Bancarización desde (Bs)', help: 'Una compra o un pago desde este monto debería hacerse por banco para no perder el crédito fiscal.', control: 'money' },
  'accounting.taxHolidays': { label: 'Feriados tributarios', help: 'Fechas (AAAA-MM-DD) separadas por coma. Un vencimiento que cae en feriado o fin de semana pasa al siguiente día hábil.', control: 'text' },
  'accounting.vatCarriedCreditStart': { label: 'Saldo a favor del IVA inicial (Bs)', help: 'Crédito fiscal que la empresa arrastra a su primer F-200.', control: 'money' },
  'accounting.inflationAdjustment': { label: 'Ajuste por inflación en el cierre', help: 'El cierre de gestión verifica que el asiento del ajuste por inflación (UFV) esté registrado como comprobante manual.', control: 'switch' },
  'auth.pendingRequestsMax': { label: 'Solicitudes de acceso pendientes (máximo)', help: 'Cantidad de personas que pueden esperar a la vez que un administrador las habilite; con más, nuevas solicitudes se rechazan.', control: 'integer' },
  'auth.lockout.maxAttempts': { label: 'Intentos fallidos antes de bloquear', help: 'Cantidad de contraseñas incorrectas seguidas que bloquean temporalmente el ingreso de un correo.', control: 'integer' },
  'auth.lockout.minutes': { label: 'Minutos de bloqueo por intentos fallidos', help: 'Tiempo que un correo bloqueado debe esperar antes de volver a intentar.', control: 'integer' },
};

/** Why a value cannot be stored for a setting. */
export type SettingInputError = 'SETTING_INVALID' | 'SETTING_NOT_SUPPORTED' | 'POSTING_MODE_NOT_SUPPORTED' | 'SETTING_READONLY';

const MONEY = /^\d{1,12}(\.\d{1,4})?$/;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Checks a value a person wants to store and returns it normalised (lists sorted, deduplicated). A value of the wrong shape is
 * refused: `settingOrDefault` alone would hide the mistake by falling back to the default.
 */
export function checkSettingInput(key: CompanySettingKey, value: unknown): { error: SettingInputError } | { value: unknown } {
  const meta = COMPANY_SETTING_META[key];
  if (!meta || meta.control === 'readonly') return { error: 'SETTING_READONLY' };
  if (value === null) return meta.nullable ? { value: null } : { error: 'SETTING_INVALID' };
  const isInt = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n > 0;
  switch (meta.control) {
    case 'money':
      if (typeof value !== 'string' || !MONEY.test(value)) return { error: 'SETTING_INVALID' };
      break;
    case 'integer':
      if (!isInt(value)) return { error: 'SETTING_INVALID' };
      break;
    case 'switch':
      if (typeof value !== 'boolean') return { error: 'SETTING_INVALID' };
      break;
    case 'text':
      if (typeof value !== 'string' || !value.trim() || value.length > 20) return { error: 'SETTING_INVALID' };
      break;
    case 'select':
      if (typeof value !== 'string' || !meta.options?.some((o) => o.value === value)) return { error: 'SETTING_INVALID' };
      break;
    case 'multi':
      if (!Array.isArray(value) || !value.length || !value.every((v) => meta.options?.some((o) => o.value === v))) return { error: 'SETTING_INVALID' };
      break;
    case 'intList':
      if (!Array.isArray(value) || !value.length || !value.every(isInt)) return { error: 'SETTING_INVALID' };
      break;
  }
  const candidates = Array.isArray(value) ? value : [value];
  if (meta.unsupported?.some((bad) => candidates.includes(bad))) return { error: 'SETTING_NOT_SUPPORTED' };
  const normalized = meta.control === 'text' ? (value as string).trim() : settingOrDefault(key, value);
  // a different value that still reads as the default means `settingOrDefault` rejected it
  if (!same(normalized, value) && same(normalized, COMPANY_SETTING_DEFAULTS[key]) && !Array.isArray(value)) return { error: 'SETTING_INVALID' };
  const refused = validateSettingValue(key, normalized);
  if (refused) return { error: refused };
  return { value: normalized };
}
