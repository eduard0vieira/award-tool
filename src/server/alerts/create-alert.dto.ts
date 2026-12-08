import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsIn,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export class OperatorDto {
  @Matches(/^[A-Z0-9]{2,3}$/, { message: "Cada companhia em operators deve ter um código como AA ou G3." })
  code!: string;

  @IsString({ message: "Cada companhia em operators deve ter um nome." })
  @IsNotEmpty({ message: "Cada companhia em operators deve ter um nome." })
  name!: string;
}

export class PartnerValueDto {
  @IsString({ message: "Cada programa em programs deve ter um nome." })
  @IsNotEmpty({ message: "Cada programa em programs deve ter um nome." })
  @MaxLength(60, { message: "O nome de um programa em programs aceita no máximo 60 caracteres." })
  name!: string;

  @IsNumber({}, { message: "O valor de cada programa em programs deve ser um número de milhas ou Avios." })
  @IsPositive({ message: "O valor de cada programa em programs deve ser maior que zero." })
  miles!: number;

  // The top of the range, when the program's dates do not all cost the same.
  @IsOptional()
  @IsNumber({}, { message: "O valor máximo de cada programa em programs deve ser um número de milhas ou Avios." })
  @IsPositive({ message: "O valor máximo de cada programa em programs deve ser maior que zero." })
  milesMax?: number;

  @IsIn(["Avios", "milhas", "pontos"], { message: "A unidade de cada programa em programs deve ser Avios, milhas ou pontos." })
  unit!: string;
}

export class CreateAlertDto {
  @IsOptional()
  @IsString({ message: "O campo source deve ser texto." })
  source?: string;

  @IsString({ message: "O campo origin deve ser texto." })
  @IsNotEmpty({ message: "O campo origin é obrigatório." })
  origin!: string;

  @IsString({ message: "O campo destination deve ser texto." })
  @IsNotEmpty({ message: "O campo destination é obrigatório." })
  destination!: string;

  @IsString({ message: "O campo cabinClass deve ser texto." })
  @IsNotEmpty({ message: "O campo cabinClass é obrigatório." })
  cabinClass!: string;

  @IsOptional()
  @IsNumber({}, { message: "O campo minK deve ser um número." })
  minK?: number | null;

  @IsOptional()
  @IsNumber({}, { message: "O campo maxK deve ser um número." })
  maxK?: number | null;

  @IsOptional()
  @IsString({ message: "O campo outboundText deve ser texto." })
  outboundText?: string;

  @IsOptional()
  @IsString({ message: "O campo returnText deve ser texto." })
  returnText?: string;

  // The caption's "pulo do gato", e.g. how the TAP upgrade alert is issued.
  @IsOptional()
  @IsString({ message: "O campo tip deve ser texto." })
  @MaxLength(600, { message: "O campo tip aceita no máximo 600 caracteres." })
  tip?: string;

  // More than two would make the alert's airline line ambiguous for the client.
  @IsOptional()
  @IsArray({ message: "O campo operators deve ser uma lista de companhias." })
  @ArrayMinSize(1, { message: "O campo operators precisa de pelo menos uma companhia." })
  @ArrayMaxSize(2, {
    message: "Alerta com voos de mais de duas companhias. Filtre os voos por companhia para identificar a operadora.",
  })
  @ValidateNested({ each: true })
  @Type(() => OperatorDto)
  operators?: OperatorDto[];

  // Other programs that issue the same flight, with the value typed in the
  // card; they join the alert's "Quanto cada programa cobra" after the searched one.
  @IsOptional()
  @IsArray({ message: "O campo programs deve ser uma lista de programas." })
  @ArrayMaxSize(8, { message: "O alerta aceita no máximo 8 programas parceiros." })
  @ValidateNested({ each: true })
  @Type(() => PartnerValueDto)
  programs?: PartnerValueDto[];

  // Airports the flight connects at, e.g. ["MIA", "DFW"]: the portal shows
  // "Conexão em Miami (MIA) ou Dallas (DFW)" on the card and in the caption.
  @IsOptional()
  @IsArray({ message: "O campo connections deve ser uma lista de aeroportos." })
  @ArrayMaxSize(4, { message: "O alerta aceita no máximo 4 aeroportos de conexão." })
  @Matches(/^[A-Z]{3}$/, { each: true, message: "Cada conexão deve ser um código de aeroporto como MIA." })
  connections?: string[];
}
