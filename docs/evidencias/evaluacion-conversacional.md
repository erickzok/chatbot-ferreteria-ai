# Evaluación conversacional

Ejecución: 21/12/2026, 11:21:43 p. m. (hora de Lima) · modelo `gpt-5.4-mini` · 2 escenarios · 3 turnos

**Resultado: 2/2 escenarios aprobados** · latencia promedio por turno: 5.0 s

| # | Escenario | Resultado | Herramientas elegidas por el agente |
|---|---|---|---|
| 1 | Cancelación: el cliente desiste y no se registra nada | ✅ | preparar_pedido, verificar_disponibilidad, buscar_productos |
| 2 | Componentes nativos: catálogo en carrusel | ✅ | mostrar_productos, listar_catalogo |

## Transcripciones

### ✅ Cancelación: el cliente desiste y no se registra nada (`pedido-cancelacion`)

**Cliente:** quiero 1 cinta métrica. Soy Pedro Ruiz Soto, 987123456, Jr. Ica 120, Cercado de Lima

**Bot:** Este es el resumen de tu pedido:  
• 1 unidad de Cinta Métrica de 5 metros × S/ 17.00 = S/ 17.00  
Total: S/ 17.00  
  
Datos de entrega:  
• Nombre: Pedro Ruiz Soto  
• Celular: 987123456  
• Dirección: Jr. Ica 120, Cercado de Lima  
  
¿Confirmas el pedido? Puedes responder "sí" o decirme qué deseas cambiar.

<sub>herramientas: preparar_pedido, verificar_disponibilidad, buscar_productos · componentes: order_confirmation · 5.8 s</sub>

**Cliente:** no, mejor ya no, gracias

**Bot:** Entendido, no registré el pedido. Si luego quieres volver a hacerlo, aquí estoy para ayudarte.

<sub>herramientas: — · componentes: — · 4.4 s</sub>


### ✅ Componentes nativos: catálogo en carrusel (`carrusel-catalogo`)

**Cliente:** muéstrame todo lo que venden con fotos

**Bot:** Aquí tienes nuestro catálogo con fotos 👇

<sub>herramientas: mostrar_productos, listar_catalogo · componentes: product_carousel · 4.7 s</sub>
