// Datos semilla tomados literalmente del enunciado del examen (catálogo y preguntas frecuentes).
// `searchTerms` agrega sinónimos de uso común en Perú para que la búsqueda semántica entienda
// cómo pide la gente los productos ("wincha", "varilla", "rotomartillo"...). No altera precios ni stock.

export const PRODUCTS = [
  {
    sku: 'CEM-PORT-I-425',
    name: 'Cemento Portland Tipo I (Bolsa 42.5 kg)',
    description: 'Cemento de alta resistencia ideal para estructuras, muros y pisos.',
    unitLabel: 'bolsa', unitLabelPlural: 'bolsas',
    price: 28.5, stock: 10,
    searchTerms: 'cemento, bolsa de cemento, cemento portland, cemento tipo 1, concreto, mezcla para construir, construcción de muros y pisos',
    imageFile: 'cemento-portland.jpg',
  },
  {
    sku: 'FIE-CORR-12-9M',
    name: 'Fierro Corrugado 1/2" x 9 m',
    description: 'Varilla de acero corrugado para refuerzo de concreto en obras de construcción.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 32.0, stock: 10,
    searchTerms: 'fierro, fierro de construcción, varilla, varilla de acero, acero corrugado, barra de acero, fierro de media, columnas, vigas, losas',
    imageFile: 'fierro-corrugado.jpg',
  },
  {
    sku: 'CLA-ACE-2-1KG',
    name: 'Clavo de acero 2" (caja x 1 kg)',
    description: 'Clavos galvanizados para carpintería y estructuras livianas.',
    unitLabel: 'caja', unitLabelPlural: 'cajas',
    price: 9.9, stock: 10,
    searchTerms: 'clavos, clavos de 2 pulgadas, clavos galvanizados, caja de clavos, kilo de clavos, carpintería',
    imageFile: 'clavos-acero.jpg',
  },
  {
    sku: 'PIN-LAT-BLA-1GL',
    name: 'Pintura Látex Blanca 1 galón',
    description: 'Pintura de acabado mate para interiores, de fácil aplicación y secado rápido.',
    unitLabel: 'galón', unitLabelPlural: 'galones',
    price: 45.0, stock: 5,
    searchTerms: 'pintura, pintura blanca, látex, pintar paredes, pintar interiores, galón de pintura, pintura mate',
    imageFile: 'pintura-latex.jpg',
  },
  {
    sku: 'BRO-2-SINT',
    name: 'Brocha de 2" de cerda sintética',
    description: 'Brocha económica y duradera, ideal para pintura en muros y superficies lisas.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 8.5, stock: 5,
    searchTerms: 'brocha, pincel, brocha para pintar, brocha de 2 pulgadas, pintar muros',
    imageFile: 'brocha-sintetica.jpg',
  },
  {
    sku: 'TAL-PERC-12-710W',
    name: 'Taladro Percutor 1/2" 710W (marca Truper)',
    description: 'Taladro eléctrico de doble función (perforar y percutir) con mango auxiliar.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 189.0, stock: 3,
    searchTerms: 'taladro, taladro percutor, taladro eléctrico, Truper, perforar concreto, hacer huecos en la pared, herramienta eléctrica',
    imageFile: 'taladro-percutor.jpg',
  },
  {
    sku: 'CIN-MET-5M',
    name: 'Cinta Métrica de 5 metros',
    description: 'Cinta de acero retráctil con gancho imantado y carcasa ergonómica.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 17.0, stock: 8,
    searchTerms: 'cinta métrica, wincha, huincha, flexómetro, metro, medir, cinta de medir de 5 metros',
    imageFile: 'cinta-metrica.jpg',
  },
  {
    sku: 'LLA-STI-14',
    name: 'Llave Stillson 14" (ajustable)',
    description: 'Llave ajustable para tuberías metálicas, de cuerpo robusto y dientes templados.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 46.0, stock: 1,
    searchTerms: 'llave stillson, llave para tubos, llave de tubo, llave ajustable, llave de gasfitero, gasfitería, tuberías',
    imageFile: 'llave-stillson.jpg',
  },
  {
    sku: 'GUA-NITR-PAR',
    name: 'Guantes de Seguridad de Nitrilo (par)',
    description: 'Guantes resistentes a cortes y productos químicos, ideales para trabajos industriales.',
    unitLabel: 'par', unitLabelPlural: 'pares',
    price: 11.5, stock: 1,
    searchTerms: 'guantes, guantes de seguridad, guantes de nitrilo, guantes de trabajo, protección de manos, EPP',
    imageFile: 'guantes-nitrilo.jpg',
  },
  {
    sku: 'FOC-LED-12W-E27',
    name: 'Foco LED 12W rosca E27 (luz fría)',
    description: 'Foco LED de bajo consumo y larga duración, equivalente a 100W incandescente.',
    unitLabel: 'unidad', unitLabelPlural: 'unidades',
    price: 7.9, stock: 4,
    searchTerms: 'foco, foco LED, bombilla, bombillo, lámpara, foco ahorrador, luz blanca, luz fría, rosca E27',
    imageFile: 'foco-led.jpg',
  },
];

export const FAQS = [
  // 🛠️ Sobre productos
  {
    category: 'productos',
    question: '¿Qué es el fierro corrugado y para qué se utiliza en construcción?',
    answer: 'El fierro corrugado es una varilla de acero con relieves en su superficie que mejora la adherencia al concreto. Se usa como refuerzo estructural en columnas, vigas y losas.',
  },
  {
    category: 'productos',
    question: '¿Qué tipo de cemento se recomienda para estructuras resistentes?',
    answer: 'Para estructuras que requieren alta resistencia, se recomienda el Cemento Portland Tipo I, por su durabilidad y desempeño en obras generales.',
  },
  {
    category: 'productos',
    question: '¿Qué ventajas tiene usar pintura látex en interiores?',
    answer: 'La pintura látex es ideal para interiores por su bajo olor, fácil aplicación, rápido secado y posibilidad de limpieza sin dañar el acabado.',
  },
  {
    category: 'productos',
    question: '¿Qué herramientas básicas se necesitan para trabajos domésticos?',
    answer: 'Las herramientas esenciales incluyen taladro, cinta métrica, brochas, llave ajustable, guantes de seguridad y destornilladores.',
  },
  {
    category: 'productos',
    question: '¿Qué beneficios ofrece un foco LED frente a uno tradicional?',
    answer: 'Los focos LED consumen menos energía, duran más tiempo y generan menos calor, lo que los hace más eficientes y seguros.',
  },
  // 🧰 Sobre servicios
  {
    category: 'servicios',
    question: '¿Qué información se necesita para registrar un pedido?',
    answer: 'Para registrar un pedido se requiere nombre completo, número de celular, dirección de entrega y una descripción clara de los productos.',
  },
  {
    category: 'servicios',
    question: '¿La ferretería ofrece servicio de entrega a domicilio?',
    answer: 'Sí, la ferretería ofrece servicio de entrega a domicilio.',
  },
  {
    category: 'servicios',
    question: '¿Qué métodos de pago aceptan?',
    answer: 'Aceptamos transferencias, Yape y Plin.',
  },
  // 🕒 Sobre horarios y atención
  {
    category: 'horarios',
    question: '¿Cuál es el horario de atención?',
    answer: 'Atendemos de lunes a sábado entre 8:00 a.m. y 6:00 p.m.',
  },
  {
    category: 'horarios',
    question: '¿Atienden los domingos o feriados?',
    answer: 'No atendemos domingos ni feriados.',
  },
  {
    category: 'horarios',
    question: '¿Puedo dejar un pedido fuera del horario de atención?',
    answer: 'Sí, puedes dejar tu solicitud. Será atendida en el siguiente horario hábil.',
  },
];
