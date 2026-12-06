import { IsIn, IsOptional } from "class-validator";
import { OptionalIntField, OptionalNestedField, RouteRequestDto } from "../../search/request-fields.ts";
import { TapCeilingsDto } from "./tap-search.dto.ts";

export class TapMilesSearchDto extends RouteRequestDto {
  @OptionalNestedField("ceilings", () => TapCeilingsDto)
  ceilings?: TapCeilingsDto;

  @IsOptional()
  @IsIn([0, 1, 2], { message: "O campo maxStops deve ser 0, 1, 2 ou vazio." })
  maxStops?: 0 | 1 | 2 | null;

  @OptionalIntField("days", 1, 365)
  days?: number;
}
