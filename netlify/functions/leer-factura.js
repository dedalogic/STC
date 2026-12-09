'use strict';
const { procesar, ESQUEMA, PROMPT } = require('../lib/compras');
const { pinOk, resp } = require('../lib/http');

const TIPOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return resp(405, { error: 'Método no permitido' });
  if (!pinOk(event)) return resp(401, { error: 'PIN incorrecto' });
  if (!process.env.ANTHROPIC_API_KEY) return resp(500, { error: 'Falta ANTHROPIC_API_KEY en Netlify' });

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch (e) {
    return resp(400, { error: 'Solicitud inválida' });
  }
  const { data, media_type: tipo } = body;
  if (!data || !TIPOS.includes(tipo)) return resp(400, { error: 'Archivo no válido' });

  const archivo =
    tipo === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: tipo, data } }
      : { type: 'image', source: { type: 'base64', media_type: tipo, data } };

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: process.env.MODELO || 'claude-sonnet-5-5',
        max_tokens: 3000,
        tools: [ESQUEMA],
        tool_choice: { type: 'tool', name: ESQUEMA.name },
        messages: [{ role: 'user', content: [archivo, { type: 'text', text: PROMPT }] }],
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      const tipoError = String(j.error?.type || 'unknown_error').slice(0, 80);
      const detalle = String(j.error?.message || 'Sin detalle').replace(/sk-ant-[A-Za-z0-9_-]+/g, '[oculto]').slice(0, 400);
      console.error('Claude HTTP', r.status, tipoError, detalle, 'request-id:', r.headers.get('request-id') || '');
      return resp(502, { error: 'Claude HTTP ' + r.status + ' (' + tipoError + '). Revisa los logs de leer-factura.' });
    }
    const uso = (j.content || []).find((c) => c.type === 'tool_use');
    if (!uso) return resp(502, { error: 'La lectura no devolvió datos' });
    const extraido = uso.input;
    return resp(200, { extraido, analisis: procesar(extraido) });
  } catch (e) {
    console.error('Error leer-factura:', e.name, String(e.message).slice(0, 250));
    return resp(500, { error: 'Error al leer la factura' });
  }
};
