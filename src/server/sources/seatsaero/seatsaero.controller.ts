import { Body, Controller, Get, HttpCode, HttpException, Post } from "@nestjs/common";
import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAMS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import { config } from "../../config.ts";
import { SeatsAeroError } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { PartnerValuesDto } from "./partner-values.dto.ts";
import { SeatsAeroPartnerValues } from "./partner-values.service.ts";
import { DEFAULT_MAX_AGE_HOURS } from "./seatsaero.source.ts";

@Controller("api/seatsaero")
export class SeatsAeroController {
  constructor(private readonly partnerValues: SeatsAeroPartnerValues) {}

  @Get("options")
  options() {
    return {
      configured: config.seatsAeroKey !== null,
      defaultMaxAgeHours: DEFAULT_MAX_AGE_HOURS,
      programs: SEATS_AERO_PROGRAMS,
      carriers: SEATS_AERO_CARRIERS,
    };
  }

  @Post("partner-values")
  @HttpCode(200)
  async values(@Body() body: PartnerValuesDto) {
    try {
      return await this.partnerValues.read(body);
    } catch (err) {
      if (err instanceof SeatsAeroError) throw new HttpException(err.message, 502);
      throw err;
    }
  }
}
