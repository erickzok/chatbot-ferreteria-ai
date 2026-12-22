-- Base de datos aislada para las pruebas de integración (vitest). El usuario de la app ya existe en este punto.
CREATE DATABASE IF NOT EXISTS ferreteria_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON ferreteria_test.* TO 'ferreteria_app'@'%';
FLUSH PRIVILEGES;
