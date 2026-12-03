import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { mergePortalPrograms } from "./portal-rows.ts";

describe("merging an alert's programs into a portal route", () => {
  const current = [
    { name: "Qatar Privilege Club", miles: "43000", milesMax: "", unit: "Avios", taxas: "R$ 300", recomendado: true },
    { name: "British Airways Club", miles: "70", unit: "Avios", taxas: "" },
  ];

  test("updates the values of a program already there and keeps its other fields", () => {
    const merged = mergePortalPrograms(current, [{ name: "qatar privilege club", miles: "35000", milesMax: "47500", unit: "Avios" }], "teste");
    assert.deepEqual(merged[0], { name: "Qatar Privilege Club", miles: "35000", milesMax: "47500", unit: "Avios", taxas: "R$ 300", recomendado: true });
    assert.deepEqual(merged[1], current[1]);
  });

  test("adds a new program at the end and skips one without a value", () => {
    const merged = mergePortalPrograms(
      current,
      [
        { name: "Iberia Club", miles: "35000", milesMax: "", unit: "Avios" },
        { name: "Finnair Plus", miles: "", milesMax: "", unit: "Avios" },
      ],
      "teste",
    );
    assert.equal(merged.length, 3);
    assert.deepEqual(merged[2], { name: "Iberia Club", miles: "35000", milesMax: "", unit: "Avios", taxas: "" });
  });

  test("refuses a route whose programs are not a list", () => {
    assert.throws(() => mergePortalPrograms(null, [], "Trecho X do portal"), /Trecho X do portal: o campo "programas" não é uma lista/);
  });
});
