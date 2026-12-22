# Persistencia tras reiniciar el servidor (checkpointer MySQL)

Fecha: 2026-12-21 23:33

```
👤 Hola, quiero 2 cajas de clavos de 2 pulgadas. Soy Carla Ríos Paredes, 934567812, Av. Arequipa 2450, Lince
🤖 Hola, ¿en qué puedo ayudarte hoy?
🤖 
🤖 Este es el resumen de tu pedido:
🤖 • 2 cajas de Clavo de acero 2" (caja x 1 kg) × S/ 9.90 = S/ 19.80
🤖 Total: S/ 19.80
🤖 
🤖 Datos de entrega:
🤖 • Nombre: Carla Ríos Paredes
🤖 • Celular: 934567812
🤖 • Dirección: Av. Arequipa 2450, Lince
🤖 
🤖 ¿Confirmas el pedido? Puedes responder "sí" o decirme qué deseas cambiar.

--- Estado del grafo antes del reinicio (GET /api/v1/admin/conversations/47/state) ---
{"next":["await_confirmation"],"waiting_for_confirmation":true,"checkpoint_id":"1f1fdc0c-f33c-6260-800b-a93e86e78c95","draft_total":19.8,"draft_status":"awaiting_confirmation"}

--- Reinicio del proceso del servidor ---
servidor listo

👤 sí, confirmo
🤖 ¡Listo, Carla! Tu pedido PED-20261221-00006 quedó registrado por un total de S/ 19.80. Como en este momento estamos fuera del horario de atención, será atendido el martes 22/12/2026 a las 8:00 a.m.
🤖 Puedes pagar por transferencia, Yape o Plin. ¿Te ayudo con algo más?
```
