import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn } from "class-validator";
import { SEATS_AERO_CARRIERS, SEATS_AERO_PROGRAM_IDS } from "../../../scrapers/seatsaero/seatsaero-programs.ts";
import type { SeatsAeroCabin } from "../../../scrapers/seatsaero/seatsaero.scraper.ts";
import { RouteRequestDto } from "../../search/request-fields.ts";

const CABINS: SeatsAeroCabin[] = ["economy", "premium", "business", "first"];
const CARRIER_NAMES = SEATS_AERO_CARRIERS.map((carrier) => carrier.name);

export class PartnerValuesDto extends RouteRequestDto {
  @IsIn(CABINS, { message: `cabin deve ser uma destas: ${CABINS.join(", ")}.` })
  cabin!: SeatsAeroCabin;

  // Only the airline's own flights count: the value goes into its alert.
  @IsIn(CARRIER_NAMES, { message: "O campo carrier deve ser uma companhia cadastrada no Seats Aero." })
  carrier!: string;

  @IsArray({ message: "O campo programs deve ser uma lista de programas do Seats Aero." })
  @ArrayMinSize(1, { message: "Selecione pelo menos um programa." })
  @ArrayMaxSize(10, { message: "O campo programs aceita no máximo 10 programas." })
  @ArrayUnique({ message: "O campo programs contém programa repetido." })
  @IsIn(SEATS_AERO_PROGRAM_IDS, { each: true, message: `Cada programa deve ser um destes: ${SEATS_AERO_PROGRAM_IDS.join(", ")}.` })
  programs!: string[];
}
