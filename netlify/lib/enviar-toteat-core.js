'use strict';
const {pinOk,resp}=require('./http');
const {dia,decision,clave,validar,catalogo}=require('./flujo-compras');
const crypto=require('node:crypto');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const initial=()=>({compras:{},pruebas:{},conteo:null,ultimoEnvio:0,initialized:false,conteos:[]});
// Un solo registro CAS serializa cambios y llamadas a Toteat entre celulares.
async function locked(store,fn){
 const token=crypto.randomUUID();
 const claim=await store.setJSON('lock',{token,desde:new Date().toISOString()},{onlyIfNew:true});
 if(!claim.modified)return resp(409,{error:'Otra cajera está procesando una operación. Reintenta. Si persiste, avisa a administración.'});
 try{const s=await store.get('estado',{type:'json'})||initial();normalizarHistorial(s);const save=()=>store.setJSON('estado',s);return await fn(s,save)}finally{await store.delete('lock')}
}
function adminOk(b){const a=Buffer.from(process.env.APP_ADMIN_PIN||'');const v=Buffer.from(String(b.adminPin||''));return a.length>0&&a.length===v.length&&crypto.timingSafeEqual(a,v)}
function guardarConteo(s,c){s.conteo=c;s.conteos=[...(s.conteos||[]),c];}
// Las simulaciones se identifican por su almacén, no por el modo actual.
function normalizarHistorial(s){
 for(const r of Object.values(s.pruebas)){r.prueba=true;r.estado='Solo prueba';delete r.httpStatus;delete r.enviadaEn;delete r.error;}
 for(const r of Object.values(s.compras)){
  r.prueba=false;
  if(r.estado==='Confirmada en Toteat')r.estado='Confirmada manualmente';
  if(r.estado==='Enviada'&&r.httpStatus!==201){
   if(r.resueltoEn){r.estado='Confirmada manualmente';}
   else{delete r.httpStatus;r.estado='Revisar envío';r.error='Registro anterior sin HTTP 201 verificable; confirmar en Toteat antes de repetir';}
  }
 }
 return s;
}
function publicState(s){normalizarHistorial(s);return {conteo:s.conteo,initialized:!!s.initialized,modoPrueba:process.env.MODO_PRUEBA!=='false',historial:[...Object.values(s.compras),...Object.values(s.pruebas).filter(r=>!s.compras[r.id])].map(({payload,detalle,...r})=>r).sort((a,b)=>b.fechaRegistro.localeCompare(a.fechaRegistro)),catalogo:catalogo()}}
// Diagnóstico limitado: no registrar URL, cabeceras ni credenciales.
function limpiarRespuesta(value){
 let text=String(value||'');
 for(const k of ['TOTEAT_TOKEN','TOTEAT_XIR','TOTEAT_XIL','TOTEAT_XIU','APP_PIN','APP_ADMIN_PIN','ANTHROPIC_API_KEY']){
  const v=process.env[k];if(v){for(const x of new Set([v,encodeURIComponent(v),new URLSearchParams({v}).toString().slice(2)])){if(x)text=text.split(x).join('[oculto]')}}
 }
 return text.replace(/https?:\/\/[^\s"<>]+/gi,'[URL oculta]').replace(/\bBearer\s+[^\s",;]+/gi,'Bearer [oculto]').replace(/[\r\n\t]+/g,' ').slice(0,700);
}
async function enviar(s,save,r){
 if(process.env.MODO_PRUEBA!=='false')throw Error('Modo prueba activo: pendiente real conservada');
 const {TOTEAT_XIR:xir,TOTEAT_XIL:xil,TOTEAT_XIU:xiu,TOTEAT_TOKEN:xapitoken}=process.env;
 if(!xir||!xil||!xiu||!xapitoken)throw Error('Faltan credenciales de Toteat');
 const q=new URLSearchParams({xir,xil,xiu,xapitoken});
 await pause(Math.max(0,1100-(Date.now()-s.ultimoEnvio)));
 delete r.httpStatus;r.estado='Revisar envío';r.error='Envío iniciado; verificar en Toteat antes de repetir';s.ultimoEnvio=Date.now();await save();
 try{
 const base=(process.env.TOTEAT_BASE||'https://api.toteat.com/mw/or/1.0').replace(/\/$/,'');
 console.info('[Compras 3.8.8] POST purchasemovements | folio '+r.folio);
 const res=await fetch(base+'/purchasemovements?'+q,{method:'POST',headers:{'content-type':'application/json; charset=utf-8'},body:JSON.stringify(r.payload),signal:AbortSignal.timeout(12000)});
 s.ultimoEnvio=Date.now();
 r.httpStatus=res.status;console.info('[Compras 3.8.8] folio '+r.folio+' | HTTP '+res.status);
 if(res.status!==201){
  let body='', lectura='';
  const tipo=limpiarRespuesta(res.headers?.get?.('content-type')||'no informado');
  let destino='no informado';try{const u=new URL(res.url);destino=limpiarRespuesta(u.host+' '+u.pathname)}catch{}
  try{body=limpiarRespuesta(await res.text()).slice(0,300)}catch(e){lectura=limpiarRespuesta(e.message).slice(0,120)}
  r.error='Toteat HTTP '+res.status+' | Content-Type: '+tipo+' | Redirigida: '+(res.redirected?'sí':'no')+' | Destino: '+destino+' | '+(body|| (lectura?'Error al leer cuerpo: '+lectura:'Respuesta sin contenido'));
  console.warn('[Toteat] folio '+r.folio+' | '+r.error);
  await save();throw Error(r.error);
 }
 r.estado='Enviada';r.enviadaEn=new Date().toISOString();delete r.error;await save();
 }catch(e){
 s.ultimoEnvio=Date.now();
 if(!r.httpStatus){r.error='Sin respuesta HTTP de Toteat: '+limpiarRespuesta(e.name==='TimeoutError'?'Tiempo de espera agotado':e.message);console.warn('[Toteat] folio '+r.folio+' | '+r.error)}
 try{await save()}catch{}
 throw Error(r.error+' | No reintentar; verificar en Toteat.');
 }
}
exports.handler=async (event,getStore)=>{
 if(event.httpMethod!=='POST')return resp(405,{error:'Método no permitido'});if(!pinOk(event))return resp(401,{error:'PIN incorrecto'});
 try{
 const b=JSON.parse(event.body||'{}');const store=getStore({name:'sf-compras-v1',consistency:'strong'});
 if(b.accion==='estado')return resp(200,{...publicState(await store.get('estado',{type:'json'})||initial()),version:'3.8.8'});
 if(b.accion==='detalle'){
  const s=normalizarHistorial(await store.get('estado',{type:'json'})||initial());
  const id=String(b.id||'');
  const r=Object.hasOwn(s.compras,id)?s.compras[id]:Object.hasOwn(s.pruebas,id)?s.pruebas[id]:null;
  if(!r)return resp(404,{error:'Compra no encontrada'});
  const {payload,detalle,...registro}=r;
  const ingredientes=catalogo().find(p=>p.rut===r.rut)?.ingredientes||[];
  const lineas=(payload?.line_details||[]).map(l=>({...l,nombre:detalle?.nombres?.[l.provider_product_id]||ingredientes.find(x=>x.id===l.provider_product_id)?.nombre||l.provider_product_id}));
  return resp(200,{registro,lineas,pago:payload?.status||null,excluidas:detalle?.excluidas??null});
 }
 if(b.accion==='validar')return resp(200,{analisis:validar(b.extraido,b.estado)});
 return await locked(store,async(s,save)=>{
 const hoy=dia();const turno=b.turno==='pm'?'pm':'am';const operador=String(b.operador||'').slice(0,100);const sesion=hoy+'-'+turno;
 if(b.accion==='inicializar'){
  if(s.initialized)return resp(200,publicState(s));
  if(typeof b.yaContado!=='boolean')return resp(400,{error:'Confirma estado inicial del conteo'});
  s.initialized=true;if(b.yaContado){guardarConteo(s,{fecha:hoy,sesion,fase:'completo',inicio:null,fin:new Date().toISOString(),operador,confirmacionInicial:true})}await save();return resp(200,publicState(s));
 }
 if(b.accion==='abrir'){
  if(s.conteo?.fase==='en curso'){if(s.conteo.sesion!==sesion)return resp(409,{error:'Hay un conteo abierto de otro turno. Administración debe revisarlo.'});return resp(200,publicState(s))}
  if(Object.values(s.compras).some(r=>r.estado==='Revisar envío'))return resp(409,{error:'Hay un envío sin confirmar. Revisar en Toteat antes de contar.'});
  if(s.conteo?.fecha===hoy&&s.conteo.fase==='completo'&&s.conteo.sesion===sesion)return resp(200,publicState(s));
  const pendientes=Object.values(s.compras).filter(r=>r.estado==='Pendiente'&&r.sesion!==sesion);
  // Una por llamada: mantiene duración de funciones y ritmo global.
  if(pendientes.length){await enviar(s,save,pendientes[0]);return resp(200,{...publicState(s),continuar:true})}
  s.initialized=true;s.conteoAnterior=s.conteo;s.conteo={fecha:hoy,sesion,fase:'en curso',inicio:new Date().toISOString(),operador};await save();return resp(200,publicState(s));
 }
 if(b.accion==='completar'){
  if(s.conteo?.fase!=='en curso'||s.conteo.sesion!==sesion)return resp(409,{error:'Inicia el conteo del turno primero'});
  if(b.confirmado!==true)return resp(400,{error:'Confirma el conteo manual en Toteat'});
  guardarConteo(s,{...s.conteo,fase:'completo',fin:new Date().toISOString(),operador});delete s.conteoAnterior;await save();return resp(200,publicState(s));
 }
 if(b.accion==='eliminar-compra'){
  if(!adminOk(b))return resp(403,{error:'PIN de administración incorrecto o no configurado'});
  const id=String(b.id||'');const real=Object.hasOwn(s.compras,id);const sim=Object.hasOwn(s.pruebas,id);
  if(!real&&!sim)return resp(404,{error:'Compra no encontrada'});
  const r=real?s.compras[id]:s.pruebas[id];
  if(r.fechaRegistro!==b.fechaRegistro||r.estado!==b.estado)return resp(409,{error:'El registro cambió. Actualiza el historial antes de eliminar.'});
  if(!['Solo prueba','Pendiente','Revisar envío','Confirmada manualmente'].includes(r.estado)||r.httpStatus===201||r.enviadaEn&&!['Revisar envío','Confirmada manualmente'].includes(r.estado))return resp(409,{error:'No se puede eliminar una compra confirmada en Toteat'});
  // Una pendiente puede haber sido intentada antes y resuelta como inexistente.
  if(real&&b.noExiste!==true)return resp(400,{error:'Confirma que la factura no existe en Toteat antes de eliminar'});
  s.eliminaciones=[...(s.eliminaciones||[]),{id,folio:r.folio,rut:r.rut,estado:r.estado,fechaRegistro:r.fechaRegistro,eliminadaEn:new Date().toISOString(),operador,noExiste:real?true:null}];
  if(real)delete s.compras[id];if(sim)delete s.pruebas[id];
  await save();return resp(200,publicState(s));
 }
 if(b.accion==='resolver-envio'||b.accion==='resolver-conteo'){
  if(!adminOk(b))return resp(403,{error:'PIN de administración incorrecto o no configurado'});
  if(b.accion==='resolver-envio'){const r=s.compras[b.id];if(!r||r.estado!=='Revisar envío'||typeof b.existe!=='boolean')return resp(400,{error:'No hay un envío por resolver'});r.resueltoEn=new Date().toISOString();r.resueltoPor=operador;r.estado=b.existe?'Confirmada manualmente':'Pendiente';delete r.enviadaEn;if(!b.existe)delete r.httpStatus;delete r.error;await save();return resp(200,publicState(s))}
  if(s.conteo?.fase!=='en curso'||b.confirmado!==true)return resp(400,{error:'Confirma primero el conteo manual en Toteat'});
  guardarConteo(s,{...s.conteo,fecha:hoy,sesion,fase:'completo',fin:new Date().toISOString(),operador,confirmacionAdmin:true});delete s.conteoAnterior;await save();return resp(200,publicState(s));
 }
 if(b.accion!=='registrar')return resp(400,{error:'Acción no válida'});
 const a=validar(b.extraido,b.estado==='PAGADA'?'PAGADA':'PENDIENTE');if(!a.payload)return resp(400,{error:'Revisa el cuadre y los ingredientes',analisis:a});
 const id=clave(b.extraido),prueba=process.env.MODO_PRUEBA!=='false'||b.prueba!==false;
 const bucket=prueba?s.pruebas:s.compras;
 if(s.compras[id]||bucket[id])return resp(409,{error:'Factura ya registrada',registro:s.compras[id]||bucket[id]});
 if(!prueba&&![process.env.TOTEAT_XIR,process.env.TOTEAT_XIL,process.env.TOTEAT_XIU,process.env.TOTEAT_TOKEN].every(Boolean))return resp(500,{error:'Faltan credenciales de Toteat'});
 if(!prueba&&!s.initialized)return resp(409,{error:'Configura primero el estado inicial del conteo'});
 if(!prueba&&s.conteo?.fase==='en curso')return resp(409,{error:'Conteo en curso. Finalízalo antes de registrar compras.'});
 const contado=s.conteo?.fecha===hoy&&s.conteo.fase==='completo';
 const d=decision(contado,b.incluida);
 if(d==='preguntar')return resp(409,{error:'Confirma si la mercadería ya estaba contada hoy',preguntar:true});
 // La respuesta se refiere al conteo visto por la cajera, no a uno posterior.
 if(contado&&b.conteoFin!==s.conteo.fin)return resp(409,{error:'El conteo cambió. Revisa nuevamente.',preguntar:true});
 const r={id,folio:a.payload.invoice_number,proveedor:a.proveedor.nombre,rut:a.proveedor.rut,fechaFactura:a.payload.emission_date,fechaRegistro:new Date().toISOString(),sesion,operador,totalFactura:Number(b.extraido.totales.total),totalIngresado:a.resumen.total,prueba,estado:prueba?'Solo prueba':'Pendiente',decision:d,payload:a.payload,detalle:{nombres:Object.fromEntries(a.enviar.map(x=>[x.provider_product_id,x.nombre])),excluidas:a.ignoradas.length}};bucket[id]=r;await save();
 if(!prueba&&d==='ahora'){try{await enviar(s,save,r)}catch(e){if(r.estado!=='Revisar envío')throw e;return resp(502,{...publicState(s),error:r.error||'Envío no confirmado',registro:{id,prueba:r.prueba,httpStatus:r.httpStatus,estado:r.estado,decision:r.decision,error:r.error}})}}
 return resp(200,{...publicState(s),registro:{id,prueba:r.prueba,httpStatus:r.httpStatus,estado:r.estado,decision:r.decision,error:r.error}});
 });
 }catch(e){return resp(500,{error:String(e.message||'Error de operación').slice(0,950)})}
};
