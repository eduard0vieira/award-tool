import { IsIn, IsOptional, Matches } from "class-validator";
import { OptionalIntField, OptionalNestedField, RouteRequestDto } from "../../search/request-fields.ts";
import { TapCeilingsDto } from "./tap-search.dto.ts";

export const MAX_TAP_MILES_DAYS = 45;

export class TapMilesSearchDto extends RouteRequestDto {
  @OptionalNestedField("ceilings", () => TapCeilingsDto)
  ceilings?: TapCeilingsDto;

  @IsOptional()
  @IsIn([0, 1, 2], { message: "O campo maxStops deve ser 0, 1, 2 ou vazio." })
  maxStops?: 0 | 1 | 2 | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: "O campo from deve ser uma data (AAAA-MM-DD)." })
  from?: string;

  // TAP's anti-bot answers a captcha after ~27 to 48 days in one session.
  @OptionalIntField("days", 1, MAX_TAP_MILES_DAYS)
  days?: number;
}
