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
4. Ejecutar `npm run messenger:setup`: suscribe la app a la página, configura "Empezar", bienvenida y menú persistente, y lista otras apps suscritas a la página.
5. Exponer la API por HTTPS: en desarrollo, `ngrok http 3000` (dominio fijo gratuito `*.ngrok-free.dev`); en producción, el dominio del servidor. Definir `PUBLIC_BASE_URL`, que se usa para las imágenes del carrusel.

**Modo de desarrollo:** solo las cuentas con rol en la app (administrador, desarrollador o probador) reciben respuestas del bot. Para atender al público hay que pasar la revisión de la app (permiso `pages_messaging`).
