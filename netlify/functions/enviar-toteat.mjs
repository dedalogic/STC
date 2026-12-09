import { getStore } from '@netlify/blobs';
import core from '../lib/enviar-toteat-core.js';

export default async function handler(request) {
  const event = {
    httpMethod: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    body: request.method === 'POST' ? await request.text() : '',
  };

  const result = await core.handler(event, getStore);

  return new Response(result.body, {
    status: result.statusCode,
    headers: result.headers
  });
}
