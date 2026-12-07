// Estimación por IA, Open Food Facts y escáner de códigos de barras.

import { blobABase64 } from './almacen.js';

/** Estima los hidratos de una foto usando la API de Claude. */
export async function estimarIA(blob, nombre, clave) {
  const k = (clave || '').trim();
  if (!k) throw new Error('Falta la clave API de Anthropic. Ponla en Ajustes.');
  const alias = (nombre || '').trim();
  const prompt = `Mira la foto de esta comida${alias ? ` (la persona la llama «${alias}»)` : ''}. `
    + 'Estima los gramos de hidratos de carbono totales de lo que se ve en el plato o envase, '
    + 'suponiendo raciones razonables. Responde SOLO con un JSON, sin texto adicional: '
    + '{"hidratos_g": número, "descripcion": "qué ves y qué raciones supones, máximo 25 palabras", '
    + '"confianza": "baja" | "media" | "alta"}';
  const cuerpo = {
    model: 'claude-sonnet-5-5',
    max_tokens: 400,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobABase64(blob) } },
        { type: 'text', text: prompt },
      ],
    }],
  };
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': k,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: JSON.stringify(cuerpo),
    });
  } catch {
    throw new Error('No he podido conectar con la IA. Revisa la conexión.');
  }
  if (r.status !== 200) {
    if (r.status === 401) throw new Error('La clave API no es válida (401). Revísala en Ajustes.');
    const t = (await r.text().catch(() => '')).slice(0, 200);
    throw new Error(`Error ${r.status} al estimar: ${t}`);
  }
  const obj = await r.json();
  const texto = (obj.content || []).find(c => c.type === 'text')?.text || '';
  const ini = texto.indexOf('{');
  const fin = texto.lastIndexOf('}');
  let json = null;
  try { json = ini >= 0 && fin > ini ? JSON.parse(texto.slice(ini, fin + 1)) : null; } catch { json = null; }
  const hc = json ? Number(json.hidratos_g) : NaN;
  if (!json || isNaN(hc)) {
    throw new Error('La respuesta de la IA no tenía el formato esperado. Inténtalo de nuevo o pon los hidratos a mano.');
  }
  return { hc: Math.max(0, hc), descripcion: json.descripcion || '', confianza: json.confianza || 'media' };
}

/** Consulta gratuita (sin clave) de la base Open Food Facts por código de barras. */
export async function buscarProducto(codigo) {
  const limpio = String(codigo).replace(/\D/g, '');
  if (!limpio) return null;
  const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${limpio}.json?fields=product_name,brands,nutriments,serving_quantity`);
  const obj = await r.json();
  if (obj.status !== 1 || !obj.product) return null;
  const p = obj.product;
  const hc = Number(p.nutriments?.carbohydrates_100g);
  if (p.nutriments?.carbohydrates_100g == null || isNaN(hc)) return null;
  const racion = Number(p.serving_quantity);
  const nombre = p.product_name || 'Producto';
  const marca = (p.brands || '').split(',')[0].trim();
  return {
    nombre: marca ? `${nombre} (${marca})` : nombre,
    hc100g: hc,
    racionGramos: racion > 0 ? racion : null,
  };
}

// MARK: Escáner

const ZXING = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let promesaZXing = null;

function cargarZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!promesaZXing) {
    promesaZXing = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = ZXING;
      s.onload = () => (window.ZXing ? res(window.ZXing) : rej(new Error('ZXing')));
      s.onerror = () => { promesaZXing = null; rej(new Error('No he podido cargar el lector de códigos.')); };
      document.head.appendChild(s);
    });
  }
  return promesaZXing;
}

/**
 * Lee un código de barras con la cámara trasera dentro de `video`.
 * Devuelve una función para parar el escáner.
 */
export async function iniciarEscaner(video, alLeer, alFallar) {
  let parado = false;
  let parar = () => { parado = true; };

  if ('BarcodeDetector' in window) {
    try {
      const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_e', 'code_128'] });
      const flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      video.srcObject = flujo;
      await video.play();
      parar = () => { parado = true; flujo.getTracks().forEach(t => t.stop()); };
      const bucle = async () => {
        if (parado) return;
        try {
          const r = await det.detect(video);
          if (r.length && r[0].rawValue) { parar(); alLeer(r[0].rawValue); return; }
        } catch { /* sigue */ }
        setTimeout(bucle, 250);
      };
      bucle();
      return () => parar();
    } catch { /* se usa ZXing */ }
  }

  try {
    const Z = await cargarZXing();
    if (parado) return () => {};
    const pistas = new Map();
    pistas.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
      Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128,
    ]);
    const lector = new Z.BrowserMultiFormatReader(pistas);
    parar = () => { parado = true; try { lector.reset(); } catch { /* nada */ } };
    await lector.decodeFromConstraints({ video: { facingMode: 'environment' }, audio: false }, video, (res) => {
      if (res && !parado) {
        const texto = res.getText();
        parar();
        alLeer(texto);
      }
    });
  } catch (e) {
    parar();
    alFallar(e && e.name === 'NotAllowedError'
      ? 'No tengo permiso para usar la cámara. Revísalo en Ajustes del iPhone > Safari > Cámara. Puedes escribir el código a mano.'
      : 'El escáner no está disponible. Puedes escribir el código a mano.');
  }
  return () => parar();
}
