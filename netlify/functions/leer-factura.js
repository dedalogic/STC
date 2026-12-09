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
  let { data, media_type: tipo } = body;
  if (typeof data === 'string') {
    // Si llega como data URL ("data:image/jpeg;base64,..."), quitar el encabezado
    const m = data.match(/^data:([^;]+);base64,/);
    if (m) {
      if (!tipo) tipo = m[1];
      data = data.slice(m[0].length);
    }
    data = data.replace(/\s/g, '');
  }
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
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: [archivo, { type: 'text', text: PROMPT + '\n\nEntrega el resultado SOLO llamando a la herramienta ' + ESQUEMA.name + '. No escribas texto adicional.' }] }],
      }),
    });
    const j = await r.json();
    if (!r.ok) {
      const msg = (j && j.error && j.error.message) || 'sin detalle';
      console.error('Claude HTTP ' + r.status + ': ' + msg + ' | tipo=' + tipo + ' | base64=' + data.length + ' | modelo=' + (process.env.MODELO || 'claude-sonnet-5-5'));
      return resp(502, { error: 'Claude ' + r.status + ': ' + msg });
    }
    const uso = (j.content || []).find((c) => c.type === 'tool_use');
    if (!uso) return resp(502, { error: 'La lectura no devolvió datos' });
    const extraido = uso.input;
    return resp(200, { extraido, analisis: procesar(extraido) });
  } catch (e) {
    return resp(500, { error: 'Error al leer la factura' });
  }
};
