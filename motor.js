// Motor de previsión. Modelo sencillo y orientativo (no clínico):
// inercia de la tendencia actual + regreso suave a tu media + el efecto medio
// que tus comidas pasadas han tenido en tu glucosa.

import { franjaDe, perfil, suma, FRANJAS } from './analisis.js';

const MIN = 60000;

export function campana(t, pico, tp) {
  if (!(t > 0) || !(tp > 0)) return 0;
  return pico * (t / tp) * Math.exp(1 - t / tp);
}

/** 0 = sin comida reciente, 1 = comió hace menos de 90 min, 2 = más de 90 min desde la comida. */
export function contexto(minutos) {
  if (minutos == null) return 0;
  return minutos < 90 ? 1 : 2;
}

export function tituloEscenario(e) {
  switch (e.tipo) {
    case 'caminar': return 'Caminar 20 min';
    case 'ligera': return 'Comida ligera';
    case 'abundante': return 'Comida abundante';
    case 'saltar': return 'Saltarme el tentempié';
    default: return e.nombre;
  }
}

export function mismoEscenario(a, b) {
  if (!a || !b) return a === b;
  return a.tipo === b.tipo && (a.tipo !== 'alimento' || a.nombre === b.nombre);
}

export class Motor {
  constructor(lecturas, tratamientos, analisis, ahora) {
    this.lecturas = lecturas;
    this.tratamientos = tratamientos;
    this.analisis = analisis;
    this.ahora = ahora;
    this.ultima = lecturas.length ? lecturas[lecturas.length - 1] : null;
    this.franjaActual = franjaDe(ahora);
    this.perfilActual = perfil(analisis, this.franjaActual);
    this.minutosDesdeUltima = this.ultima ? Math.max(0, (ahora - this.ultima.t) / MIN) : 9999;
    this.desfase = Math.min(30, this.minutosDesdeUltima);
    this.enCurso = tratamientos.filter(c => c.carbs >= 5 && ahora - c.t >= 0 && ahora - c.t < 240 * MIN);
    this.hayComidaReciente = tratamientos.some(c => c.carbs >= 5 && c.t <= ahora && ahora - c.t < 180 * MIN);
    this._pendiente = this.calcularPendiente();
    this._tray = undefined;
    this._pico90 = undefined;
  }

  // MARK: Estado actual

  calcularPendiente() {
    const u = this.ultima;
    if (!u || this.ahora - u.t >= 20 * MIN) return 0;
    const pts = this.lecturas.slice(-8).filter(l => u.t - l.t <= 25 * MIN);
    if (pts.length < 3) return 0;
    const xs = pts.map(l => (l.t - u.t) / MIN);
    const ys = pts.map(l => l.v);
    const mx = suma(xs) / xs.length;
    const my = suma(ys) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      den += (xs[i] - mx) ** 2;
    }
    if (den <= 0) return 0;
    return Math.max(-3, Math.min(3, num / den));
  }

  pendiente() { return this._pendiente; }

  get tendencia() {
    const p = this._pendiente;
    if (p > 1.5) return 'subiendo rápido';
    if (p > 0.5) return 'subiendo';
    if (p < -1.5) return 'bajando rápido';
    if (p < -0.5) return 'bajando';
    return 'estable';
  }

  /** Minutos seguidos que lleva en el rango 70-180. */
  get minutosEnRango() {
    const u = this.ultima;
    if (!u) return 0;
    let limite = u.t;
    for (let i = this.lecturas.length - 1; i >= 0; i--) {
      const l = this.lecturas[i];
      if (l.v < 70 || l.v > 180) break;
      limite = l.t;
    }
    return Math.max(0, (this.ahora - limite) / MIN);
  }

  /** Minutos desde la última comida de 15 g o más (hasta 5 h antes). */
  get minDesdeComida() {
    let ult = null;
    for (const c of this.tratamientos) {
      if (c.carbs >= 15 && c.t <= this.ahora && this.ahora - c.t <= 300 * MIN && (!ult || c.t > ult.t)) ult = c;
    }
    return ult ? (this.ahora - ult.t) / MIN : null;
  }

  // MARK: Curvas (t = minutos desde ahora)

  base(t) {
    const u = this.ultima;
    if (!u) return 0;
    const tau = 20;
    const retorno = 400;
    const p = this._pendiente * (this.hayComidaReciente ? 0.5 : 1);
    const mu = this.analisis.mediaGlucosa;
    const f = x => mu + (u.v + p * tau * (1 - Math.exp(-x / tau)) - mu) * Math.exp(-x / retorno);
    return u.v + f(t + this.desfase) - f(this.desfase);
  }

  comidasEnCurso(t) {
    let s = 0;
    for (const c of this.enCurso) {
      const m = (this.ahora - c.t) / MIN;
      const p = perfil(this.analisis, franjaDe(c.t, c.carbs));
      const r = p.subidaMedia * Math.min(2, Math.max(0.3, c.carbs / Math.max(p.carbsMedios, 5)));
      s += campana(m + t, r, p.minAlPico) - campana(m, r, p.minAlPico);
    }
    return s;
  }

  comidasHabituales(t) {
    const d = new Date(this.ahora);
    const minAhora = d.getHours() * 60 + d.getMinutes();
    let s = 0;
    for (const f of FRANJAS) {
      const h = this.analisis.habitos[f];
      if (!h || h.porDia < 0.5) continue;
      const p = perfil(this.analisis, f);
      let inicio = h.minutoDia - minAhora;
      if (inicio < 20) inicio += 1440;
      s += campana(t - inicio, p.subidaMedia, p.minAlPico);
    }
    return s;
  }

  prevision(t) {
    return this.base(t) + this.comidasEnCurso(t) + this.comidasHabituales(t);
  }

  /** Lo que pasaría con el tentempié de siempre en esta franja. */
  referencia(t) {
    const p = this.perfilActual;
    return this.prevision(t) + campana(t - 10, p.subidaMedia, p.minAlPico);
  }

  // MARK: Efecto de pasear

  /** Cuánto baja la glucosa por un paseo de 20 min que empieza ahora (genérico, sin paseos tuyos). */
  efectoPaseo(t) {
    if (t <= 0) return 0;
    if (this._pico90 === undefined) this._pico90 = this.extremos(90, x => this.prevision(x)).pico;
    let a = Math.min(45, 12 + 0.35 * Math.max(0, this._pico90 - 110));
    if (this.ultima) a *= Math.min(1, Math.max(0.3, (this.ultima.v - 70) / 40));
    if (t <= 20) return -a * 0.6 * (t / 20);
    if (t <= 45) return -a * (0.6 + 0.4 * (t - 20) / 25);
    return -a * Math.exp(-(t - 45) / 240);
  }

  /** Trayectoria típica (cada 10 min) de tus paseos que empezaron con una glucosa parecida a la de ahora. */
  trayectoriaPaseo() {
    if (this._tray === undefined) this._tray = this.calcularTrayectoria();
    return this._tray;
  }

  calcularTrayectoria() {
    const obs = this.analisis.paseosObservados;
    const u = this.ultima;
    if (obs.length < 3 || !u || this.minutosDesdeUltima >= 20) return null;
    const ctx = contexto(this.minDesdeComida);
    const pesos = sigma => obs.map(o => {
      let w = Math.exp(-(((o.g0 - u.v) / sigma) ** 2) / 2);
      if (contexto(o.minDesdeComida) !== ctx) w *= 0.4;
      const z = (o.minutos - 25) / 20;
      return w * (0.3 + 0.7 * Math.exp(-z * z / 2));
    });
    let w = pesos(25);
    if (suma(w) < 1.5) w = pesos(50);
    if (suma(w) <= 0.3) return null;
    const curva = [0];
    for (let k = 1; k <= 15; k++) {
      let num = 0;
      let den = 0;
      obs.forEach((o, i) => {
        const d = o.delta[k];
        if (d != null) { num += w[i] * d; den += w[i]; }
      });
      if (den < 0.8) break;
      curva.push(num / den);
    }
    if (curva.length < 7) return null;
    let s = [...curva];
    for (let k = 1; k < curva.length - 1; k++) s[k] = (curva[k - 1] + curva[k] + curva[k + 1]) / 3;
    s = s.map(x => Math.min(60, Math.max(-160, x)));
    const minimo = Math.min(...s);
    const k = s.indexOf(minimo);
    const cercanos = obs.filter(o => Math.abs(o.g0 - u.v) <= 35).length;
    return { curva: s, cercanos, minimo, minutosMin: k * 10 };
  }

  /** Previsión si caminas ahora: la trayectoria aprendida mientras haya datos, y después la dinámica normal. */
  valorPaseo(t, tr) {
    const u = this.ultima;
    if (!u) return this.prevision(t);
    const fin = (tr.curva.length - 1) * 10;
    const tray = x => {
      const p = x / 10;
      const i = Math.min(tr.curva.length - 1, Math.floor(p));
      const j = Math.min(tr.curva.length - 1, i + 1);
      return tr.curva[i] + (tr.curva[j] - tr.curva[i]) * (p - i);
    };
    if (t <= fin) return u.v + tray(t) + this.comidasHabituales(t);
    return u.v + tray(fin) + this.comidasHabituales(fin) + (this.prevision(t) - this.prevision(fin));
  }

  get textoPaseo() {
    const tr = this.trayectoriaPaseo();
    if (tr) {
      return `Sigue lo que hizo tu glucosa en tus paseos que empezaron con una glucosa parecida (${tr.cercanos} de ${this.analisis.paseosObservados.length}), durante el paseo y las 2 h siguientes. Lo más bajo llegó de media a los ~${Math.round(tr.minutosMin)} min, unos ${Math.round(-tr.minimo)} mg/dL por debajo del inicio.`;
    }
    return 'Aún no tengo suficientes paseos tuyos (hacen falta unos 3 con pasos registrados): uso una estimación genérica.';
  }

  // MARK: Escenarios

  valor(t, e) {
    const p = this.perfilActual;
    if (!e) return this.prevision(t);
    switch (e.tipo) {
      case 'saltar':
        return this.prevision(t);
      case 'caminar': {
        const tr = this.trayectoriaPaseo();
        if (tr) return this.valorPaseo(t, tr);
        return this.prevision(t) + this.efectoPaseo(t);
      }
      case 'ligera':
        return this.prevision(t) + campana(t - 10, p.subidaLigera, Math.max(45, p.minAlPico - 10));
      case 'abundante':
        return this.prevision(t) + campana(t - 10, p.subidaAbundante, p.minAlPico + 15);
      case 'alimento':
        return this.prevision(t) + campana(t - 10, e.subida, Math.max(35, Math.min(130, e.minPico)));
      default:
        return this.prevision(t);
    }
  }

  // MARK: Series para dibujar

  serie(horizonte, f) {
    const res = [];
    for (let t = 0; t <= horizonte; t += 5) {
      res.push({ minutos: t, valor: Math.max(40, Math.min(400, f(t))), margen: 8 + 2.2 * Math.sqrt(t) });
    }
    return res;
  }

  extremos(hasta, f) {
    let pico = -Infinity;
    let minimo = Infinity;
    for (let t = 0; t <= hasta; t += 5) {
      const v = f(t);
      if (v > pico) pico = v;
      if (v < minimo) minimo = v;
    }
    return { pico, minimo };
  }

  // MARK: Aviso

  aviso() {
    if (!this.ultima || this.minutosDesdeUltima >= 20) return null;
    const pts = [];
    for (let t = 0; t <= 90; t += 5) pts.push([t, this.prevision(t)]);
    let bajo = pts[0];
    let alto = pts[0];
    for (const p of pts) {
      if (p[1] < bajo[1]) bajo = p;
      if (p[1] > alto[1]) alto = p;
    }
    const hayBajada = bajo[1] < 70;
    const haySubida = alto[1] > 180;
    if (hayBajada && (!haySubida || bajo[0] <= alto[0])) {
      return { tipo: 'bajada', valor: bajo[1], hora: this.ahora + bajo[0] * MIN };
    }
    if (haySubida) {
      const tr = this.trayectoriaPaseo();
      return {
        tipo: 'subida', valor: alto[1], hora: this.ahora + alto[0] * MIN,
        minDesdeComida: this.minDesdeComida, bajadaPaseo: tr ? -tr.minimo : null,
      };
    }
    return null;
  }
}

function hhmm(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

export function textosAviso(a) {
  const titulo = a.tipo === 'subida' ? 'Se acerca una subida' : 'Se acerca una bajada';
  const v = Math.round(a.valor);
  const detalle = a.tipo === 'subida'
    ? `Podrías llegar a unos ${v} mg/dL hacia las ${hhmm(a.hora)}.`
    : `Podrías bajar a unos ${v} mg/dL hacia las ${hhmm(a.hora)}.`;
  let sugerencia;
  if (a.tipo === 'subida') {
    const cuanto = a.bajadaPaseo != null ? ` En tus paseos has bajado de media unos ${Math.round(a.bajadaPaseo)} mg/dL.` : '';
    if (a.minDesdeComida != null && a.minDesdeComida < 90) {
      sugerencia = `Es normal que suba tras comer. Vuelve a mirar a los 90 min de la comida (faltan unos ${Math.floor(90 - a.minDesdeComida)} min): si sigue por encima de 180, un paseo de 20 min suele ayudar.` + cuanto;
    } else if (a.minDesdeComida != null) {
      sugerencia = 'Ya han pasado más de 90 min desde que comiste: si sigue por encima de 180, un paseo de 20 min suele ayudar.' + cuanto;
    } else {
      sugerencia = 'Un paseo de 15 a 20 minutos suele ayudar a frenarla. Si vas a comer, prueba una opción más ligera.' + cuanto;
    }
  } else {
    sugerencia = 'Toma unos 15 g de hidratos de acción rápida (medio vaso de zumo) y vuelve a mirar en 15 minutos.';
  }
  return { titulo, detalle, sugerencia };
}
