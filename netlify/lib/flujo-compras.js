'use strict';
const {procesar,PROVEEDORES,JARABE}=require('./compras');
function dia(now=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(now)}
function decision(contado, incluida){if(!contado)return 'ahora';if(typeof incluida!=='boolean')return 'preguntar';return incluida?'pendiente':'ahora'}
function clave(f){return String(f.proveedor_rut).replace(/[^0-9kK]/g,'').toUpperCase()+'-'+String(f.numero_factura).trim().replace(/^0+(?=\d)/,'')}
function validar(f,estado){if(!f||!Array.isArray(f.lineas)||f.lineas.length>150||!/^\d+$/.test(String(f.numero_factura||'').trim())||!f.totales)throw Error('Factura incompleta o folio inválido');for(const k of ['neto','iva','iaba_18','iaba_10','total'])if(f.totales[k]!=null&&(!Number.isFinite(Number(f.totales[k]))||Number(f.totales[k])<0))throw Error('Totales inválidos');for(const k of ['neto','iva','total'])if(f.totales[k]==null||f.totales[k]==='')throw Error('Faltan totales');const a=procesar(f,{estado});return a}
function catalogo(){return Object.entries(PROVEEDORES).map(([rut,p])=>({rut,nombre:p.nombre,ingredientes:[...Object.values(p.productos).filter(x=>x.id),JARABE],ignorados:Object.entries(p.productos).filter(([,x])=>x.ignorar).map(([codigo,x])=>({codigo,motivo:x.ignorar}))}))}
module.exports={dia,decision,clave,validar,catalogo};
