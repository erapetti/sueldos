-- §4.15.4, §7.12 — la licencia generada se calcula en el momento, por año civil: ya no hay asientos
-- de generación anual, ni cron que los acredite.
--
-- Los asientos GENERACION_ANUAL que hubiera eran de la regla vieja (por aniversario) y se derivan
-- de las fechas de ingreso y egreso, así que se borran. GOCE y AJUSTE se conservan. El saldo
-- inicial de cada empleado se carga con un AJUSTE.

DELETE FROM `licencia_movimientos` WHERE `tipo` = 'GENERACION_ANUAL';

ALTER TABLE `licencia_movimientos` DROP CONSTRAINT `ck_licencia_mov_aniversario`;
ALTER TABLE `licencia_movimientos` DROP INDEX `licencia_movimientos_empleado_id_anio_aniversario_key`;
ALTER TABLE `licencia_movimientos` DROP COLUMN `anio_aniversario`;
ALTER TABLE `licencia_movimientos` MODIFY `tipo` ENUM('GOCE', 'AJUSTE') NOT NULL;

-- §4.2 — horas extras sin BPS en el jornal de licencia, a elección por empleado.
ALTER TABLE `empleados`
  ADD COLUMN `licencia_incluye_horas_extras_sin_bps` BOOLEAN NOT NULL DEFAULT false;
