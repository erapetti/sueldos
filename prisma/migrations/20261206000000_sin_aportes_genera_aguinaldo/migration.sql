-- §4.2, §7.7 — el trabajo pagado sin aportes puede generar aguinaldo en la tabla informal, por empleado.
-- Apagado (el valor de todos los que ya existen) el aguinaldo no tiene parte informal.
ALTER TABLE `empleados`
  ADD COLUMN `sin_aportes_genera_aguinaldo` BOOLEAN NOT NULL DEFAULT false;
