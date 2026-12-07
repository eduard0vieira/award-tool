import { IberiaFormatError } from "./iberia.scraper.ts";

export type IberiaFarePrice = { avios: number; taxUsd: number };

type Json = Record<string, unknown>;

function objectAt(value: unknown, name: string, context: string): Json {
  if (typeof value !== "object" || value === null) throw new IberiaFormatError(`Iberia: campo '${name}' ausente em ${context}.`);
  return value as Json;
}

function numberAt(object: Json, name: string, context: string): number {
  const value = object[name];
  if (typeof value !== "number") throw new IberiaFormatError(`Iberia: campo '${name}' ausente em ${context}.`);
  return value;
}

// `/fare` lists Avios & Money mixes; the one with no cash is the award price.
export function readFarePrice(text: string, context: string): IberiaFarePrice {
  let body: Json;
  try {
    body = JSON.parse(text) as Json;
  } catch {
    throw new IberiaFormatError(`Iberia: preço de ${context} não é JSON.`);
  }
  const offers = body.offers;
  if (!Array.isArray(offers) || offers.length === 0) throw new IberiaFormatError(`Iberia: campo 'offers' ausente no preço de ${context}.`);
  const options = objectAt(offers[0], "offers[0]", context).redemptionOptions;
  if (!Array.isArray(options)) throw new IberiaFormatError(`Iberia: campo 'redemptionOptions' ausente no preço de ${context}.`);

  const allAvios = options.filter((option) => numberAt(objectAt(objectAt(option, "redemptionOptions", context).totalCash, "totalCash", context), "fare", context) === 0);
  if (allAvios.length !== 1) throw new IberiaFormatError(`Iberia: ${allAvios.length} opções só em Avios no preço de ${context}.`);
  const option = objectAt(allAvios[0], "redemptionOptions", context);

  const points = objectAt(option.totalPoints, "totalPoints", context);
  if (points.currency !== "AVIOS") throw new IberiaFormatError(`Iberia: 'totalPoints' em ${String(points.currency)} no preço de ${context}.`);
  const taxes = objectAt(objectAt(option.taxes, "taxes", context).price, "taxes.price", context);
  if (taxes.currency !== "USD") throw new IberiaFormatError(`Iberia: taxas em ${String(taxes.currency)} no preço de ${context}.`);
  return { avios: numberAt(points, "fare", context), taxUsd: numberAt(taxes, "total", context) };
}
