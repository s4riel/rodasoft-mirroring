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
  /** Unit shown after the value of a number ("días", "Bs", "%"). */
  unit?: string;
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
  'inventory.skuPrefix': { label: 'Código interno de los productos', help: 'Las letras con las que empiezan los códigos de los productos nuevos. Por ejemplo, RL-.', control: 'text' },
  'inventory.allowNegativeStock': { label: 'Permitir salidas sin stock', help: 'Si lo activas, se puede registrar una salida aunque el almacén se quede con menos de cero.', control: 'switch' },
  'inventory.import.maxRows': { label: 'Productos por importación', help: 'La cantidad máxima de filas que se aceptan al importar productos desde Excel.', unit: 'filas', control: 'integer' },
  'inventory.import.createMissingBrands': { label: 'Crear las marcas nuevas al importar', help: 'Si lo activas, las marcas que no existan se crean solas al importar productos.', control: 'switch', unsupported: [true] },
  'inventory.equivalences.requireApproval': { label: 'Pedir aprobación para las equivalencias', help: 'Si lo activas, una equivalencia entre productos no vale hasta que alguien la apruebe.', control: 'switch' },
  'transfers.maxLines': { label: 'Productos por transferencia', help: 'La cantidad máxima de productos distintos que puedes enviar en una sola transferencia.', unit: 'productos', control: 'integer' },
  'adjustments.approvalThresholdValue': { label: 'Ajustes de inventario que piden aprobación', help: 'Un ajuste de inventario por este monto o más necesita aprobación. Si lo dejas vacío, nunca se pide.', unit: 'Bs', control: 'money', nullable: true },
  'sales.roundingMode': { label: 'Redondeo del total de la venta', help: 'Cómo se redondea lo que paga el cliente.', control: 'select', options: opt(['NONE', 'Sin redondeo'], ['INTEGER', 'Al boliviano entero'], ['HALF_BOLIVIANO', 'A 0,50 Bs']) },
  'sales.allowMixedPayment': { label: 'Cobrar con más de un método de pago', help: 'Si lo activas, el cliente puede pagar una misma venta con varios métodos, por ejemplo mitad en efectivo y mitad con QR.', control: 'switch' },
  'sales.quoteValidityDays': { label: 'Cuánto dura una cotización', help: 'Los días que una cotización sigue valiendo desde que la emites.', unit: 'días', control: 'integer' },
  'sales.allowPartialDispatch': { label: 'Entregar un pedido por partes', help: 'Si lo activas, un pedido se puede entregar y facturar en varias entregas.', control: 'switch' },
  'sales.cancellationWindowDays': { label: 'Plazo para anular una venta', help: 'Los días que pasan hasta que ya no se puede anular una venta. Si lo dejas vacío, no hay plazo.', unit: 'días', control: 'integer', nullable: true },
  'sales.cashExpenseApprovalLimit': { label: 'Gastos de caja que piden aprobación', help: 'Un gasto de caja por este monto o más necesita aprobación. Si lo dejas vacío, nunca se pide.', unit: 'Bs', control: 'money', nullable: true },
  'sales.cashDifferenceTolerance': { label: 'Diferencia de caja que se tolera', help: 'Si al cerrar la caja sobra o falta más que este monto, Contabilidad la revisa. Con 0,00 se revisa cualquier diferencia.', unit: 'Bs', control: 'money' },
  'sales.returnApprovalLimit': { label: 'Devoluciones que piden aprobación', help: 'Una devolución por este monto o más necesita aprobación. Si lo dejas vacío, nunca se pide.', unit: 'Bs', control: 'money', nullable: true },
  'sales.returnWindowDays': { label: 'Plazo para devolver una venta', help: 'Los días que pasan hasta que ya no se puede devolver una venta. Si lo dejas vacío, no hay plazo.', unit: 'días', control: 'integer', nullable: true },
  'sales.nitVerification': { label: 'Cómo comprobar el NIT del cliente', help: 'Qué se revisa del NIT antes de facturar: solo que esté bien escrito, o también que exista en el SIN.', control: 'select', options: opt(['FORMAT', 'Solo el formato'], ['SIAT', 'En línea con el SIN']) },
  'sales.receiptFormat': { label: 'Tamaño del comprobante', help: 'El papel en el que se imprime el comprobante de venta.', control: 'select', options: opt(['TICKET_80MM', 'Ticket de 80 mm'], ['LETTER', 'Hoja carta']) },
  'sales.qrConfirmTimeoutSeconds': { label: 'Espera del pago con QR', help: 'Los segundos que se espera la confirmación del cliente antes de cancelar un pago con QR.', unit: 'segundos', control: 'integer' },
  'sales.cardPaymentEnabled': { label: 'Cobrar con tarjeta', help: 'Apágalo si la empresa no tiene terminal de tarjeta.', control: 'switch' },
  'sales.bulkPriceRequiresApproval': { label: 'Pedir aprobación para cambios masivos de precios', help: 'Si lo activas, un cambio de precios de muchos productos a la vez necesita aprobación.', control: 'switch', unsupported: [true] },
  'sales.creditTermDays': { label: 'Plazos de las ventas a crédito', help: 'Los plazos que ofrece la caja al vender a crédito, separados por comas. Por ejemplo: 15, 30, 60.', unit: 'días', control: 'intList' },
  'sales.blockCreditWhenOverdue': { label: 'Frenar el crédito a quien está atrasado', help: 'Si lo activas, la caja no deja vender a crédito a un cliente que tiene deudas vencidas.', control: 'switch' },
  'crm.visibility': { label: 'Qué clientes ve cada vendedor', help: 'Todos ven todos los clientes y oportunidades, o cada vendedor ve solo los suyos.', control: 'select', options: opt(['ALL', 'Todos ven todo'], ['OWN', 'Cada vendedor ve lo suyo']) },
  'crm.opportunityStages': { label: 'Etapas del tablero de oportunidades', help: 'Las etapas que se muestran en el tablero. Ganada y Perdida siempre aparecen.', control: 'multi', options: opt(['PROSPECT', 'Prospecto'], ['QUOTED', 'Cotizado'], ['NEGOTIATION', 'Negociación']) },
  'crm.stageProbabilities': { label: 'Probabilidad de ganar en cada etapa', help: 'Qué tan probable es cerrar la venta en cada etapa abierta.', control: 'readonly', managedIn: { label: 'CRM', route: '/crm' } },
  'crm.reminderChannels': { label: 'Cómo se avisa de una actividad', help: 'Por dónde le llega al vendedor el recordatorio de una actividad pendiente.', control: 'multi', options: opt(['IN_APP', 'En el ERP'], ['EMAIL', 'Por correo']) },
  'crm.opportunitySuggestThreshold': { label: 'Cotización que sugiere crear una oportunidad', help: 'Si una cotización llega a este total, el sistema sugiere crear una oportunidad de venta.', unit: 'Bs', control: 'money' },
  'invoicing.autoIssueOnSale': { label: 'Facturar apenas se cobra', help: 'Si lo activas, la factura se emite sola al completar la venta. Si lo apagas, se factura a mano.', control: 'switch' },
  'invoicing.statusCheckMinutes': { label: 'Cada cuánto revisar la conexión con el SIAT', help: 'Cada cuántos minutos el sistema comprueba que la conexión con el SIAT funcione.', unit: 'minutos', control: 'integer' },
  'invoicing.sendingTimeoutMinutes': { label: 'Espera de una factura que no termina de enviarse', help: 'Pasado este tiempo, una factura que quedó enviándose se puede volver a emitir.', unit: 'minutos', control: 'integer' },
  'invoicing.allowNitException': { label: 'Facturar con un NIT sin verificar', help: 'Si lo activas, se puede emitir una factura con un NIT que no se pudo verificar, después de una aprobación.', control: 'switch' },
  'invoicing.siatGateway': { label: 'Conexión con el SIAT', help: 'Por ahora el sistema usa una conexión de práctica; la conexión real llegará más adelante.', control: 'select', options: opt(['SIMULATED', 'Simulada'], ['SOAP', 'Real (SOAP)']), unsupported: ['SOAP'] },
  'invoicing.simulatorMode': { label: 'Modo de práctica del SIAT', help: 'Solo para pruebas y demostraciones: finge que el SIAT responde o que no hay conexión.', control: 'select', options: opt(['ONLINE', 'En línea'], ['OFFLINE', 'Sin conexión']) },
  'invoicing.allowPriceAdjustmentNotes': { label: 'Notas de crédito para corregir precios', help: 'Si lo activas, se puede emitir una nota de crédito para corregir un precio, sin que haya una devolución.', control: 'switch' },
  'invoicing.cufdWarnHours': { label: 'Aviso antes de que venza el CUFD', help: 'Las horas de anticipación con las que el sistema avisa que un CUIS o un CUFD está por vencer.', unit: 'horas', control: 'integer' },
  'invoicing.vatBookFormat': { label: 'Formato de los libros de IVA', help: 'Las columnas que lleva el libro de compras y ventas para el SIN.', control: 'select', options: opt(['SIN_LCV', 'Libro de Compras y Ventas del SIN']) },
  'invoicing.vatBookExportFormats': { label: 'Archivos para descargar los libros de IVA', help: 'En qué tipo de archivo se pueden descargar los libros de IVA.', control: 'multi', options: opt(['XLSX', 'Excel (.xlsx)'], ['CSV', 'CSV']) },
  'invoicing.signatureWarnDays': { label: 'Aviso antes de que venza la firma', help: 'Los días de anticipación con los que se avisa que vence la firma digital o el token del SIAT.', unit: 'días', control: 'integer' },
  'invoicing.requireHomologation': { label: 'Exigir el código del SIN en cada producto', help: 'Si lo activas, un producto sin código del SIN espera hasta tenerlo; si no, se factura con un código por defecto.', control: 'switch' },
  'invoicing.documentSectors': { label: 'Sectores de documento del SIN', help: 'Los códigos de sector con los que factura la empresa, separados por comas. Por ejemplo: 1 compra y venta, 24 notas de crédito y débito.', control: 'intList' },
  'purchasing.approvalThreshold': { label: 'Compras que no necesitan aprobación', help: 'Una orden de compra de hasta este total no necesita aprobación. Si lo dejas vacío, toda orden se aprueba.', unit: 'Bs', control: 'money', nullable: true },
  'purchasing.usdExchangeRate': { label: 'Tipo de cambio de reserva', help: 'Los bolivianos por dólar que se usan solo si la empresa todavía no registró un tipo de cambio en Impuestos y monedas.', unit: 'Bs por USD', control: 'money' },
  'purchasing.updateCostOnReceipt': { label: 'Actualizar el costo al recibir mercadería', help: 'Si lo activas, cada recepción nacional recalcula el costo promedio del producto.', control: 'switch' },
  'purchasing.apportionmentBasis': { label: 'Cómo repartir los gastos de importación', help: 'Con qué base se reparten los gastos de una importación entre sus productos.', control: 'select', options: opt(['FOB_VALUE', 'Valor FOB'], ['WEIGHT', 'Peso'], ['QUANTITY', 'Cantidad']) },
  'purchasing.apportionmentScope': { label: 'A qué productos se reparten los gastos', help: 'Qué productos de la importación reciben una parte de los gastos.', control: 'select', options: opt(['ALL_PRODUCTS', 'Todos los productos'], ['RECEIVED_ONLY', 'Solo los recibidos']) },
  'purchasing.allowPartialPayments': { label: 'Pagar una factura por partes', help: 'Si lo activas, un pago puede cubrir solo una parte de una factura, o varias facturas a la vez.', control: 'switch' },
  'purchasing.dueSoonDays': { label: 'Aviso de «Por vencer»', help: 'Cuántos días antes del vencimiento un documento pasa a figurar como «Por vencer».', unit: 'días', control: 'integer' },
  'accounting.fiscalYearEnd': { label: 'Cierre de la gestión', help: 'El día y el mes en que termina la gestión fiscal.', control: 'readonly', managedIn: { label: 'Contabilidad › Gestiones', route: '/accounting/fiscal-years' } },
  'accounting.accountCodeMask': { label: 'Forma de los códigos de cuenta', help: 'Cuántos dígitos tiene cada nivel del código de una cuenta.', control: 'readonly', managedIn: { label: 'Contabilidad › Plan de cuentas', route: '/accounting/accounts' } },
  'accounting.posPostingMode': { label: 'Cómo se contabilizan las ventas de caja', help: 'Un asiento por cada documento, o un solo resumen por día y sucursal.', control: 'select', options: opt(['PER_DOCUMENT', 'Un asiento por documento'], ['DAILY_SUMMARY', 'Resumen diario']), unsupported: ['DAILY_SUMMARY'] },
  'accounting.closeRequiresVatPeriod': { label: 'Cerrar el mes solo con el IVA cerrado', help: 'Si lo activas, no se puede cerrar el mes sin cerrar antes el período de IVA. Si lo apagas, solo se muestra un aviso.', control: 'switch' },
  'accounting.manualEntryApprovalThreshold': { label: 'Asientos manuales que piden aprobación', help: 'Un asiento manual por este total o más necesita aprobación. Si lo dejas vacío, ninguno la necesita.', unit: 'Bs', control: 'money', nullable: true },
  'accounting.startDate': { label: 'Inicio de la contabilidad', help: 'Se fija solo al contabilizar el asiento de apertura.', control: 'readonly', managedIn: { label: 'Contabilidad › Apertura', route: '/accounting/opening' } },
  'accounting.itRate': { label: 'Tasa del IT', help: 'El porcentaje del Impuesto a las Transacciones sobre el total facturado. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.itfRate': { label: 'Tasa del ITF', help: 'El porcentaje del Impuesto a las Transacciones Financieras que se sugiere sobre los movimientos en dólares. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.banks.matchDays': { label: 'Días de margen al conciliar el banco', help: 'Cuántos días pueden diferir la fecha del extracto y la del libro para que el sistema sugiera que coinciden.', unit: 'días', control: 'integer' },
  'accounting.closeRequiresBankReconciliation': { label: 'Cerrar el mes solo con los bancos conciliados', help: 'Si lo activas, no se puede cerrar el mes sin conciliar los bancos. Si lo apagas, solo se muestra un aviso.', control: 'switch' },
  'accounting.closeRequiresDepreciation': { label: 'Cerrar el mes solo con la depreciación hecha', help: 'Si lo activas, no se puede cerrar el mes sin calcular la depreciación. Si lo apagas, solo se muestra un aviso.', control: 'switch' },
  'accounting.receivables.allowPartial': { label: 'Cobrar una factura por partes', help: 'Si lo activas, un cobro puede pagar solo una parte de un documento. Si lo apagas, cada documento se cobra completo.', control: 'switch' },
  'accounting.statement.emailSubject': { label: 'Asunto del correo del estado de cuenta', help: 'El asunto del correo con el que se envía el estado de cuenta al cliente.', control: 'text' },
  'accounting.signatures.legalRepName': { label: 'Representante legal: nombre', help: 'Aparece en la firma de los estados financieros y del libro de Inventarios y Balances.', control: 'text' },
  'accounting.signatures.legalRepId': { label: 'Representante legal: C.I.', help: 'La cédula de identidad del representante legal.', control: 'text' },
  'accounting.signatures.accountantName': { label: 'Contador: nombre', help: 'El nombre del contador que firma los estados financieros.', control: 'text' },
  'accounting.signatures.accountantRegistration': { label: 'Contador: matrícula', help: 'La matrícula profesional del contador en el Colegio de Contadores.', control: 'text' },
  'accounting.iueRate': { label: 'Tasa del IUE', help: 'El porcentaje del Impuesto sobre las Utilidades de las Empresas sobre la utilidad. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.withholdingGoodsIueRate': { label: 'Retención de IUE por bienes sin factura', help: 'El porcentaje de IUE que se retiene al pagar bienes sin factura. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.withholdingGoodsItRate': { label: 'Retención de IT por bienes sin factura', help: 'El porcentaje de IT que se retiene al pagar bienes sin factura. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.withholdingServicesIueRate': { label: 'Retención de IUE por servicios sin factura', help: 'El porcentaje de IUE que se retiene al pagar servicios sin factura. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.withholdingServicesItRate': { label: 'Retención de IT por servicios sin factura', help: 'El porcentaje de IT que se retiene al pagar servicios sin factura. Confírmalo con tu contador.', unit: '%', control: 'money' },
  'accounting.taxReminderDays': { label: 'Aviso antes de un vencimiento de impuestos', help: 'Los días de anticipación con los que se envía por correo el recordatorio de una declaración.', unit: 'días', control: 'integer' },
  'accounting.bankingThreshold': { label: 'Pagos que deben hacerse por banco', help: 'Desde este monto, una compra o un pago debería hacerse por banco para no perder el crédito fiscal.', unit: 'Bs', control: 'money' },
  'accounting.taxHolidays': { label: 'Feriados para los impuestos', help: 'Fechas con el formato AAAA-MM-DD, separadas por comas. Si un vencimiento cae en feriado o fin de semana, pasa al siguiente día hábil.', control: 'text' },
  'accounting.vatCarriedCreditStart': { label: 'Saldo a favor del IVA al empezar', help: 'El crédito fiscal que la empresa trae a su primer F-200.', unit: 'Bs', control: 'money' },
  'accounting.inflationAdjustment': { label: 'Revisar el ajuste por inflación al cerrar la gestión', help: 'Si lo activas, al cerrar la gestión se comprueba que el ajuste por inflación (UFV) esté registrado como comprobante manual.', control: 'switch' },
  'auth.pendingRequestsMax': { label: 'Solicitudes de acceso que pueden esperar', help: 'Cuántas personas pueden esperar a la vez a que un administrador las habilite. Si hay más, las nuevas solicitudes se rechazan.', unit: 'solicitudes', control: 'integer' },
  'auth.lockout.maxAttempts': { label: 'Intentos fallidos antes de bloquear', help: 'Cuántas contraseñas incorrectas seguidas bloquean por un tiempo el ingreso de ese correo.', unit: 'intentos', control: 'integer' },
  'auth.lockout.minutes': { label: 'Tiempo de bloqueo', help: 'Cuántos minutos debe esperar un correo bloqueado antes de volver a intentar.', unit: 'minutos', control: 'integer' },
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
