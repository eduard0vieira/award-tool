import fs from "node:fs";
import path from "node:path";
import { Injectable, NotFoundException } from "@nestjs/common";
import { SEATSPY_ROUTES_FILE } from "../../../core/paths.ts";
import { AIRLINE_NAMES, type SeatspyAirline, type SeatspyRouteMap } from "../../../scrapers/seatspy/seatspy.scraper.ts";

type CachedRoutes = { fetchedAt: string; origins: SeatspyRouteMap };

// Kept on disk because the server restarts on every update. Every SeatSpy search
// refreshes its airline for free, and that is the only refresh: reading the map
// on demand opened Chrome and logged in to SeatSpy just because someone looked
// at the tab, and the window stayed open eating memory (2026-12-03). An old map
// only feeds hints; the search still checks the live form before spending a credit.
@Injectable()
export class SeatspyRoutes {
  private readonly cache: Partial<Record<SeatspyAirline, CachedRoutes>> = loadCache();

  get(airline: SeatspyAirline): CachedRoutes {
    const cached = this.cache[airline];
    if (!cached) {
      throw new NotFoundException(`SeatSpy: mapa de rotas da ${AIRLINE_NAMES[airline]} indisponível até a primeira busca da companhia.`);
    }
    return cached;
  }

  remember(airline: SeatspyAirline, origins: SeatspyRouteMap): CachedRoutes {
    const routes = { fetchedAt: new Date().toISOString(), origins };
    this.cache[airline] = routes;
    try {
      fs.mkdirSync(path.dirname(SEATSPY_ROUTES_FILE), { recursive: true });
      fs.writeFileSync(SEATSPY_ROUTES_FILE, JSON.stringify(this.cache));
    } catch (err) {
      console.error(`SeatSpy: falha ao salvar o mapa de rotas em ${SEATSPY_ROUTES_FILE}:`, err);
    }
    return routes;
  }
}

function loadCache(): Partial<Record<SeatspyAirline, CachedRoutes>> {
  if (!fs.existsSync(SEATSPY_ROUTES_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(SEATSPY_ROUTES_FILE, "utf8")) as Partial<Record<SeatspyAirline, CachedRoutes>>;
  } catch (err) {
    console.error(`SeatSpy: mapa de rotas ilegível em ${SEATSPY_ROUTES_FILE}; nova leitura na próxima busca:`, err);
    return {};
  }
}
