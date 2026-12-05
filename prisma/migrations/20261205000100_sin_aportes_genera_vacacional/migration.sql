-- §7.11, §7.13 — el salario vacacional de quien no aporta al BPS es opcional, por empleado.
-- Apagado (el valor de todos los que ya existen) la licencia descuenta días y no genera vacacional.
ALTER TABLE `empleados`
  ADD COLUMN `sin_aportes_genera_salario_vacacional` BOOLEAN NOT NULL DEFAULT false;
