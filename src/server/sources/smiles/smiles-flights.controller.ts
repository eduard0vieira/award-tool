import { BadRequestException, Body, Controller, HttpCode, NotFoundException, Param, Post } from "@nestjs/common";
import { filterSmilesFlights, type StoredSmilesDay } from "../../../scrapers/smiles/smiles-flights.ts";
import { searchedSmilesCabins, type SmilesCeilings } from "../../../scrapers/smiles/smiles.scraper.ts";
import { PrismaService } from "../../db/prisma.service.ts";
import { SmilesFlightFilterDto } from "./smiles-flight-filter.dto.ts";

@Controller("api/smiles/flights")
export class SmilesFlightsController {
  constructor(private readonly prisma: PrismaService) {}

  // By the search's history id: the card's leg, a reused result's original or a
  // leg opened from the Histórico all point at the row that holds the flights.
  @Post(":searchId/filter")
  @HttpCode(200)
  async filter(@Param("searchId") searchId: string, @Body() filter: SmilesFlightFilterDto) {
    const row = await this.prisma.search.findUnique({
      where: { id: searchId },
      select: { source: true, flights: true, origin: true, destination: true, request: true },
    });
    if (!row) throw new NotFoundException("Busca não encontrada no histórico.");
    if (row.source !== "smiles") throw new BadRequestException("Filtro de voos disponível apenas para buscas da Smiles.");
    if (row.flights === null) {
      throw new NotFoundException(
        "Voos desta busca não armazenados (busca anterior ao filtro ou com mais de 30 dias). Refaça a busca para filtrar.",
      );
    }
    const request = JSON.parse(row.request) as SmilesCeilings & { guided?: boolean };
    return filterSmilesFlights(
      JSON.parse(row.flights) as StoredSmilesDay[],
      filter,
      { origin: row.origin, destination: row.destination },
      searchedSmilesCabins(request, request.guided ?? false),
      { economy: request.economy ?? null, premium: request.premium ?? null, business: request.business ?? null },
    );
  }
}
