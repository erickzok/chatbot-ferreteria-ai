# 5. Integración con Messenger (segunda etapa)

## 5.1 Qué se integró

- **Recepción:** webhook `GET/POST /webhooks/messenger`. Incluye verificación de la suscripción, validación de firma, respuesta inmediata, idempotencia por `mid`, cola por cliente y agrupación de mensajes seguidos.
- **Tipos de entrada:** texto, notas de voz y archivos de audio, imágenes, stickers ("👍"), botones (*postbacks*), respuestas rápidas y el celular compartido con la respuesta rápida nativa.
- **Envío (Send API, Graph API v27.0):**
  - texto partido en bloques de ≤ 2000 caracteres;
  - indicadores `mark_seen` / `typing_on`;
  - notas de voz y comprobantes como adjuntos subidos con la Attachment Upload API;
  - fotos de productos como adjuntos **reutilizables**, cuyo `attachment_id` se guarda en MySQL y se sube una sola vez.

## 5.2 Componentes nativos

| Componente | Plantilla de Messenger | Cuándo aparece |
|---|---|---|
| Carrusel de productos | `generic` (hasta 10 tarjetas, imagen, botones *Agregar al pedido* / *Ver foto*) | Cuando el agente decide mostrar varias opciones o el catálogo. |
| Foto de producto | `media` con botón *Agregar al pedido* | "Mándame foto del taladro". |
| Confirmación del pedido | `button` (*✅ Confirmar*, *✏️ Modificar*, *❌ Cancelar*) | Después de `preparar_pedido`. Los botones persisten en el chat. |
| Recibo | `receipt` (número de pedido, ítems, total, dirección, medio de pago) | Al registrar el pedido. |
| Compartir celular | Respuesta rápida `user_phone_number` | Al pedir el celular. |
| Menú persistente + "Empezar" | `messenger_profile` | Siempre (atajos: catálogo, mis pedidos, horario y pagos). |

**Regla del examen ("elegir opciones resta puntos"):** los componentes complementan la conversación y nunca la reemplazan. El bot no pide "elige 1 o 2"; todo lo que hace un botón también se puede escribir o decir por audio. Un botón se traduce a la misma intención en lenguaje natural que procesa el agente.

## 5.3 Configuración de Meta (reproducible)

1. En developers.facebook.com, crear la app con el caso de uso **"Interactúa con los clientes en Messenger from Meta"** y vincularla al portafolio empresarial.
2. En *Personalizar caso de uso → Configuración de la API de Messenger*:
   1. Conectar la página y generar el **token de acceso de la página** → `META_PAGE_ACCESS_TOKEN` (y su id → `META_PAGE_ID`).
   2. Configurar el webhook: URL de devolución `https://<dominio-público>/webhooks/messenger` y el **token de verificación** de `META_VERIFY_TOKEN`.
   3. Suscribir los campos `messages` y `messaging_postbacks` de la página.
3. En *Configuración de la app → Básica*: copiar la **clave secreta de la app** → `META_APP_SECRET`.
4. Ejecutar `npm run messenger:setup`: suscribe la app a la página y configura "Empezar", bienvenida y menú persistente. Listar otras apps suscritas a la página requiere el permiso `pages_manage_metadata`.
5. Exponer la API por HTTPS: en desarrollo, `ngrok http 3000` (dominio fijo gratuito `*.ngrok-free.dev`); en producción, el dominio del servidor. Definir `PUBLIC_BASE_URL`, que se usa para las imágenes del carrusel.

**Modo de desarrollo:** solo las cuentas con rol en la app (administrador, desarrollador o probador) reciben respuestas del bot. Para atender al público hay que pasar la revisión de la app (permiso `pages_messaging`).

## 5.4 Evidencias (Messenger real)

Conversación real con la página "Prueba ORTS", automatizada con Playwright sobre Messenger web:

| # | Qué se probó | Captura |
|---|---|---|
| 1 | Saludo exacto en el primer contacto y preguntas frecuentes | ![](evidencias/messenger-01-saludo-faq.png) |
| 2 | Carrusel nativo con fotos, precio, stock y botones | ![](evidencias/messenger-02-carrusel.png) |
| 3 | Pedido iniciado con el botón "Agregar al pedido": resumen exacto y botones de confirmación | ![](evidencias/messenger-03-pedido-resumen.png) |
| 4 | Confirmación con el botón nativo: pedido registrado + recibo | ![](evidencias/messenger-04-recibo.png) |
| 5 | Foto de una lista de compras manuscrita | ![](evidencias/messenger-05-imagen.png) |
| 6 | Nota de voz del cliente → respuesta con nota de voz + texto (stock en vivo) | ![](evidencias/messenger-06-audio.png) |
| 7 | Consulta sin información → frase exacta → respuesta del equipo enviada proactivamente | ![](evidencias/messenger-07-seguimiento.png) |

Notas de la prueba:

- **Otra app suscrita a la página.** La página tenía suscrita una app anterior cuyo webhook apuntaba al mismo dominio de ngrok (en `/v1/webhook/messenger`); por eso llegaban eventos con 404. Se desconectó esa app de la página para que solo responda este bot.
- **Agrupación de mensajes.** Messenger web envía el texto y la foto como mensajes separados. Si la foto tarda en subirse, pueden procesarse como dos turnos. La ventana de agrupación quedó en 2 s (`MESSAGE_DEBOUNCE_MS`).
- **Menú persistente.** Queda configurado vía API, pero Meta lo muestra solo en apps publicadas: en modo desarrollo no aparece en el chat. El botón "Empezar" solo se ve en conversaciones nuevas con la página.
