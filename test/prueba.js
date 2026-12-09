'use strict';
// Prueba local con las tres facturas reales. Uso: node test/prueba.js
const { procesar, PROVEEDORES, JARABE } = require('../netlify/lib/compras');

const L = (codigo, descripcion, cantidad, neto_total, flete, iva, adicional) => ({
  codigo, descripcion, cantidad, neto_total, flete, iva, adicional,
});
const base = { proveedor_rut: '96.517.310-2', receptor_rut: '77.634.424-9', tipo_documento: 'FACTURA ELECTRONICA', forma_pago: 'CONTADO' };

const facturas = [
  {
    ...base, numero_factura: '2148843', fecha: '2025-12-19',
    lineas: [
      L('0397', 'COCA COLA SIN AZUCAR X01 BAG IN BOX 10LT', 1, 76981, 292, 14682, 7698),
      L('4298', 'FANTA ZERO X01 BAG IN BOX 10 LITROS', 1, 74253, 292, 14164, 7425),
      L('0698', 'SPRITE ZERO X01 BAG IN BOX 10 LITROS', 1, 76981, 292, 14682, 7698),
      L('2551', 'GAS CO2 X01 NORTE', 1, 11765, 0, 2235, 0),
      L('0146', 'COCA COLA X01 BAG IN BOX 19 LITROS', 1, 136466, 822, 26085, 24564),
    ],
    totales: { neto: 378144, iaba_18: 24564, iaba_10: 22822, iva: 71847, total: 497377 },
  },
  {
    ...base, numero_factura: '2161319', fecha: '2026-01-09',
    lineas: [
      L('1312', 'ANDINA DEL VALLE DURAZNO X06 VBA 300 CC', 1, 3427, 355, 719, 0),
      L('1411', 'ANDINA DEL VALLE PIÑA X06 VBA 300 CC', 1, 3427, 355, 719, 0),
      L('2115', 'VITAL SIN GAS X12 VNR 330 CC', 2, 9444, 1480, 2076, 0),
      L('0161', 'COCA COLA X06 LATA 350 CC', 8, 27064, 2456, 5609, 4872),
      L('0381', 'COCA COLA SIN AZUCAR X06 LATA 350 CC', 8, 28744, 2456, 5928, 2874),
      L('4272', 'FANTA ZERO X06 LATA 350 CC', 4, 14372, 1228, 2964, 1437),
      L('0781', 'SPRITE X06 LATA 350 CC', 4, 14372, 1228, 2964, 1437),
      L('0692', 'SPRITE ZERO X06 LATA 350 CC', 4, 14372, 1228, 2964, 1437),
      L('2551', 'GAS CO2 X01 NORTE', 1, 11765, 0, 2235, 0),
    ],
    totales: { neto: 137772, iaba_18: 4872, iaba_10: 7186, iva: 26177, total: 176007 },
  },
  {
    ...base, numero_factura: '2329631', fecha: '2026-09-29',
    lineas: [
      L('1312', 'ANDINA DEL VALLE DURAZNO X06 VBA 300 CC', 2, 6506, 1056, 1437, 0),
      L('2115', 'VITAL SIN GAS X12 VNR 330 CC', 1, 4142, 1320, 1038, 0),
      L('2215', 'VITAL CON GAS X12 VNR 330 CC', 1, 4142, 1320, 1038, 0),
      L('0253', 'COKE X06 LATA SLEEK 220 CC', 8, 18160, 2616, 3947, 3269),
      L('0255', 'COCA COLA SIN AZUCAR X06 LATA 220 CC', 8, 19288, 2616, 4162, 1929),
      L('0918', 'FANTA NAR FULL SUGAR X06 LATA 220 CC', 4, 9080, 1308, 1974, 1634),
      L('0704', 'SPRITE X06 LATA SLEEK 220 CC', 4, 9644, 1308, 2081, 964),
      L('0397', 'COCA COLA SIN AZUCAR X01 BAG IN BOX 10LT', 1, 79523, 886, 15278, 7952),
      L('0146', 'COCA COLA X01 BAG IN BOX 19 LITROS', 1, 141201, 1693, 27150, 25416),
    ],
    totales: { neto: 305809, iaba_18: 30319, iaba_10: 10846, iva: 58104, total: 405078 },
  },
];

let fallos = 0;
for (const f of facturas) {
  const a = procesar(f);
  console.log('\n=== Factura', f.numero_factura, f.fecha, '| estado', a.estado);
  console.log('errores:', a.errores, '| sin mapear:', a.sinMapear.length, '| ignoradas:', a.ignoradas.length);
  console.log('cuadres:', a.checks.map((c) => `${c.nombre}:${c.ok ? 'OK' : 'REVISAR'}(${c.leido}/${c.calculado})`).join('  '));
  for (const x of a.enviar) {
    console.log(`  ${x.nombre.padEnd(22)} ${String(x.quantity).padStart(6)} ${x.unit.padEnd(3)} costo/u ${x.net_unit_cost}  neto ${x.net_amount}  imp ${x.taxes_amount}`);
  }
  console.log('  resumen enviado:', a.resumen);
  if (a.errores.length || a.sinMapear.length || a.checks.some((c) => !c.ok) || !a.payload) fallos++;
}

// Casos de error esperados
const malRut = procesar({ ...facturas[0], proveedor_rut: '77.634.424-9' });
console.log('\nRUT del cliente como proveedor ->', malRut.errores);
const sinCod = procesar({ ...facturas[1], lineas: [L('9999', 'PRODUCTO NUEVO', 1, 1000, 0, 190, 0)] });
console.log('Código desconocido ->', sinCod.sinMapear.map((s) => s.motivo), 'payload:', sinCod.payload);

console.log(fallos ? '\nHAY FALLOS' : '\nTODO OK');
if(fallos) process.exitCode=1;
// Casos de decisión, revisión editable y servidor con Toteat/Blobs simulados.
const assert=require('node:assert/strict');
const productos=PROVEEDORES['96.517.310-2'].productos;
const bebidas=['0161','0381','4272','0781','0692','0253','0255','0918','0704','1312','1411','2115','2215'];
assert.equal(Object.values(productos).filter(x=>x.unidad==='UN').length,13);
for(const codigo of bebidas){assert.equal(productos[codigo].unidad,'UN');assert.equal(productos[codigo].factor,['2115','2215'].includes(codigo)?12:6);}
assert.equal(JARABE.unidad,'L');
for(const f of facturas)for(const l of procesar(f).payload.line_details)assert.equal(l.unit,l.provider_product_id==='JARABE'?'L':'UN');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const estadoUI=require('node:vm').runInNewContext(html.match(/function cpHistoryStatus\(r\)\{[^\n]+\}/)[0]+';cpHistoryStatus');
assert.equal(estadoUI({prueba:true,estado:'Enviada',httpStatus:201}),'Solo prueba');
assert.equal(estadoUI({estado:'Enviada',httpStatus:200}),'Revisar envío');
assert.equal(estadoUI({estado:'Enviada',httpStatus:201}),'Enviada');
assert.equal(estadoUI({estado:'Confirmada en Toteat'}),'Confirmada manualmente');
const puedeBorrarUI=require('node:vm').runInNewContext(html.match(/function cpCanDelete\(r\)\{[^\n]+\}/)[0]+';cpCanDelete',{cpHistoryStatus:estadoUI});
assert.equal(puedeBorrarUI({estado:'Confirmada en Toteat',enviadaEn:'antigua'}),true);
assert.equal(puedeBorrarUI({estado:'Confirmada manualmente',enviadaEn:'antigua',httpStatus:201}),false);
const {decision,clave,validar}=require('../netlify/lib/flujo-compras');
assert.equal(decision(false,undefined),'ahora');
assert.equal(decision(true,false),'ahora');
assert.equal(decision(true,true),'pendiente');
assert.equal(decision(true,undefined),'preguntar');
const clon=x=>JSON.parse(JSON.stringify(x));
let edit=clon(facturas[1]);edit.lineas[0].cantidad=2;assert.equal(validar(edit).enviar.find(x=>x.provider_product_id==='1312').quantity,12);
edit=clon(facturas[1]);edit.lineas[0].codigo='9999';assert.equal(validar(edit).payload,null);edit.lineas[0].ingrediente='1312';assert.ok(validar(edit).payload);edit.lineas[0].no_ingresar=true;assert.ok(validar(edit).payload);assert.ok(validar(edit).checks.every(x=>x.ok));
edit=clon(facturas[1]);edit.lineas[0].neto_total+=1000;assert.equal(validar(edit).payload,null);edit=clon(facturas[1]);edit.lineas[0].cantidad=0;assert.equal(validar(edit).payload,null);
edit=clon(facturas[1]);const extra=edit.lineas.shift();assert.equal(validar(edit).payload,null);edit.lineas.push(extra);assert.ok(validar(edit).payload);
assert.equal(clave({...facturas[0],proveedor_rut:'96517310-2',numero_factura:'02148843'}),clave(facturas[0]));
async function pruebasServidor(){
 const storage=new Map();const store={async get(k){return storage.has(k)?clon(storage.get(k)):null},async setJSON(k,v,o){if(o?.onlyIfNew&&storage.has(k))return {modified:false};storage.set(k,clon(v));return {modified:true}},async delete(k){storage.delete(k)}};
 const core=require('../netlify/lib/enviar-toteat-core');
 const getStore=({consistency})=>{assert.equal(consistency,'strong');return store};
 const handler=async request=>{const r=await core.handler({httpMethod:request.method,headers:Object.fromEntries(request.headers.entries()),body:await request.text()},getStore);return new Response(r.body,{status:r.statusCode,headers:r.headers})};
 Object.assign(process.env,{APP_PIN:'123456',MODO_PRUEBA:'false',TOTEAT_XIR:'test',TOTEAT_XIL:'test',TOTEAT_XIU:'test',TOTEAT_TOKEN:'test'});
 const calls=[];let fail=false,httpStatus=201;const originalFetch=global.fetch;global.fetch=async(url,opts)=>{calls.push({time:Date.now(),payload:JSON.parse(opts.body)});if(fail)throw Error('simulado');return {ok:httpStatus>=200&&httpStatus<300,status:httpStatus,headers:new Headers({'content-type':'text/html'}),redirected:true,url:'https://api.toteat.com/mw/or/1.0/purchasemovements?xapitoken=test',text:async()=>'{"message":"Unidad inválida","token":"test"}'}};
 async function api(accion,b={},turno='am',pin='123456'){const r=await handler(new Request('https://test.invalid/.netlify/functions/enviar-toteat',{method:'POST',headers:{'x-app-pin':pin},body:JSON.stringify({accion,turno,operador:'Cajera test',...b})}));return {status:r.status,...await r.json()}}
 const invoice=(n)=>({...clon(facturas[1]),numero_factura:String(n)});
 const registrar=(n,b={},turno='am')=>api('registrar',{extraido:invoice(n),prueba:false,...b},turno);
 try{
 assert.equal((await api('estado',{},'am','mal')).status,401);
 assert.equal((await registrar(1)).status,409);await api('inicializar',{yaContado:false});
 let r=await registrar(1);assert.equal(r.registro.estado,'Enviada');assert.equal(calls.length,1);assert.equal((await registrar(1)).status,409);
 const id=clave(invoice(1));const detalle=await api('detalle',{id});assert.equal(detalle.status,200);assert.equal(detalle.registro.estado,'Enviada');assert.ok(detalle.lineas.length);assert.equal(detalle.lineas[0].nombre,'Jugo Durazno');assert.equal(detalle.excluidas,1);assert.equal(calls.length,1);assert.equal((await api('detalle',{id},'am','mal')).status,401);assert.equal((await api('detalle',{id:'no-existe'})).status,404);
 r=await api('abrir');assert.equal(r.conteo.fase,'en curso');assert.equal((await registrar(2)).status,409);
 assert.equal((await api('completar',{confirmado:false})).status,400);r=await api('completar',{confirmado:true});const fin=r.conteo.fin;
 assert.equal((await registrar(2)).preguntar,true);r=await registrar(2,{incluida:false,conteoFin:fin});assert.equal(r.registro.estado,'Enviada');assert.equal(calls.length,2);
 r=await registrar(3,{incluida:true,conteoFin:fin});assert.equal(r.registro.estado,'Pendiente');assert.equal(calls.length,2);assert.equal((await api('abrir')).conteo.fase,'completo');assert.equal(calls.length,2);
 const next=await api('abrir',{},'pm');assert.equal(next.continuar,true);assert.equal(calls.length,3);assert.equal(next.historial.find(x=>x.folio==='3').estado,'Enviada');
 r=await api('abrir',{},'pm');assert.equal(r.conteo.fase,'en curso');assert.equal((await registrar(4,{},'pm')).status,409);r=await api('completar',{confirmado:true},'pm');
 process.env.MODO_PRUEBA='true';const prueba=await registrar(4,{incluida:true,conteoFin:r.conteo.fin},'pm');assert.equal(prueba.registro.estado,'Solo prueba');assert.equal(calls.length,3);
 assert.equal(prueba.historial.find(x=>x.folio==='4').estado,'Solo prueba');
 assert.equal((await api('detalle',{id:clave(invoice(4))})).registro.estado,'Solo prueba');
 process.env.MODO_PRUEBA='false';
 const manual=await registrar(40,{prueba:true,incluida:false,conteoFin:r.conteo.fin},'pm');
 assert.equal(manual.registro.estado,'Solo prueba');assert.equal(manual.historial.find(x=>x.folio==='40').estado,'Solo prueba');assert.equal(calls.length,3);
 // Una simulación antigua mal etiquetada se corrige al consultar, incluso en modo real.
 const viejo=storage.get('estado');viejo.pruebas[clave(invoice(40))].estado='Enviada';delete viejo.pruebas[clave(invoice(40))].prueba;storage.set('estado',viejo);
 assert.equal((await api('estado')).historial.find(x=>x.folio==='40').estado,'Solo prueba');
 assert.equal((await api('detalle',{id:clave(invoice(40))})).registro.estado,'Solo prueba');
 process.env.MODO_PRUEBA='false';const dupe=await Promise.all([registrar(4,{incluida:false,conteoFin:r.conteo.fin},'pm'),registrar(4,{incluida:false,conteoFin:r.conteo.fin},'pm')]);assert.equal(dupe.filter(x=>x.registro?.estado==='Enviada').length,1);assert.equal(calls.length,4);
 assert.ok(calls.every((c,i)=>!i||c.time-calls[i-1].time>=1000));
 fail=true;const failed=await registrar(5,{incluida:false,conteoFin:r.conteo.fin},'pm');assert.equal(failed.status,502);assert.equal(failed.registro.estado,'Revisar envío');assert.match(failed.error,/Sin respuesta HTTP/);assert.equal((await registrar(5,{incluida:false,conteoFin:r.conteo.fin},'pm')).status,409);assert.equal((await api('estado')).historial.find(x=>x.folio==='5').estado,'Revisar envío');
 fail=false;httpStatus=200;
 const no201=await registrar(6,{incluida:false,conteoFin:r.conteo.fin},'pm');assert.equal(no201.status,502);assert.equal(no201.registro.httpStatus,200);assert.match(no201.error,/HTTP 200/);assert.match(no201.error,/Unidad inválida/);assert.match(no201.error,/Content-Type: text\/html/);assert.match(no201.error,/Redirigida: sí/);assert.ok(!no201.error.includes('xapitoken'));assert.ok(!no201.error.includes('"test"')); 
 let historial=(await api('estado')).historial;assert.equal(historial.find(x=>x.folio==='6').estado,'Revisar envío');assert.equal(historial.find(x=>x.folio==='6').httpStatus,200);
 assert.equal(historial.find(x=>x.folio==='4').httpStatus,201);
 process.env.APP_ADMIN_PIN='admin-test';const confirmado=await api('resolver-envio',{id:clave(invoice(6)),existe:true,adminPin:'admin-test'});assert.equal(confirmado.historial.find(x=>x.folio==='6').estado,'Confirmada manualmente');
 const anterior=storage.get('estado');delete anterior.compras[clave(invoice(1))].httpStatus;storage.set('estado',anterior);
 assert.equal((await api('estado')).historial.find(x=>x.folio==='1').estado,'Revisar envío');
 // Eliminación administrada, sin llamadas a Toteat ni cambios en inventario.
 const beforeDelete=calls.length;
 const borrar=async(n,extra={})=>{const id=clave(invoice(n));const r=(await api('estado')).historial.find(x=>x.id===id);return api('eliminar-compra',{id,estado:r?.estado,fechaRegistro:r?.fechaRegistro,adminPin:'admin-test',...extra});};
 assert.equal((await borrar(40,{adminPin:'mal'})).status,403);
 assert.equal((await borrar(40,{fechaRegistro:'antigua'})).status,409);
 assert.equal((await borrar(40)).status,200);
 assert.equal((await api('detalle',{id:clave(invoice(40))})).status,404);
 assert.equal((await registrar(40,{prueba:true,incluida:false,conteoFin:r.conteo.fin},'pm')).registro.estado,'Solo prueba');
 assert.equal((await borrar(4,{noExiste:true})).status,409);
 const legacy=storage.get('estado');legacy.compras[clave(invoice(6))].estado='Confirmada en Toteat';legacy.compras[clave(invoice(6))].enviadaEn='antigua';storage.set('estado',legacy);
 assert.equal((await borrar(6)).status,400);
 assert.equal((await borrar(6,{noExiste:true})).status,200);
 assert.equal((await api('detalle',{id:clave(invoice(6))})).status,404);
 assert.equal((await borrar(5)).status,400);
 assert.equal((await borrar(5,{noExiste:true})).status,200);
 assert.equal((await api('detalle',{id:clave(invoice(5))})).status,404);
 assert.equal((await registrar(70,{incluida:true,conteoFin:r.conteo.fin},'pm')).registro.estado,'Pendiente');
 assert.equal((await borrar(70)).status,400);
 assert.equal((await borrar(70,{noExiste:true})).status,200);
 assert.equal(calls.length,beforeDelete);
 assert.equal(storage.get('estado').eliminaciones.length,4);
 assert.equal((await api('estado')).conteo.fin,r.conteo.fin);
 console.log('OK: eliminación de prueba, pendiente y envío no confirmado; PIN, registro obsoleto, protección de confirmadas, nueva simulación y cero llamadas externas.');
 console.log('OK: 13 unidades UN, factores intactos, jarabe L, simulación global/manual/histórica, HTTP 200 no enviado, HTTP 201 enviado y etiquetas UI.');
 console.log('\nOK: tres casos de stock, PIN, modo prueba, validación, duplicados concurrentes, cola al siguiente turno, bloqueo durante conteo, ritmo y fallo ambiguo.');
 }finally{global.fetch=originalFetch}
}
pruebasServidor().catch(e=>{console.error(e);process.exitCode=1});
