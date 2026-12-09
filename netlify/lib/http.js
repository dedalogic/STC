'use strict';
const crypto = require('crypto');

function resp(status, obj) {
  return {
    statusCode: status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: JSON.stringify(obj),
  };
}

function pinOk(event) {
  const esperado = process.env.APP_PIN || '';
  const recibido = String((event.headers && (event.headers['x-app-pin'] || event.headers['X-App-Pin'])) || '');
  if (!esperado) return false;
  const a = Buffer.from(esperado);
  const b = Buffer.from(recibido);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { resp, pinOk };
