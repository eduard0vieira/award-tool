import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { captionNamesConnections, mirrorCaption, operatorsAirline, portalAirlines, portalRoute } from "./alerts.ts";

describe("return caption", () => {
  // The outbound caption exactly as the portal's ?render page wrote it.
  const outbound = [
    "✈️ *São Paulo (GRU) 🇧🇷 - Madrid (MAD)* 🇪🇸",
    "🚨 *Classe Econômica Iberia*",
    "",
    "🌎 Programa de milhas: Iberia Club",
    "🛫 20.000 a 24.250 Avios por pessoa + taxas",
  ].join("\n");

  test("mirrors only the route line, keeping the bold before the last flag", () => {
    assert.equal(
      mirrorCaption(outbound),
      [
        "✈️ *Madrid (MAD) 🇪🇸 - São Paulo (GRU)* 🇧🇷",
        "🚨 *Classe Econômica Iberia*",
        "",
        "🌎 Programa de milhas: Iberia Club",
        "🛫 20.000 a 24.250 Avios por pessoa + taxas",
      ].join("\n"),
    );
  });

  test("keeps city names that contain spaces and hyphens", () => {
    const caption = "✈️ *Rio de Janeiro (GIG) 🇧🇷 - Saint-Denis (RUN)* 🇷🇪\n🚨 *Classe Executiva Air France*";
    assert.equal(mirrorCaption(caption).split("\n")[0], "✈️ *Saint-Denis (RUN) 🇷🇪 - Rio de Janeiro (GIG)* 🇧🇷");
  });

  test("refuses a route line it does not recognize instead of guessing", () => {
    assert.throws(() => mirrorCaption("GRU - MAD\n🚨 *Classe Econômica Iberia*"), /formato desconhecido/);
  });

  test("names who flies the dates the way the portal knows the airline", () => {
    assert.equal(operatorsAirline([{ code: "AA", name: "AMERICAN AIRLINES" }]), "American Airlines");
    assert.equal(operatorsAirline([{ code: "SA", name: "SOUTH AFRICAN AIRWAYS" }]), "South African Airways");
    assert.equal(operatorsAirline([{ code: "KL", name: "KLM" }, { code: "AF", name: "AIR FRANCE" }]), "KLM + Air France");
  });

  test("keeps an airline the portal does not know readable", () => {
    assert.equal(operatorsAirline([{ code: "AZ", name: "ITA AIRWAYS" }]), "ITA Airways");
    assert.equal(operatorsAirline([{ code: "MK", name: "Air Mauritius" }]), "Air Mauritius");
  });
});

describe("portal route of an alert", () => {
  const request = {
    source: "QR",
    origin: "GRU",
    destination: "DOH",
    cabinClass: "Econômica",
    minK: 35,
    maxK: 47.5,
    outboundText: "Mar 2027: 28",
    returnText: "",
  };

  test("lists the searched program first and the partners after it, as the portal stores them", () => {
    const route = portalRoute({ ...request, partners: [{ name: "Iberia Club", miles: 35000, milesMax: 47500, unit: "Avios" }] });
    assert.deepEqual(
      route.programas.map((program) => [program.name, program.miles, program.milesMax, program.unit]),
      [
        ["Qatar Privilege Club", "35000", "47500", "Avios"],
        ["Iberia Club", "35000", "47500", "Avios"],
      ],
    );
  });

  test("sends the connecting airports as the portal's conexaoVia, and nothing for a direct flight", () => {
    assert.equal(portalRoute({ ...request, connections: ["MIA", "DFW", "JFK"] }).conexaoVia, "MIA, DFW, JFK");
    assert.equal("conexaoVia" in portalRoute(request), false);
  });

  test("finds the connections in the caption, with or without the city", () => {
    const caption = "✈️ *São Paulo (GRU) 🇧🇷 - Orlando (MCO)* 🇺🇸\n🚨 *Classe Executiva American Airlines*\n📍 Conexão em Miami (MIA) ou XYZ\n";
    assert.equal(captionNamesConnections(caption, ["MIA", "XYZ"]), true);
    assert.equal(captionNamesConnections(caption, ["MIA", "DFW"]), false);
    assert.equal(captionNamesConnections("✈️ *São Paulo (GRU) - Miami (MIA)*\n", ["MIA"]), false);
  });

  test("names the airline from the source, or one per operator", () => {
    assert.deepEqual(portalAirlines("QR"), ["Qatar Airways"]);
    assert.deepEqual(portalAirlines("SMILES", ["AA", "G3", "AA"]), ["American Airlines", "GOL"]);
    assert.deepEqual(portalAirlines("VIR"), []);
  });
});

