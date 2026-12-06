import { Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module.ts";
import { AaModule } from "../sources/aa/aa.module.ts";
import { AaSource } from "../sources/aa/aa.source.ts";
import { IberiaModule } from "../sources/iberia/iberia.module.ts";
import { IberiaSource } from "../sources/iberia/iberia.source.ts";
import { LatamModule } from "../sources/latam/latam.module.ts";
import { QatarModule } from "../sources/qatar/qatar.module.ts";
import { QatarSource } from "../sources/qatar/qatar.source.ts";
import { SeatsAeroModule } from "../sources/seatsaero/seatsaero.module.ts";
import { SeatsAeroSource } from "../sources/seatsaero/seatsaero.source.ts";
import { GoogleLatamSource } from "../sources/latam/google-latam.source.ts";
import { LatamPairsSource } from "../sources/latam/latam-pairs.source.ts";
import { LatamSource } from "../sources/latam/latam.source.ts";
import { SeatspyModule } from "../sources/seatspy/seatspy.module.ts";
import { SeatspySource } from "../sources/seatspy/seatspy.source.ts";
import { SmilesModule } from "../sources/smiles/smiles.module.ts";
import { SmilesSource } from "../sources/smiles/smiles.source.ts";
import { TapModule } from "../sources/tap/tap.module.ts";
import { TapCalendarSource } from "../sources/tap/tap-calendar.source.ts";
import { TapMilesModule } from "../sources/tap/tap-miles.module.ts";
import { TapMilesSource } from "../sources/tap/tap-miles.source.ts";
import { TapShowcaseSource } from "../sources/tap/tap-showcase.source.ts";
import { TapSource } from "../sources/tap/tap.source.ts";
import { SEARCH_SOURCES, type SearchSource } from "./search-source.ts";
import { FeedController } from "./feed.controller.ts";
import { HistoryController } from "./history.controller.ts";
import { SearchFeed } from "./search-feed.service.ts";
import { SearchHistory } from "./search-history.service.ts";
import { QueueController } from "../queue/queue.controller.ts";
import { QueueService } from "../queue/queue.service.ts";
import { SearchController } from "./search.controller.ts";
import { SearchService } from "./search.service.ts";

@Module({
  imports: [JobsModule, TapModule, TapMilesModule, SeatspyModule, AaModule, IberiaModule, SmilesModule, LatamModule, QatarModule, SeatsAeroModule],
  controllers: [SearchController, HistoryController, FeedController, QueueController],
  providers: [
    SearchService,
    SearchHistory,
    QueueService,
    SearchFeed,
    {
      provide: SEARCH_SOURCES,
      useFactory: (...sources: SearchSource[]) => new Map(sources.map((source) => [source.id, source])),
      inject: [TapSource, TapCalendarSource, TapShowcaseSource, TapMilesSource, SeatspySource, AaSource, IberiaSource, SmilesSource, LatamSource, LatamPairsSource, GoogleLatamSource, QatarSource, SeatsAeroSource],
    },
  ],
})
export class SearchModule {}
