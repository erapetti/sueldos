-- §4.7 — el pago adicional admite montos negativos para ajustar diferencias chicas (redondeo,
-- tipo de cambio). Lo único que no tiene sentido es el cero.
ALTER TABLE `pagos_adicionales` DROP CONSTRAINT `ck_pagos_adicionales_monto`;
ALTER TABLE `pagos_adicionales` ADD CONSTRAINT `ck_pagos_adicionales_monto` CHECK (`monto` <> 0);
