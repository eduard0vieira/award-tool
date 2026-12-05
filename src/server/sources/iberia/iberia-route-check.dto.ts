import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, Matches } from "class-validator";
import { RouteRequestDto } from "../../search/request-fields.ts";

// Three days at most: Iberia cuts after about 40 to 60 queries in a row.
export class IberiaRouteCheckDto extends RouteRequestDto {
  @IsArray({ message: "O campo dates deve ser uma lista de datas." })
  @ArrayMinSize(1, { message: "Informe pelo menos uma data." })
  @ArrayMaxSize(3, { message: "O campo dates aceita no máximo 3 datas." })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { each: true, message: "Cada data deve estar no formato AAAA-MM-DD." })
  dates!: string[];

  @IsArray({ message: "O campo carriers deve ser uma lista de códigos de companhia." })
  @ArrayMinSize(1, { message: "Informe pelo menos uma companhia." })
  @Matches(/^[A-Z0-9]{2}$/, { each: true, message: "Cada companhia deve ser um código IATA como QR." })
  carriers!: string[];

  @IsIn(["ECONOMY", "PREMIUMTOURIST", "BUSINESS", "FIRST"], { message: "cabin deve ser ECONOMY, PREMIUMTOURIST, BUSINESS ou FIRST." })
  cabin!: string;
}
