import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsDefined, IsIn, IsOptional, ValidateIf } from "class-validator";
import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAM_IDS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import type { SeatsAeroCabin } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { OptionalCeilingField, OptionalIntField, RouteRequestDto } from "../../search/request-fields.ts";

const CABINS: SeatsAeroCabin[] = ["economy", "premium", "business", "first"];
const CARRIER_NAMES = SEATS_AERO_CARRIERS.map((carrier) => carrier.name);

export class SeatsAeroSearchDto extends RouteRequestDto {
  @IsIn(CABINS, { message: `cabin deve ser uma destas: ${CABINS.join(", ")}.` })
  cabin!: SeatsAeroCabin;

  @IsArray({ message: "O campo programs deve ser uma lista de programas do Seats Aero." })
  @ArrayMinSize(1, { message: "Escolha pelo menos um programa para buscar no Seats Aero." })
  @ArrayMaxSize(10, { message: "O campo programs aceita no máximo 10 programas." })
  @ArrayUnique({ message: "O campo programs repete um programa." })
  @IsIn(SEATS_AERO_PROGRAM_IDS, { each: true, message: `Cada programa deve ser um destes: ${SEATS_AERO_PROGRAM_IDS.join(", ")}.` })
  programs!: string[];

  // The operating airline the dates must be flown by; absent means any.
  @ValidateIf((request: SeatsAeroSearchDto) => request.connections === true || request.carrier !== undefined)
  @IsDefined({ message: "Escolha a companhia que opera para buscar voos com conexão." })
  @IsIn(CARRIER_NAMES, { message: "O campo carrier deve ser uma companhia que o bot conhece no Seats Aero." })
  carrier?: string;

  // With connections a day's price may be another airline's; only the chosen
  // airline lets the bot separate its own itineraries.
  @IsOptional()
  @IsBoolean({ message: "O campo connections deve ser verdadeiro ou falso." })
  connections?: boolean;

  @OptionalCeilingField("ceiling")
  ceiling?: number | null;

  @OptionalIntField("maxAgeHours", 1, 336)
  maxAgeHours?: number;
}
