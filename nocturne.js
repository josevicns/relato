// Cliente compatible con la API v1 de Nightscout / Nocturne.

export class ErrorNocturne extends Error {}

async function sha1hex(texto) {
  const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

function fechaDe(d) {
  if (typeof d.date === 'number') return d.date;
  if (typeof d.mills === 'number') return d.mills;
  if (typeof d.dateString === 'string') {
    const t = Date.parse(d.dateString);
    if (!isNaN(t)) return t;
  }
  return null;
}

export class ClienteNocturne {
  constructor(base, token, secreto) {
    this.base = (base || '').trim().replace(/\/+$/, '');
    this.token = (token || '').trim();
    this.secreto = (secreto || '').trim();
  }

  async peticion(ruta, consulta, bearer = false) {
    if (!/^https?:\/\/[^/]+/i.test(this.base)) throw new ErrorNocturne('La dirección de Nocturne no es válida.');
    const items = [...consulta];
    if (this.token) items.push(['token', this.token]);
    // Las claves (find[date][$gte]) van tal cual; solo se codifican los valores.
    const qs = items.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    const url = this.base + ruta + (qs ? '?' + qs : '');

    const cabeceras = { Accept: 'application/json' };
    if (bearer && this.token) cabeceras.Authorization = 'Bearer ' + this.token;
    if (this.secreto) cabeceras['api-secret'] = await sha1hex(this.secreto);

    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 25000);
    let resp;
    try {
      resp = await fetch(url, { headers: cabeceras, signal: ctrl.signal, cache: 'no-store' });
    } catch (e) {
      if (e.name === 'AbortError') throw new ErrorNocturne('Nocturne no ha respondido a tiempo.');
      throw new ErrorNocturne('No he podido conectar con Nocturne. Revisa la dirección en Ajustes. Si es correcta, puede que tu Nocturne no admita conexiones desde esta web (CORS).');
    } finally {
      clearTimeout(tm);
    }
    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        throw new ErrorNocturne(`Nocturne ha rechazado el acceso (${resp.status}). Revisa el token o el API secret en Ajustes.`);
      }
      throw new ErrorNocturne(`Nocturne ha respondido con el error ${resp.status}.`);
    }
    return resp.json();
  }

  /** Con `dias` se pide por fechas: sin ese filtro Nocturne solo devuelve unos 4 días de lecturas. */
  async lecturas(cantidad, dias = null) {
    const consulta = [['count', String(cantidad)]];
    let ruta = '/api/v1/entries.json';
    if (dias != null) {
      ruta = '/api/v1/entries/sgv.json';
      consulta.push(['find[date][$gte]', String(Date.now() - dias * 86400000)]);
    }
    const arr = await this.peticion(ruta, consulta);
    if (!Array.isArray(arr)) throw new ErrorNocturne('Nocturne no ha devuelto datos de glucosa.');
    const res = [];
    for (const d of arr) {
      const v = typeof d.sgv === 'number' ? d.sgv : (typeof d.mgdl === 'number' ? d.mgdl : null);
      if (v == null || v <= 20) continue;
      const t = fechaDe(d);
      if (t != null) res.push({ t, v });
    }
    if (!res.length) throw new ErrorNocturne('Nocturne no ha devuelto datos de glucosa.');
    return res.sort((a, b) => a.t - b.t);
  }

  async tratamientos(cantidad, dias = null) {
    const consulta = [['count', String(cantidad)]];
    if (dias != null) {
      consulta.push(['find[created_at][$gte]', new Date(Date.now() - dias * 86400000).toISOString()]);
    }
    const arr = await this.peticion('/api/v1/treatments.json', consulta);
    if (!Array.isArray(arr)) return [];
    const res = [];
    for (const d of arr) {
      let t = null;
      if (typeof d.created_at === 'string') {
        const x = Date.parse(d.created_at);
        if (!isNaN(x)) t = x;
      } else if (typeof d.mills === 'number') {
        t = d.mills;
      }
      if (t == null) continue;
      res.push({
        id: d._id || d.id || String(t),
        t,
        carbs: Number(d.carbs) || 0,
        insulina: Number(d.insulin) || 0,
        notas: (d.notes || d.foodType || '') + '',
        evento: (d.eventType || '') + '',
        duracion: Number(d.duration) || 0,
      });
    }
    return res.sort((a, b) => a.t - b.t);
  }

  /** Pasos que guarda Nocturne (informe «Recuento de pasos»): registros de unos 10 min. */
  async pasosRegistros() {
    const obj = await this.peticion('/api/v4/activity', [['limit', '10000'], ['offset', '0']], true);
    const arr = obj && Array.isArray(obj.data) ? obj.data : [];
    const res = [];
    for (const d of arr) {
      const n = Number(d.metric);
      if (!(n > 0) || typeof d.mills !== 'number') continue;
      res.push([d.mills, n]);
    }
    return res;
  }
}
