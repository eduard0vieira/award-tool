import { IsOptional, IsString, Length, Matches } from "class-validator";

// The same terms as an alert request: the bot names the airline from them.
export class PartnerProgramsQueryDto {
  @IsString({ message: "O campo source deve ser texto." })
  @Length(2, 40, { message: "O campo source deve ter de 2 a 40 letras." })
  source!: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{2}(,[A-Za-z0-9]{2})*$/, { message: "O campo operators deve ser uma lista de códigos IATA separados por vírgula." })
  operators?: string;

  @Matches(/^[A-Za-z]{3}$/, { message: "O campo origin deve ser um código IATA de 3 letras." })
  origin!: string;

  @Matches(/^[A-Za-z]{3}$/, { message: "O campo destination deve ser um código IATA de 3 letras." })
  destination!: string;

  @IsString({ message: "O campo cabin deve ser texto." })
  @Length(2, 40, { message: "O campo cabin deve ter de 2 a 40 letras." })
  cabin!: string;
}
