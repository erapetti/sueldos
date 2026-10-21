-- §7.6 — el asiento de una liquidación confirmada se parte en dos: «Sueldo», por el total a
-- pagar, y «Plan de pagos», por las cuotas que esa liquidación descontó. Los dos al haber,
-- y juntos suman el devengado bruto que antes llevaba un único asiento.
--
-- Es una divergencia deliberada del SPECS, que pide un asiento por el bruto: con uno solo,
-- el estado de cuenta mostraba un sueldo mayor que lo transferido y parecía que quedaba una
-- parte sin pagar. Ver IMPLEMENTATION_HINTS.md.
--
-- Esta migración lleva a ese formato lo que ya está asentado:
--
--  - Cada asiento vigente de una liquidación pasa a llamarse «Sueldo …». Si la liquidación
--    descontó cuotas, se le resta el importe de las cuotas y se agrega un asiento «Plan de
--    pagos …» con ese importe, de la misma fecha, empleado, libro y liquidación.
--  - Las cuotas de cada liquidación son las del plan con `liquidacion_aplicada_id` igual a
--    ella, del libro del préstamo, redondeadas a pesos como las redondea el cálculo.
--  - Las liquidaciones anuladas no se tocan: su asiento y su contra-asiento suman cero y las
--    cuotas ya volvieron a PENDIENTE, así que no queda de dónde sacar cuánto descontaron.
--
-- Al final se compara, por empleado, liquidación y libro, el neto (haber − debe) y las fechas
-- contra lo que había al empezar. Si algo no coincide la migración falla, y no queda a medias
-- porque la comprobación corre antes de borrar el control.

-- Por si un intento anterior falló y dejó sus tablas de control.
DROP TABLE IF EXISTS `_control_resultado`;
DROP TABLE IF EXISTS `_asientos_a_partir`;
DROP TABLE IF EXISTS `_control_asientos`;

-- Lo que había al empezar.
CREATE TABLE `_control_asientos` AS
SELECT `empleado_id`, `liquidacion_id`, `libro`,
       SUM(`haber` - `debe`) AS `neto`,
       MIN(`fecha`) AS `fecha_min`,
       MAX(`fecha`) AS `fecha_max`
FROM `cuenta_corriente`
WHERE `tipo` = 'LIQUIDACION' AND `liquidacion_id` IS NOT NULL
GROUP BY `empleado_id`, `liquidacion_id`, `libro`;

-- Los asientos a convertir, con las cuotas que descontaron.
CREATE TABLE `_asientos_a_partir` AS
SELECT cc.`id`,
       COALESCE((
         SELECT SUM(ROUND(pp.`monto`, 0))
         FROM `plan_pagos` pp
         JOIN `cuenta_corriente` pr ON pr.`id` = pp.`prestamo_id`
         WHERE pp.`liquidacion_aplicada_id` = cc.`liquidacion_id`
           AND pp.`estado` = 'APLICADA'
           AND pr.`libro` = cc.`libro`
       ), 0) AS `cuotas`
FROM `cuenta_corriente` cc
WHERE cc.`tipo` = 'LIQUIDACION'
  AND cc.`liquidacion_id` IS NOT NULL
  AND cc.`reversa_de_id` IS NULL
  AND cc.`concepto` LIKE 'Liquidación %'
  AND NOT EXISTS (SELECT 1 FROM `cuenta_corriente` r WHERE r.`reversa_de_id` = cc.`id`);

-- El asiento del plan de pagos, para los que descontaron cuotas. Se inserta antes de tocar el
-- original, que es de donde salen el concepto y los datos. Un milisegundo después, para que
-- en la cuenta quede debajo del sueldo.
INSERT INTO `cuenta_corriente`
  (`id`, `empleado_id`, `fecha`, `tipo`, `libro`, `debe`, `haber`, `concepto`,
   `liquidacion_id`, `reversa_de_id`, `creado_en`, `creado_por`, `modificado_en`, `modificado_por`)
SELECT UUID(), cc.`empleado_id`, cc.`fecha`, cc.`tipo`, cc.`libro`, 0, a.`cuotas`,
       CONCAT('Plan de pagos ', SUBSTRING(cc.`concepto`, CHAR_LENGTH('Liquidación ') + 1)),
       cc.`liquidacion_id`, NULL, DATE_ADD(cc.`creado_en`, INTERVAL 1000 MICROSECOND),
       cc.`creado_por`, cc.`modificado_en`, cc.`modificado_por`
FROM `cuenta_corriente` cc
JOIN `_asientos_a_partir` a ON a.`id` = cc.`id`
WHERE a.`cuotas` > 0 AND (cc.`haber` - cc.`debe`) - a.`cuotas` <> 0;

-- El original queda como «Sueldo», por lo que sobra al restar las cuotas. Si no sobra nada,
-- era solo el plan de pagos y se queda con ese importe y ese nombre.
UPDATE `cuenta_corriente` cc
JOIN `_asientos_a_partir` a ON a.`id` = cc.`id`
SET cc.`haber` = CASE WHEN a.`cuotas` > 0 AND (cc.`haber` - cc.`debe`) - a.`cuotas` = 0 THEN a.`cuotas`
                      ELSE GREATEST((cc.`haber` - cc.`debe`) - a.`cuotas`, 0) END,
    cc.`debe` = CASE WHEN a.`cuotas` > 0 AND (cc.`haber` - cc.`debe`) - a.`cuotas` = 0 THEN 0
                     ELSE GREATEST(a.`cuotas` - (cc.`haber` - cc.`debe`), 0) END,
    cc.`concepto` = CONCAT(
      CASE WHEN a.`cuotas` > 0 AND (cc.`haber` - cc.`debe`) - a.`cuotas` = 0 THEN 'Plan de pagos ' ELSE 'Sueldo ' END,
      SUBSTRING(cc.`concepto`, CHAR_LENGTH('Liquidación ') + 1));

-- Comprobación: lo asentado por empleado, liquidación y libro no cambió, ni las fechas, ni
-- quedó un asiento de más o de menos. NULL en una columna NOT NULL hace fallar la migración.
CREATE TABLE `_control_resultado` (`ok` TINYINT NOT NULL);
INSERT INTO `_control_resultado` (`ok`)
SELECT NULL
WHERE EXISTS (
  SELECT 1
  FROM `_control_asientos` antes
  LEFT JOIN (
    SELECT `empleado_id`, `liquidacion_id`, `libro`,
           SUM(`haber` - `debe`) AS `neto`, MIN(`fecha`) AS `fecha_min`, MAX(`fecha`) AS `fecha_max`
    FROM `cuenta_corriente`
    WHERE `tipo` = 'LIQUIDACION' AND `liquidacion_id` IS NOT NULL
    GROUP BY `empleado_id`, `liquidacion_id`, `libro`
  ) despues
    ON despues.`empleado_id` = antes.`empleado_id`
   AND despues.`liquidacion_id` = antes.`liquidacion_id`
   AND despues.`libro` = antes.`libro`
  WHERE despues.`neto` IS NULL
     OR despues.`neto` <> antes.`neto`
     OR despues.`fecha_min` <> antes.`fecha_min`
     OR despues.`fecha_max` <> antes.`fecha_max`
)
OR (SELECT COUNT(*) FROM (
      SELECT 1 FROM `cuenta_corriente`
      WHERE `tipo` = 'LIQUIDACION' AND `liquidacion_id` IS NOT NULL
      GROUP BY `empleado_id`, `liquidacion_id`, `libro`) g)
   <> (SELECT COUNT(*) FROM `_control_asientos`)
OR EXISTS (SELECT 1 FROM `cuenta_corriente` WHERE `haber` < 0 OR `debe` < 0);

DROP TABLE `_control_resultado`;
DROP TABLE `_asientos_a_partir`;
DROP TABLE `_control_asientos`;
