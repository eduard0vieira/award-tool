import { Controller, Get, HttpException, Query } from "@nestjs/common";
import { PortalService, type PortalResult } from "./portal.service.ts";
import { ResendQueryDto } from "./resend-query.dto.ts";

const DEFAULT_DAYS = 7;

function unwrap<T>(result: PortalResult<T>): T {
  if (result.kind === "ok") return result.value;
  if (result.kind === "not_configured") throw new HttpException(result.reason, 503);
  throw new HttpException(`Não foi possível falar com o portal de alertas. ${result.reason}`, 502);
}

@Controller("api/portal")
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get("resend")
  async resend(@Query() query: ResendQueryDto) {
    return unwrap(await this.portal.resendList(query.days ?? DEFAULT_DAYS));
  }
}
