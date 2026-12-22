'use strict';

(() => {
  const CLAVE_USUARIO = 'ferreteria-demo-user';
  const MAX_SEGUNDOS = 60;
  const MAX_BYTES = 15 * 1024 * 1024; // mismo límite que el servidor
  const INTERVALO_NOVEDADES = 8000;
  const PLACEHOLDER = 'Escribe tu mensaje';
  const NOTA_INICIAL =
    'Escribe tu consulta, envía una foto o una nota de voz. Ejemplos: «¿Tienen cinta métrica?», «Quiero 3 bolsas de cemento y 2 brochas», «¿Atienden los domingos?»';

  const $ = (id) => document.getElementById(id);
  const ui = {
    mensajes: $('mensajes'),
    formulario: $('formulario'),
    texto: $('texto'),
    enviar: $('enviar'),
    adjuntar: $('adjuntar'),
    archivo: $('archivo'),
    microfono: $('microfono'),
    detener: $('detener'),
    grabando: $('grabando'),
    segundos: $('segundos'),
    previa: $('previa'),
    previaImg: $('previa-img'),
    previaNombre: $('previa-nombre'),
    quitarImagen: $('quitar-imagen'),
    aviso: $('aviso'),
    nueva: $('nueva'),
    verHerramientas: $('ver-herramientas'),
  };

  let usuario = leerUsuario();
  let sesion = 0; // cambia con "Nueva conversación" para descartar respuestas antiguas
  let inicioSesion = Date.now();
  let desfaseServidor = 0; // hora del servidor menos hora del navegador
  let ultimoId = 0;
  let consultando = false;
  let ocupado = false;
  let peticion = null;
  let imagen = null; // { archivo, url }
  let grabacion = null; // { grabador, flujo, reloj, descartar }
  let pidiendoMicrofono = false;
  let urls = [];

  /* ---------- Utilidades ---------- */

  function crearUsuario() {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const id = `web-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    try {
      localStorage.setItem(CLAVE_USUARIO, id);
    } catch {
      // Sin almacenamiento disponible: el identificador dura lo que dure la página.
    }
    return id;
  }

  function leerUsuario() {
    try {
      return localStorage.getItem(CLAVE_USUARIO) || crearUsuario();
    } catch {
      return crearUsuario();
    }
  }

  /** Crea un elemento; el texto siempre va por textContent (nunca HTML). */
  function el(etiqueta, atributos = {}, ...hijos) {
    const nodo = document.createElement(etiqueta);
    for (const [nombre, valor] of Object.entries(atributos)) {
      if (nombre === 'class') nodo.className = valor;
      else nodo.setAttribute(nombre, valor);
    }
    nodo.append(...hijos.filter((h) => h !== null && h !== undefined && h !== ''));
    return nodo;
  }

  const soles = (n) => `S/ ${Number(n ?? 0).toFixed(2)}`;
  const rutaProducto = (archivo) => `/static/products/${encodeURIComponent(archivo)}`;

  function urlTemporal(blob) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }

  function mostrarAviso(texto) {
    ui.aviso.textContent = texto;
    ui.aviso.hidden = !texto;
  }

  function alFinal() {
    ui.mensajes.scrollTop = ui.mensajes.scrollHeight;
  }

  /** Si la respuesta es más alta que la vista, se muestra desde su inicio. */
  function mostrarMensaje(nodo) {
    ui.mensajes.append(nodo);
    if (nodo.offsetHeight > ui.mensajes.clientHeight) {
      ui.mensajes.scrollTop += nodo.getBoundingClientRect().top - ui.mensajes.getBoundingClientRect().top - 8;
    } else {
      alFinal();
    }
  }

  function actualizarControles() {
    const bloqueado = ocupado || Boolean(grabacion) || pidiendoMicrofono;
    ui.enviar.disabled = bloqueado;
    ui.adjuntar.disabled = bloqueado;
    ui.microfono.disabled = bloqueado;
  }

  /* ---------- Mensajes ---------- */

  function burbujaCliente({ texto, urlImagen, urlAudio }) {
    const burbuja = el('div', { class: 'burbuja' });
    if (urlImagen) {
      const miniatura = el('img', { class: 'miniatura', src: urlImagen, alt: 'Imagen enviada' });
      miniatura.addEventListener('load', alFinal);
      burbuja.append(miniatura);
    }
    if (urlAudio) burbuja.append(el('audio', { controls: '', src: urlAudio, 'aria-label': 'Tu nota de voz' }));
    if (texto) burbuja.append(el('p', {}, texto));
    mostrarMensaje(el('div', { class: 'mensaje cliente' }, el('span', { class: 'solo-lector' }, 'Tú:'), burbuja));
    alFinal();
  }

  function burbujaError(texto) {
    mostrarMensaje(el('div', { class: 'mensaje error' }, el('div', { class: 'burbuja' }, el('p', {}, texto))));
  }

  function respuestaBot(datos) {
    const respuesta = datos.reply ?? {};
    const mensaje = el('div', { class: 'mensaje bot' }, el('span', { class: 'solo-lector' }, 'Asistente:'));

    if (respuesta.text || respuesta.audio) {
      const burbuja = el('div', { class: 'burbuja' });
      if (respuesta.text) burbuja.append(el('p', {}, respuesta.text));
      if (respuesta.audio?.url) {
        burbuja.append(el('audio', { controls: '', preload: 'metadata', src: respuesta.audio.url, 'aria-label': 'Respuesta de voz' }));
      }
      mensaje.append(burbuja);
    }

    for (const componente of respuesta.components ?? []) {
      try {
        const nodo = DIBUJANTES.get(componente?.type)?.(componente);
        if (!nodo) continue;
        if (['product_carousel', 'receipt'].includes(componente.type)) mensaje.classList.add('ancho');
        mensaje.append(nodo);
      } catch (error) {
        console.warn('No se pudo dibujar un componente', componente?.type, error);
      }
    }

    const herramientas = datos.tools_used?.length ? datos.tools_used.join(', ') : '—';
    mensaje.append(el('p', { class: 'herramientas' }, `Herramientas: ${herramientas}`));
    mostrarMensaje(mensaje);
  }

  /* ---------- Componentes ---------- */

  function botonPayload(etiqueta, payload, clase = '', alUsar) {
    const boton = el('button', { type: 'button', class: `boton ${clase}`.trim() }, etiqueta);
    boton.addEventListener('click', () => {
      if (ocupado || grabacion || pidiendoMicrofono) return;
      const deshacer = alUsar?.();
      enviarTurno({ payload, visible: { texto: etiqueta } }).then((correcto) => {
        if (!correcto) deshacer?.();
      });
    });
    return boton;
  }

  function fotoProducto(producto) {
    if (!producto.imageFile) return null;
    return el('img', { src: rutaProducto(producto.imageFile), alt: producto.name ?? 'Producto', loading: 'lazy' });
  }

  function datosProducto(producto) {
    const unidad = producto.unitLabel ? ` por ${producto.unitLabel}` : '';
    return [
      el('h2', {}, producto.name ?? ''),
      el('p', { class: 'precio', title: `Precio${unidad}` }, soles(producto.price)),
      el('p', { class: 'stock' }, producto.stock > 0 ? `Stock: ${producto.stock}` : 'Stock: 0 (agotado)'),
      producto.description ? el('p', { class: 'descripcion' }, producto.description) : null,
    ];
  }

  const botonAgregar = (producto) =>
    producto.stock > 0 ? botonPayload('Agregar al pedido', `ADD_TO_ORDER:${producto.id}`, 'primario') : null;

  function carrusel({ products = [] }) {
    if (!products.length) return null;
    const lista = el('div', { class: 'carrusel', role: 'group', 'aria-label': 'Productos', tabindex: '0' });
    for (const producto of products) {
      const botones = el(
        'div',
        { class: 'botones' },
        botonAgregar(producto),
        botonPayload('Ver foto', `PRODUCT_PHOTO:${producto.id}`),
      );
      lista.append(
        el(
          'article',
          { class: 'tarjeta' },
          fotoProducto(producto),
          el('div', { class: 'cuerpo' }, ...datosProducto(producto), botones),
        ),
      );
    }
    return lista;
  }

  function fichaProducto({ product }) {
    if (!product) return null;
    const foto = fotoProducto(product);
    foto?.addEventListener('load', alFinal);
    const agregar = botonAgregar(product);
    return el(
      'article',
      { class: 'tarjeta media' },
      foto,
      el(
        'div',
        { class: 'cuerpo' },
        ...datosProducto(product),
        agregar ? el('div', { class: 'botones' }, agregar) : null,
        el('p', { class: 'pie-imagen' }, 'Imagen referencial'),
      ),
    );
  }

  function confirmacion({ draftId, total }) {
    const botones = el('div', { class: 'botones' });
    const bloquear = () => {
      const todos = botones.querySelectorAll('button');
      todos.forEach((b) => (b.disabled = true));
      // Si la petición falla, se reactivan para poder reintentar.
      return () => todos.forEach((b) => (b.disabled = false));
    };
    botones.append(
      botonPayload('✅ Confirmar', `CONFIRM_ORDER:${draftId}`, 'primario', bloquear),
      botonPayload('✏️ Modificar', `MODIFY_ORDER:${draftId}`, '', bloquear),
      botonPayload('❌ Cancelar', `CANCEL_ORDER:${draftId}`, '', bloquear),
    );
    return el('div', { class: 'tarjeta confirmacion' }, el('p', {}, `¿Confirmas tu pedido por ${soles(total)}?`), botones);
  }

  function recibo({ order }) {
    if (!order) return null;
    const cabecera = el('tr', {}, ...['Producto', 'Cant.', 'P. unit.', 'Subtotal'].map((t) => el('th', { scope: 'col' }, t)));
    const filas = (order.items ?? []).map((item) =>
      el(
        'tr',
        {},
        el('td', {}, item.productName ?? ''),
        el('td', {}, String(item.quantity)),
        el('td', {}, soles(item.unitPrice)),
        el('td', {}, soles(item.subtotal)),
      ),
    );
    const fecha = new Date(order.createdAt);
    const datos = [
      ['Cliente', order.customerName],
      ['Celular', order.phone],
      ['Entrega', order.deliveryAddress],
      ['Estado', order.status],
      ['Fecha', Number.isNaN(fecha.getTime()) ? null : fecha.toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })],
    ];
    const lista = el('dl');
    for (const [nombre, valor] of datos) {
      if (valor) lista.append(el('dt', {}, nombre), el('dd', {}, String(valor)));
    }
    return el(
      'section',
      { class: 'tarjeta recibo', 'aria-label': `Recibo ${order.code}` },
      el('h2', {}, `Pedido ${order.code}`),
      el('div', { class: 'tabla' }, el('table', {}, el('thead', {}, cabecera), el('tbody', {}, ...filas))),
      el('p', { class: 'total' }, `Total: ${soles(order.total)}`),
      lista,
    );
  }

  function compartirCelular() {
    const chip = el('button', { type: 'button', class: 'boton' }, '📱 Compartir mi celular');
    chip.addEventListener('click', () => {
      ui.texto.placeholder = 'Escribe tu número de celular (9 dígitos)';
      ui.texto.focus();
    });
    return chip;
  }

  function comprobante({ relativeUrl, caption }) {
    if (!relativeUrl) return null;
    const foto = el('img', { src: relativeUrl, alt: caption || 'Imagen enviada por el asistente' });
    foto.addEventListener('load', alFinal);
    return el(
      'figure',
      { class: 'tarjeta comprobante' },
      el('a', { href: relativeUrl, target: '_blank', rel: 'noopener', title: 'Abrir en una pestaña nueva' }, foto),
      caption ? el('figcaption', {}, caption) : null,
    );
  }

  const DIBUJANTES = new Map([
    ['product_carousel', carrusel],
    ['product_media', fichaProducto],
    ['order_confirmation', confirmacion],
    ['receipt', recibo],
    ['share_phone', compartirCelular],
    ['image', comprobante],
  ]);

  /* ---------- Envío ---------- */

  /** Envía un turno al servidor. Devuelve true si hubo respuesta correcta. */
  async function enviarTurno({ mensaje = '', payload, archivo, visible }) {
    if (ocupado) return false;
    const miSesion = sesion;
    ocupado = true;
    peticion = new AbortController();
    actualizarControles();
    mostrarAviso('');
    burbujaCliente(visible);
    const indicador = el('div', { class: 'escribiendo' }, 'escribiendo…');
    ui.mensajes.append(indicador);
    alFinal();

    let opciones;
    if (archivo) {
      const formulario = new FormData();
      formulario.append('user_id', usuario);
      formulario.append('message', mensaje);
      formulario.append(archivo.campo, archivo.blob, archivo.nombre);
      opciones = { body: formulario };
    } else {
      opciones = {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: usuario, message: mensaje, ...(payload ? { payload } : {}) }),
      };
    }

    try {
      const respuesta = await fetch('chat', { method: 'POST', signal: peticion.signal, ...opciones });
      const datos = await respuesta.json().catch(() => null);
      if (miSesion !== sesion) return false;
      indicador.remove();
      if (!respuesta.ok || !datos?.reply) {
        const porDefecto =
          respuesta.status === 429
            ? 'Enviaste demasiados mensajes. Espera un momento e inténtalo de nuevo.'
            : `No se pudo procesar el mensaje (error ${respuesta.status}).`;
        burbujaError(datos?.error?.message || porDefecto);
        return false;
      }
      respuestaBot(datos);
      return true;
    } catch (error) {
      if (miSesion === sesion) {
        indicador.remove();
        burbujaError('No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.');
        console.warn(error);
      }
      return false;
    } finally {
      if (miSesion === sesion) {
        ocupado = false;
        peticion = null;
        actualizarControles();
      }
    }
  }

  function enviarFormulario() {
    if (ocupado || grabacion || pidiendoMicrofono) return;
    const mensaje = ui.texto.value.trim();
    if (!mensaje && !imagen) return;

    const turno = { mensaje, visible: { texto: mensaje } };
    if (imagen) {
      turno.archivo = { campo: 'image', blob: imagen.archivo, nombre: imagen.archivo.name || 'imagen' };
      turno.visible.urlImagen = imagen.url;
    }
    ui.texto.value = '';
    ui.texto.placeholder = PLACEHOLDER;
    ajustarAltura();
    quitarImagen();
    enviarTurno(turno);
  }

  /* ---------- Imagen adjunta ---------- */

  function quitarImagen() {
    imagen = null; // la URL se conserva: la burbuja enviada la sigue usando
    ui.archivo.value = '';
    ui.previa.hidden = true;
    ui.previaImg.removeAttribute('src');
  }

  function elegirImagen() {
    const archivo = ui.archivo.files?.[0];
    if (!archivo) return;
    if (!archivo.type.startsWith('image/')) {
      quitarImagen();
      mostrarAviso('El archivo elegido no es una imagen.');
      return;
    }
    if (archivo.size > MAX_BYTES) {
      quitarImagen();
      mostrarAviso('La imagen supera el máximo de 15 MB.');
      return;
    }
    mostrarAviso('');
    imagen = { archivo, url: urlTemporal(archivo) };
    ui.previaImg.src = imagen.url;
    ui.previaNombre.textContent = archivo.name;
    ui.previa.hidden = false;
    ui.texto.focus();
  }

  /* ---------- Nota de voz ---------- */

  async function iniciarGrabacion() {
    if (ocupado || grabacion || pidiendoMicrofono) return;
    mostrarAviso('');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      mostrarAviso('Este navegador no permite grabar audio aquí. Abre la página por HTTPS o desde localhost.');
      return;
    }

    const miSesion = sesion;
    let flujo;
    pidiendoMicrofono = true;
    actualizarControles();
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (miSesion !== sesion) {
        flujo.getTracks().forEach((pista) => pista.stop());
        return;
      }
      const tipo = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
      const grabador = new MediaRecorder(flujo, tipo ? { mimeType: tipo } : undefined);
      const actual = { grabador, flujo, reloj: null, descartar: false };
      const trozos = [];
      grabador.addEventListener('dataavailable', (e) => {
        if (e.data.size) trozos.push(e.data);
      });
      grabador.addEventListener('stop', () => terminarGrabacion(actual, trozos));
      grabador.start();
      grabacion = actual;

      const inicio = Date.now();
      ui.segundos.textContent = '0 s';
      ui.grabando.hidden = false;
      actual.reloj = setInterval(() => {
        const segundos = Math.floor((Date.now() - inicio) / 1000);
        ui.segundos.textContent = `${Math.min(segundos, MAX_SEGUNDOS)} s`;
        if (segundos >= MAX_SEGUNDOS) detenerGrabacion();
      }, 250);
      ui.detener.focus();
    } catch (error) {
      flujo?.getTracks().forEach((pista) => pista.stop());
      const mensajes = {
        NotAllowedError: 'No diste permiso para usar el micrófono. Actívalo en los permisos del navegador y vuelve a intentarlo.',
        SecurityError: 'El navegador bloqueó el acceso al micrófono.',
        NotFoundError: 'No se encontró ningún micrófono.',
      };
      mostrarAviso(mensajes[error.name] ?? 'No se pudo iniciar la grabación.');
      console.warn(error);
    } finally {
      pidiendoMicrofono = false;
      actualizarControles();
    }
  }

  function detenerGrabacion() {
    if (grabacion && grabacion.grabador.state !== 'inactive') grabacion.grabador.stop();
  }

  function terminarGrabacion(actual, trozos) {
    clearInterval(actual.reloj);
    actual.flujo.getTracks().forEach((pista) => pista.stop());
    if (grabacion === actual) {
      grabacion = null;
      ui.grabando.hidden = true;
      actualizarControles();
    }
    if (actual.descartar) return;

    const tipo = actual.grabador.mimeType || trozos[0]?.type || 'audio/webm';
    const blob = new Blob(trozos, { type: tipo });
    if (!blob.size) {
      mostrarAviso('No se grabó audio. Inténtalo de nuevo.');
      return;
    }
    const extension = tipo.includes('mp4') ? 'm4a' : tipo.includes('ogg') ? 'ogg' : 'webm';
    enviarTurno({
      archivo: { campo: 'audio', blob, nombre: `nota-de-voz.${extension}` },
      visible: { urlAudio: urlTemporal(blob) },
    });
  }

  /* ---------- Mensajes del equipo ---------- */

  async function consultarNovedades() {
    if (consultando) return;
    consultando = true;
    const miSesion = sesion;
    try {
      const parametros = new URLSearchParams({ user_id: usuario, after_id: String(ultimoId) });
      const respuesta = await fetch(`updates?${parametros}`, { cache: 'no-store' });
      if (!respuesta.ok) return;
      // Corrige diferencias entre el reloj del navegador y el del servidor.
      const horaServidor = Date.parse(respuesta.headers.get('Date') ?? '');
      if (!Number.isNaN(horaServidor)) desfaseServidor = horaServidor - Date.now();
      const { data = [] } = await respuesta.json();
      if (miSesion !== sesion) return;
      for (const novedad of data) {
        if (novedad.id <= ultimoId) continue;
        ultimoId = novedad.id;
        // Margen de 2 s: la cabecera Date no tiene milisegundos.
        if (Date.parse(novedad.createdAt) < inicioSesion + desfaseServidor - 2000) continue;
        mostrarMensaje(
          el(
            'div',
            { class: 'mensaje bot' },
            el('div', { class: 'burbuja' }, el('span', { class: 'etiqueta' }, 'Mensaje del equipo'), el('p', {}, novedad.text ?? '')),
          ),
        );
      }
    } catch {
      // Sin conexión: se reintenta en el siguiente ciclo.
    } finally {
      consultando = false;
    }
  }

  /* ---------- Inicio y eventos ---------- */

  function reiniciarChat() {
    ui.mensajes.replaceChildren(el('p', { class: 'nota' }, NOTA_INICIAL));
  }

  function nuevaConversacion() {
    sesion += 1;
    peticion?.abort();
    peticion = null;
    ocupado = false;
    if (grabacion) {
      grabacion.descartar = true;
      detenerGrabacion();
      grabacion = null;
      ui.grabando.hidden = true;
    }
    quitarImagen();
    urls.forEach((url) => URL.revokeObjectURL(url));
    urls = [];
    usuario = crearUsuario();
    ultimoId = 0;
    inicioSesion = Date.now();
    ui.texto.value = '';
    ui.texto.placeholder = PLACEHOLDER;
    ajustarAltura();
    mostrarAviso('');
    reiniciarChat();
    actualizarControles();
    ui.texto.focus();
  }

  function ajustarAltura() {
    ui.texto.style.height = '';
    if (ui.texto.value) ui.texto.style.height = `${ui.texto.scrollHeight + 2}px`;
  }

  ui.formulario.addEventListener('submit', (e) => {
    e.preventDefault();
    enviarFormulario();
  });
  ui.texto.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      enviarFormulario();
    }
  });
  ui.texto.addEventListener('input', ajustarAltura);
  ui.adjuntar.addEventListener('click', () => ui.archivo.click());
  ui.archivo.addEventListener('change', elegirImagen);
  ui.quitarImagen.addEventListener('click', () => {
    quitarImagen();
    ui.texto.focus();
  });
  ui.microfono.addEventListener('click', iniciarGrabacion);
  ui.detener.addEventListener('click', detenerGrabacion);
  ui.nueva.addEventListener('click', nuevaConversacion);
  ui.verHerramientas.addEventListener('change', () => {
    ui.mensajes.classList.toggle('sin-herramientas', !ui.verHerramientas.checked);
  });

  reiniciarChat();
  ui.mensajes.classList.toggle('sin-herramientas', !ui.verHerramientas.checked);
  consultarNovedades();
  setInterval(consultarNovedades, INTERVALO_NOVEDADES);
})();
