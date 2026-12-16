import { ClienteNocturne } from './nocturne.js';
import {
  construir, analisisVacio, alimentos, perfil, franjaDe, detectarPaseosNocturne, FRANJAS, NOMBRE_FRANJA,
} from './analisis.js';
import { Motor, tituloEscenario, mismoEscenario, textosAviso } from './motor.js';
import {
  ajustes, cargarComidas, guardarComidas, fotos, urlFoto, olvidarUrlFoto, reducirFoto, blobABase64, base64ABlob,
} from './almacen.js';
import { estimarIA, buscarProducto, iniciarEscaner } from './servicios.js';

const MIN = 60000;
const C = {
  fondo: '#05090b', tarjeta: '#0f1317', verde: '#5ee0bf', violeta: '#a88cff',
  ambar: '#f2b54a', rojo: '#f5666b', suave: 'rgba(255,255,255,0.55)',
};
const colorPara = v => (v < 70 ? C.rojo : v > 180 ? C.ambar : C.verde);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const red = n => Math.round(n);

const URL_POR_DEFECTO = 'https://nocturne925.duckdns.org';
const cfg = () => ({
  url: ajustes.get('url', URL_POR_DEFECTO),
  token: ajustes.get('token', ''),
  secreto: ajustes.get('secreto', ''),
  avisos: ajustes.get('avisos', true),
  claveIA: ajustes.get('claveIA', ''),
});

const estado = {
  lecturas: [],
  tratamientos: [],
  paseos: [],
  analisis: analisisVacio(),
  carga: 'cargando',
  error: '',
  errorConexion: '',
  escenario: null,
  horizonte: 180,
  reloj: Date.now(),
  pestana: 'hoy',
  franjaQueComo: franjaDe(Date.now()),
  comidas: cargarComidas(),
  cargando: false,
  modal: false,
};

const vista = document.getElementById('vista');
const capaModal = document.getElementById('modal');
const motor = () => new Motor(estado.lecturas, estado.tratamientos, estado.analisis, estado.reloj);
const instalada = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// MARK: Carga de datos

async function cargar(completa) {
  if (estado.cargando) return;
  estado.cargando = true;
  marcarActualizando(true);
  const primera = estado.lecturas.length === 0;
  try {
    const c = cfg();
    const cliente = new ClienteNocturne(c.url, c.token, c.secreto);
    const total = completa || primera;
    const nl = await cliente.lecturas(total ? 12000 : 60, total ? 35 : null);
    const nt = await cliente.tratamientos(total ? 5000 : 40, total ? 35 : null);
    if (total) {
      estado.lecturas = nl;
      estado.tratamientos = nt;
      await cargarPaseos(nt, cliente);
    } else {
      estado.lecturas = fusionarLecturas(estado.lecturas, nl);
      estado.tratamientos = fusionarTratamientos(estado.tratamientos, nt);
    }
    reanalizar();
    estado.reloj = Date.now();
    estado.errorConexion = '';
    estado.carga = 'listo';
    evaluarAvisos();
  } catch (e) {
    if (!estado.lecturas.length) {
      estado.carga = 'error';
      estado.error = e.message;
    } else {
      estado.errorConexion = e.message;
    }
  } finally {
    estado.cargando = false;
    marcarActualizando(false);
    // En Ajustes o con la hoja de nueva comida abierta no se repinta, para no borrar lo que estás escribiendo.
    if (estado.pestana !== 'ajustes' && !estado.modal) refrescar();
  }
}

/** Paseos: pasos que guarda Nocturne y ejercicios anotados en Nocturne. */
async function cargarPaseos(tratamientos, cliente) {
  let lista = [];
  try { lista = detectarPaseosNocturne(await cliente.pasosRegistros()); } catch { /* sin pasos */ }
  for (const t of tratamientos) {
    const e = t.evento.toLowerCase();
    if ((e.includes('exercise') || e.includes('ejercicio')) && t.duracion >= 10) {
      lista.push({ inicio: t.t, minutos: t.duracion });
    }
  }
  lista.sort((a, b) => a.inicio - b.inicio);
  const unicos = [];
  for (const p of lista) {
    const ult = unicos[unicos.length - 1];
    if (ult && p.inicio - ult.inicio < 30 * MIN) continue;
    unicos.push(p);
  }
  estado.paseos = unicos;
}

function fusionarLecturas(a, b) {
  const m = new Map();
  for (const l of [...a, ...b]) m.set(Math.floor(l.t / MIN), l);
  return [...m.values()].sort((x, y) => x.t - y.t);
}

function fusionarTratamientos(a, b) {
  const m = new Map();
  for (const t of [...a, ...b]) m.set(t.id, t);
  return [...m.values()].sort((x, y) => x.t - y.t);
}

function reanalizar() {
  if (!estado.lecturas.length) return;
  estado.analisis = construir(estado.lecturas, estado.tratamientos, estado.comidas, estado.paseos);
}

// MARK: Avisos

async function evaluarAvisos() {
  if (!cfg().avisos || !('Notification' in window) || Notification.permission !== 'granted') return;
  const a = motor().aviso();
  if (!a) return;
  const clave = a.tipo === 'subida' ? 'ultAvisoSubida' : 'ultAvisoBajada';
  if (Date.now() - ajustes.get(clave, 0) < 90 * MIN) return;
  const t = textosAviso(a);
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(t.titulo, { body: `${t.detalle} ${t.sugerencia}`, icon: 'icono-192.png', tag: clave });
    ajustes.set(clave, Date.now());
  } catch { /* sin avisos */ }
}

// MARK: Pintar

function refrescar() {
  document.querySelectorAll('#pestanas button').forEach(b => b.classList.toggle('activa', b.dataset.pestana === estado.pestana));
  if (estado.pestana === 'hoy') pintarHoy();
  else if (estado.pestana === 'diario') pintarDiario();
  else if (estado.pestana === 'quecomo') pintarQueComo();
  else pintarAjustes();
}

function marcarActualizando(si) {
  document.querySelector('[data-accion="recargar"]')?.classList.toggle('girando', si);
}

function avisoInstalar() {
  if (instalada()) return '';
  return `<div class="tarjeta instalar">
    <div class="mono verde">INSTÁLALA</div>
    <p>Para tenerla como app: pulsa <b>Compartir</b> en Safari (el cuadrado con la flecha) y elige <b>Añadir a pantalla de inicio</b>. Ábrela siempre desde ese icono.</p>
  </div>`;
}

// MARK: Hoy

function pintarHoy() {
  const m = motor();
  let h = cabecera(m);
  if (!estado.lecturas.length) {
    h += estadoVacio();
  } else {
    h += numeroGrande(m) + resumenRango(m);
    const a = m.aviso();
    if (a) h += avisoTarjeta(a);
    h += tarjetaGrafica() + tarjetaGemelo(m);
    h += '<p class="pie">Información orientativa. No sustituye el consejo médico. Tu glucemia cuenta una historia: esta app te ayuda a leerla, no a tratarla.</p>';
  }
  h += avisoInstalar();
  vista.innerHTML = h;
  const lienzo = document.getElementById('grafica');
  if (lienzo) dibujarGrafica(lienzo, m);
}

function cabecera(m) {
  const retraso = m.minutosDesdeUltima;
  const directo = retraso < 15 && estado.lecturas.length > 0;
  return `<header class="cabecera">
    <h1>Hoy</h1>
    <div class="fila-der">
      <span class="mono estado ${directo ? 'verde' : 'ambar'}"><i class="punto"></i>${directo ? 'EN DIRECTO · NOCTURNE' : `SIN SEÑAL · ${red(Math.min(retraso, 999))} MIN`}</span>
      <button class="icono-btn ${estado.cargando ? 'girando' : ''}" data-accion="recargar" aria-label="Actualizar">↻</button>
    </div>
  </header>
  ${estado.errorConexion ? `<p class="nota ambar">${esc(estado.errorConexion)}</p>` : ''}`;
}

function estadoVacio() {
  if (estado.carga === 'cargando') {
    return '<div class="tarjeta"><div class="spinner"></div><p class="suave">Leyendo tus datos…</p></div>';
  }
  if (estado.carga === 'error') {
    return `<div class="tarjeta">
      <h2>No he podido leer tus datos</h2>
      <p class="suave">${esc(estado.error)}</p>
      <p class="suave">Revisa la dirección y el acceso en Ajustes.</p>
      <button class="boton" data-accion="recargar">Reintentar</button>
    </div>`;
  }
  return '<div class="tarjeta"><p class="suave">Aún no hay lecturas.</p></div>';
}

function numeroGrande(m) {
  const actual = m.ultima ? m.ultima.v : 0;
  const futuro = m.valor(35, estado.escenario);
  return `<div class="numero">
    <span class="serif enorme">${red(actual)}</span>
    <div class="numero-info">
      <span class="mono suave">MG/DL</span>
      <span class="mono" style="color:${colorPara(actual)}">● ${m.tendencia}</span>
    </div>
    <div class="numero-futuro">
      <span class="mono diminuto suave">EN 35 MIN</span>
      <span class="serif grande" style="color:${colorPara(futuro)}">${red(futuro)}</span>
    </div>
  </div>`;
}

function resumenRango(m) {
  const mins = Math.floor(m.minutosEnRango);
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  const tiempo = h > 0 ? `${h} h ${r} min` : `${r} min`;
  const v = m.ultima ? m.ultima.v : 0;
  const dentro = v >= 70 && v <= 180;
  return `<p class="suave">${dentro ? `En rango <b>${tiempo}</b>. ` : 'Fuera de rango. '}La línea discontinua son tus <b class="violeta">próximas horas</b> — otras apps se quedan en el ahora.</p>`;
}

function avisoTarjeta(a) {
  const color = a.tipo === 'subida' ? C.ambar : C.rojo;
  const t = textosAviso(a);
  return `<div class="tarjeta aviso" style="border-color:${color}73;background:${color}17">
    <div class="mono" style="color:${color}">${a.tipo === 'subida' ? '↗' : '↘'} AVISO</div>
    <h2>${t.titulo}</h2>
    <p>${t.detalle}</p>
    <p class="suave">${t.sugerencia}</p>
  </div>`;
}

function tarjetaGrafica() {
  const botones = [60, 180, 360, 720].map(hz =>
    `<button class="pildora ${estado.horizonte === hz ? 'activa' : ''}" data-accion="horizonte" data-valor="${hz}">${hz / 60} h</button>`).join('');
  return `<div class="tarjeta">
    <div class="fila"><span class="mono verde">PREVISIÓN</span><span class="espacio"></span>${botones}</div>
    <canvas id="grafica"></canvas>
    <div class="mono diminuto suave">— observado &nbsp; - - previsión &nbsp; ▭ objetivo 70-180</div>
    ${estado.horizonte > 180 ? '<p class="nota suave">Cuanto más lejos, más incierta: la banda violeta se ensancha. Incluye tus comidas habituales a sus horas de siempre.</p>' : ''}
  </div>`;
}

function opciones() {
  const l = [{ tipo: 'caminar' }, { tipo: 'ligera' }, { tipo: 'abundante' }, { tipo: 'saltar' }];
  if (estado.escenario && estado.escenario.tipo === 'alimento') l.push(estado.escenario);
  return l;
}

function tarjetaGemelo(m) {
  const e = estado.escenario;
  const botones = opciones().map((o, i) =>
    `<button class="opcion ${mismoEscenario(e, o) ? 'activa' : ''}" data-accion="escenario" data-i="${i}">${esc(tituloEscenario(o))}</button>`).join('');
  const p = m.perfilActual;
  let res;
  if (e) {
    const x = m.extremos(180, t => m.valor(t, e));
    const r = m.extremos(180, t => m.referencia(t));
    res = `<p>pico ~${red(x.pico)} en lugar de ~${red(r.pico)}</p>`;
    if (x.minimo < 70) res += '<p class="nota rojo">Ojo: en esta opción tu glucosa podría bajar de 70 mg/dL.</p>';
    else if (x.pico > 180) res += '<p class="nota ambar">Con esta opción pasarías de 180 mg/dL.</p>';
    if (e.tipo === 'caminar') res += `<p class="nota violeta">${esc(m.textoPaseo)}</p>`;
    res += `<p class="nota suave">${textoBase(p, m.franjaActual)}</p>`;
  } else {
    res = `<p class="suave">Elige una opción y la gráfica se redibuja. La línea violeta es lo que pasaría con tu tentempié de siempre.</p>
      <p class="nota suave">${textoBase(p, m.franjaActual)}</p>`;
  }
  return `<div class="tarjeta">
    <div class="fila"><h2>Y si…</h2><span class="espacio"></span><span class="mono diminuto suave">GEMELO DIGITAL</span></div>
    <div class="flujo">${botones}</div>
    ${res}
  </div>`;
}

function textoBase(p, f) {
  const n = NOMBRE_FRANJA[f].toLowerCase();
  if (p.n === 0) return `Aún no tengo historial de ${n}: uso valores genéricos.`;
  return `Calculado con tu historial de ${n}: subida media +${red(p.subidaMedia)} mg/dL en ${p.n} comidas.`;
}

function colorEscenario(m) {
  const e = estado.escenario;
  if (!e) return C.verde;
  const x = m.extremos(180, t => m.valor(t, e));
  if (x.minimo < 70) return C.rojo;
  if (x.pico > 180) return C.ambar;
  return C.verde;
}

// MARK: Gráfica

function dibujarGrafica(lienzo, m) {
  const horizonte = estado.horizonte;
  const atras = horizonte <= 180 ? 120 : 240;
  const reloj = estado.reloj;
  const pasado = estado.lecturas
    .filter(l => reloj - l.t <= atras * MIN && l.t <= reloj)
    .map(l => [-(reloj - l.t) / MIN, l.v]);
  const e = estado.escenario;
  const principal = e ? m.serie(horizonte, t => m.referencia(t)) : m.serie(horizonte, t => m.prevision(t));
  const curvaEsc = e ? m.serie(horizonte, t => m.valor(t, e)) : null;
  const colorEsc = colorEscenario(m);

  const dpr = window.devicePixelRatio || 1;
  const ancho = lienzo.clientWidth;
  const alto = 240;
  lienzo.width = ancho * dpr;
  lienzo.height = alto * dpr;
  lienzo.style.height = alto + 'px';
  const ctx = lienzo.getContext('2d');
  ctx.scale(dpr, dpr);

  const izq = 34;
  const abajo = 22;
  const arriba = 18;
  const w = ancho - izq - 6;
  const h = alto - abajo - arriba;

  let valores = [...pasado.map(p => p[1]), ...principal.map(p => p.valor)];
  if (curvaEsc) valores = valores.concat(curvaEsc.map(p => p.valor));
  const ymin = Math.min(60, Math.min(...valores) - 5);
  const ymax = Math.max(200, Math.max(...valores) + 10);
  const X = mm => izq + ((mm + atras) / (atras + horizonte)) * w;
  const Y = v => arriba + (1 - (Math.min(Math.max(v, ymin), ymax) - ymin) / (ymax - ymin)) * h;
  const mono = px => `500 ${px}px ui-monospace, Menlo, monospace`;
  const linea = (pts, color, ancho2, guiones) => {
    if (pts.length < 2) return;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = ancho2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(guiones);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Zona objetivo 70-180
  ctx.fillStyle = 'rgba(94,224,191,0.07)';
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(izq, Y(180), w, Y(70) - Y(180), 4) : ctx.rect(izq, Y(180), w, Y(70) - Y(180));
  ctx.fill();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const v of [70, 140, 180]) {
    linea([[izq, Y(v)], [izq + w, Y(v)]], 'rgba(255,255,255,0.10)', 0.7, [2, 3]);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = mono(9);
    ctx.fillText(String(v), izq - 6, Y(v));
  }

  // Línea de "ahora"
  linea([[X(0), arriba - 6], [X(0), arriba + h]], 'rgba(255,255,255,0.18)', 0.8, [1, 3]);

  // Banda de incertidumbre y previsión
  if (principal.length > 1) {
    ctx.beginPath();
    principal.forEach((p, i) => (i ? ctx.lineTo(X(p.minutos), Y(p.valor + p.margen)) : ctx.moveTo(X(p.minutos), Y(p.valor + p.margen))));
    [...principal].reverse().forEach(p => ctx.lineTo(X(p.minutos), Y(p.valor - p.margen)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(168,140,255,0.15)';
    ctx.fill();
    linea(principal.map(p => [X(p.minutos), Y(p.valor)]), C.violeta, 2.2, [7, 5]);
  }

  // Observado
  linea(pasado.map(p => [X(p[0]), Y(p[1])]), C.verde, 2.6, []);

  // Escenario elegido
  if (curvaEsc) linea(curvaEsc.map(p => [X(p.minutos), Y(p.valor)]), colorEsc, 2.6, [0.5, 5]);

  // Punto "ahora"
  if (pasado.length) {
    const cy = Y(pasado[pasado.length - 1][1]);
    ctx.fillStyle = 'rgba(94,224,191,0.18)';
    ctx.beginPath(); ctx.arc(X(0), cy, 9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.verde;
    ctx.beginPath(); ctx.arc(X(0), cy, 4.5, 0, Math.PI * 2); ctx.fill();
  }

  // Marca del máximo
  const curva = curvaEsc || principal;
  const max = curva.reduce((a, b) => (b.valor > a.valor ? b : a), curva[0]);
  if (max && max.minutos > 0) {
    const col = curvaEsc ? colorEsc : C.violeta;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(X(max.minutos), Y(max.valor), 4, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = col;
    ctx.font = mono(11);
    ctx.textAlign = 'center';
    ctx.fillText(String(red(max.valor)), X(max.minutos), Y(max.valor) - 12);
  }

  // Eje X
  ctx.font = mono(9);
  ctx.textAlign = 'center';
  const paso = horizonte <= 60 ? 15 : horizonte <= 180 ? 60 : horizonte <= 360 ? 120 : 180;
  for (let mm = 0; mm <= horizonte; mm += paso) {
    ctx.fillStyle = mm === 0 ? C.verde : 'rgba(255,255,255,0.45)';
    ctx.textAlign = X(mm) > ancho - 16 ? 'right' : 'center';
    ctx.fillText(mm === 0 ? 'AHORA' : mm < 60 ? `+${mm}m` : `+${mm / 60}h`, X(mm), alto - 6);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  for (let a = -60; a >= -atras + 20; a -= 60) ctx.fillText(`${a / 60}h`, X(a), alto - 6);
}

// MARK: Diario

const formatoFecha = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Hidratos y bolo que Nocturne tiene anotados cerca de la hora de la comida (±45 min). */
function vinculo(c) {
  const cerca = estado.tratamientos.filter(t => Math.abs(t.t - c.fecha) <= 45 * MIN);
  let conHC = null;
  for (const t of cerca) {
    if (t.carbs > 0 && (!conHC || Math.abs(t.t - c.fecha) < Math.abs(conHC.t - c.fecha))) conHC = t;
  }
  const ins = cerca.reduce((s, t) => s + t.insulina, 0);
  return { carbs: conHC ? conHC.carbs : null, insulina: ins > 0 ? ins : null };
}

function pintarDiario() {
  const filas = estado.comidas.map(c => {
    const v = vinculo(c);
    const etiquetas = [
      v.carbs != null ? `<span class="etiqueta verde">${red(v.carbs)} g Nocturne</span>` : '',
      v.insulina != null ? `<span class="etiqueta violeta">${v.insulina.toFixed(1).replace('.', ',')} U</span>` : '',
      c.hcEstimados != null ? `<span class="etiqueta ambar">~${red(c.hcEstimados)} g estimados</span>` : '',
    ].join('');
    return `<div class="tarjeta comida">
      ${c.foto ? `<img class="miniatura" data-foto="${esc(c.id)}" alt="">` : `<div class="miniatura vacia">${c.codigo ? '▥' : '🍴'}</div>`}
      <div class="comida-texto">
        <div class="titulo-comida">${esc(c.nombre)}</div>
        <div class="mono diminuto suave">${esc(formatoFecha.format(c.fecha))} · ${NOMBRE_FRANJA[franjaDe(c.fecha, v.carbs ?? c.hcEstimados)]}</div>
        <div class="etiquetas">${etiquetas}</div>
        ${v.carbs == null ? '<div class="nota suave">Aún sin hidratos en Nocturne a esa hora</div>' : ''}
        ${c.fuenteEstimacion ? `<div class="nota suave">${esc(c.fuenteEstimacion)}</div>` : ''}
      </div>
      <button class="icono-btn borrar" data-accion="borrar" data-id="${esc(c.id)}" aria-label="Borrar">🗑</button>
    </div>`;
  }).join('');
  vista.innerHTML = `
    <header class="cabecera"><h1>Diario</h1><button class="pildora grande activa" data-accion="anadir">＋ Añadir</button></header>
    <p class="suave">Anota qué comes con una foto o el código de barras. Los hidratos y el bolo los cojo de Nocturne por la hora.</p>
    ${estado.comidas.length ? filas : `<div class="tarjeta">
      <h2>Aún no hay comidas</h2>
      <p class="suave">Pulsa «Añadir» justo cuando vayas a comer. Pon el nombre, haz una foto o escanea el envase, y apunta tus hidratos y el bolo en Nocturne como siempre.</p>
    </div>`}
    <p class="pie">Las estimaciones por foto o código son aproximadas. Información orientativa, no sustituye el consejo médico y no sirve para calcular dosis.</p>`;
  vista.querySelectorAll('img[data-foto]').forEach(async img => {
    const u = await urlFoto(img.dataset.foto).catch(() => null);
    if (u) img.src = u;
  });
}

async function borrarComida(id) {
  const c = estado.comidas.find(x => x.id === id);
  if (!c || !confirm(`¿Borrar «${c.nombre}» del diario?`)) return;
  if (c.foto) { await fotos.borrar(id).catch(() => {}); olvidarUrlFoto(id); }
  estado.comidas = estado.comidas.filter(x => x.id !== id);
  guardarComidas(estado.comidas);
  reanalizar();
  refrescar();
}

// MARK: Añadir comida

function valorLocal(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const ICONO_CAMARA = '<svg class="icono" viewBox="0 0 28 24"><path d="M3 8.5A2.5 2.5 0 0 1 5.5 6H9l1.6-2.4h6.8L19 6h3.5A2.5 2.5 0 0 1 25 8.5v10a2.5 2.5 0 0 1-2.5 2.5h-17A2.5 2.5 0 0 1 3 18.5z"/><circle cx="14" cy="13.5" r="4"/><circle cx="21" cy="9.5" r=".5"/></svg>';
const ICONO_FOTOTECA = '<svg class="icono" viewBox="0 0 28 24"><rect x="3" y="7" width="18" height="14" rx="2.5"/><path d="M7 3.5h15.5A2.5 2.5 0 0 1 25 6v11"/><path d="M3.5 18.5l5-5 3.5 3.5 3-3 5.5 5.5"/><circle cx="9" cy="11" r="1.3"/></svg>';
const ICONO_CODIGO = '<svg class="icono" viewBox="0 0 28 24"><path d="M4 7.5V4.5A1.5 1.5 0 0 1 5.5 3H8M20 3h2.5A1.5 1.5 0 0 1 24 4.5v3M24 16.5v3a1.5 1.5 0 0 1-1.5 1.5H20M8 21H5.5A1.5 1.5 0 0 1 4 19.5v-3M9 8v8M11.5 8v8M13.5 8v8M16 8v8M19 8v8"/></svg>';

function abrirAnadir() {
  const n = { foto: null, producto: null, fuente: '', ocupado: false, pararEscaner: null };
  estado.modal = true;
  const ahora = valorLocal(Date.now());
  capaModal.innerHTML = `<div class="hoja nativa">
    <div class="hoja-barra">
      <button class="cristal" data-m="cancelar">Cancelar</button>
      <b>Nueva comida</b>
      <button class="cristal fuerte" data-m="guardar" disabled>Guardar</button>
    </div>
    <div class="hoja-cuerpo">
      <div class="seccion">Qué es</div>
      <div class="grupo">
        <input id="n-nombre" placeholder="Nombre (por ejemplo, tostada con aceite)" autocomplete="off">
        <div class="linea">Hora
          <span class="fila-der">
            <input id="n-dia" class="pastilla" type="date" value="${ahora.slice(0, 10)}">
            <input id="n-hora" class="pastilla" type="time" value="${ahora.slice(11)}">
          </span>
        </div>
      </div>

      <div class="seccion">Foto</div>
      <div class="grupo">
        <img id="n-vista" class="vista-foto" hidden alt="">
        <div class="dos">
          <label class="accion">${ICONO_CAMARA}<span id="n-foto-txt">Hacer foto</span><input class="n-archivo" type="file" accept="image/*" capture="environment" hidden></label>
          <label class="accion">${ICONO_FOTOTECA}<span>Fototeca</span><input class="n-archivo" type="file" accept="image/*" hidden></label>
        </div>
        <button class="accion" id="n-ia" hidden>✨ Estimar hidratos con IA</button>
      </div>

      <div class="seccion">Código de barras</div>
      <div class="grupo">
        <button class="accion" data-m="escanear">${ICONO_CODIGO}Escanear código</button>
        <div id="n-escaner" hidden><video id="n-video" playsinline muted autoplay></video><button class="enlace" data-m="parar">Cerrar escáner</button></div>
        <div class="linea"><input id="n-codigo" inputmode="numeric" placeholder="o escríbelo"><button class="enlace" data-m="buscar">Buscar</button></div>
        <div id="n-producto" class="nota suave" hidden></div>
        <label class="linea" id="n-gramos-fila" hidden>Gramos que vas a comer <input id="n-gramos" inputmode="decimal" class="corto"></label>
      </div>

      <div class="seccion">Hidratos estimados</div>
      <div class="grupo">
        <label class="linea"><input id="n-hc" inputmode="decimal" placeholder="g (opcional)"> g</label>
        <div id="n-fuente" class="nota suave"></div>
        <div id="n-mensaje" class="nota ambar"></div>
        <div class="nota suave">Es solo una referencia. Los hidratos y el bolo reales los tomo de lo que anotes en Nocturne.</div>
      </div>
    </div>
  </div>`;
  capaModal.hidden = false;

  const $ = id => document.getElementById(id);
  const mensaje = t => { $('n-mensaje').textContent = t; };
  const fuente = t => { n.fuente = t; $('n-fuente').textContent = t; };
  const guardarBtn = capaModal.querySelector('[data-m="guardar"]');
  const ocupado = si => { n.ocupado = si; $('n-ia').disabled = si; $('n-ia').classList.toggle('ocupado', si); };

  $('n-nombre').addEventListener('input', () => { guardarBtn.disabled = !$('n-nombre').value.trim(); });

  const elegirFoto = async ev => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try {
      n.foto = await reducirFoto(f);
      $('n-vista').src = URL.createObjectURL(n.foto);
      $('n-vista').hidden = false;
      $('n-foto-txt').textContent = 'Repetir foto';
      $('n-ia').hidden = false;
    } catch {
      mensaje('No he podido leer la foto.');
    }
  };
  capaModal.querySelectorAll('.n-archivo').forEach(i => i.addEventListener('change', elegirFoto));

  $('n-ia').addEventListener('click', async () => {
    if (!n.foto || n.ocupado) return;
    ocupado(true);
    mensaje('');
    try {
      const e = await estimarIA(n.foto, $('n-nombre').value, cfg().claveIA);
      $('n-hc').value = String(red(e.hc));
      fuente(`IA (confianza ${e.confianza}): ${e.descripcion}`);
    } catch (e) {
      mensaje(e.message);
    } finally {
      ocupado(false);
    }
  });

  const recalcular = () => {
    const g = parseFloat($('n-gramos').value.replace(',', '.'));
    if (!n.producto || !(g > 0)) return;
    $('n-hc').value = String(red(n.producto.hc100g * g / 100));
    fuente(`Código de barras: ${red(g)} g × ${red(n.producto.hc100g)} g/100 g`);
  };
  $('n-gramos').addEventListener('input', recalcular);

  const buscar = async () => {
    const codigo = $('n-codigo').value.trim();
    if (!codigo) return;
    mensaje('');
    try {
      const p = await buscarProducto(codigo);
      if (!p) { mensaje('No he encontrado ese código en Open Food Facts. Puedes poner los hidratos a mano.'); return; }
      n.producto = p;
      if (!$('n-nombre').value.trim()) { $('n-nombre').value = p.nombre; guardarBtn.disabled = false; }
      $('n-producto').textContent = `${p.nombre} · ${red(p.hc100g)} g de hidratos por 100 g`;
      $('n-producto').hidden = false;
      $('n-gramos-fila').hidden = false;
      $('n-gramos').value = String(red(p.racionGramos || 100));
      recalcular();
    } catch (e) {
      mensaje('No he podido consultar el código: ' + e.message);
    }
  };

  const pararEscaner = () => {
    if (n.pararEscaner) { n.pararEscaner(); n.pararEscaner = null; }
    $('n-escaner').hidden = true;
  };

  const cerrar = () => {
    pararEscaner();
    estado.modal = false;
    capaModal.hidden = true;
    capaModal.innerHTML = '';
  };

  capaModal.onclick = async ev => {
    const b = ev.target.closest('[data-m]');
    if (!b) return;
    const a = b.dataset.m;
    if (a === 'cancelar') cerrar();
    else if (a === 'buscar') buscar();
    else if (a === 'parar') pararEscaner();
    else if (a === 'escanear') {
      pararEscaner();
      $('n-escaner').hidden = false;
      mensaje('');
      n.pararEscaner = await iniciarEscaner($('n-video'), leido => {
        pararEscaner();
        $('n-codigo').value = leido;
        buscar();
      }, err => { pararEscaner(); mensaje(err); });
    } else if (a === 'guardar') {
      const nombre = $('n-nombre').value.trim();
      if (!nombre) return;
      const fecha = new Date(`${$('n-dia').value}T${$('n-hora').value || '00:00'}`).getTime();
      const hc = parseFloat($('n-hc').value.replace(',', '.'));
      const c = {
        id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2),
        fecha: isNaN(fecha) ? Date.now() : fecha,
        nombre,
        foto: false,
        codigo: $('n-codigo').value.trim() || null,
        hcEstimados: isNaN(hc) ? null : hc,
        fuenteEstimacion: n.fuente || null,
      };
      if (n.foto) {
        try { await fotos.guardar(c.id, n.foto); c.foto = true; } catch { /* sin foto */ }
      }
      estado.comidas.push(c);
      estado.comidas.sort((x, y) => y.fecha - x.fecha);
      guardarComidas(estado.comidas);
      reanalizar();
      cerrar();
      refrescar();
    }
  };
}

// MARK: Qué como

function pintarQueComo() {
  const f = estado.franjaQueComo;
  const lista = alimentos(estado.analisis, f);
  const p = perfil(estado.analisis, f);
  const segmentos = FRANJAS.map(x =>
    `<button class="${x === f ? 'activa' : ''}" data-accion="franja" data-valor="${x}">${NOMBRE_FRANJA[x]}</button>`).join('');
  const filas = lista.map(a => {
    const color = a.subidaMedia < 30 ? C.verde : a.subidaMedia < 60 ? C.ambar : C.rojo;
    const frecuente = a.tardiasAltas > 0 && a.tardiasAltas / a.veces >= 0.4;
    const vez = a.veces === 1 ? 'vez' : 'veces';
    const tardio = a.tardiasAltas === 0
      ? 'A partir de los 90 min no pasó de 180 en ninguna ocasión'
      : `A partir de los 90 min pasó de 180 en ${a.tardiasAltas} de ${a.veces} ${vez}` + (frecuente ? ' · suele necesitar paseo' : '');
    return `<div class="tarjeta">
      <div class="fila base">
        <i class="punto" style="background:${color}"></i>
        <span class="titulo-comida">${esc(a.nombre)}</span>
        <span class="espacio"></span>
        <span class="serif mediano" style="color:${color}">+${red(a.subidaMedia)}</span>
      </div>
      <div class="nota suave">Pico medio ${red(a.picoMedio)} mg/dL · ~${red(a.carbsMedios)} g · a los ${red(a.minutosAlPico)} min · ${a.veces} ${vez}</div>
      <div class="nota ${frecuente ? 'ambar' : 'suave'}">${tardio}</div>
      <button class="enlace violeta" data-accion="probar" data-clave="${esc(a.clave)}">✨ Probar en el gemelo digital</button>
    </div>`;
  }).join('');
  vista.innerHTML = `
    <header class="cabecera"><h1>Qué como</h1></header>
    <p class="suave">Lo que has comido antes y cuánto te ha subido de media la glucosa, según la hora.</p>
    <div class="segmentado">${segmentos}</div>
    ${franjaDe(Date.now()) === f ? `<div class="mono verde">AHORA ES HORA DE ${NOMBRE_FRANJA[f].toUpperCase()}</div>` : ''}
    ${p.n > 0 ? `<div class="tarjeta">
      <div class="serif grande">+${red(p.subidaMedia)} mg/dL</div>
      <div class="nota suave">subida media en ${NOMBRE_FRANJA[f].toLowerCase()} · ${p.n} comidas analizadas · pico a los ${red(p.minAlPico)} min</div>
    </div>` : ''}
    ${lista.length ? `<div class="mono diminuto suave">DE LA QUE MENOS SUBE A LA QUE MÁS</div>${filas}` : `<div class="tarjeta">
      <h2>Todavía no hay comidas con nombre en esta franja</h2>
      <p class="suave">Anota cada comida en la pestaña Diario (nombre y foto o código de barras) a la hora en que la tomas. Yo cojo los hidratos y el bolo de Nocturne por la hora. Solo cuento comidas con 5 g o más, con datos del sensor las 3 horas siguientes y ninguna otra comida pegada.</p>
    </div>`}
    <p class="pie">Información orientativa. No sustituye el consejo médico.</p>`;
}

// MARK: Ajustes

function pintarAjustes() {
  const c = cfg();
  const permiso = 'Notification' in window ? Notification.permission : 'no';
  vista.innerHTML = `
    <header class="cabecera"><h1>Ajustes</h1></header>
    ${avisoInstalar()}
    <div class="seccion">NOCTURNE</div>
    <div class="grupo">
      <input data-ajuste="url" value="${esc(c.url)}" placeholder="Dirección" autocapitalize="off" autocorrect="off" inputmode="url">
      <input data-ajuste="token" type="password" value="${esc(c.token)}" placeholder="Token de acceso (opcional)" autocapitalize="off" autocorrect="off">
      <input data-ajuste="secreto" type="password" value="${esc(c.secreto)}" placeholder="API secret (opcional)" autocapitalize="off" autocorrect="off">
      <button class="accion" data-accion="probar-conexion">Probar conexión</button>
      <div id="a-mensaje" class="nota suave"></div>
    </div>

    <div class="seccion">ESTIMAR HIDRATOS CON IA</div>
    <div class="grupo">
      <input data-ajuste="claveIA" type="password" value="${esc(c.claveIA)}" placeholder="Clave API de Anthropic" autocapitalize="off" autocorrect="off">
      <div class="nota suave">Se usa solo cuando pulsas «Estimar con IA» en una foto. La foto se envía a Anthropic para estimarla y la clave se guarda en este iPhone. Cada estimación cuesta una fracción de céntimo.</div>
    </div>

    <div class="seccion">AVISOS</div>
    <div class="grupo">
      <label class="linea">Avisarme de subidas y bajadas <input type="checkbox" class="interruptor" data-ajuste="avisos" ${c.avisos ? 'checked' : ''}></label>
      <div class="nota suave">${permiso === 'no'
        ? 'Los avisos solo funcionan con la app instalada en la pantalla de inicio.'
        : permiso === 'denied'
          ? 'Los avisos están bloqueados. Actívalos en Ajustes del iPhone > Notificaciones > Relato.'
          : 'Los avisos salen mientras la app está abierta.'}</div>
    </div>

    <div class="seccion">DIARIO</div>
    <div class="grupo">
      <button class="accion" data-accion="exportar">Guardar copia del diario</button>
      <label class="accion">Recuperar una copia<input id="a-importar" type="file" accept="application/json,.json" hidden></label>
      <div class="nota suave">La copia incluye las fotos. Guárdala en Archivos o iCloud Drive. También acepta el archivo comidas.json de la app anterior (sin fotos).</div>
      <div id="a-diario" class="nota verde"></div>
    </div>

    <div class="grupo">
      <button class="accion" data-accion="recargar-todo">Volver a leer todos los datos</button>
    </div>

    <div class="seccion">AVISO IMPORTANTE</div>
    <div class="grupo"><div class="nota suave">La previsión es una estimación sencilla basada en tu propia historia. Es información orientativa y no sustituye el consejo médico. No uses esta app para calcular dosis de insulina ni para tomar decisiones de tratamiento.</div></div>`;

  vista.querySelectorAll('[data-ajuste]').forEach(el => {
    el.addEventListener('change', async () => {
      const clave = el.dataset.ajuste;
      if (el.type === 'checkbox') {
        ajustes.set(clave, el.checked);
        if (clave === 'avisos' && el.checked && 'Notification' in window && Notification.permission === 'default') {
          await Notification.requestPermission();
          pintarAjustes();
        }
      } else {
        ajustes.set(clave, el.value.trim());
      }
    });
  });
  document.getElementById('a-importar').addEventListener('change', importarDiario);
}

async function probarConexion() {
  vista.querySelectorAll('[data-ajuste]').forEach(el => { if (el.type !== 'checkbox') ajustes.set(el.dataset.ajuste, el.value.trim()); });
  const m = document.getElementById('a-mensaje');
  m.textContent = 'Probando…';
  const c = cfg();
  try {
    const l = await new ClienteNocturne(c.url, c.token, c.secreto).lecturas(5);
    m.textContent = `Conexión correcta. Última lectura: ${red(l[l.length - 1].v)} mg/dL.`;
    cargar(true);
  } catch (e) {
    m.textContent = e.message;
  }
}

async function exportarDiario() {
  const salida = [];
  for (const c of estado.comidas) {
    const x = { ...c };
    if (c.foto) {
      const b = await fotos.leer(c.id).catch(() => null);
      x.fotoBase64 = b ? await blobABase64(b) : null;
    }
    salida.push(x);
  }
  const fecha = new Date().toISOString().slice(0, 10);
  const archivo = new File([JSON.stringify({ app: 'Relato', version: 1, comidas: salida })], `Relato diario ${fecha}.json`, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [archivo] })) {
    try { await navigator.share({ files: [archivo], title: 'Copia del diario de Relato' }); } catch { /* cancelado */ }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(archivo);
  a.download = archivo.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importarDiario(ev) {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const aviso = document.getElementById('a-diario');
  try {
    const datos = JSON.parse(await f.text());
    const lista = Array.isArray(datos) ? datos : datos.comidas;
    if (!Array.isArray(lista)) throw new Error();
    const existentes = new Set(estado.comidas.map(c => c.id));
    let n = 0;
    for (const x of lista) {
      const fecha = typeof x.fecha === 'number' ? x.fecha : Date.parse(x.fecha);
      if (!x.nombre || isNaN(fecha)) continue;
      const id = String(x.id || `${fecha}-${n}`);
      if (existentes.has(id)) continue;
      const c = {
        id, fecha, nombre: String(x.nombre), foto: false,
        codigo: x.codigo || null,
        hcEstimados: typeof x.hcEstimados === 'number' ? x.hcEstimados : null,
        fuenteEstimacion: x.fuenteEstimacion || null,
      };
      if (x.fotoBase64) {
        try { await fotos.guardar(id, await base64ABlob(x.fotoBase64)); c.foto = true; } catch { /* sin foto */ }
      }
      estado.comidas.push(c);
      existentes.add(id);
      n++;
    }
    estado.comidas.sort((a, b) => b.fecha - a.fecha);
    guardarComidas(estado.comidas);
    reanalizar();
    aviso.textContent = n ? `Recuperadas ${n} comidas.` : 'No había comidas nuevas en esa copia.';
  } catch {
    aviso.textContent = 'Ese archivo no es una copia del diario válida.';
  }
  ev.target.value = '';
}

// MARK: Eventos

vista.addEventListener('click', ev => {
  const b = ev.target.closest('[data-accion]');
  if (!b) return;
  const a = b.dataset.accion;
  if (a === 'recargar' || a === 'recargar-todo') {
    cargar(true);
    if (a === 'recargar-todo') { estado.pestana = 'hoy'; refrescar(); }
  } else if (a === 'horizonte') {
    estado.horizonte = Number(b.dataset.valor);
    refrescar();
  } else if (a === 'escenario') {
    const o = opciones()[Number(b.dataset.i)];
    estado.escenario = mismoEscenario(estado.escenario, o) ? null : o;
    refrescar();
  } else if (a === 'anadir') {
    abrirAnadir();
  } else if (a === 'borrar') {
    borrarComida(b.dataset.id);
  } else if (a === 'franja') {
    estado.franjaQueComo = b.dataset.valor;
    refrescar();
  } else if (a === 'probar') {
    const al = alimentos(estado.analisis, estado.franjaQueComo).find(x => x.clave === b.dataset.clave);
    if (al) {
      estado.escenario = { tipo: 'alimento', nombre: al.nombre, subida: al.subidaMedia, minPico: al.minutosAlPico };
      estado.horizonte = 180;
      estado.pestana = 'hoy';
      refrescar();
      window.scrollTo(0, 0);
    }
  } else if (a === 'probar-conexion') {
    probarConexion();
  } else if (a === 'exportar') {
    exportarDiario();
  }
});

document.getElementById('pestanas').addEventListener('click', ev => {
  const b = ev.target.closest('[data-pestana]');
  if (!b) return;
  estado.pestana = b.dataset.pestana;
  refrescar();
  window.scrollTo(0, 0);
});

let ticks = 0;
setInterval(() => {
  estado.reloj = Date.now();
  ticks++;
  if (ticks % 5 === 0) cargar(false);
  else if (estado.pestana === 'hoy' && !estado.modal) pintarHoy();
}, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    estado.reloj = Date.now();
    cargar(false);
  }
});

let anchoPrevio = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth !== anchoPrevio && estado.pestana === 'hoy' && !estado.modal) {
    anchoPrevio = window.innerWidth;
    pintarHoy();
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

refrescar();
cargar(true);
