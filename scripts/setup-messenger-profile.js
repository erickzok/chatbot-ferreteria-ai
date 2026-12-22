// Configura la página de Facebook para el bot (idempotente). Uso: npm run messenger:setup
//  1. Suscribe la app a los eventos de la página (messages, messaging_postbacks).
//  2. Botón "Empezar" (GET_STARTED), texto de bienvenida y menú persistente (atajos opcionales, no reemplazan el chat libre).
//  3. Informa qué otras apps están suscritas a la página (si hay otro bot, responderían los dos).
import { env } from '../src/config/env.js';
import { BUSINESS } from '../src/config/business.js';
import { graphApi } from '../src/channels/messenger/graphApi.js';

if (!env.META_PAGE_ACCESS_TOKEN || !env.META_PAGE_ID) {
  console.error('Faltan META_PAGE_ACCESS_TOKEN y/o META_PAGE_ID en .env');
  process.exit(1);
}
const base = `https://graph.facebook.com/${env.META_GRAPH_VERSION}`;
const headers = { Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}` };

const sub = await fetch(`${base}/${env.META_PAGE_ID}/subscribed_apps?subscribed_fields=messages,messaging_postbacks`, { method: 'POST', headers }).then((r) => r.json());
console.log('Suscripción de la app a la página:', JSON.stringify(sub));

const apps = await fetch(`${base}/${env.META_PAGE_ID}/subscribed_apps`, { headers }).then((r) => r.json());
if (apps.error?.code === 200) {
  console.log('Apps suscritas a la página: no se pueden listar con este token (requiere pages_manage_metadata). Revísalas en el panel de cada app o en la configuración de la página.');
} else {
  console.log('Apps suscritas a la página:', JSON.stringify(apps.data?.map((a) => ({ id: a.id, nombre: a.name, campos: a.subscribed_fields })) ?? apps));
}

const profile = await graphApi.setMessengerProfile({
  get_started: { payload: 'GET_STARTED' },
  greeting: [{ locale: 'default', text: `Hola {{user_first_name}}, soy el asistente virtual de ${BUSINESS.name}. Consulta productos, horarios o haz tu pedido.` }],
  persistent_menu: [
    {
      locale: 'default',
      composer_input_disabled: false,
      call_to_actions: [
        { type: 'postback', title: '🧰 Ver catálogo', payload: 'MENU_CATALOG' },
        { type: 'postback', title: '📦 Mis pedidos', payload: 'MENU_MY_ORDERS' },
        { type: 'postback', title: '🕒 Horario y pagos', payload: 'MENU_HOURS' },
      ],
    },
  ],
});
console.log('Perfil de Messenger:', JSON.stringify(profile));
console.log('Configuración actual:', JSON.stringify(await graphApi.getMessengerProfile('get_started,greeting,persistent_menu')));
