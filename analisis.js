// Resume el historial: cuánto sube tu glucosa de media tras cada comida, por franja y por alimento.

export const FRANJAS = ['desayuno', 'comida', 'cena', 'picoteo'];
export const NOMBRE_FRANJA = { desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena', picoteo: 'Picoteo' };

const MIN = 60000;

/** Franja según la hora. Si los hidratos son pocos (menos de 15 g) se cuenta como picoteo. */
export function franjaDe(ms, carbs = null) {
  if (carbs != null && carbs < 15) return 'picoteo';
  const h = new Date(ms).getHours();
  if (h >= 7 && h < 12) return 'desayuno';
  if (h >= 12 && h < 17) return 'comida';
  if (h >= 19) return 'cena';
  return 'picoteo';
}

export const suma = v => v.reduce((a, b) => a + b, 0);
export const media = v => (v.length ? suma(v) / v.length : 0);

export function mediana(v) {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function claveNombre(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export function perfilVacio() {
  return { subidaMedia: 40, subidaLigera: 25, subidaAbundante: 65, minAlPico: 65, carbsMedios: 30, n: 0 };
}

export function analisisVacio() {
  return { episodios: [], mediaGlucosa: 120, perfiles: {}, habitos: {}, paseosObservados: [] };
}

export function perfil(a, f) {
  return a.perfiles[f] || perfilVacio();
}

function indiceCercano(t, x) {
  if (!t.length) return null;
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < x) lo = mid + 1; else hi = mid;
  }
  if (lo > 0 && Math.abs(t[lo - 1] - x) < Math.abs(t[lo] - x)) return lo - 1;
  return lo;
}

export function construir(lecturas, tratamientos, diario = [], paseos = []) {
  const a = analisisVacio();
  if (lecturas.length <= 30) return a;
  a.mediaGlucosa = media(lecturas.map(l => l.v));

  const tiempos = lecturas.map(l => l.t);
  const dias = Math.max(1, (tiempos[tiempos.length - 1] - tiempos[0]) / 86400000);
  const comidas = tratamientos.filter(t => t.carbs >= 5).sort((x, y) => x.t - y.t);

  comidas.forEach((c, i) => {
    // Se descartan comidas con otra a menos de 90 minutos: mezclarían las subidas.
    if (i + 1 < comidas.length && comidas[i + 1].t - c.t < 90 * MIN) return;
    const t0 = c.t;
    const idx0 = indiceCercano(tiempos, t0);
    if (idx0 == null || Math.abs(tiempos[idx0] - t0) > 12 * MIN) return;
    const g0 = lecturas[idx0].v;
    const ventana = [];
    for (let k = idx0; k < lecturas.length && lecturas[k].t <= t0 + 180 * MIN; k++) ventana.push(lecturas[k]);
    if (ventana.length < 20) return;
    if (ventana[ventana.length - 1].t < t0 + 150 * MIN) return;
    let pico = ventana[0];
    for (const l of ventana) if (l.v >= pico.v) pico = l;

    let delDiario = null;
    let mejor = Infinity;
    for (const d of diario) {
      const dd = Math.abs(d.fecha - c.t);
      if (dd <= 45 * MIN && dd < mejor) { mejor = dd; delDiario = d; }
    }
    const nombre = (delDiario ? delDiario.nombre : c.notas.trim()).trim();
    const tardias = ventana.filter(l => l.t >= t0 + 90 * MIN);
    const picoTardio = tardias.length >= 8 ? Math.max(...tardias.map(l => l.v)) : null;
    a.episodios.push({
      id: c.id,
      fecha: c.t,
      nombre: nombre || 'Sin nombre',
      carbs: c.carbs,
      franja: franjaDe(c.t, c.carbs),
      glucosaInicial: g0,
      pico: pico.v,
      subida: Math.max(0, pico.v - g0),
      minutosAlPico: Math.max(0, (pico.t - t0) / MIN),
      picoTardio,
    });
  });

  for (const f of FRANJAS) {
    const todas = comidas.filter(c => franjaDe(c.t, c.carbs) === f);
    if (todas.length) {
      const minutos = todas.map(c => { const d = new Date(c.t); return d.getHours() * 60 + d.getMinutes(); });
      a.habitos[f] = { minutoDia: media(minutos), porDia: todas.length / dias };
    }
    const eps = a.episodios.filter(e => e.franja === f);
    if (!eps.length) continue;
    const p = perfilVacio();
    p.n = eps.length;
    p.subidaMedia = media(eps.map(e => e.subida));
    p.carbsMedios = media(eps.map(e => e.carbs));
    p.minAlPico = Math.min(120, Math.max(40, media(eps.map(e => e.minutosAlPico))));
    const med = mediana(eps.map(e => e.carbs));
    const lig = eps.filter(e => e.carbs <= med);
    const abu = eps.filter(e => e.carbs > med);
    p.subidaLigera = lig.length ? media(lig.map(e => e.subida)) : p.subidaMedia * 0.65;
    p.subidaAbundante = abu.length ? media(abu.map(e => e.subida)) : p.subidaMedia * 1.4;
    if (p.subidaAbundante < p.subidaLigera) {
      [p.subidaLigera, p.subidaAbundante] = [p.subidaAbundante, p.subidaLigera];
    }
    a.perfiles[f] = p;
  }
  a.paseosObservados = observarPaseos(lecturas, tiempos, [...tratamientos].sort((x, y) => x.t - y.t), paseos);
  return a;
}

export function alimentos(a, franja) {
  const eps = a.episodios.filter(e => e.franja === franja && e.nombre !== 'Sin nombre');
  const grupos = new Map();
  for (const e of eps) {
    const k = claveNombre(e.nombre);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  }
  const lista = [];
  for (const [clave, e] of grupos) {
    const ultimo = e.reduce((x, y) => (y.fecha > x.fecha ? y : x));
    lista.push({
      clave,
      nombre: ultimo.nombre,
      veces: e.length,
      subidaMedia: media(e.map(x => x.subida)),
      picoMedio: media(e.map(x => x.pico)),
      carbsMedios: media(e.map(x => x.carbs)),
      minutosAlPico: media(e.map(x => x.minutosAlPico)),
      tardiasAltas: e.filter(x => (x.picoTardio || 0) > 180).length,
    });
  }
  return lista.sort((x, y) => x.subidaMedia - y.subidaMedia);
}

/** Detecta paseos: tramos con ritmo de caminata seguidos durante 10 a 75 min. */
export function detectarPaseos(pasos, ancho = 300, umbral = 400) {
  const activos = pasos.filter(p => p[1] >= umbral).sort((x, y) => x[0] - y[0]);
  const res = [];
  let ini = null;
  let fin = -Infinity;
  let total = 0;
  const cerrar = () => {
    if (ini != null) {
      const min = (fin - ini) / MIN;
      if (min >= 10 && min <= 75 && total >= (ancho > 300 ? 1200 : 1000)) res.push({ inicio: ini, minutos: min });
    }
    ini = null;
    total = 0;
  };
  for (const [t, n] of activos) {
    if (ini != null && t - fin > ancho * 1000) cerrar();
    if (ini == null) ini = t;
    fin = t + ancho * 1000;
    total += n;
  }
  cerrar();
  return res;
}

/** Pasos de Nocturne: se agrupan en tramos de 10 min y se buscan tramos seguidos con ritmo de caminata. */
export function detectarPaseosNocturne(registros) {
  const cubos = new Map();
  for (const [t, n] of registros) {
    const k = Math.floor(t / 600000) * 600000;
    cubos.set(k, (cubos.get(k) || 0) + n);
  }
  return detectarPaseos([...cubos.entries()], 600, 300);
}

/** Qué hizo tu glucosa en cada paseo: desde que empieza hasta 2 h después de que termina. */
function observarPaseos(lecturas, tiempos, comidas, paseos) {
  const g = t => {
    const i = indiceCercano(tiempos, t);
    if (i == null || Math.abs(tiempos[i] - t) > 8 * MIN) return null;
    return lecturas[i].v;
  };
  const tomas = comidas.filter(c => c.carbs >= 5).map(c => c.t);
  const grandes = comidas.filter(c => c.carbs >= 15).map(c => c.t);
  const res = [];
  for (const p of paseos) {
    const t0 = p.inicio;
    const ventana = (p.minutos + 120) * MIN;
    if (tomas.some(t => t > t0 && t < t0 + ventana)) continue;
    const g0 = g(t0);
    if (g0 == null) continue;
    const delta = [];
    let ok = 0;
    for (let k = 0; k <= 18; k++) {
      const dt = k * 10 * MIN;
      const v = dt <= ventana ? g(t0 + dt) : null;
      if (v != null) { delta.push(v - g0); ok++; } else delta.push(null);
    }
    if (ok < 10) continue;
    let previa = null;
    for (let i = grandes.length - 1; i >= 0; i--) {
      if (grandes[i] <= t0) {
        if (t0 - grandes[i] <= 300 * MIN) previa = (t0 - grandes[i]) / MIN;
        break;
      }
    }
    res.push({ g0, minutos: p.minutos, minDesdeComida: previa, delta });
  }
  return res;
}
