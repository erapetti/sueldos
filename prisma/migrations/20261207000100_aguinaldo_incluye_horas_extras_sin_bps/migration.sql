-- §7.7 — las horas extras sin BPS del aguinaldo pasan a ser un switch de la serie del aporte.
-- Hasta ahora entraban siempre que el aguinaldo informal estuviera encendido, y quien aporta lo
-- tiene encendido por definición: el valor inicial conserva ese comportamiento en cada registro.
ALTER TABLE `empleado_aporte_bps`
  ADD COLUMN `aguinaldo_incluye_horas_extras_sin_bps` BOOLEAN NOT NULL DEFAULT false;

UPDATE `empleado_aporte_bps`
  SET `aguinaldo_incluye_horas_extras_sin_bps` = `sin_aportes_genera_aguinaldo`;
