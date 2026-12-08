import type { AlertRequest } from "../../outputs/alerts.ts";
import { CreateAlertDto } from "./create-alert.dto.ts";

function positiveOrNull(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null;
}

export function alertRequestFrom(request: CreateAlertDto): AlertRequest {
  return {
    source: request.source ?? "",
    origin: request.origin,
    destination: request.destination,
    cabinClass: request.cabinClass,
    minK: positiveOrNull(request.minK),
    maxK: positiveOrNull(request.maxK),
    outboundText: request.outboundText ?? "",
    returnText: request.returnText ?? "",
    ...(request.tip && { tip: request.tip }),
    ...(request.operators && { operators: request.operators }),
    ...(request.connections?.length && { connections: request.connections }),
    ...(request.programs?.length && {
      partners: request.programs.map(({ name, miles, milesMax, unit }) => ({ name, miles, unit, ...(milesMax && milesMax > miles && { milesMax }) })),
    }),
  };
}
