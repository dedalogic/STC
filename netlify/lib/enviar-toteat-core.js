'use strict';

const {pinOk,resp}=require('./http');
const {dia,decision,clave,validar,catalogo}=require('./flujo-compras');
const crypto=require('node:crypto');

const pause=ms=>new Promise(r=>setTimeout(r,ms));

const initial=()=>({
  compras:{},
  pruebas:{},
  conteo:null,
  ultimoEnvio:0,
  initialized:false,
  conteos:[]
});

// Un solo registro CAS serializa cambios y llamadas a Toteat entre celulares.
async function locked(store,fn){
  const token=crypto.randomUUID();

  const claim=await store.setJSON(
    'lock',
    {token,desde:new Date().toISOString()},
    {onlyIfNew:true}
  );

  if(!claim.modified){
    return resp(409,{
      error:'Otra cajera está procesando una operación. Reintenta. Si persiste, avisa a administración.'
    });
  }

  try{
    const s=await store.get('estado',{type:'json'})||initial();
    const save=()=>store.setJSON('estado',s);
    return await fn(s,save);
  }finally{
    await store.delete('lock');
  }
}

function adminOk(b){
  const a=Buffer.from(process.env.APP_ADMIN_PIN||'');
  const v=Buffer.from(String(b.adminPin||''));

  return a.length>0 &&
    a.length===v.length &&
    crypto.timingSafeEqual(a,v);
}

function guardarConteo(s,c){
  s.conteo=c;
  s.conteos=[...(s.conteos||[]),c];
}

function publicState(s){
  return {
    conteo:s.conteo,
    initialized:!!s.initialized,
    modoPrueba:process.env.MODO_PRUEBA!=='false',

    historial:[
      ...Object.values(s.compras),
      ...Object.values(s.pruebas).filter(r=>!s.compras[r.id])
    ]
    .map(({payload,...r})=>r)
    .sort((a,b)=>b.fechaRegistro.localeCompare(a.fechaRegistro)),

    catalogo:catalogo()
  };
}

async function enviar(s,save,r){

  if(process.env.MODO_PRUEBA!=='false'){
    throw Error('Modo prueba activo: pendiente real conservada');
  }

  const {
    TOTEAT_XIR:xir,
    TOTEAT_XIL:xil,
    TOTEAT_XIU:xiu,
    TOTEAT_TOKEN:xapitoken
  }=process.env;

  if(!xir||!xil||!xiu||!xapitoken){
    throw Error('Faltan credenciales de Toteat');
  }

  const q=new URLSearchParams({
    xir,xil,xiu,xapitoken
  });

  await pause(
    Math.max(0,1100-(Date.now()-s.ultimoEnvio))
  );

  r.estado='Revisar envío';
  r.error='Envío iniciado; verificar en Toteat antes de repetir';

  s.ultimoEnvio=Date.now();

  await save();

  try{

    const base=(
      process.env.TOTEAT_BASE||
      'https://api.toteat.com/mw/or/1.0'
    ).replace(/\/$/,'');

    const res=await fetch(
      base+'/purchasemovements?'+q,
      {
        method:'POST',
        headers:{
          'content-type':'application/json; charset=utf-8'
        },
        body:JSON.stringify(r.payload),
        signal:AbortSignal.timeout(12000)
      }
    );

    s.ultimoEnvio=Date.now();

    if(!res.ok){
      r.error='Toteat respondió HTTP '+res.status+'; verificar en Toteat';
      await save();
      throw Error(r.error);
    }

    r.estado='Enviada';
    r.enviadaEn=new Date().toISOString();

    delete r.error;

    await save();

  }catch(e){

    s.ultimoEnvio=Date.now();

    try{
      await save();
    }catch{}

    throw Error(
      'Resultado no confirmado. No se reintentará automáticamente. Revisar factura en Toteat.'
    );
  }
}

exports.handler=async (event,getStore)=>{

  if(event.httpMethod!=='POST'){
    return resp(405,{error:'Método no permitido'});
  }

  if(!pinOk(event)){
    return resp(401,{error:'PIN incorrecto'});
  }

  try{

    const b=JSON.parse(event.body||'{}');

    const store=getStore({
      name:'sf-compras-v1',
      consistency:'strong'
    });

    if(b.accion==='estado'){
      return resp(
        200,
        publicState(
          await store.get('estado',{type:'json'})||initial()
        )
      );
    }

    if(b.accion==='validar'){
      return resp(200,{
        analisis:validar(b.extraido,b.estado)
      });
    }

    return await locked(store,async(s,save)=>{

      const hoy=dia();
      const turno=b.turno==='pm'?'pm':'am';
      const operador=String(b.operador||'').slice(0,100);
      const sesion=hoy+'-'+turno;

      if(b.accion==='inicializar'){

        if(s.initialized){
          return resp(200,publicState(s));
        }

        if(typeof b.yaContado!=='boolean'){
          return resp(400,{
            error:'Confirma estado inicial del conteo'
          });
        }

        s.initialized=true;

        if(b.yaContado){
          guardarConteo(s,{
            fecha:hoy,
            sesion,
            fase:'completo',
            inicio:null,
            fin:new Date().toISOString(),
            operador,
            confirmacionInicial:true
          });
        }

        await save();

        return resp(200,publicState(s));
      }

      if(b.accion==='abrir'){

        if(s.conteo?.fase==='en curso'){

          if(s.conteo.sesion!==sesion){
            return resp(409,{
              error:'Hay un conteo abierto de otro turno. Administración debe revisarlo.'
            });
          }

          return resp(200,publicState(s));
        }

        if(Object.values(s.compras).some(
          r=>r.estado==='Revisar envío'
        )){
          return resp(409,{
            error:'Hay un envío sin confirmar. Revisar en Toteat antes de contar.'
          });
        }

        if(
          s.conteo?.fecha===hoy &&
          s.conteo.fase==='completo' &&
          s.conteo.sesion===sesion
        ){
          return resp(200,publicState(s));
        }

        const pendientes=Object.values(s.compras).filter(
          r=>r.estado==='Pendiente'&&r.sesion!==sesion
        );

        // Una por llamada: mantiene duración de funciones y ritmo global.
        if(pendientes.length){

          await enviar(s,save,pendientes[0]);

          return resp(200,{
            ...publicState(s),
            continuar:true
          });
        }

        s.initialized=true;
        s.conteoAnterior=s.conteo;

        s.conteo={
          fecha:hoy,
          sesion,
          fase:'en curso',
          inicio:new Date().toISOString(),
          operador
        };

        await save();

        return resp(200,publicState(s));
      }

      if(b.accion==='completar'){

        if(
          s.conteo?.fase!=='en curso' ||
          s.conteo.sesion!==sesion
        ){
          return resp(409,{
            error:'Inicia el conteo del turno primero'
          });
        }

        if(b.confirmado!==true){
          return resp(400,{
            error:'Confirma el conteo manual en Toteat'
          });
        }

        guardarConteo(s,{
          ...s.conteo,
          fase:'completo',
          fin:new Date().toISOString(),
          operador
        });

        delete s.conteoAnterior;

        await save();

        return resp(200,publicState(s));
      }

      if(
        b.accion==='resolver-envio' ||
        b.accion==='resolver-conteo'
      ){

        if(!adminOk(b)){
          return resp(403,{
            error:'PIN de administración incorrecto o no configurado'
          });
        }

        if(b.accion==='resolver-envio'){

          const r=s.compras[b.id];

          if(
            !r ||
            r.estado!=='Revisar envío' ||
            typeof b.existe!=='boolean'
          ){
            return resp(400,{
              error:'No hay un envío por resolver'
            });
          }

          r.resueltoEn=new Date().toISOString();
          r.resueltoPor=operador;

          r.estado=b.existe?'Enviada':'Pendiente';

          if(b.existe){
            r.enviadaEn=r.resueltoEn;
          }else{
            delete r.enviadaEn;
          }

          delete r.error;

          await save();

          return resp(200,publicState(s));
        }

        if(
          s.conteo?.fase!=='en curso' ||
          b.confirmado!==true
        ){
          return resp(400,{
            error:'Confirma primero el conteo manual en Toteat'
          });
        }

        guardarConteo(s,{
          ...s.conteo,
          fecha:hoy,
          sesion,
          fase:'completo',
          fin:new Date().toISOString(),
          operador,
          confirmacionAdmin:true
        });

        delete s.conteoAnterior;

        await save();

        return resp(200,publicState(s));
      }

      if(b.accion!=='registrar'){
        return resp(400,{
          error:'Acción no válida'
        });
      }

      const a=validar(
        b.extraido,
        b.estado==='PAGADA'?'PAGADA':'PENDIENTE'
      );

      if(!a.payload){
        return resp(400,{
          error:'Revisa el cuadre y los ingredientes',
          analisis:a
        });
      }

      const id=clave(b.extraido);

      const prueba=
        process.env.MODO_PRUEBA!=='false' ||
        b.prueba!==false;

      const bucket=prueba?s.pruebas:s.compras;

      if(s.compras[id]||bucket[id]){
        return resp(409,{
          error:'Factura ya registrada',
          registro:s.compras[id]||bucket[id]
        });
      }

      if(
        !prueba &&
        ![
          process.env.TOTEAT_XIR,
          process.env.TOTEAT_XIL,
          process.env.TOTEAT_XIU,
          process.env.TOTEAT_TOKEN
        ].every(Boolean)
      ){
        return resp(500,{
          error:'Faltan credenciales de Toteat'
        });
      }

      if(!prueba&&!s.initialized){
        return resp(409,{
          error:'Configura primero el estado inicial del conteo'
        });
      }

      if(!prueba&&s.conteo?.fase==='en curso'){
        return resp(409,{
          error:'Conteo en curso. Finalízalo antes de registrar compras.'
        });
      }

      const contado=
        s.conteo?.fecha===hoy &&
        s.conteo.fase==='completo';

      const d=decision(contado,b.incluida);

      if(d==='preguntar'){
        return resp(409,{
          error:'Confirma si la mercadería ya estaba contada hoy',
          preguntar:true
        });
      }

      // La respuesta se refiere al conteo visto por la cajera, no a uno posterior.
      if(contado&&b.conteoFin!==s.conteo.fin){
        return resp(409,{
          error:'El conteo cambió. Revisa nuevamente.',
          preguntar:true
        });
      }

      const r={
        id,
        folio:a.payload.invoice_number,
        proveedor:a.proveedor.nombre,
        rut:a.proveedor.rut,
        fechaFactura:a.payload.emission_date,
        fechaRegistro:new Date().toISOString(),
        sesion,
        operador,
        totalFactura:Number(b.extraido.totales.total),
        totalIngresado:a.resumen.total,
        estado:prueba?'Solo prueba':'Pendiente',
        decision:d,
        payload:a.payload
      };

      bucket[id]=r;

      await save();

      if(!prueba&&d==='ahora'){
        await enviar(s,save,r);
      }

      return resp(200,{
        ...publicState(s),
        registro:{
          id,
          estado:r.estado,
          decision:r.decision
        }
      });

    });

  }catch(e){

    return resp(500,{
      error:String(
        e.message||'Error de operación'
      ).slice(0,300)
    });

  }
};
