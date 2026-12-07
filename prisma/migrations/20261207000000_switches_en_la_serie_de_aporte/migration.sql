-- §4.2.2, §7.7, §7.11 — los switches del pago sin aportes pasan a la serie del aporte a BPS: viajan
-- en el mismo registro con vigencia (siempre día 1 de un mes), así recalcular un período viejo usa
-- el valor que regía entonces y no el de hoy.
ALTER TABLE `empleado_aporte_bps`
  ADD COLUMN `licencia_incluye_horas_extras_sin_bps` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `sin_aportes_genera_vacacional` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `sin_aportes_complemento_vacacional` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `sin_aportes_genera_aguinaldo` BOOLEAN NOT NULL DEFAULT false;

-- Con aporte, vacacional, complemento y aguinaldo rigen siempre: se guardan encendidos. Sin aporte
-- quedan apagados (hay que encenderlos a propósito). Las horas extras sin BPS no dependen del aporte:
-- cada registro lleva el valor que tenía el empleado.
UPDATE `empleado_aporte_bps` a
  JOIN `empleados` e ON e.`id` = a.`empleado_id`
SET a.`licencia_incluye_horas_extras_sin_bps` = e.`licencia_incluye_horas_extras_sin_bps`,
    a.`sin_aportes_genera_vacacional` = a.`aporta_bps`,
    a.`sin_aportes_complemento_vacacional` = a.`aporta_bps`,
    a.`sin_aportes_genera_aguinaldo` = a.`aporta_bps`;

ALTER TABLE `empleados`
  DROP COLUMN `licencia_incluye_horas_extras_sin_bps`,
  DROP COLUMN `sin_aportes_genera_salario_vacacional`,
  DROP COLUMN `sin_aportes_genera_aguinaldo`;
