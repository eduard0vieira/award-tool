import { aaBookingLink } from "../../../scrapers/aa/aa.scraper.ts";
import { iberiaBookingLink } from "../../../scrapers/iberia/iberia.scraper.ts";
import { latamBookingLink } from "../../../scrapers/latam/latam.scraper.ts";
import { qatarCalendarLink } from "../../../scrapers/qatar/qatar-calendar.ts";
import type { SeatsAeroSection } from "../../../scrapers/seatsaero/seatsaero-report.ts";
import type { SeatsAeroCabin } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { smilesBookingLink } from "../../../scrapers/smiles/smiles.scraper.ts";

type Route = { origin: string; destination: string };
type LinkBuilder = (route: Route, cabin: SeatsAeroCabin, date: string) => string | null;

// The same addresses the programs' own tabs link to. The LATAM and Qatar links
// can only ask for economy, so another cabin gets no link rather than a page
// showing the wrong cabin.
const LINK_BY_PROGRAM: Record<string, LinkBuilder> = {
  smiles: (route, _cabin, date) => smilesBookingLink(route, date),
  american: (route, cabin, date) => aaBookingLink({ ...route, passengers: 1, cabin }, date),
  iberia: (route, _cabin, date) => iberiaBookingLink({ ...route, passengers: 1 }, date),
  latam: (route, cabin, date) => (cabin === "economy" ? latamBookingLink(route, date) : null),
  qatar: (route, cabin, date) => (cabin === "economy" ? qatarCalendarLink(route, date) : null),
};

export function withBookingLinks(sections: SeatsAeroSection[], route: Route, cabin: SeatsAeroCabin): SeatsAeroSection[] {
  return sections.map((section) => {
    const build = LINK_BY_PROGRAM[section.program];
    if (!build) return section;
    return {
      ...section,
      days: section.days.map((day) => {
        const link = build(route, cabin, day.date);
        return link ? { ...day, link } : day;
      }),
    };
  });
}
