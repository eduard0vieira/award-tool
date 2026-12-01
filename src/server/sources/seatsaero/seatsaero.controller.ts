import { Controller, Get } from "@nestjs/common";
import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAMS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import { config } from "../../config.ts";
import { DEFAULT_MAX_AGE_HOURS } from "./seatsaero.source.ts";

@Controller("api/seatsaero")
export class SeatsAeroController {
  @Get("options")
  options() {
    return {
      configured: config.seatsAeroKey !== null,
      defaultMaxAgeHours: DEFAULT_MAX_AGE_HOURS,
      programs: SEATS_AERO_PROGRAMS,
      carriers: SEATS_AERO_CARRIERS,
    };
  }
}
