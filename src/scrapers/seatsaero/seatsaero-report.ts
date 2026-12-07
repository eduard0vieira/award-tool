import { formatDatesByMonth, type LabeledSection } from "../../core/common.ts";
import { carrierNameByCode, seatsAeroProgram } from "./seatsaero-programs.ts";
import type { SeatsAeroDay } from "./seatsaero.scraper.ts";

export type SeatsAeroCarrierInfo = { code: string; name: string };

// `carriers` is null when the API named no operating airline: the alert then
// refuses to say who flies instead of guessing.
export type SeatsAeroSectionDay = { date: string; valueK: number | null; seats?: number; carriers: SeatsAeroCarrierInfo[] | null; link?: string };
export type SeatsAeroSection = LabeledSection<SeatsAeroSectionDay> & { program: string };

export type SeatsAeroFilters = {
  programs: string[];
  ceiling: number | null; // miles
  maxAgeHours: number;
  carrierCodes: string[] | null;
  colorClass: string;
  now: Date;
};

export type SeatsAeroExcluded = { stale: number; otherCarrier: number; overCeiling: number };

export type SeatsAeroReport = { sections: SeatsAeroSection[]; excluded: SeatsAeroExcluded };

// The group's convention, as airlines show it: "9" means 9 or more.
const MAX_SHOWN_SEATS = 9;

function freshestPerDay(days: SeatsAeroDay[]): SeatsAeroDay[] {
  const byKey = new Map<string, SeatsAeroDay>();
  for (const day of days) {
    const key = `${day.program}|${day.date}`;
    const current = byKey.get(key);
    if (!current || Date.parse(day.updatedAt) > Date.parse(current.updatedAt)) byKey.set(key, day);
  }
  return [...byKey.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function buildSeatsAeroReport(days: SeatsAeroDay[], filters: SeatsAeroFilters): SeatsAeroReport {
  const excluded: SeatsAeroExcluded = { stale: 0, otherCarrier: 0, overCeiling: 0 };
  const kept: { day: SeatsAeroDay; carriers: string[] }[] = [];

  for (const day of freshestPerDay(days)) {
    const ageHours = (filters.now.getTime() - Date.parse(day.updatedAt)) / 3_600_000;
    if (ageHours > filters.maxAgeHours) {
      excluded.stale++;
      continue;
    }
    const carriers = filters.carrierCodes ? day.carriers.filter((code) => filters.carrierCodes!.includes(code)) : day.carriers;
    if (filters.carrierCodes && carriers.length === 0) {
      excluded.otherCarrier++;
      continue;
    }
    // A day without a price cannot be checked against the ceiling; showing it
    // beats hiding real availability for lack of that number, as on SeatSpy.
    if (filters.ceiling !== null && day.miles !== null && day.miles > filters.ceiling) {
      excluded.overCeiling++;
      continue;
    }
    kept.push({ day, carriers });
  }

  const sections = filters.programs.map((id): SeatsAeroSection => {
    const program = seatsAeroProgram(id);
    const programDays = kept.filter(({ day }) => day.program === id);
    const base = { label: program.name, program: id, colorClass: filters.colorClass };
    if (programDays.length === 0) {
      return { ...base, min: null, max: null, days: [], text: "Nenhuma disponibilidade encontrada nesse período." };
    }

    const formatted = programDays.map(({ day, carriers }): SeatsAeroSectionDay => {
      const formattedDay: SeatsAeroSectionDay = {
        date: day.date,
        valueK: day.miles !== null ? Math.round(day.miles / 10) / 100 : null,
        carriers: carriers.length > 0 ? carriers.map((code) => ({ code, name: carrierNameByCode(code) ?? code })) : null,
      };
      if (day.seats !== null) formattedDay.seats = Math.min(day.seats, MAX_SHOWN_SEATS);
      return formattedDay;
    });
    const seatsByDate = new Map(formatted.map((day) => [day.date, day.seats]));
    const values = formatted.map((day) => day.valueK).filter((value): value is number => value !== null);
    return {
      ...base,
      min: values.length > 0 ? Math.min(...values) : null,
      max: values.length > 0 ? Math.max(...values) : null,
      days: formatted,
      text: formatDatesByMonth(
        formatted.map((day) => day.date),
        (date) => {
          const seats = seatsByDate.get(date);
          return seats ? ` (${seats})` : "";
        },
      ),
    };
  });

  return { sections, excluded };
}
