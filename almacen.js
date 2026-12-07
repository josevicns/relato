// Ajustes y diario en el propio iPhone: ajustes y comidas en localStorage, fotos en IndexedDB.

const PREFIJO = 'relato.';

export const ajustes = {
  get(clave, porDefecto) {
    try {
      const v = localStorage.getItem(PREFIJO + clave);
      return v == null ? porDefecto : JSON.parse(v);
    } catch {
      return porDefecto;
    }
  },
  set(clave, valor) {
    try { localStorage.setItem(PREFIJO + clave, JSON.stringify(valor)); } catch { /* sin espacio */ }
  },
};

export function cargarComidas() {
  const l = ajustes.get('comidas', []);
  return Array.isArray(l) ? l.sort((a, b) => b.fecha - a.fecha) : [];
}

export function guardarComidas(comidas) {
  ajustes.set('comidas', comidas);
}

// MARK: Fotos

let promesaDB = null;

function db() {
  if (!promesaDB) {
    promesaDB = new Promise((res, rej) => {
      const r = indexedDB.open('relato', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('fotos');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return promesaDB;
}

async function operacion(modo, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction('fotos', modo);
    const r = fn(tx.objectStore('fotos'));
    tx.oncomplete = () => res(r ? r.result : undefined);
    tx.onerror = () => rej(tx.error);
  });
}

export const fotos = {
  guardar: (id, blob) => operacion('readwrite', s => s.put(blob, id)),
  leer: id => operacion('readonly', s => s.get(id)),
  borrar: id => operacion('readwrite', s => s.delete(id)),
};

const urls = new Map();

export async function urlFoto(id) {
  if (urls.has(id)) return urls.get(id);
  const b = await fotos.leer(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  urls.set(id, u);
  return u;
}

export function olvidarUrlFoto(id) {
  const u = urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
}

// MARK: Imágenes

/** Reduce la foto a 1024 px de lado mayor y la pasa a JPEG (calidad 0,7). */
export async function reducirFoto(archivo, maximo = 1024) {
  const bmp = await createImageBitmap(archivo);
  const e = Math.min(1, maximo / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * e);
  c.height = Math.round(bmp.height * e);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.7));
}

export function blobABase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

export async function base64ABlob(b64, tipo = 'image/jpeg') {
  const r = await fetch(`data:${tipo};base64,${b64}`);
  return r.blob();
}
