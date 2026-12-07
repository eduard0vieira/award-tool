import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { SeatsAeroSection } from "../../../scrapers/seatsaero/seatsaero-report.ts";
import { withBookingLinks } from "./seatsaero-links.ts";

const route = { origin: "GIG", destination: "YYZ" };
const section = (program: string): SeatsAeroSection => ({
  label: program,
  program,
  colorClass: "",
  min: 95,
  max: 95,
  text: "",
  days: [{ date: "2027-01-27", valueK: 95, carriers: null }],
});

describe("Seats Aero booking links", () => {
  test("a program with a tab here links each day to its own site", () => {
    const [smiles, american] = withBookingLinks([section("smiles"), section("american")], route, "business");
    assert.match(smiles!.days[0]!.link!, /smiles\.com\.br.*originAirport=GIG.*destinationAirport=YYZ/);
    assert.match(american!.days[0]!.link!, /aa\.com.*cabin=/);
    assert.match(decodeURIComponent(american!.days[0]!.link!), /"date":"2027-01-27"/);
  });

  test("links that only ask for economy stay off another cabin", () => {
    const [latam, qatar] = withBookingLinks([section("latam"), section("qatar")], route, "business");
    assert.equal(latam!.days[0]!.link, undefined);
    assert.equal(qatar!.days[0]!.link, undefined);
    assert.ok(withBookingLinks([section("latam")], route, "economy")[0]!.days[0]!.link);
  });

  test("a program without a tab keeps its days as they are", () => {
    assert.equal(withBookingLinks([section("aeroplan")], route, "economy")[0]!.days[0]!.link, undefined);
  });
});
