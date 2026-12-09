'use strict';
/**
 * Lógica de compras Street Flags -> Toteat.
 * Un solo lugar para: proveedores, reglas de productos, lectura (esquema) y armado del envío.
 */

const MI_RUT = '77.634.424-9'; // Street SPA (receptor, nunca es el proveedor)

// Proveedores conocidos. La clave es el RUT del EMISOR de la factura.
const PROVEEDORES = {
  '96.517.310-2': {
    nombre: 'Embotelladora Iquique S.A.',
    // Reglas por código que aparece en la factura.
    // - ignorar: la línea no se envía (se muestra el motivo)
    // - id: código del producto en Toteat (pestaña Proveedores del ingrediente)
    //   unidad: unidad de compra definida en Toteat; factor: multiplica la cantidad de la factura
    // El "id" es el código que se anota en la pestaña Proveedores de cada ingrediente en Toteat
    // (igual al código de la factura). La factura viene en cajas: "factor" las pasa a latas o botellas.
    productos: {
      '2551': { ignorar: 'Gas CO2: aún sin ingrediente en Toteat' },
      // Latas 350 ml (caja x6)
      '0161': { id: '0161', unidad: 'CAN', factor: 6, nombre: 'Coca Cola Original 350 ml' },
      '0381': { id: '0381', unidad: 'CAN', factor: 6, nombre: 'Coca Cola Zero 350 ml' },
      '4272': { id: '4272', unidad: 'CAN', factor: 6, nombre: 'Fanta Zero 350 ml' },
      '0781': { id: '0781', unidad: 'CAN', factor: 6, nombre: 'Sprite Normal 350 ml' },
      '0692': { id: '0692', unidad: 'CAN', factor: 6, nombre: 'Sprite Zero 350 ml' },
      // Minis 220 ml (caja x6)
      '0253': { id: '0253', unidad: 'CAN', factor: 6, nombre: 'Coca Cola Mini' },
      '0255': { id: '0255', unidad: 'CAN', factor: 6, nombre: 'Coca Cola Zero Mini' },
      '0918': { id: '0918', unidad: 'CAN', factor: 6, nombre: 'Fanta Mini' },
      '0704': { id: '0704', unidad: 'CAN', factor: 6, nombre: 'Sprite Mini' },
      // Jugos 300 ml (caja x6)
      '1312': { id: '1312', unidad: 'CAN', factor: 6, nombre: 'Jugo Durazno' },
      '1411': { id: '1411', unidad: 'CAN', factor: 6, nombre: 'Jugo Piña' },
      // Aguas 330 ml (caja x12)
      '2115': { id: '2115', unidad: 'BOT', factor: 12, nombre: 'Agua sin Gas' },
      '2215': { id: '2215', unidad: 'BOT', factor: 12, nombre: 'Agua con Gas' },
    },
  },
};

// Todos los box (bag in box) entran a un solo ingrediente genérico, en litros.
const JARABE = { id: 'JARABE', unidad: 'L', nombre: 'Jarabe Bebida' };

const TOLERANCIA = 3; // pesos, por redondeos de la factura

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r0 = (v) => Math.round(v);
const r4 = (v) => Math.round(v * 10000) / 10000;
const normRut = (r) => String(r || '').replace(/[.\s]/g, '').toUpperCase();

function litrosBox(desc) {
  const m = String(desc || '').match(/(\d+(?:[.,]\d+)?)\s*(?:LTS?|LITROS?|L)\b/i);
  return m ? parseFloat(m[1].replace(',', '.')) : null;
}

function tipoDocumento(t) {
  const s = String(t || '').toUpperCase();
  const exenta = s.includes('EXENT');
  const elec = s.includes('ELECTR');
  if (exenta) return elec ? 'ELECTRONIC_EXEMPT_INVOICE' : 'EXEMPT_INVOICE';
  return elec ? 'ELECTRONIC_INVOICE' : 'STANDARD_INVOICE';
}

function impuestos(iva, iaba) {
  const t = [];
  if (iva) t.push({ name: 'IVA', amount: r0(iva), value: 0.19 });
  for (const [tasa, monto] of Object.entries(iaba || {})) {
    if (monto) t.push({ name: 'IABA', amount: r0(monto), value: Number(tasa) / 100 });
  }
  return t;
}

function lineaToteat({ id, unidad, cantidad, neto, iva, iaba }) {
  const taxes = impuestos(iva, iaba);
  const taxesAmount = taxes.reduce((a, x) => a + x.amount, 0);
  return {
    provider_product_id: id,
    quantity: r4(cantidad),
    unit: unidad,
    net_unit_cost: r4(neto / cantidad),
    net_amount: r0(neto),
    taxes_amount: taxesAmount,
    total_amount: r0(neto) + taxesAmount,
    taxes,
  };
}

function tasaIaba(adicional, base) {
  return base ? Math.round((adicional / base) * 100) : 0;
}

function cuadres(ext) {
  const L = ext.lineas || [];
  const T = ext.totales || {};
  const sNeto = L.reduce((a, l) => a + num(l.neto_total) + num(l.flete), 0);
  const sIva = L.reduce((a, l) => a + num(l.iva), 0);
  const sAd = L.reduce((a, l) => a + num(l.adicional), 0);
  const iabaTot = num(T.iaba_18) + num(T.iaba_10);
  const filas = [
    { nombre: 'Neto', leido: num(T.neto), calculado: sNeto },
    { nombre: 'IVA', leido: num(T.iva), calculado: sIva },
    { nombre: 'IABA', leido: iabaTot, calculado: sAd },
    ...[18,10].map(tasa=>({nombre:'IABA '+tasa+'%',leido:num(T['iaba_'+tasa]),calculado:L.reduce((a,l)=>a+(tasaIaba(num(l.adicional),num(l.neto_total))===tasa?num(l.adicional):0),0)})),
    { nombre: 'Total', leido: num(T.total), calculado: num(T.neto) + iabaTot + num(T.iva) },
  ];
  return filas.map((f) => ({ ...f, ok: Math.abs(f.leido - f.calculado) <= TOLERANCIA }));
}

/**
 * ext: datos leídos de la factura (ver ESQUEMA).
 * opts: { estado: 'PAGADA' | 'PENDIENTE' }
 */
function procesar(ext, opts = {}) {
  const errores = [];
  const avisos = [];
  const rut = normRut(ext.proveedor_rut);
  const provKey = Object.keys(PROVEEDORES).find((k) => normRut(k) === rut);
  const prov = provKey ? PROVEEDORES[provKey] : null;

  if (rut && rut === normRut(MI_RUT)) {
    errores.push('El RUT leído es el de Street SPA (el cliente). Revisa la foto.');
  } else if (!prov) {
    errores.push('Proveedor no registrado: ' + (ext.proveedor_rut || 'sin RUT'));
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ext.fecha || ''))) errores.push('Fecha no válida.');
  if (!String(ext.numero_factura || '').trim()) errores.push('Falta el número de factura.');
  if (!(ext.lineas || []).length) errores.push('No se leyó ninguna línea.');

  const enviar = []; // líneas finales hacia Toteat
  const ignoradas = [];
  const sinMapear = [];
  let jarabe = null;

  for (const l of ext.lineas || []) {
    const cod = String(l.codigo || '').trim();
    const base = num(l.neto_total);
    const neto = base + num(l.flete);
    const iva = num(l.iva);
    const ad = num(l.adicional);
    const cant = num(l.cantidad);
    if (['neto_total','flete','iva','adicional'].some(k => l[k] != null && (!Number.isFinite(Number(l[k])) || Number(l[k]) < 0))) { errores.push(`Montos inválidos: ${cod}`); continue; }
    const asignado = l.ingrediente;
    const regla = prov && Object.hasOwn(prov.productos, asignado || cod) ? prov.productos[asignado || cod] : null;
    if (l.no_ingresar === true) { ignoradas.push({...l, motivo: "No ingresar"}); continue; }
    if (Object.hasOwn(l,'ingrediente') && !asignado && !(regla && regla.ignorar && l.no_ingresar!==false)) { sinMapear.push({...l,motivo:'Sin ingrediente asignado'});continue; }
    if (asignado && asignado !== JARABE.id && (!regla || !regla.id)) { sinMapear.push({...l, motivo: "Ingrediente inválido"}); continue; }

    if (!asignado && regla && regla.ignorar) {
      if(l.no_ingresar===false){sinMapear.push({...l,motivo:'Selecciona un ingrediente o No ingresar'});continue;}
      ignoradas.push({ ...l, motivo: regla.ignorar });
      continue;
    }
    if (!Number.isFinite(Number(l.cantidad)) || cant <= 0) { errores.push(`Cantidad inválida: ${cod}`); continue; }
    if (asignado === JARABE.id || (!asignado && /BAG\s*IN\s*BOX/i.test(l.descripcion || ''))) {
      const lt = litrosBox(l.descripcion);
      if (!lt) {
        sinMapear.push({ ...l, motivo: 'No se leyeron los litros del box' });
        continue;
      }
      jarabe = jarabe || { litros: 0, neto: 0, iva: 0, iaba: {}, origen: [] };
      jarabe.litros += lt * cant;
      jarabe.neto += neto;
      jarabe.iva += iva;
      if (ad) {
        const t = tasaIaba(ad, base);
        jarabe.iaba[t] = (jarabe.iaba[t] || 0) + ad;
      }
      jarabe.origen.push(String(l.descripcion || '').trim() + ' x' + cant);
      continue;
    }
    if (regla && regla.id) {
      const iaba = ad ? { [tasaIaba(ad, base)]: ad } : {};
      enviar.push({
        nombre: regla.nombre || l.descripcion,
        ...lineaToteat({
          id: regla.id,
          unidad: regla.unidad || 'UN',
          cantidad: cant * (regla.factor || 1),
          neto,
          iva,
          iaba,
        }),
      });
      continue;
    }
    sinMapear.push({ ...l, motivo: 'Sin ingrediente asignado' });
  }

  if (jarabe) {
    enviar.unshift({
      nombre: JARABE.nombre,
      origen: jarabe.origen,
      ...lineaToteat({
        id: JARABE.id,
        unidad: JARABE.unidad,
        cantidad: jarabe.litros,
        neto: jarabe.neto,
        iva: jarabe.iva,
        iaba: jarabe.iaba,
      }),
    });
  }

  const checks = cuadres(ext);
  if (checks.some((c) => !c.ok)) avisos.push('La lectura no cuadra con los totales. Revisa antes de enviar.');
  if (sinMapear.length) avisos.push('Hay líneas sin ingrediente asignado. No se puede enviar.');

  const resumen = {
    neto: enviar.reduce((a, x) => a + x.net_amount, 0),
    impuestos: enviar.reduce((a, x) => a + x.taxes_amount, 0),
    total: enviar.reduce((a, x) => a + x.total_amount, 0),
  };

  const estado = opts.estado || (/CONTADO/i.test(ext.forma_pago || '') ? 'PAGADA' : 'PENDIENTE');
  const payload =
    errores.length || sinMapear.length || checks.some(c => !c.ok) || !enviar.length
      ? null
      : {
          invoice_number: String(ext.numero_factura).trim(),
          emission_date: ext.fecha,
          provider_vat: provKey,
          invoice_type: tipoDocumento(ext.tipo_documento),
          status: estado,
          currency: 'CLP',
          comment: 'Ingreso desde app Compras Street Flags',
          line_details: enviar.map((x) => ({
            provider_product_id: x.provider_product_id,
            quantity: x.quantity,
            unit: x.unit,
            net_unit_cost: x.net_unit_cost,
            net_amount: x.net_amount,
            taxes_amount: x.taxes_amount,
            total_amount: x.total_amount,
            taxes: x.taxes,
          })),
        };

  return {
    proveedor: prov ? { rut: provKey, nombre: prov.nombre } : null,
    errores,
    avisos,
    estado,
    enviar,
    ignoradas,
    sinMapear,
    checks,
    resumen,
    payload,
  };
}

// ---- Lectura con Claude (esquema de la herramienta) ----
const NUM = { type: 'number' };
const ESQUEMA = {
  name: 'registrar_factura',
  description: 'Registra los datos leídos de una factura chilena.',
  input_schema: {
    type: 'object',
    required: ['proveedor_rut', 'numero_factura', 'fecha', 'lineas', 'totales'],
    properties: {
      proveedor_nombre: { type: 'string' },
      proveedor_rut: { type: 'string', description: 'RUT del EMISOR (recuadro rojo/negro arriba a la derecha)' },
      receptor_rut: { type: 'string', description: 'RUT del cliente (campo Rut bajo Sres.)' },
      tipo_documento: { type: 'string', description: 'Ej: FACTURA ELECTRONICA' },
      numero_factura: { type: 'string' },
      fecha: { type: 'string', description: 'YYYY-MM-DD' },
      forma_pago: { type: 'string', description: 'CONTADO, CREDITO u otro' },
      lineas: {
        type: 'array',
        items: {
          type: 'object',
          required: ['codigo', 'descripcion', 'cantidad', 'neto_total'],
          properties: {
            codigo: { type: 'string' },
            descripcion: { type: 'string' },
            cantidad: { ...NUM, description: 'Si dice 1/0 es 1 unidad' },
            precio_unitario: NUM,
            neto_total: NUM,
            flete: { ...NUM, description: '0 si no hay' },
            iva: { ...NUM, description: '0 si no hay' },
            adicional: { ...NUM, description: 'Impuesto adicional (IABA) de la línea, 0 si no hay' },
          },
        },
      },
      totales: {
        type: 'object',
        properties: {
          neto: { ...NUM, description: 'Línea NETO (=)' },
          iaba_18: { ...NUM, description: '0 si no aparece' },
          iaba_10: { ...NUM, description: '0 si no aparece' },
          iva: NUM,
          total: NUM,
        },
      },
    },
  },
};

const PROMPT =
  'Lee esta factura chilena y registra los datos con la herramienta. ' +
  'Los montos usan punto como separador de miles (76.981 = 76981): entrégalos como números enteros sin puntos. ' +
  'El proveedor es el EMISOR (logo y recuadro con R.U.T. arriba); el cliente aparece bajo "Sres.". ' +
  'No inventes datos: si algo no se ve, deja 0 o vacío.';

module.exports = { procesar, ESQUEMA, PROMPT, PROVEEDORES, MI_RUT, JARABE };
