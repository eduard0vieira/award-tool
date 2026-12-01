import { Type } from "class-transformer";
import { IsInt, IsOptional, Max, Min } from "class-validator";

export class ResendQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "O campo days deve ser um número inteiro de dias." })
  @Min(1, { message: "O campo days precisa ser pelo menos 1." })
  @Max(60, { message: "O campo days aceita no máximo 60." })
  days?: number;
}
